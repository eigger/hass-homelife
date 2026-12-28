"""CHOICE-02-C and D: the selector carrying real days (docs/RESIDENT-CHOICE-DESIGN.md)."""

import json
import math
from dataclasses import replace

import pytest

from custom_components.homelife import choice
from custom_components.homelife.diagnostic_world import _shelter, observe, query
from custom_components.homelife.paper import paper_sites
from custom_components.homelife.planner.rules import leisure
from custom_components.homelife.planner.seats import _Seats
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.world_events import Scene

from .choice_engine import _place
from .helpers import preview
from .test_coping import RUNNER
from .test_pet_bed import TICK, _at, _home, _person

ASLEEP = ("sleep", "nap", "charge")
KINDS = ["person_casual", "cat", "mori", "robot"]
HOUSE = {
    "home": ("sofa", "rug", "chair"),
    "study": ("desk", "computer", "bookcase"),
    "bed": ("bed",),
}


def _live(runtime, lit, start, ticks, *, before=None):
    """What everybody did on each tick; a later look at a tick shows the same."""
    days = []
    runtime._lit_rooms = lambda: set(lit)
    for n in range(ticks):
        now = start + n * TICK
        if before:
            before(n, now)
        planned = {v["id"]: v for v in runtime._advance_world(now)}
        read = runtime._read_plan(now + 20)
        assert {w: _place(v) for w, v in planned.items()} == {
            v["id"]: _place(v) for v in read
        }, n
        days.append(planned)
    return days


@pytest.mark.parametrize("kind", KINDS)
def test_leisure_is_kept_up_and_no_rotation_is_left(hass, kind):
    member = _person("a", kind, energy=90)
    runtime = _home(hass, [member], HOUSE, _at(10))
    line = [d["a"] for d in _live(runtime, HOUSE, _at(10), 200)]
    changes = sum(
        a["activity"] != b["activity"] for a, b in zip(line, line[1:], strict=False)
    )
    # Three hours: not a new thing every tick or two.
    assert changes / (200 * TICK / 3600) <= 15
    assert len({v["activity"] for v in line}) >= 3


def _reading(hass, left):
    """Somebody reading at the desk with ``left`` seconds to go at noon."""
    now = _at(12)
    member = _person("a", energy=90)
    runtime = _home(hass, [member], HOUSE, now - TICK)
    runtime._lit_rooms = lambda: set(HOUSE)
    runtime._choices["a"] = choice.Choice(
        "read", "study", "study_desk0", "desk", now - 600, now + left, now - TICK, 0
    )
    return runtime, member, now


@pytest.mark.parametrize(("left", "resumed"), [(1200, True), (420, False)])
def test_reading_is_taken_up_again_after_a_meal(hass, left, resumed):
    """With five minutes of it left; else something new is chosen."""
    runtime, member, now = _reading(hass, left)
    assert runtime._advance_world(now)[0]["activity"] in ("read", "create")
    member.hunger = 5
    for n in (1, 2, 3):
        [view] = runtime._advance_world(now + n * TICK)
        assert view["activity"] not in ("read", "create")
        member.hunger = 5 if n < 3 else 95
    member.planned_activity = "snack"
    for n in range(4, 9):
        member.hunger = 95
        runtime._advance_world(now + n * TICK)
        if "a" in runtime._choices and runtime._choices["a"].decided >= now + 4 * TICK:
            break
    held = runtime._choices["a"]
    assert (held.started == now - 600) is resumed


def test_the_bored_with_nothing_to_play_with_play_on_the_spot(hass):
    member = _person("a", energy=90)
    member.fun, member.personality = 30, "playful"
    runtime = _home(hass, [member], {"home": ("fridge",)}, _at(12))
    line = [d["a"] for d in _live(runtime, ("home",), _at(12), 20)]
    assert {v["activity"] for v in line} == {"play"}


def _temperature(monkeypatch, runtime, values):
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda now: {
            room: Reading(value(now) if callable(value) else value, "real", 0.0, True)
            for room, value in values.items()
        },
    )


@pytest.mark.parametrize("kind", ["person_casual", "mori", "robot"])
@pytest.mark.parametrize("value", [12.0, 33.0])
def test_a_night_in_a_bad_home_is_slept_through(hass, monkeypatch, kind, value):
    """They cope with it, lie down, and are not got up again every quarter hour."""
    member = _person("a", kind, energy=40)
    runtime = _home(hass, [member], {"home": ("bed", "sofa")}, _at(23))
    _temperature(monkeypatch, runtime, {"home": value})
    line = [d["a"]["activity"] in ASLEEP for d in _live(runtime, (), _at(23), 380)]
    assert sum(line) >= 0.9 * len(line)
    assert sum(a and not b for a, b in zip(line, line[1:], strict=False)) <= 2


@pytest.mark.parametrize("kind", ["person_casual", "mori", "robot"])
def test_the_rested_do_not_doze_on_and_off_in_the_dark(hass, kind):
    member = _person("a", kind, energy=89)
    runtime = _home(hass, [member], {"home": ("bed", "sofa")}, _at(23))
    line = [d["a"]["activity"] in ASLEEP for d in _live(runtime, (), _at(23), 380)]
    assert sum(a != b for a, b in zip(line, line[1:], strict=False)) <= 1
    assert sum(line) >= 0.95 * len(line)


def test_a_nap_is_slept_until_rested(hass):
    member = _person("a", energy=52)
    runtime = _home(hass, [member], HOUSE, _at(14))
    line = [d["a"] for d in _live(runtime, HOUSE, _at(14), 260)]
    naps = [n for n, v in enumerate(line) if v["activity"] in ASLEEP]
    assert naps
    first = naps[0]
    end = next(n for n in range(first, 260) if line[n]["activity"] not in ASLEEP)
    assert end - first >= 5
    assert (
        member.energy > 0
        and line[end]["current_room_id"] == (line[end - 1]["current_room_id"])
    )


@pytest.mark.parametrize("kind", ["person_casual", "cat", "mori"])
def test_who_fled_stays_out_of_the_room_they_left(hass, monkeypatch, kind):
    """Not even for the better things that are there."""
    member = _person("a", kind, energy=90)
    member.traits = dict(RUNNER)
    rooms = {"home": ("sofa", "rug", "chair"), "study": ("chair",)}
    runtime = _home(hass, [member], rooms, _at(12))
    _temperature(
        monkeypatch,
        runtime,
        {
            "home": lambda now: 11.0 if runtime.cold else 21.0,
            "study": 21.0,
        },
    )
    runtime._lit_rooms = lambda: set(rooms)
    runtime.cold = False
    fled = 0
    for n in range(200):
        now = _at(12) + n * TICK
        before = dict(member.refuge or {})
        if not runtime.cold and member.planned_activity:
            runtime.cold = runtime._choices["a"].room_id == "home"
        [view] = runtime._advance_world(now)
        if before and member.refuge and before["origin"] == "home":
            fled += 1
            assert view["current_room_id"] != "home", n
            told = _shelter(runtime, member)
            assert (told["room_left"], told["cause"]) == ("home", "cold")
            assert told["since"]
    assert fled


def test_nobody_shelters_in_a_good_home(hass):
    member = _person("a")
    runtime = _home(hass, [member], HOUSE, _at(12))
    runtime._advance_world(_at(12))
    assert _shelter(runtime, member) is None
    runtime._air_holds["a"] = {
        "room_id": "study",
        "origin": "home",
        "causes": ["co2"],
        "at": _at(12),
    }
    assert _shelter(runtime, member)["cause"] == "stuffy"


def test_a_reader_takes_the_book_to_the_light(hass):
    runtime, member, now = _reading(hass, 1500)
    runtime.apartment.furniture = {
        key: item
        for key, item in runtime.apartment.furniture.items()
        if item.kind != "bed"
    }
    runtime._advance_world(now)
    taken = runtime._choices["a"]
    view = {
        "id": "a",
        "activity": "read",
        "current_room_id": "home",
        "furniture_id": "home_chair2",
        "furniture_kind": "chair",
        "coping": {"axis": "dark", "kind": "move_lit"},
    }
    runtime._keep_choices({"a": choice.Pick(taken)}, [view], now + TICK, ({}, {}))
    held = runtime._choices["a"]
    assert (held.activity, held.room_id, held.furniture_id, held.ends) == (
        "read",
        "home",
        "home_chair2",
        taken.ends,
    )


def test_the_place_somebody_sleeps_at_is_kept_for_them():
    bed = choice.Spot("bed", "bed", "home")
    seats = _Seats()
    seats.hold("bed", "b")
    assert seats.full(bed, "a") and not seats.full(bed, "b")
    # Two who lay down at one place: only the first keeps it.
    seats.hold("bed", "c")
    assert not seats.full(bed, "b")
    seats.done("b")
    assert not seats.full(bed, "a")


def test_everybody_has_favourites_of_their_own():
    low, high = choice.LEANING
    for who in ("anna", "ben", "mori", "x"):
        found = sorted(choice._leaning(who, name) for name in choice.PASTIMES)
        assert found[0] == pytest.approx(low) and found[-1] == pytest.approx(high)
        steps = [b - a for a, b in zip(found, found[1:], strict=False)]
        assert max(steps) == pytest.approx(min(steps))
        assert choice._leaning(who, "window") == 1
    orders = {
        tuple(sorted(choice.PASTIMES, key=lambda a: choice._leaning(f"r{n}", a)))
        for n in range(12)
    }
    assert len(orders) > 4


def test_two_things_to_do_are_each_kept_up_their_longest():
    home = choice.Home(
        rooms=frozenset({"home"}),
        spots=(
            choice.Spot("sofa", "sofa", "home"),
            choice.Spot("rug", "rug", "home"),
        ),
    )
    who = choice.Chooser("a", "person_casual", "home")
    now = 1_800_000_000 // TICK * TICK
    done = {"sweep": now}
    for n in range(20):
        at = now + n * 660
        taken = choice.choose(who, home, None, done, at).choice
        at = at // TICK * TICK
        assert taken.ends - taken.started == pytest.approx(
            60 * choice.MINUTES[taken.activity][1]
        )


@pytest.mark.parametrize(
    ("energy", "refused"), [(59, "expected"), (45, "expected"), (44, None)]
)
def test_nobody_lies_down_just_before_a_hobby(energy, refused):
    home = choice.Home(
        rooms=frozenset({"home"}), spots=(choice.Spot("bed", "bed", "home"),)
    )
    who = choice.Chooser("a", "person_casual", "home", energy=energy, expected=True)
    nap = choice.Candidate("nap", "home", "bed", "bed")
    assert choice.blocked(nap, who, home) == refused
    # One under way goes on.
    held = choice.Choice("nap", "home", "bed", "bed", 0, math.inf, 0, 0)
    assert choice.blocked(held, who, home) is None


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("energy", [20, 50])
def test_a_room_taken_away_during_the_tick(hass, kind, energy):
    """Asleep there or just up: they are at once in a room there is."""
    for removed_at in range(1, 60, 4):
        member = _person("a", kind, energy=energy)
        rooms = {"home": ("sofa",), "b": ("bed", "charging_station", "pet_bed")}
        runtime = _home(hass, [member], rooms, _at(14))
        runtime._lit_rooms = lambda: {"home", "b"}
        for n in range(removed_at):
            now = _at(14) + n * TICK
            runtime._advance_world(now)
        runtime.apartment.furniture = {
            key: item
            for key, item in runtime.apartment.furniture.items()
            if item.room_id != "b"
        }
        del runtime.apartment.spaces["b"]
        [read] = preview(runtime, now + 5, {"home"})
        [view] = runtime._advance_world(now + 10)
        assert read["current_room_id"] == view["current_room_id"] == "home"


def _napping(hass, monkeypatch, kind="person_casual", bed="bed", **temps):
    """Somebody a few ticks into a nap of their own choosing in the only room."""
    monkeypatch.setitem(choice.BASE, "nap", 50.0)
    member = _person("a", kind, energy=50)
    runtime = _home(hass, [member], {"home": (bed,)}, _at(13))
    runtime._lit_rooms = lambda: {"home"}
    if temps:
        _temperature(monkeypatch, runtime, temps)
    for n in range(60):
        now = _at(13) + n * TICK
        [view] = runtime._advance_world(now)
        if runtime._choices.get("a") and view["activity"] == "nap" and n > 3:
            break
    else:
        raise AssertionError("no nap")
    return runtime, member, now


@pytest.mark.parametrize("bed", ["bed", "sofa"])
def test_an_alert_in_the_room_ends_a_chosen_nap(hass, monkeypatch, bed):
    runtime, member, now = _napping(hass, monkeypatch, bed=bed)
    runtime.notice_state["hazards"]["binary_sensor.smoke"] = {
        "room_id": "home",
        "hazard": "smoke",
    }
    for n in range(1, 30):
        member.energy = 57
        [view] = runtime._advance_world(now + n * TICK)
        assert view["activity"] not in ASLEEP, n


@pytest.mark.parametrize("value", [12.0, 33.0])
def test_a_nap_after_coping_is_not_cut_short(hass, monkeypatch, value):
    runtime, member, now = _napping(hass, monkeypatch, home=value)
    for n in range(1, 90):
        [view] = runtime._advance_world(now + n * TICK)
        if view["activity"] not in ASLEEP:
            break
    assert member.energy >= choice.NAP_UNTIL - 1


@pytest.mark.parametrize(("value", "worse"), [(12.0, 2.0), (33.0, 39.0)])
def test_a_sleeper_minds_a_room_that_gets_much_worse(hass, monkeypatch, value, worse):
    """They had coped and lain down; now they get away to where it is good."""
    member = _person("a", energy=40)
    rooms = {"home": ("bed",), "b": ("bed", "sofa")}
    runtime = _home(hass, [member], rooms, _at(23))
    turn = _at(23) + 60 * TICK
    _temperature(
        monkeypatch,
        runtime,
        {
            "home": lambda now: value if now < turn else worse,
            "b": lambda now: value if now < turn else 21.0,
        },
    )
    line = [d["a"] for d in _live(runtime, (), _at(23), 260)]
    last = line[160:]
    assert {v["current_room_id"] for v in last} == {"b"}
    assert sum(v["activity"] in ASLEEP for v in last) >= 90


@pytest.mark.parametrize("kind", ["person_casual", "cat"])
def test_life_stays_varied_after_the_clock_goes_back(hass, kind):
    member = _person("a", kind, energy=90)
    runtime = _home(hass, [member], HOUSE, _at(15))
    _live(runtime, HOUSE, _at(15), 200)
    line = [d["a"]["activity"] for d in _live(runtime, HOUSE, _at(9), 300)]
    assert len(set(line)) >= 3
    assert max(line.count(a) for a in set(line)) < 0.7 * len(line)


def test_a_read_keeps_nothing_and_the_gone_are_forgotten(hass):
    runtime = _home(hass, [_person("a"), _person("b")], HOUSE, _at(12))
    runtime._lit_rooms = lambda: set(HOUSE)
    kept = ("_choices", "_done", "_starts", "_lain")
    preview(runtime, _at(12), set(HOUSE))
    assert not any(getattr(runtime, name) for name in kept)
    runtime._advance_world(_at(12))
    assert set(runtime._starts) == {"a", "b"}
    del runtime.apartment.residents["b"]
    runtime._advance_world(_at(12) + TICK)
    assert all("b" not in getattr(runtime, name) for name in kept)


def test_when_a_linked_resident_took_shelter_is_not_told(hass):
    member = _person("a")
    runtime = _home(hass, [member], HOUSE, _at(12))
    member.refuge = {"axis": "cold", "origin": "home", "at": _at(12)}
    assert _shelter(runtime, member)["since"]
    runtime.family_links["a"] = "person.anna"
    told = _shelter(runtime, member)
    assert (told["room_left"], told["since"]) == ("home", None)
    member.refuge = None
    runtime._air_holds["a"] = {"origin": "home", "at": _at(12)}
    assert _shelter(runtime, member)["since"] is None


@pytest.mark.parametrize("kind", ["cat", "dog"])
@pytest.mark.parametrize("things", [(), ("chair",)])
def test_an_alert_ends_a_nap_on_the_floor(hass, kind, things):
    member = _person("a", kind, energy=57)
    runtime = _home(hass, [member], {"home": things}, _at(13))
    runtime._lit_rooms = lambda: {"home"}
    alarm = {"room_id": "home", "hazard": "smoke"}
    napped = 0
    for n in range(120):
        member.energy = 57
        [view] = runtime._advance_world(_at(13) + n * TICK)
        if runtime.notice_state["hazards"]:
            assert view["activity"] not in ASLEEP, n
        elif view["activity"] in ASLEEP:
            napped += 1
            if napped == 3:
                runtime.notice_state["hazards"]["binary_sensor.smoke"] = alarm
    assert napped == 3


def test_a_chosen_nap_is_over_at_an_alert(hass, monkeypatch):
    runtime, member, now = _napping(hass, monkeypatch)
    runtime.notice_state["hazards"]["binary_sensor.smoke"] = {"room_id": "home"}
    tick = int(now // TICK) + 1
    assert not runtime._choice_start(member, tick, None, True, frozenset).napping
    runtime.notice_state["hazards"].clear()
    runtime._starts.clear()  # a plan keeps what a tick began with
    assert runtime._choice_start(member, tick, None, True, frozenset).napping


def test_since_when_somebody_lies_is_never_ahead_of_the_clock(hass):
    runtime = _home(hass, [_person("a")], HOUSE, _at(12))
    view = {"id": "a", "activity": "sleep", "current_room_id": "bed"}
    for at in (_at(12), _at(13), _at(6)):
        runtime._keep_choices({}, [view], at, ({}, {}))
    assert runtime._lain["a"][0] <= _at(6)


@pytest.mark.parametrize(("value", "humidity"), [(12.0, 20.0), (33.0, 85.0)])
def test_a_night_both_hot_or_cold_and_dry_or_damp(hass, monkeypatch, value, humidity):
    """The temperature is coped with; the humidity waits, and wakes nobody."""
    runtime = _home(hass, [_person("a", energy=40)], {"home": ("bed", "sofa")}, _at(23))
    _temperature(monkeypatch, runtime, {"home": value})
    monkeypatch.setattr(
        runtime,
        "_room_humidity_readings",
        lambda now: {"home": Reading(humidity, "real", 0.0, True)},
    )
    line = [d["a"]["activity"] in ASLEEP for d in _live(runtime, (), _at(23), 380)]
    assert sum(a and not b for a, b in zip(line, line[1:], strict=False)) <= 2


@pytest.mark.parametrize(
    ("doing", "seconds", "linked", "drawn"),
    [
        ("read", 9000, False, True),
        ("sleep", 9000, False, False),
        # Not a friend yet.
        ("read", 60, False, False),
        # A dated choice would say that somebody real was at home.
        ("read", 9000, True, False),
    ],
)
def test_who_draws_whom(hass, doing, seconds, linked, drawn):
    now = _at(14)
    a, b = _person("a", energy=90), _person("b", energy=90)
    a.affinity["b"] = b.affinity["a"] = seconds
    runtime = _home(hass, [a, b], HOUSE, now - TICK)
    runtime._lit_rooms = lambda: set(HOUSE)
    runtime._advance_world(now - TICK)
    if linked:
        runtime.family_links["b"] = "person.ben"
    turns = runtime._activity_turns
    turns["b"] = replace(turns["b"], key=(doing, "study", *turns["b"].key[2:]))
    habits = dict(a.habits)
    runtime._advance_world(now)
    start = runtime._starts["a"]
    assert start.company == ({"study"} if drawn else set())
    # As the tick began, whatever is counted during it.
    a.habits["read"] = habits.get("read", 0) + 50
    assert start.habits.get("read", 0) == habits.get("read", 0)


def test_no_pet_lies_down_on_a_rug_played_on(hass):
    """The player has no seat there, so it looked free to whoever came after them."""
    member, cat = _person("a", energy=90), _person("b", "cat", energy=50)
    now = _at(12)
    runtime = _home(hass, [member, cat], {"home": ("rug",)}, now - TICK)
    runtime._lit_rooms = lambda: {"home"}
    seen = 0
    for n in range(400):
        member.energy, cat.energy = 90, 50
        member.hunger = cat.hunger = 90
        views = {v["id"]: v for v in runtime._advance_world(now + n * TICK)}
        played = views["a"]["activity"] == "play" and views["a"]["furniture_id"]
        seen += bool(played)
        assert not (
            played
            and views["b"]["activity"] in ASLEEP
            and views["b"]["furniture_id"] == played
        ), n
    assert seen


def test_nobody_draws_right_after_their_link_ends(hass):
    """What they did while it held is known to nobody any more."""
    now = _at(14)
    a, b = _person("a", energy=90), _person("b", energy=90)
    a.affinity["b"] = b.affinity["a"] = 9000
    runtime = _home(hass, [a, b], HOUSE, now - TICK)
    runtime._lit_rooms = lambda: set(HOUSE)
    runtime._advance_world(now - TICK)
    turns = runtime._activity_turns
    turns["b"] = replace(turns["b"], key=("read", "study", *turns["b"].key[2:]))
    runtime._forget_dated("b")
    runtime._advance_world(now)
    assert runtime._starts["a"].company == set()


def test_all_of_a_resident_reaches_the_score(hass):
    """The traits, habits, friends and day of a real plan, not just of a test's."""
    now = _at(14)
    a, b = _person("a", energy=90), _person("b", energy=90)
    a.traits = dict.fromkeys(a.traits, 0.5) | {"sociability": 1.0, "activity": 0.2}
    a.habits = {"sit": 100, "read": 50}
    runtime = _home(hass, [a, b], HOUSE, now)
    start = replace(
        runtime._choice_start(a, int(now // TICK), None, False, frozenset),
        company=frozenset({"home"}),
    )
    home = choice.Home(
        rooms=frozenset(HOUSE),
        spots=(
            choice.Spot("sofa", "sofa", "home"),
            choice.Spot("rug", "rug", "home"),
            choice.Spot("desk", "desk", "study"),
        ),
        readable=frozenset(HOUSE),
    )
    seen = {}
    for day in range(12):
        pick = leisure.pick(
            runtime._choices.get(a.id),
            a,
            replace(start, tick=start.tick + day * 86400 // TICK),
            home,
            now + day * 86400,
            own_bed=None,
            fun_only=False,
            expected=False,
            seed=0,
        )
        for one in pick.top:
            seen.setdefault(one.candidate.activity, []).append(one)
    who = choice.Chooser("a", a.kind, "home", traits=a.traits, habits=a.habits)
    for name, habit in (("sit", 1.2), ("read", 1.1), ("play", 1.0)):
        for one in seen[name]:
            assert one.taste == choice._taste(who, name)
            assert one.habit == pytest.approx(habit)
            assert one.company == (1.25 if one.candidate.room_id == "home" else 1)
    # The day moves on, and what they fancy with it.
    assert {one.interest for one in seen["sit"]} == {1.0, 1.3}


# --- what the diagnostics tell of leisure without furniture -------------------------


def _told(runtime, now):
    """The views of a tick, and what both tools say of each: the same ``idle_step``."""
    runtime._lit_rooms = lambda: {"home"}

    def saved():
        return json.dumps({**runtime._storage_data(), "saved_at": None}, default=str)

    decisions = {}
    plans = runtime._advance_world(now, event_tick=True, decisions=decisions)
    before = saved()
    sample = observe(runtime, now, plans, decisions)
    told = {}
    for view in plans:
        who = {"resident_id": view["id"]}
        seen = query(sample, "get_resident", who)
        record = query(sample, "explain_behavior", who)
        assert seen["idle_step"] == record["plan"]["idle_step"] == view["idle_step"]
        assert seen["activity"] == record["selected"] == record["plan"]["activity"]
        told[view["id"]] = seen, record
    assert saved() == before
    return {view["id"]: view for view in plans}, told


def _idling(runtime, who, activity, now):
    runtime._choices[who] = choice.Choice(
        activity, "home", None, None, now - 60, now + 600, now - TICK, 0
    )


@pytest.mark.parametrize(
    ("kind", "activity"),
    [
        ("person_casual", "stretch"),
        ("person_casual", "stroll"),
        ("person_casual", "muse"),
        ("person_casual", "floor_sit"),
        ("cat", "look_around"),
    ],
)
def test_what_a_rest_is_spent_on_is_told(hass, kind, activity):
    now = _at(12)
    member = _person("a", kind, energy=90)
    runtime = _home(hass, [member], {"home": ("fridge",)}, now - TICK)
    _idling(runtime, "a", activity, now)
    _, told = _told(runtime, now)
    seen, record = told["a"]
    assert (seen["activity"], seen["idle_step"]) == ("rest", activity)
    assert record["checks"][-1] == {"reason": "idle_step", "idle_step": activity}


def test_a_plain_rest_is_told_as_nothing_more(hass, monkeypatch):
    now = _at(12)
    runtime = _home(hass, [_person("a", energy=90)], {"home": ("fridge",)}, now - TICK)
    runtime._choices["a"] = choice.Choice(
        "rest", "home", None, None, now - 60, now + 600, now - TICK, 0
    )
    monkeypatch.setattr(
        leisure, "pick", lambda *args, **kwargs: choice.Pick(runtime._choices["a"])
    )
    _, told = _told(runtime, now)
    seen, record = told["a"]
    assert (seen["activity"], seen["idle_step"]) == ("rest", None)
    assert all(c["reason"] != "idle_step" for c in record["checks"])


@pytest.mark.parametrize("called", [False, True])
def test_an_event_takes_the_place_of_what_a_rest_is_spent_on(hass, called):
    now = _at(12)
    member = _person("a", "cat", energy=90)
    runtime = _home(hass, [member], {"home": ("desk",)}, now - TICK)
    home = runtime.apartment
    _idling(runtime, "a", "look_around", now)
    if called:
        note, _ = next(paper_sites(home, home.furniture["desk0"], None))
        scene = Scene("0" * 16, "paper", "home", "desk0", note, now - 60, now + 360, 1)
        scene.phase = "active"
        runtime.events.active.append(scene)
    _, told = _told(runtime, now)
    seen, record = told["a"]
    assert seen["activity"] == "rest"
    assert bool(seen["event_id"]) is bool(record["plan"]["event_id"]) is called
    assert seen["idle_step"] == (None if called else "look_around")


def test_a_game_with_a_pet_takes_its_place_too(hass):
    start = _at(12)
    members = [_person("a", energy=90), _person("b", "cat", energy=90)]
    runtime = _home(hass, members, {"home": ("cat_wand",)}, start - TICK)
    played = alone = 0
    for n in range(40):
        now = start + n * TICK
        _idling(runtime, "a", "floor_sit", now)
        _idling(runtime, "b", "stroll", now)
        views, told = _told(runtime, now)
        if views["a"].get("pet_step"):
            played += 1
            assert [told[who][0]["idle_step"] for who in "ab"] == [None, None]
        elif told["a"][0]["idle_step"]:
            alone += 1
    assert played and alone
