"""The daily rhythm: sleepers stay put, a nap is finished where it began."""

import json
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from custom_components.homelife.apartment import Furniture, ResidentMember
from custom_components.homelife.diagnostic_world import query
from custom_components.homelife.room_perception import Reading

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
    assert _spot(_plan(runtime, AFTERNOON + TICK)["a"]) == ("sleep", "away", "a_bed")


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
    if kind == "mori":
        # Mori dozes in any dark home with a bed; asleep again, it is the same sofa.
        assert view["furniture_id"] == "sofa"
    else:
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
