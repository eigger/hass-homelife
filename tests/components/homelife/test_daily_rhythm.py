"""The daily rhythm: sleepers stay put, a nap is finished where it began."""

import json
import random
from collections import Counter
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from custom_components.homelife import christmas, diagnostic_planner
from custom_components.homelife.apartment import Furniture, ResidentMember
from custom_components.homelife.chores import ChoreLog
from custom_components.homelife.diagnostic_world import query
from custom_components.homelife.family import Presence
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.routine import advance_needs

from .day_sim import SLEEPING, run_day
from .test_coping import HOMEBODY, _by_id, _readings, _runtime

DAY = 86400
# Clear of the turn on which leisure itself dozes off, for resident "a".
AFTERNOON = DAY + 15 * 3600 + 220
EVENING = DAY + 23 * 3600
TICK = 55


@pytest.fixture(autouse=True)
def utc_clock(monkeypatch):
    monkeypatch.setattr("homeassistant.util.dt.as_local", lambda value: value)


def _sleeper(name="a", kind="person_casual", energy=20.0, **kwargs):
    return ResidentMember(
        name,
        name,
        kind,
        "home",
        energy=energy,
        needs_updated_at=AFTERNOON,
        personality="calm",
        traits=HOMEBODY,
        **kwargs,
    )


def _house(hass, monkeypatch, furniture, residents):
    """Two rooms whose visit schedule the test moves by hand through ``visit``."""
    runtime = _runtime(
        hass, rooms=("home", "away"), furniture=furniture, residents=residents
    )
    _readings(monkeypatch, runtime, {})
    visit = {"room": "home"}
    monkeypatch.setattr(
        "custom_components.homelife.room_snapshot.resident_room",
        lambda member, space_ids, now: visit["room"],
    )
    return runtime, visit


def _lay(runtime, **places):
    """As if an earlier plan had put these residents to sleep there."""
    runtime._sleep_log = {
        who: {"slot": 0, "item": item, "prev": None} for who, item in places.items()
    }


def _plan(runtime, now):
    return _by_id(runtime._evaluate_residents(now, set(), update_plan=True))


def _spot(view):
    return view["activity"], view["current_room_id"], view["furniture_id"]


BEDS = [
    Furniture("a_bed", "away", "bed", 20, 20),
    Furniture("z_bed", "home", "bed", 60, 60),
]
SOFA = Furniture("sofa", "home", "sofa", 40, 60)
FAR_BED = Furniture("bed", "away", "bed", 40, 40)


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_a_sleeper_keeps_the_bed_through_a_room_visit(hass, monkeypatch, kind):
    runtime, visit = _house(hass, monkeypatch, BEDS, [_sleeper(kind=kind)])
    assert _spot(_plan(runtime, AFTERNOON)["a"]) == ("sleep", "home", "z_bed")
    visit["room"] = "away"
    assert _spot(_plan(runtime, AFTERNOON + TICK)["a"]) == ("sleep", "home", "z_bed")
    # Looking at the home again changes nothing.
    [view] = runtime._resident_members_snapshot(AFTERNOON + TICK, set())
    assert _spot(view) == ("sleep", "home", "z_bed")


def test_a_bed_that_is_gone_is_chosen_again(hass, monkeypatch):
    runtime, visit = _house(hass, monkeypatch, BEDS, [_sleeper()])
    _plan(runtime, AFTERNOON)
    del runtime.apartment.furniture["z_bed"]
    # Up first, and over to the other room: nobody is carried there asleep.
    assert _spot(_plan(runtime, AFTERNOON + TICK)["a"]) == ("rest", "away", None)
    view = _plan(runtime, AFTERNOON + 2 * TICK)["a"]
    assert _spot(view) == ("sleep", "away", "a_bed")


def test_a_newcomer_does_not_take_a_sleepers_bed(hass, monkeypatch):
    residents = [_sleeper("a", energy=90), _sleeper("b")]
    runtime, _visit = _house(hass, monkeypatch, BEDS, residents)
    assert _plan(runtime, AFTERNOON)["b"]["furniture_id"] == "z_bed"
    runtime.apartment.residents["a"].energy = 10
    views = _plan(runtime, AFTERNOON + TICK)
    assert views["b"]["furniture_id"] == "z_bed"
    assert views["a"]["furniture_id"] == "a_bed"


def test_a_person_who_needs_it_has_the_bed_a_mori_lay_in(hass, monkeypatch):
    mori = _sleeper("z", kind="mori", planned_activity="sleep")
    runtime, _visit = _house(hass, monkeypatch, [BEDS[1]], [_sleeper("a"), mori])
    _lay(runtime, z="z_bed")
    views = _plan(runtime, AFTERNOON)
    assert views["a"]["furniture_id"] == "z_bed"
    assert views["z"]["furniture_id"] is None


def test_a_bed_taken_by_somebody_else_is_given_up(hass, monkeypatch):
    runtime, _visit = _house(
        hass, monkeypatch, BEDS, [_sleeper("a"), _sleeper("b", energy=10)]
    )
    runtime.apartment.residents["b"].planned_activity = "sleep"
    _lay(runtime, a="z_bed", b="z_bed")
    runtime.apartment.residents["a"].planned_activity = "sleep"
    views = _plan(runtime, AFTERNOON)
    assert views["a"]["furniture_id"] == "z_bed"
    assert views["b"]["furniture_id"] == "a_bed"


def _napper(hass, monkeypatch, *, kind="person_casual", energy=53.0, bed=FAR_BED):
    """A resident who has just dozed off on the sofa of the living room.

    The rug gives an awake resident something else to do than nap again.
    """
    member = _sleeper(kind=kind, energy=energy, planned_activity="nap")
    rug = Furniture("rug", "home", "rug", 70, 30)
    furniture = [SOFA, rug] if bed is None else [SOFA, rug, bed]
    runtime, visit = _house(hass, monkeypatch, furniture, [member])
    _lay(runtime, a="sofa")
    return runtime, visit, member


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_an_afternoon_nap_stays_on_the_sofa(hass, monkeypatch, kind):
    runtime, visit, member = _napper(hass, monkeypatch, kind=kind)
    for tick, energy in enumerate((53, 55, 60, 64.9)):
        visit["room"] = "away" if tick % 2 else "home"
        member.energy = energy
        view = _plan(runtime, AFTERNOON + tick * TICK)["a"]
        assert _spot(view) == ("nap", "home", "sofa")
    member.energy = 65
    view = _plan(runtime, AFTERNOON + 4 * TICK)["a"]
    assert view["activity"] not in SLEEPING


@pytest.mark.parametrize(
    ("now", "energy"), [(EVENING, 53), (EVENING, 70), (AFTERNOON, 20)]
)
def test_a_nap_moves_to_a_free_bed_once(hass, monkeypatch, now, energy):
    runtime, visit, member = _napper(hass, monkeypatch, energy=energy)
    assert _spot(_plan(runtime, now)["a"]) == ("sleep", "away", "bed")
    visit["room"] = "home"
    member.energy = max(energy, 30)
    assert _spot(_plan(runtime, now + TICK)["a"]) == ("sleep", "away", "bed")


def test_a_night_on_the_sofa_goes_on_without_a_free_bed(hass, monkeypatch):
    runtime, visit, _member = _napper(hass, monkeypatch, bed=None)
    visit["room"] = "away"
    for tick in range(3):
        view = _plan(runtime, EVENING + tick * TICK)["a"]
        assert _spot(view) == ("nap", "home", "sofa")


def test_hunger_interrupts_a_nap(hass, monkeypatch):
    runtime, _visit, member = _napper(hass, monkeypatch, energy=60)
    member.hunger = 10
    assert _plan(runtime, AFTERNOON)["a"]["activity"] not in SLEEPING


def test_a_safety_alert_in_the_room_ends_a_light_nap(hass, monkeypatch):
    runtime, _visit, _member = _napper(hass, monkeypatch, energy=60)
    runtime.notice_state["hazards"]["binary_sensor.smoke"] = {
        "room_id": "home",
        "hazard": "smoke",
    }
    assert _plan(runtime, AFTERNOON)["a"]["activity"] not in SLEEPING


def test_a_reaction_interrupts_a_nap(hass, monkeypatch):
    runtime, _visit, member = _napper(hass, monkeypatch, energy=60)
    member.reaction = {"activity": "play", "until": AFTERNOON + 600}
    assert _plan(runtime, AFTERNOON)["a"]["activity"] == "play"


def test_an_alarm_does_not_move_the_sleeper(hass, monkeypatch):
    clock = Furniture("clock", "home", "alarm_clock", 50, 30)
    runtime, visit = _house(hass, monkeypatch, [*BEDS, clock], [_sleeper()])
    assert _plan(runtime, AFTERNOON)["a"]["furniture_id"] == "z_bed"
    runtime.apartment.bindings["furniture:clock"] = "sensor.alarm"
    hass.states.async_set(
        "sensor.alarm",
        datetime.fromtimestamp(AFTERNOON + TICK - 5, UTC).isoformat(),
        {"device_class": "timestamp"},
    )
    visit["room"] = "away"
    for tick in (1, 2, 3):
        view = _plan(runtime, AFTERNOON + tick * TICK)["a"]
        assert (view["activity"], view["furniture_id"]) == ("wake_alarm", "clock")
    hass.states.async_remove("sensor.alarm")
    view = _plan(runtime, AFTERNOON + 4 * TICK)["a"]
    assert _spot(view) == ("sleep", "home", "z_bed")


def _cold(monkeypatch, runtime, **temps):
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda now: {
            room: Reading(value, "real", 0.0, True) for room, value in temps.items()
        },
    )


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_cold_is_coped_with_before_a_nap_goes_on(hass, monkeypatch, kind):
    runtime, _visit, member = _napper(hass, monkeypatch, kind=kind, energy=60)
    _cold(monkeypatch, runtime, home=14.0, away=14.0)
    member.discomfort["cold"] = {
        "level": 90.0,
        "active": True,
        "since": AFTERNOON,
        "at": AFTERNOON,
    }
    view = _plan(runtime, AFTERNOON)["a"]
    assert view["coping"]["axis"] == "cold"


def test_a_refuge_without_a_bed_leaves_the_sleeper_in_their_own(hass, monkeypatch):
    runtime, _visit = _house(hass, monkeypatch, BEDS[1:], [_sleeper()])
    runtime.apartment.furniture["spare"] = Furniture("spare", "away", "chair", 5, 5)
    runtime.apartment.spaces["third"] = type(runtime.apartment.spaces["away"])(
        "third", "bedroom", 6, 0, 3, 3
    )
    runtime.apartment.furniture["a_bed"] = Furniture("a_bed", "third", "bed", 5, 5)
    member = runtime.apartment.residents["a"]
    assert _plan(runtime, AFTERNOON)["a"]["furniture_id"] == "z_bed"
    member.refuge = {"room": "away", "axis": "cold", "since": AFTERNOON}
    monkeypatch.setattr(
        "custom_components.homelife.feelings.sticky_refuge",
        lambda *args: "away",
    )
    view = _plan(runtime, AFTERNOON + TICK)["a"]
    assert _spot(view) == ("sleep", "home", "z_bed")


def test_a_refuge_whose_bed_mori_keeps_leaves_the_sleeper_in_their_own(
    hass, monkeypatch
):
    mori = _sleeper("z", kind="mori", planned_activity="sleep")
    runtime, _visit = _house(hass, monkeypatch, BEDS, [_sleeper("a"), mori])
    _lay(runtime, a="z_bed", z="a_bed")
    member = runtime.apartment.residents["a"]
    member.planned_activity = "sleep"
    member.refuge = {"room": "away", "axis": "cold", "since": AFTERNOON}
    monkeypatch.setattr(
        "custom_components.homelife.feelings.sticky_refuge", lambda *args: "away"
    )
    views = _plan(runtime, AFTERNOON)
    assert _spot(views["a"]) == ("sleep", "home", "z_bed")
    assert views["z"]["furniture_id"] == "a_bed"


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_a_free_bed_is_taken_before_the_one_mori_keeps(hass, monkeypatch, kind):
    mori = _sleeper("z", kind="mori", planned_activity="sleep")
    newcomer = _sleeper("a", kind=kind)
    runtime, _visit = _house(hass, monkeypatch, BEDS, [newcomer, mori])
    _lay(runtime, z="z_bed")
    views = _plan(runtime, AFTERNOON)
    assert views["a"]["furniture_id"] == "a_bed"
    assert views["z"]["furniture_id"] == "z_bed"


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_at_night_a_newcomer_leaves_mori_its_bed(hass, monkeypatch, kind):
    mori = _sleeper("z", kind="mori", energy=40, planned_activity="sleep")
    newcomer = _sleeper("a", kind=kind, energy=60)
    runtime, _visit = _house(hass, monkeypatch, BEDS, [newcomer, mori])
    _lay(runtime, z="z_bed")
    views = _plan(runtime, EVENING)
    assert views["a"]["furniture_id"] == "a_bed"
    assert views["z"]["furniture_id"] == "z_bed"


def test_cold_first_felt_during_a_nap_is_coped_with_at_once(hass, monkeypatch):
    runtime, _visit, member = _napper(hass, monkeypatch, energy=58)
    _cold(monkeypatch, runtime, home=14.0, away=22.0)

    def choose(who, axis, room_id, *args, **kwargs):
        who.discomfort[axis].update(coping="cold_rest", coping_at=AFTERNOON)

    monkeypatch.setattr(runtime, "_choose_temperature_coping", choose)
    member.discomfort["cold"] = {
        "level": 90.0,
        "active": False,
        "since": AFTERNOON,
        "at": AFTERNOON,
    }
    monkeypatch.setattr(
        "custom_components.homelife.feelings.apply_temperature",
        lambda who, reading, now: bool(who.discomfort["cold"].update(active=True)),
    )
    planned = _plan(runtime, AFTERNOON)["a"]
    assert planned["coping"] == {"axis": "cold", "kind": "cold_rest"}
    [read] = runtime._resident_members_snapshot(AFTERNOON, set())
    assert _spot(read) == _spot(planned)


async def test_a_whole_day_has_no_needless_bed_changes(monkeypatch):
    timelines = await run_day(monkeypatch)
    for who in ("anna", "ben", "mori"):
        steps = timelines[who]
        assert any(step.asleep for step in steps)
        for before, after in zip(steps, steps[1:], strict=False):
            if not (before.asleep and after.asleep):
                continue
            to_bed = before.furniture_kind != "bed" and after.furniture_kind == "bed"
            if to_bed and (after.night or after.energy < 25):
                continue
            assert after.furniture_id == before.furniture_id, (who, before, after)
            # What began as a daytime nap is not slept off in another room.
            assert after.room_id == before.room_id, (who, before, after)


def test_memory_times_are_the_ends_in_time_not_in_id_order():
    # Stored in time order; the ID order of the journal differs from it.
    rows = [
        {
            "id": f"journal:{(index * 7) % 12:02d}",
            "source": "journal",
            "kind": "note",
            "resident_ids": ["a"],
            "at": f"2026-12-25T{index:02d}:00:00+00:00",
        }
        for index in range(12)
    ]
    sample = SimpleNamespace(
        revision="r",
        observed_at="2026-12-25T12:00:00+00:00",
        payload=json.dumps({"get_resident": {"a": {}}, "get_memories": rows}),
    )
    first = query(sample, "get_memories", {})
    assert (first["start"], first["end"]) == (rows[0]["at"], rows[-1]["at"])
    assert [r["id"] for r in first["items"]] == sorted(r["id"] for r in rows)[:10]
    rest = query(sample, "get_memories", {"cursor": first["next_cursor"]})
    assert (rest["start"], rest["end"]) == (rows[0]["at"], rows[-1]["at"])
    assert [r["id"] for r in rest["items"]] == sorted(r["id"] for r in rows)[10:]


NIGHT_SLEEPERS = ("anna", "ben", "mori", "robot")


def _night(steps):
    """The share asleep from 23:00 to 06:00, the wake-ups and the first hour up."""
    asleep = total = wakes = 0.0
    for before, after in zip(steps, steps[1:], strict=False):
        seconds = after.at - before.at
        if before.hour >= 23 or before.hour < 6:
            total += seconds
            asleep += seconds * before.asleep
            wakes += before.asleep and not after.asleep and after.night
    up = next((s for s in steps if s.hour >= 7 and s.hour < 12 and not s.asleep), None)
    return asleep / total, wakes, up


def _hungry_seconds(steps):
    longest = run = 0.0
    for before, after in zip(steps, steps[1:], strict=False):
        run = run + after.at - before.at if before.hunger < 30 else 0.0
        longest = max(longest, run)
    return longest


@pytest.mark.parametrize(
    "needs",
    [
        {},
        {who: (100, 100, 100, 100) for who in NIGHT_SLEEPERS},
        {who: (30, 45, 40, 90) for who in NIGHT_SLEEPERS},
    ],
    ids=["mixed", "fresh", "worn"],
)
async def test_a_night_is_slept_through(monkeypatch, needs):
    # From noon to noon: an afternoon, the whole night and the morning after.
    timelines = await run_day(monkeypatch, start_hour=12, needs=needs)
    for who in NIGHT_SLEEPERS:
        steps = timelines[who]
        share, wakes, up = _night(steps)
        rested = needs.get(who, (0,))[0] < 100
        # Somebody who starts the day full of energy may stay up a while first.
        assert share >= (0.85 if rested else 0.6), (who, share)
        assert wakes <= 2, (who, wakes)
        assert up is not None and up.hour == 7, (who, up)
        assert _hungry_seconds(steps) < 3600, who
        for part in (
            [s for s in steps if 12 <= s.hour < 22],
            [s for s in steps if 7 <= s.hour < 12],
        ):
            assert len({s.activity for s in part}) >= 3, who


BED = Furniture("bed", "home", "bed", 40, 60)


def _abed(hass, monkeypatch, *, kind="person_casual", furniture=(BED,)):
    """Somebody who fell asleep at 23:00 and has since rested fully."""
    member = _sleeper(kind=kind, energy=60)
    member.needs_updated_at = EVENING
    runtime, _visit = _house(hass, monkeypatch, list(furniture), [member])
    assert _plan(runtime, EVENING)["a"]["activity"] in ("sleep", "nap")
    member.energy = 100
    return runtime, member


def _asleep(runtime, now):
    """Plan this tick, check that a later look agrees, and say whether they sleep."""
    planned = _plan(runtime, now)["a"]
    [read] = runtime._resident_members_snapshot(now, set())
    assert _spot(read) == _spot(planned)
    return planned["activity"] in SLEEPING


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_a_night_sleep_goes_on_however_rested(hass, monkeypatch, kind):
    runtime, _member = _abed(hass, monkeypatch, kind=kind)
    for after in (TICK, 3600, 4 * 3600, 8 * 3600 - TICK):
        assert _asleep(runtime, EVENING + after)
    # Morning: the same resident is up.
    assert not _asleep(runtime, EVENING + 8 * 3600)


def test_a_robot_charges_until_morning(hass, monkeypatch):
    station = Furniture("charger", "home", "charging_station", 20, 20)
    member = _sleeper(kind="robot", energy=60)
    member.needs_updated_at = EVENING
    runtime, _visit = _house(hass, monkeypatch, [station], [member])
    assert _plan(runtime, EVENING)["a"]["activity"] == "charge"
    member.energy = 100
    assert _plan(runtime, EVENING + 4 * 3600)["a"]["activity"] == "charge"
    assert _plan(runtime, EVENING + 8 * 3600)["a"]["activity"] != "charge"


def test_a_cat_does_not_sleep_the_night_through(hass, monkeypatch):
    member = _sleeper(kind="cat", energy=60)
    member.needs_updated_at = EVENING
    runtime, _visit = _house(hass, monkeypatch, [BED], [member])
    assert _asleep(runtime, EVENING)
    member.energy = 100
    assert not _asleep(runtime, EVENING + TICK)


def test_who_is_awake_and_rested_at_night_stays_up(hass, monkeypatch):
    member = _sleeper(energy=80, planned_activity="nap")
    member.needs_updated_at = EVENING
    runtime, _visit = _house(hass, monkeypatch, [BED], [member])
    # A nap that ran past 22:00 above the threshold is not a night's sleep: with the
    # light on (a dark room still sends one to bed) they get up.
    views = _by_id(runtime._evaluate_residents(EVENING, {"home"}, update_plan=True))
    assert views["a"]["activity"] not in SLEEPING
    assert "a" not in runtime._night_sleep


def test_a_rested_sleeper_in_a_dark_room_gets_up_with_the_light(hass, monkeypatch):
    member = _sleeper(energy=80)
    member.needs_updated_at = EVENING
    runtime, _visit = _house(hass, monkeypatch, [BED], [member])
    assert _asleep(runtime, EVENING)
    views = _by_id(
        runtime._evaluate_residents(EVENING + TICK, {"home"}, update_plan=True)
    )
    assert views["a"]["activity"] not in SLEEPING


def test_a_nap_past_ten_becomes_the_nights_sleep(hass, monkeypatch):
    member = _sleeper(energy=60, planned_activity="nap")
    ten = DAY + 22 * 3600
    member.needs_updated_at = ten
    runtime, _visit = _house(hass, monkeypatch, [SOFA], [member])
    assert _asleep(runtime, ten)
    member.energy = 100
    assert _asleep(runtime, ten + 3600)


def test_an_alarm_only_interrupts_the_night(hass, monkeypatch):
    clock = Furniture("clock", "home", "alarm_clock", 50, 30)
    runtime, _member = _abed(hass, monkeypatch, furniture=(BED, clock))
    runtime.apartment.bindings["furniture:clock"] = "sensor.alarm"
    hass.states.async_set(
        "sensor.alarm",
        datetime.fromtimestamp(EVENING + TICK - 5, UTC).isoformat(),
        {"device_class": "timestamp"},
    )
    planned = _plan(runtime, EVENING + TICK)["a"]
    assert planned["activity"] == "wake_alarm"
    [read] = runtime._resident_members_snapshot(EVENING + TICK, set())
    assert _spot(read) == _spot(planned)
    hass.states.async_remove("sensor.alarm")
    assert _asleep(runtime, EVENING + 4 * TICK)


def test_a_reaction_only_interrupts_the_night(hass, monkeypatch):
    runtime, member = _abed(hass, monkeypatch)
    member.reaction = {"activity": "play", "until": EVENING + 2 * TICK}
    assert not _asleep(runtime, EVENING + TICK)
    assert _asleep(runtime, EVENING + 3 * TICK)


def test_cold_only_interrupts_the_night(hass, monkeypatch):
    runtime, member = _abed(hass, monkeypatch)
    _cold(monkeypatch, runtime, home=14.0, away=14.0)
    member.discomfort["cold"] = {
        "level": 90.0,
        "active": True,
        "since": EVENING,
        "at": EVENING,
    }
    assert _plan(runtime, EVENING + TICK)["a"]["coping"]["axis"] == "cold"
    _cold(monkeypatch, runtime, home=22.0, away=22.0)
    member.discomfort.clear()
    member.refuge = None
    assert _asleep(runtime, EVENING + 40 * TICK)


def test_an_onboarding_pin_only_interrupts_the_night(hass, monkeypatch):
    runtime, _member = _abed(hass, monkeypatch)
    monkeypatch.setattr(runtime, "_onboarding_pinned", lambda member: True)
    assert not _asleep(runtime, EVENING + TICK)
    monkeypatch.setattr(runtime, "_onboarding_pinned", lambda member: False)
    assert _asleep(runtime, EVENING + 2 * TICK)


def test_somebody_back_from_a_night_out_goes_back_to_sleep(hass, monkeypatch):
    runtime, member = _abed(hass, monkeypatch)
    member.family = Presence(reading=False, away=True, left=EVENING)
    assert (
        runtime._evaluate_residents(EVENING + 10 * TICK, set(), update_plan=True) == []
    )
    member.family = Presence(reading=True)
    assert _asleep(runtime, EVENING + 20 * TICK)


def test_boredom_waits_for_the_morning(hass, monkeypatch):
    runtime, member = _abed(hass, monkeypatch)
    member.fun = 5
    for tick in (1, 2, 3):
        assert _asleep(runtime, EVENING + tick * TICK)


@pytest.mark.parametrize("fun", [30, 40])
async def test_a_bored_bedtime_is_still_slept_through(monkeypatch, fun):
    needs = {who: (60, 80, fun, 90) for who in NIGHT_SLEEPERS}
    timelines = await run_day(monkeypatch, start_hour=22, needs=needs)
    for who in NIGHT_SLEEPERS:
        share, wakes, up = _night(timelines[who])
        assert share >= 0.85 and wakes <= 2, (who, share, wakes)
        assert up is not None and up.hour == 7, (who, up)


def test_a_rested_nap_saved_by_day_is_not_a_nights_sleep():
    member = _sleeper(energy=90, planned_activity="nap")
    member.needs_updated_at = DAY + 22 * 3600 - 300

    def hour(ts):
        return datetime.fromtimestamp(ts, UTC).hour

    assert not advance_needs(member, DAY + 22 * 3600 + 60, hour, offline=True)


def test_urgent_hunger_wakes_for_a_short_meal(hass, monkeypatch):
    fridge = Furniture("fridge", "home", "fridge", 80, 20)
    runtime, member = _abed(hass, monkeypatch, furniture=(BED, fridge))
    member.hunger = 25
    assert _plan(runtime, EVENING + TICK)["a"]["activity"] in ("cook", "snack")
    member.hunger = 40
    assert _plan(runtime, EVENING + 2 * TICK)["a"]["activity"] in ("cook", "snack")
    member.hunger = 46
    assert _asleep(runtime, EVENING + 3 * TICK)


def test_a_restart_in_the_night_leaves_them_asleep(hass, monkeypatch):
    runtime, member = _abed(hass, monkeypatch)
    member.planned_activity = "sleep"
    saved = runtime._storage_data()
    runtime._night_sleep = {}
    runtime._restore_world(saved, EVENING + 4 * 3600)
    [member] = runtime.apartment.residents.values()
    assert member.planned_activity is None
    assert _asleep(runtime, EVENING + 4 * 3600)


@pytest.mark.parametrize(
    ("kind", "planned", "energy", "stays"),
    [
        ("person_casual", None, 60.0, True),
        ("robot", None, 60.0, True),
        ("mori", "sleep", 90.0, True),
        ("person_casual", None, 90.0, False),
        ("cat", "sleep", 60.0, False),
    ],
)
def test_catching_up_over_a_night(kind, planned, energy, stays):
    member = _sleeper(kind=kind, energy=energy, planned_activity=planned)
    member.hunger = 90
    member.needs_updated_at = EVENING

    def hour(ts):
        return datetime.fromtimestamp(ts, UTC).hour

    # Not yet tired enough within the hour; otherwise six hours of the night.
    hours = 6 if stays or kind == "cat" else 1
    asleep = advance_needs(member, EVENING + hours * 3600, hour, offline=True)
    assert asleep is stays
    if stays:
        assert member.energy == 100
        assert member.hunger == pytest.approx(90 - 6 * 2)
        assert member.habits["sleep"] == 24
    # By day nobody is left asleep for the night.
    assert not advance_needs(member, EVENING + 10 * 3600, hour, offline=True)


# Chores -------------------------------------------------------------------------------

# A home with every chore that is paced, the machines in sight of the sofa.
CHORE_THINGS = (
    ("pot", "plant", "home", 30, 5),
    ("pot2", "plant", "bed_plain", 80, 80),
    ("washer", "washer", "home", 45, 5),
    ("dryer", "dryer", "home", 62, 5),
    ("counter", "kitchen_counter", "bed_charger", 80, 80),
)
LOADS = {"load_dishwasher", "wash_dishes"}
PER_DAY = {"water_plant": 1, "laundry": 2, "fold_laundry": 2}


def _finished(timelines):
    """(day, activity, furniture) of each chore seen on both ticks of its turn."""
    done = []
    for steps in timelines.values():
        slots, last = set(), None
        for step in (*steps, None):
            chore = step and step.activity in (*LOADS, *PER_DAY)
            key = (step.activity, step.furniture_id) if chore else None
            slot = int(step.at // TICK) if step else 0
            if key != last or (slots and slot - max(slots) > 1):
                if last and len(slots) > 1:
                    day = datetime.fromtimestamp(max(slots) * TICK, UTC).date()
                    done.append((day, *last))
                slots, last = set(), key
            if key:
                slots.add(slot)
    return done


@pytest.mark.parametrize(
    ("start_hour", "seed", "needs"),
    [
        (0, 1, {}),
        (7, 2, {"anna": (60, 30, 90, 90), "ben": (70, 40, 90, 90)}),
        (18, 3, {"anna": (30, 80, 40, 90), "mori": (80, 35, 80, 90)}),
    ],
)
@pytest.mark.parametrize("things", [(), CHORE_THINGS], ids=["dishwasher", "everything"])
async def test_a_day_of_chores_is_a_few(monkeypatch, start_hour, seed, needs, things):
    timelines = await run_day(
        monkeypatch, start_hour=start_hour, seed=seed, needs=needs, extra=things
    )
    done = _finished(timelines)
    loads = Counter(day for day, activity, _ in done if activity in LOADS)
    assert loads and max(loads.values()) <= 4
    times = Counter(entry for entry in done if entry[1] in PER_DAY)
    assert all(n <= PER_DAY[activity] for (_, activity, _), n in times.items())
    if things:
        assert {activity for _, activity, _ in done} >= set(PER_DAY)
    # Loading used to fill a quarter of the day; sweeping does not take its place.
    steps = [step for line in timelines.values() for step in line]
    assert sum(step.activity in LOADS for step in steps) < len(steps) / 100
    assert sum(step.activity == "sweep" for step in steps) < len(steps) * 0.06


@pytest.mark.parametrize(("start_hour", "seed"), [(9, 3), (0, 1), (12, 2), (15, 6)])
async def test_the_presents_are_swapped_on_christmas_day(monkeypatch, start_hour, seed):
    """Two people and a dishwasher: nobody is too busy loading it to come."""
    held = []
    finish = diagnostic_planner._Planner._finish_event

    def note(self, event, key, *args):
        held.append((event.name, key))
        return finish(self, event, key, *args)

    monkeypatch.setattr(diagnostic_planner._Planner, "_finish_event", note)
    rnd = random.Random(start_hour * 100 + seed)
    pair = ("anna", "ben")
    await run_day(
        monkeypatch,
        start_hour=start_hour,
        seed=seed,
        needs={who: tuple(rnd.randint(30, 100) for _ in range(4)) for who in pair},
        only=pair,
        friends=pair,
        extra=(("gifts", "gift_boxes", "home", 35, 50),),
    )
    assert ("gifts", "2026-12-25") in held


# The rules one by one -----------------------------------------------------------------

DAY_ONE = 700000


def _view(who, activity, item=None, kind="person_casual"):
    return {"id": who, "kind": kind, "activity": activity, "furniture_id": item}


def _commit(log, slot, *views, day=DAY_ONE):
    log.commit(views, slot, day, {"a", "b", "m", "cat"}, {"d", "c", "pot", "w"})


def _meals(log, *slots, who="a"):
    for slot in slots:
        _commit(log, slot, _view(who, "snack"))


def test_one_long_meal_counts_once_and_two_meals_make_the_dishes_due():
    log = ChoreLog()
    # An hour of cooking and eating, with a short break in the middle.
    for slot in range(100, 130):
        _commit(log, slot, _view("a", ("cook", "snack")[slot % 2]))
    _commit(log, 150, _view("a", "snack"))
    assert not log.open("load_dishwasher", "d", 200, DAY_ONE)
    # Cooking alone is not a meal, and a pet's bowl does not count.
    _commit(log, 300, _view("b", "cook"))
    _commit(log, 301, _view("cat", "snack", kind="cat"))
    assert not log.open("load_dishwasher", "d", 302, DAY_ONE)
    _meals(log, 310, who="b")
    # Not on the slot of the meal itself: its own reads must not change.
    assert not log.open("load_dishwasher", "d", 310, DAY_ONE)
    assert log.open("load_dishwasher", "d", 311, DAY_ONE)
    assert log.open("wash_dishes", "c", 311, DAY_ONE)


def test_a_chore_is_done_on_its_second_slot_only():
    log = ChoreLog()
    _meals(log, 10)
    _meals(log, 20, who="b")
    _commit(log, 30, _view("a", "load_dishwasher", "d"))
    # Somebody else does not get the same job, at the counter either.
    assert not log.open("load_dishwasher", "d", 30, DAY_ONE)
    assert not log.open("wash_dishes", "c", 31, DAY_ONE)
    assert log.holds("load_dishwasher", "d", "a", 31)
    assert not log.holds("load_dishwasher", "d", "b", 31)
    # Cut off: not done, and due again.
    _commit(log, 31, _view("a", "rest"))
    assert log.open("load_dishwasher", "d", 40, DAY_ONE)
    _commit(log, 40, _view("a", "load_dishwasher", "d"))
    _commit(log, 41, _view("a", "load_dishwasher", "d"))
    # Planned again, the slot counts it once.
    _commit(log, 41, _view("a", "load_dishwasher", "d"))
    assert log.done == {"dishes": [(DAY_ONE, 41, "a")]}
    assert not log.meals
    assert not log.open("wash_dishes", "c", 50, DAY_ONE)


def test_a_turn_planned_again_into_something_else_is_not_begun():
    log = ChoreLog()
    _commit(log, 30, _view("a", "water_plant", "pot"))
    _commit(log, 30, _view("a", "rest"))
    assert not log.claims
    assert log.open("water_plant", "pot", 30, DAY_ONE)


def test_a_chore_waits_for_the_next_day_or_for_hours():
    log = ChoreLog()
    for slot, who, activity, item in (
        (100, "a", "water_plant", "pot"),
        (102, "b", "laundry", "w"),
    ):
        _commit(log, slot, _view(who, activity, item))
        _commit(log, slot + 1, _view(who, activity, item))
    assert not log.open("water_plant", "pot", 900, DAY_ONE)
    assert not log.open("laundry", "w", 200, DAY_ONE)
    assert log.open("laundry", "w", 600, DAY_ONE)
    # Just after midnight the last one still counts.
    assert not log.open("water_plant", "pot", 200, DAY_ONE + 1)
    assert log.open("water_plant", "pot", 600, DAY_ONE + 1)


def test_the_log_stays_small_and_survives_a_clock_set_back():
    log = ChoreLog()
    for slot in range(0, 3000, 50):
        _meals(log, slot)
    assert len(log.meals) == 2
    _commit(log, 3000, _view("a", "water_plant", "pot"))
    _commit(log, 3001, _view("a", "water_plant", "pot"))
    _commit(log, 5)
    assert not log.claims and not log.done
    assert log.open("water_plant", "pot", 6, DAY_ONE)
    # Meals eaten "later" stay eaten.
    assert log.open("load_dishwasher", "d", 6, DAY_ONE)
    log.commit((), 7, DAY_ONE, set(), set())
    assert not log.eating


DISHWASHER = Furniture("d", "home", "dishwasher", 50, 50)


def _kitchen(hass, monkeypatch, *names):
    residents = [_sleeper(name, energy=90) for name in names]
    for member in residents:
        member.hunger, member.fun = 95, 90
    runtime, _visit = _house(hass, monkeypatch, [DISHWASHER], residents)
    runtime._chore_log.meals = [(0, "a"), (0, "a")]
    return runtime


def _first_load(runtime):
    """Plan tick by tick until somebody starts loading; reads agree all along."""
    for n in range(80):
        now = AFTERNOON + n * TICK
        views = _plan(runtime, now)
        read = runtime._resident_members_snapshot(now, set())
        assert {v["id"]: _spot(v) for v in read} == {
            who: _spot(view) for who, view in views.items()
        }
        loading = [w for w, v in views.items() if v["activity"] == "load_dishwasher"]
        if loading:
            return now, loading
    raise AssertionError("nobody loaded the dishwasher")


def test_one_of_two_loads_it_and_only_once(hass, monkeypatch):
    runtime = _kitchen(hass, monkeypatch, "a", "b")
    now, loading = _first_load(runtime)
    assert len(loading) == 1
    views = _plan(runtime, now + TICK)
    assert views[loading[0]]["activity"] == "load_dishwasher"
    for n in range(2, 60):
        views = _plan(runtime, now + n * TICK)
        assert not any(v["activity"] == "load_dishwasher" for v in views.values())


def test_a_restart_forgets_the_meals(hass, monkeypatch):
    runtime = _kitchen(hass, monkeypatch, "a")
    runtime._chore_log = ChoreLog()
    with pytest.raises(AssertionError, match="nobody"):
        _first_load(runtime)


@pytest.mark.parametrize("state", ["running", "off"])
def test_a_running_dishwasher_is_not_loaded(hass, monkeypatch, state):
    runtime = _kitchen(hass, monkeypatch, "a")
    runtime.apartment.bindings["furniture:d"] = "switch.d"
    hass.states.async_set("switch.d", "on" if state == "running" else "off")
    if state == "running":
        with pytest.raises(AssertionError, match="nobody"):
            _first_load(runtime)
    else:
        _first_load(runtime)


@pytest.mark.parametrize(
    ("mat", "a_visits", "b_is_in"),
    [
        ("home", "home", "home"),
        # "a" is due next door on the tick the presents come out beside the dishes.
        ("home", "away", "home"),
        # The presents come out next door, where "a" is due.
        ("away", "away", "away"),
    ],
)
def test_an_event_takes_somebody_from_a_chore_which_stays_undone(
    hass, monkeypatch, mat, a_visits, b_is_in
):
    runtime = _kitchen(hass, monkeypatch, "a", "b")
    monkeypatch.setattr(
        "custom_components.homelife.room_snapshot.resident_room",
        lambda member, space_ids, now: a_visits if member.id == "a" else b_is_in,
    )
    runtime.apartment.furniture["g"] = Furniture("g", mat, "gift_boxes", 20, 20)
    a, b = runtime.apartment.residents.values()
    a.affinity, b.affinity = {"b": 9000}, {"a": 9000}
    christmas_day = datetime(2026, 12, 25, 12, tzinfo=UTC).timestamp()
    start = int(christmas_day // TICK)
    start += (christmas.GIFTS.START - start) % 53
    # "a" began loading on the tick before the presents come out.
    runtime._chore_log.claims["dishes"] = ("a", "d", start - 1)
    a.planned_activity = "load_dishwasher"
    for n in range(2):
        views = _plan(runtime, (start + n) * TICK)
        assert views["a"]["furniture_id"] == "g"
    assert "dishes" not in runtime._chore_log.done
    assert len(runtime._chore_log.meals) == 2


EATING = ("cook", "snack", "eat_bowl")
# A meal interrupted and taken up again within this many ticks is the same meal.
MEAL_GAP_TICKS = 6


def _meals_of(steps):
    """The ticks of each meal of a day."""
    meals = []
    for tick, step in enumerate(steps):
        if step.activity in EATING:
            if meals and tick - meals[-1][-1] <= MEAL_GAP_TICKS + 1:
                meals[-1].append(tick)
            else:
                meals.append([tick])
    return meals


@pytest.mark.parametrize("start_hour", [0, 7, 12, 18])
@pytest.mark.parametrize("hunger", [30, 70])
async def test_a_day_has_a_few_short_meals(monkeypatch, start_hour, hunger):
    needs = {who: (70, hunger, 70, 90) for who in ("anna", "ben", "mori", "robot")}
    timelines = await run_day(
        monkeypatch, start_hour=start_hour, seed=start_hour + 1, needs=needs
    )
    for who, steps in timelines.items():
        meals = _meals_of(steps)
        assert 2 <= len(meals) <= 4, (who, len(meals))
        # No meal over ten minutes.
        assert max(len(meal) for meal in meals) * TICK <= 600, who
        assert sum(step.hunger < 30 for step in steps) * TICK <= 900, who
        assert sum(step.hunger >= 90 for step in steps) * TICK <= 2 * 3600, who
        if who in needs and who != "robot":
            awake = Counter(s.activity for s in steps if not s.asleep)
            # The time a meal no longer takes is not all spent on one thing.
            assert max(awake.values()) <= 0.5 * awake.total(), (who, awake)


async def test_friends_at_the_table_still_eat_their_own_meals(monkeypatch):
    needs = {who: (70, 60, 70, 90) for who in ("anna", "ben")}
    timelines = await run_day(
        monkeypatch, start_hour=12, seed=13, needs=needs, friends=("anna", "ben")
    )
    for who in ("anna", "ben"):
        own = [meal for meal in _meals_of(timelines[who]) if len(meal) >= 7]
        assert 2 <= len(own) <= 4, (who, len(own))


def test_chore_options_across_rooms_keep_the_claim_and_check_devices():
    from custom_components.homelife.room_snapshot import _chore_options

    log = ChoreLog()
    _meals(log, 10, 100)
    owner = _sleeper("a", energy=90)
    counter = Furniture("c", "home", "kitchen_counter", 25, 30)
    other = Furniture("other", "away", "kitchen_counter", 20, 30)
    dishwasher = Furniture("d", "away", "dishwasher", 40, 30)
    washer = Furniture("w", "away", "washer", 60, 30)
    pot = Furniture("pot", "away", "plant", 80, 30)
    items = [counter, other, dishwasher, washer, pot]

    def options(slot, *, running=(), linked=(), taken=(), free=items):
        held, _, due = _chore_options(
            items,
            free,
            owner,
            log,
            slot,
            DAY_ONE,
            running=running,
            real_pots=linked,
            taken=taken,
            washed=False,
        )
        return held, [item.id for item in due]

    assert options(101) == (None, ["c", "d", "w", "pot"])
    assert options(101, free=[counter, other]) == (None, ["c"])
    assert options(101, taken={"dishes"}, linked={"pot"}) == (None, ["w"])
    _commit(log, 101, _view("a", "laundry", "w"))
    for slot in (101, 102):
        assert options(slot)[0] == ("laundry", washer)
        assert options(slot, running={"w"})[0] is None
        assert options(slot, free=[pot])[0] is None
    _commit(log, 102, _view("a", "laundry", "w"))
    assert options(103) == (None, ["c", "d", "pot"])
    _commit(log, 103, _view("a", "water_plant", "pot"))
    assert options(104, linked={"pot"})[0] is None
