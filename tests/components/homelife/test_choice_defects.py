"""Three faults of how a resident's time was taken up (CHOICE-01)."""

from itertools import pairwise

import pytest

from custom_components.homelife import feelings
from custom_components.homelife.apartment import Furniture, ResidentMember

from . import day_sim
from .test_coping import NOON, RUNNER, _lit, _person, _readings, _runtime
from .test_humidity_light import _humidity
from .test_pet_bed import TICK, _at, _evaluate, _home

ROOMS = ("home", "kitchen")
# Midday in the tests' time zone: only by day is a flight cut short.
DAY = NOON + 8 * 3600


# -- A flight from damp or dry air ends when the discomfort does -----------------------


def _dry_home(hass, monkeypatch, humidity=12.0, furniture=()):
    runtime = _runtime(
        hass, rooms=ROOMS, furniture=list(furniture), residents=[_person("a", RUNNER)]
    )
    runtime.apartment.residents["a"].needs_updated_at = DAY
    _lit(monkeypatch, runtime, ROOMS)
    _readings(monkeypatch, runtime, {"home": 21.0, "kitchen": 21.0})
    values = {"home": humidity, "kitchen": 50.0}
    _humidity(monkeypatch, runtime, values)
    return runtime, values


def _tick(runtime, now):
    [view] = runtime._resident_members_snapshot(now, set(ROOMS))
    return view


def _until_relieved(runtime, now):
    """Tick in the refuge until the discomfort has faded."""
    member = runtime.apartment.residents["a"]
    while member.discomfort.get("dry", {}).get("active"):
        now += TICK
        assert now < DAY + 1800
        _tick(runtime, now)
    return now


def test_a_flight_from_dry_air_ends_when_the_discomfort_does(hass, monkeypatch):
    runtime, _ = _dry_home(hass, monkeypatch)
    member = runtime.apartment.residents["a"]
    assert _tick(runtime, DAY)["current_room_id"] == "kitchen"
    assert member.refuge
    now = _until_relieved(runtime, DAY)
    # The room that was left is as dry as before: nobody waits there for three hours.
    _tick(runtime, now + TICK)
    assert member.refuge is None


def test_the_same_air_is_not_fled_again_for_three_hours(hass, monkeypatch):
    runtime, _ = _dry_home(hass, monkeypatch)
    member = runtime.apartment.residents["a"]
    _tick(runtime, DAY)
    now = _until_relieved(runtime, DAY) + TICK
    _tick(runtime, now)
    ended = now
    felt = 0
    while now < ended + feelings.REFUGE_HOLD - TICK:
        now += TICK
        view = _tick(runtime, now)
        felt += view["comfort"] == "dry"
        assert member.refuge is None
    assert felt, "the air is still felt, and coped with where they are"
    # Once the rest is over they may get away again.
    fled = False
    while now < ended + 2 * feelings.REFUGE_HOLD and not fled:
        now += TICK
        _tick(runtime, now)
        fled = bool(member.refuge)
    assert fled


def test_every_look_at_the_tick_relief_comes_shows_the_same_scene(hass, monkeypatch):
    """The end waits for the next tick: a second plan or a read sees no other room."""
    runtime, _ = _dry_home(hass, monkeypatch)
    member = runtime.apartment.residents["a"]
    _tick(runtime, DAY)
    now = DAY
    while member.refuge:
        now += TICK
        assert now < DAY + 1800
        planned = _tick(runtime, now)
        state = (dict(member.refuge or {}), member.refuge_rest)
        [read] = runtime._evaluate_residents(now, set(ROOMS), update_plan=False)
        assert (dict(member.refuge or {}), member.refuge_rest) == state
        again = _tick(runtime, now + 5)
        for view in (read, again):
            for key in ("current_room_id", "activity", "furniture_id"):
                assert view[key] == planned[key], (key, now)


@pytest.mark.parametrize("hour", [13, 22])
@pytest.mark.parametrize("humidity", [12.0, 20.0])
def test_a_pet_stays_in_its_bed_when_the_flight_ends(hass, monkeypatch, hour, humidity):
    runtime = _home(
        hass,
        [_sleeper_to_be("cat", 40)],
        {"home": ("sofa",), "kitchen": ("pet_bed",)},
        _at(hour),
    )
    _lit(monkeypatch, runtime, ROOMS)
    _readings(monkeypatch, runtime, {"home": 21.0, "kitchen": 21.0})
    _humidity(monkeypatch, runtime, {"home": humidity, "kitchen": 50.0})
    member = runtime.apartment.residents["a"]
    member.traits = dict(RUNNER)
    member.discomfort["dry"] = {
        "level": 30.0,
        "active": True,
        "since": _at(hour),
        "at": _at(hour),
        "coping": "move_moister",
        "coping_at": _at(hour),
        "refuge": "kitchen",
    }
    member.refuge = {
        "room_id": "kitchen",
        "origin": "home",
        "axis": "dry",
        "at": _at(hour),
    }
    seen, held = [], []
    for step in range(30):
        member.energy = 40
        view = _tick(runtime, _at(hour) + step * TICK)
        seen.append((view["current_room_id"], view["furniture_kind"]))
        held.append(bool(member.refuge))
    lay = seen.index(("kitchen", "pet_bed"))
    # Down while still away, and there afterwards: a sleeper is not sent back early.
    assert held[lay]
    assert set(seen[lay:]) == {("kitchen", "pet_bed")}, seen


def test_a_sleeper_is_not_sent_back_early(hass, monkeypatch):
    bed = Furniture("bed", "kitchen", "bed", 50, 50)
    runtime, _ = _dry_home(hass, monkeypatch, furniture=[bed])
    member = runtime.apartment.residents["a"]
    member.energy = 10
    assert _tick(runtime, DAY)["furniture_id"] == "bed"
    now = DAY
    while now < DAY + 1800:
        now += TICK
        view = _tick(runtime, now)
        assert (view["furniture_id"], view["current_room_id"]) == ("bed", "kitchen")
        assert member.refuge
    assert not member.discomfort.get("dry", {}).get("active")


def _watched(hass, monkeypatch, rooms, humidity, member, start):
    """A home run tick by tick; each tick gives the plan and a read of the same tick."""
    runtime = _home(hass, [member], rooms, start)
    _lit(monkeypatch, runtime, tuple(rooms))
    _readings(monkeypatch, runtime, dict.fromkeys(rooms, 22.0))
    _humidity(monkeypatch, runtime, humidity)
    plans = []
    evaluate = runtime._evaluate_residents

    def recording(now, lit, *, update_plan, **kwargs):
        views = evaluate(now, lit, update_plan=update_plan, **kwargs)
        if update_plan:
            plans.append(dict(views[0]))
        return views

    monkeypatch.setattr(runtime, "_evaluate_residents", recording)

    def tick(now):
        plans.clear()
        runtime._advance_world(now)
        [read] = runtime._evaluate_residents(now, set(rooms), update_plan=False)
        return plans[-1], read

    return tick


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
@pytest.mark.parametrize("humidity", [22.0, 26.0])
@pytest.mark.parametrize("wait", [0, 3 * 3600], ids=["", "just_back_from_a_flight"])
def test_a_bed_in_a_dry_room_still_gives_a_night(
    hass, monkeypatch, kind, humidity, wait
):
    start = _at(22)
    member = ResidentMember("a", "a", kind, "home", energy=60, hunger=95, fun=80)
    member.refuge_rest = start + wait if wait else 0.0
    tick = _watched(
        hass,
        monkeypatch,
        {"home": ("chair",), "kitchen": ("bed",)},
        {"home": 45.0, "kitchen": humidity},
        member,
        start,
    )
    asleep = []
    for n in range(8 * 3600 // TICK):
        _, read = tick(start + n * TICK)
        if n * TICK >= 3600:
            asleep.append(read["activity"] in ("sleep", "nap"))
    assert sum(asleep) >= 0.85 * len(asleep)


@pytest.mark.parametrize(
    ("kind", "rooms", "energy", "personality"),
    [
        ("cat", ("chair", "bed"), 30, "playful"),
        ("cat", ("chair", "bed"), 45, "calm"),
        ("mori", ("sofa", "pet_bed"), 55, "calm"),
    ],
)
def test_who_has_just_lain_down_is_not_sent_back(
    hass, monkeypatch, kind, rooms, energy, personality
):
    start = _at(9)
    member = ResidentMember(
        "a",
        "a",
        kind,
        "home",
        personality=personality,
        energy=energy,
        hunger=95,
        fun=80,
    )
    tick = _watched(
        hass,
        monkeypatch,
        {"home": (rooms[0],), "kitchen": (rooms[1],)},
        {"home": 20.0, "kitchen": 50.0},
        member,
        start,
    )
    before = None
    for n in range(20):
        planned, _ = tick(start + n * TICK)
        asleep = planned["activity"] in ("sleep", "nap")
        # A nap taken up in the room fled to is not cut off after one tick.
        if before:
            assert asleep, n
            assert planned["furniture_id"] == before, n
            break
        before = planned["furniture_id"] if asleep and member.refuge else None
    assert before


def test_the_plan_and_a_read_agree_when_a_flight_ends(hass, monkeypatch):
    """Also when what was taken up in the room fled to must be let go."""
    start = _at(10)
    member = ResidentMember(
        "a", "a", "person_casual", "home", personality="calm", energy=85, hunger=95
    )
    tick = _watched(
        hass,
        monkeypatch,
        {"home": ("sofa",), "kitchen": ("computer",), "third": ("plant",)},
        {"home": 45.0, "kitchen": 50.0, "third": 16.0},
        member,
        start,
    )
    ended = 0
    for n in range(250):
        was = bool(member.refuge)
        planned, read = tick(start + n * TICK)
        if was and not member.refuge:
            ended += 1
            for key in ("current_room_id", "activity", "furniture_id"):
                assert read[key] == planned[key], (key, n)
    assert ended


@pytest.mark.parametrize("axis", ["cold", "hot"])
def test_a_flight_from_heat_or_cold_is_still_held(axis):
    """Going back would hurt again at once."""
    member = ResidentMember("a", "a", "person_casual", "home", personality="calm")
    member.refuge = {"room_id": "b", "origin": "home", "axis": axis, "at": 0.0}
    assert feelings.sticky_refuge(member, {}, [], 10.0) == "b"


def test_the_rest_is_saved_and_a_broken_value_is_dropped():
    from custom_components.homelife.apartment import Apartment

    member = ResidentMember("a", "a", "person_casual", "home", refuge_rest=5000.0)
    assert member.refuge_rest == 5000.0
    for broken in ("x", float("nan"), -1.0, None):
        assert (
            ResidentMember(
                "a", "a", "person_casual", "home", refuge_rest=broken
            ).refuge_rest
            == 0.0
        )
    home = Apartment(spaces={}, doors=[], furniture={}, residents={"a": member})
    saved = home.dump()["residents"][0]
    assert Apartment._restore_resident(saved, {}).refuge_rest == 5000.0


# -- A dark room puts nobody who is rested to bed by day -------------------------------


def _dark_home(hass, resident, hour):
    """The needs are as given at the hour looked at: none have run down since."""
    return _home(hass, [resident], {"home": ("bed",)}, _at(hour))


def _sleeper_to_be(kind, energy):
    return ResidentMember(
        "a", "a", kind, "home", personality="calm", energy=energy, hunger=95, fun=90
    )


@pytest.mark.parametrize(
    ("kind", "hour", "energy", "sleeps"),
    [
        ("cat", 14, 80, False),
        ("cat", 14, 76, False),
        ("cat", 14, 60, True),
        ("robot", 14, 80, False),
        ("mori", 14, 80, False),
        ("mori", 14, 60, True),
        ("cat", 23, 80, True),
        ("mori", 6, 80, True),
        ("person_casual", 14, 80, False),
        ("person_casual", 23, 80, True),
    ],
)
def test_who_goes_to_bed_in_a_dark_room(hass, kind, hour, energy, sleeps):
    runtime = _dark_home(hass, _sleeper_to_be(kind, energy), hour)
    view = _evaluate(runtime, _at(hour), lit=(), update_plan=True)["a"]
    assert (view["activity"] in ("sleep", "nap", "charge")) is sleeps, view


@pytest.mark.parametrize("kind", ["cat", "robot", "mori"])
def test_a_sleep_begun_in_the_dark_is_slept_out(hass, kind):
    """Not one tick at a time: once down they stay until rested, as before."""
    runtime = _dark_home(hass, _sleeper_to_be(kind, 60), 14)
    member = runtime.apartment.residents["a"]
    now = _at(14)
    # Energy as it comes back: over 65 they sleep on, at 90 the dark no longer holds them.
    for energy, sleeps in ((60, True), (66, True), (80, True), (89, True), (90, False)):
        member.energy = energy
        view = _evaluate(runtime, now, lit=(), update_plan=True)["a"]
        assert (view["activity"] in ("sleep", "nap", "charge")) is sleeps, energy
        now += TICK


async def test_moris_night_is_not_napped_away_by_day(monkeypatch):
    """The one bed stands in a room whose lamps are never on. Napping a tick at a time
    all day left Mori too rested to sleep at night (a quarter of it, before)."""
    who = ("anna", "mori")
    monkeypatch.setattr(day_sim, "ROOMS", (day_sim.ROOMS[0], day_sim.ROOMS[2]))
    monkeypatch.setattr(
        day_sim, "FURNITURE", (("plain_bed", "bed", "bed_plain", 18, 19),)
    )
    monkeypatch.setattr(
        day_sim, "RESIDENTS", {key: day_sim.RESIDENTS[key] for key in who}
    )
    run = await day_sim.run_day(
        monkeypatch,
        days=2,
        start="2026-12-14",
        lit=lambda hour: {"home"} if 18 <= hour < 23 else set(),
        friends=who,
    )
    line = run["mori"]
    night = [step.asleep for step in line if step.hour >= 23 or step.hour < 6]
    assert sum(night) >= 0.85 * len(night)
    assert not [
        now
        for before, now in pairwise(line)
        if now.asleep
        and not before.asleep
        and 9 <= now.hour < 18
        and before.energy >= 85
    ]


# -- The washing is done in a room that is only visited --------------------------------


def _laundry_runs(runtime, start, ticks):
    runs, last = [], None
    for step in range(ticks):
        now = start + step * TICK
        view = _evaluate(runtime, now, update_plan=True)["a"]
        read = _evaluate(runtime, now)["a"]["activity"]
        assert (read == "laundry") == (view["activity"] == "laundry")
        if view["activity"] == "laundry" and last != "laundry":
            runs.append([])
        if view["activity"] == "laundry":
            runs[-1].append(view["current_room_id"])
        last = view["activity"]
    return runs


def test_the_washing_is_done_in_a_room_only_visited(hass):
    resident = ResidentMember(
        "a",
        "a",
        "person_casual",
        "home",
        personality="calm",
        energy=95,
        hunger=95,
        fun=95,
    )
    runtime = _home(hass, [resident], {"home": ("sofa",), "utility": ("washer",)})
    runs = _laundry_runs(runtime, _at(9), 8 * 3600 // TICK)
    assert 1 <= len(runs) <= 2, runs
    # Begun on the one-tick visit and finished on the next.
    assert all(run == ["utility", "utility"] for run in runs), runs


def test_the_washing_is_done_whichever_room_of_the_round_it_is(hass):
    """With a seat beside it and four rooms to go round, the washer's room is only
    visited on turns that an ordinary chore never takes."""
    resident = ResidentMember(
        "a",
        "a",
        "person_casual",
        "home",
        personality="calm",
        energy=95,
        hunger=95,
        fun=95,
    )
    rooms = {
        "home": ("sofa",),
        "utility": ("washer", "armchair"),
        "third": ("sofa",),
        "fourth": ("sofa",),
    }
    runtime = _home(hass, [resident], rooms)
    runs = _laundry_runs(runtime, _at(9), 8 * 3600 // TICK)
    assert 1 <= len(runs) <= 2, runs
