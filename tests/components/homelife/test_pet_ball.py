"""The toy ball: fetch with a person, or rolled alone."""

from datetime import datetime

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife import choice
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime

from .helpers import evaluate

TICK = 55
BALL = "pet_ball0"
PAIR = {"chase": "throw", "fetch": "wait"}


def _at(hour, minute=0):
    stamp = datetime(
        2026, 1, 5, hour, minute, tzinfo=dt_util.get_default_time_zone()
    ).timestamp()
    return stamp // TICK * TICK


def _home(hass, residents, rooms, start=None):
    start = _at(12) if start is None else start
    runtime = RoomRuntime(hass)
    for item in residents:
        item.needs_updated_at = start
        item.room_id = next(iter(rooms))
    spaces = {
        name: Space(name, "bedroom", index * 3, 0, 3, 3)
        for index, name in enumerate(rooms)
    }
    furniture = {}
    for name, kinds in rooms.items():
        for n, kind in enumerate(kinds):
            item_id = f"{name}_{kind}{n}" if len(rooms) > 1 else f"{kind}{n}"
            furniture[item_id] = Furniture(item_id, name, kind, 30 + 20 * n, 40)
    runtime.apartment = Apartment(
        spaces=spaces,
        doors=[],
        furniture=furniture,
        residents={item.id: item for item in residents},
    )
    return runtime


def _runtime(hass, residents, kinds=("pet_ball",), start=None):
    return _home(hass, residents, {"home": kinds}, start)


def _person(resident_id, kind="person_casual", energy=90, fun=30):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        personality="playful",
        energy=energy,
        hunger=95,
        fun=fun,
    )


def _pet(resident_id, kind="dog", energy=90, fun=30):
    return _person(resident_id, kind, energy, fun)


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item for item in evaluate(runtime, now, set(lit), plan=update_plan)
    }


KEYS = ("activity", "furniture_id", "ball_step", "ball_partner_id", "x", "y")


def _run(runtime, start, count, lit=("home",), replans=0, check=True):
    """Last view of every slot: the plan, extra advances after it, a read and a replan."""
    trace = {who: [] for who in runtime.apartment.residents}
    for step in range(count):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        planned = _evaluate(runtime, now, lit, update_plan=True)
        for extra in range(replans):
            runtime._advance_world(now + extra + 1, schedule_save=False)
            planned = _evaluate(runtime, now + extra + 1, lit, update_plan=True)
        read = _evaluate(runtime, now + replans, lit)
        for who, view in planned.items():
            if check:
                for key in KEYS:
                    assert read[who][key] == view[key], (who, key, step)
            trace[who].append(view)
    return trace


def _check(trace, residents):
    """No step without its partner showing the matching one, nor a fetch without a chase."""
    seen = set()
    length = len(next(iter(trace.values())))
    for tick in range(length):
        for who, views in trace.items():
            view = views[tick]
            step = view["ball_step"]
            seen.add(step)
            if step is None:
                assert view["furniture_kind"] != "pet_ball", (who, tick)
                assert view["ball_partner_id"] is None
                continue
            assert view["activity"] == "play" and view["furniture_kind"] == "pet_ball"
            kind = residents[who].kind
            if kind.startswith("person_"):
                other = trace[view["ball_partner_id"]][tick]
                assert step in ("throw", "wait"), (who, tick)
                assert other["ball_partner_id"] == who, (who, tick)
                assert other["ball_step"] == {v: k for k, v in PAIR.items()}[step]
                assert other["current_room_id"] == view["current_room_id"]
            elif step in ("chase", "fetch"):
                assert kind in ("dog", "dog_shiba", "dog_husky"), (who, tick)
                other = trace[view["ball_partner_id"]][tick]
                assert (
                    other["ball_step"] == PAIR[step] and other["ball_partner_id"] == who
                )
                if step == "fetch":
                    before = views[tick - 1]
                    assert before["ball_step"] == "chase", ("orphan fetch", who, tick)
                    assert before["ball_partner_id"] == view["ball_partner_id"]
                    assert (
                        trace[view["ball_partner_id"]][tick - 1]["ball_step"] == "throw"
                    )
            else:
                assert step == "roll" and view["ball_partner_id"] is None
    return seen


def _residents(runtime):
    return runtime.apartment.residents


# --- the kind -------------------------------------------------------------------


def test_pet_ball_is_a_tiny_placeable_kind():
    width, depth = FURNITURE_SIZES["pet_ball"]
    assert 3 <= width <= 10 and 3 <= depth <= 10


def test_the_ball_is_saved_like_any_furniture():
    apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={BALL: Furniture(BALL, "home", "pet_ball", 50, 50)},
    )
    assert Apartment.restore(apartment.dump()).furniture[BALL].kind == "pet_ball"


# --- alone ----------------------------------------------------------------------


def test_a_pet_alone_rolls_the_ball_and_a_person_never_plays_alone(hass):
    runtime = _runtime(
        hass,
        [_pet("a", "cat"), _pet("b", "fox"), _pet("c")],
        ("pet_ball", "pet_ball", "pet_ball"),
    )
    trace = _run(runtime, _at(12), 60)
    for who in ("a", "b"):
        steps = {v["ball_step"] for v in trace[who]}
        assert "roll" in steps and steps <= {"roll", None}, who
    assert "roll" in {v["ball_step"] for v in trace["c"]}
    # Ball steps never mix with the cat tree's, and persons alone have no ball.
    people = _runtime(hass, [_person("p"), _person("q", "person_athletic")])
    for views in _run(people, _at(12), 80).values():
        assert all(v["ball_step"] is None for v in views)
        assert all(v["furniture_kind"] != "pet_ball" for v in views)


def test_two_pets_one_ball_second_plays_as_before(hass):
    runtime = _runtime(hass, [_pet("a", "cat"), _pet("b", "cat")], ("pet_ball", "rug"))
    trace = _run(runtime, _at(12), 40)
    for tick in range(40):
        assert [trace[w][tick]["ball_step"] for w in "ab"].count("roll") <= 1


# --- fetch ----------------------------------------------------------------------


def test_a_person_throws_and_a_dog_chases_then_fetches(hass):
    runtime = _runtime(hass, [_person("p"), _pet("d")])
    trace = _run(runtime, _at(12), 80)
    seen = _check(trace, _residents(runtime))
    assert {"throw", "wait", "chase", "fetch", "roll"} <= seen
    dog = [v["ball_step"] for v in trace["d"]]
    for index, step in enumerate(dog[:-1]):
        if step == "chase":
            assert dog[index + 1] == "fetch"
            assert trace["p"][index]["ball_step"] == "throw"
            assert trace["p"][index + 1]["ball_step"] == "wait"
            assert trace["d"][index]["ball_partner_id"] == "p"


def test_sequences_hold_for_mixed_seed_parity_replans_and_every_dog(hass):
    seen = set()
    for parity in range(8):
        residents = [
            _person("p" * (1 + parity % 3)),
            _person("q", "person_athletic"),
            _pet("d" * (1 + parity % 2)),
            _pet("e", "dog_shiba"),
            _pet("c", "cat"),
            _pet("f", "fox"),
        ]
        runtime = _runtime(hass, residents, ("pet_ball", "pet_ball", "rug"))
        trace = _run(runtime, _at(12) + TICK * parity, 300, replans=parity % 4)
        seen |= _check(trace, _residents(runtime))
    assert {"throw", "wait", "chase", "fetch", "roll"} <= seen


def test_cats_and_foxes_never_join_the_fetch(hass):
    runtime = _runtime(
        hass,
        [_person("p"), _pet("a", "cat"), _pet("b", "fox")],
        ("pet_ball", "pet_ball"),
    )
    trace = _run(runtime, _at(12), 200)
    for who in "ab":
        assert {v["ball_step"] for v in trace[who]} <= {"roll", None}
    assert all(v["ball_step"] in (None, "throw", "wait") for v in trace["p"])
    assert not any(v["ball_step"] for v in trace["p"])


def _first_chase(runtime, start, limit=60):
    for step in range(limit):
        now = start + TICK * step
        runtime._advance_world(now, schedule_save=False)
        views = _evaluate(runtime, now, update_plan=True)
        if views["d"]["ball_step"] == "chase":
            assert views["p"]["ball_step"] == "throw"
            return step
    raise AssertionError("no chase")


def test_an_interrupted_person_leaves_the_dog_to_roll_alone(hass):
    runtime = _runtime(hass, [_person("p"), _pet("d")])
    start = _at(12)
    step = _first_chase(runtime, start)
    runtime.apartment.residents["p"].hunger = 10
    now = start + TICK * (step + 1)
    runtime._advance_world(now, schedule_save=False)
    views = _evaluate(runtime, now, update_plan=True)
    assert views["p"]["ball_step"] is None and views["p"]["activity"] != "play"
    assert views["d"]["ball_step"] in ("roll", None)
    assert views["d"]["ball_partner_id"] is None


def test_an_interrupted_dog_leaves_the_person_without_a_wait(hass):
    for need in ("hunger", "energy"):
        runtime = _runtime(hass, [_person("p"), _pet("d")], ("pet_ball", "bed"))
        start = _at(12)
        step = _first_chase(runtime, start)
        setattr(runtime.apartment.residents["d"], need, 10)
        now = start + TICK * (step + 1)
        runtime._advance_world(now, schedule_save=False)
        views = _evaluate(runtime, now, update_plan=True)
        assert views["d"]["ball_step"] is None
        assert views["p"]["ball_step"] is None


def test_a_missed_plan_tick_never_shows_a_fetch(hass):
    runtime = _runtime(hass, [_person("p"), _pet("d")])
    start = _at(12)
    step = _first_chase(runtime, start)
    views = _evaluate(runtime, start + TICK * (step + 2), update_plan=True)
    assert views["d"]["ball_step"] in (None, "roll")
    assert views["p"]["ball_step"] is None


def test_a_slot_that_started_nothing_is_not_started_by_a_replan(hass):
    runtime = _runtime(hass, [_person("p"), _pet("d")])
    start = _at(12)
    step = _first_chase(runtime, start)
    # A person that was busy on the first plan of the throw slot: no round, however often asked.
    other = _runtime(hass, [_person("p"), _pet("d")])
    other.apartment.residents["p"].hunger = 10
    now = start + TICK * step
    other._advance_world(now, schedule_save=False)
    first = _evaluate(other, now, update_plan=True)
    assert first["d"]["ball_step"] != "chase"
    other.apartment.residents["p"].hunger = 95
    for extra in range(4):
        other._advance_world(now + extra + 1, schedule_save=False)
        again = _evaluate(other, now + extra + 1, update_plan=True)
        assert again["d"]["ball_step"] != "chase"
        assert again["p"]["ball_step"] is None


# --- unchanged things -----------------------------------------------------------


def test_homes_without_a_ball_are_unchanged(hass):
    for kinds in (("rug", "sofa"), ("sofa",), ()):
        runtime = _runtime(hass, [_person("p"), _pet("d"), _pet("c", "cat")], kinds)
        for views in _run(runtime, _at(12), 80).values():
            assert all(v["ball_step"] is None for v in views)
            assert all(v["furniture_kind"] != "pet_ball" for v in views)


def _calm(resident_id, fun=60):
    person = _person(resident_id, fun=fun)
    person.personality = "calm"
    return person


def _same_with_and_without_the_ball(hass, rooms_with, rooms_without, count=240):
    def run(rooms):
        residents = [
            _calm("p", 70),
            _person("q", "person_athletic", fun=40),
            _pet("d", fun=50),
            _pet("e", "dog_shiba", fun=60),
            _pet("c", "cat", fun=50),
        ]
        runtime = _home(hass, residents, rooms)
        trace = _run(runtime, _at(10), count, lit=tuple(rooms))
        return (
            {w: [v["activity"] for v in views] for w, views in trace.items()},
            {
                w: (
                    round(m.energy, 6),
                    round(m.hunger, 6),
                    round(m.fun, 6),
                    dict(m.habits),
                )
                for w, m in runtime.apartment.residents.items()
            },
            {v["ball_step"] for views in trace.values() for v in views},
        )

    with_ball, plain = run(rooms_with), run(rooms_without)
    assert with_ball[0] == plain[0]
    assert with_ball[1] == plain[1]
    assert plain[2] == {None}
    return with_ball[2]


def test_a_ball_changes_no_activity_need_or_habit(hass):
    """Rooms with sofa, rug and desk: the ball only replaces plays, so nothing differs."""
    seen = set()
    for kinds in (
        ("sofa", "rug", "desk"),
        ("sofa", "desk"),
        ("rug", "runner_rug", "sofa", "desk", "armchair"),
    ):
        seen |= _same_with_and_without_the_ball(
            hass, {"home": (*kinds, "pet_ball")}, {"home": kinds}
        )
    assert {"roll"} <= seen


def test_a_ball_changes_no_need_or_habit_in_a_four_room_home(hass):
    rooms = {
        "den": ("sofa", "rug", "desk"),
        "kitchen": ("fridge",),
        "bath": ("bathtub",),
        "hall": ("sofa",),
    }
    seen = _same_with_and_without_the_ball(
        hass, {**rooms, "den": (*rooms["den"], "pet_ball")}, rooms, count=400
    )
    assert "roll" in seen


def test_the_ball_does_not_change_other_residents_or_the_calm_reading_rule(hass):
    def trace(kinds):
        runtime = _runtime(
            hass, [_person("p", energy=60, fun=90), _pet("d", fun=90)], kinds
        )
        return {
            who: [
                (v["activity"], v["furniture_kind"])
                for v in views
                if v["furniture_kind"] != "pet_ball"
            ]
            for who, views in _run(runtime, _at(12), 80).items()
        }

    # Whatever is not at the ball (a nap, a sit) is the same as without one.
    with_ball, plain = trace(("rug", "sofa", "pet_ball")), trace(("rug", "sofa"))
    for who in with_ball:
        assert all(item in plain[who] for item in with_ball[who]), who
        assert {a for a, _ in with_ball[who]} <= {a for a, _ in plain[who]}


ROOMS = {
    "den": ("pet_ball", "rug"),
    "kitchen": ("fridge",),
    "bath": ("bathtub",),
    "hall": ("sofa",),
}


def test_visits_in_a_four_room_home_never_leave_an_orphan_step(hass):
    seen = set()
    for parity in range(6):
        residents = [
            _person("p" * (1 + parity % 3)),
            _person("q", "person_athletic"),
            _pet("d" * (1 + parity % 2)),
            _pet("c", "cat"),
        ]
        runtime = _home(hass, residents, ROOMS)
        trace = _run(
            runtime, _at(12) + TICK * parity, 500, lit=tuple(ROOMS), replans=parity % 3
        )
        seen |= _check(trace, _residents(runtime))
        for views in trace.values():
            for view in views:
                if view["ball_step"]:
                    assert view["current_room_id"] == "den"
    assert {"throw", "wait", "chase", "fetch", "roll"} <= seen


# --- bookkeeping ----------------------------------------------------------------


def test_ordinary_ticks_do_not_dirty_the_world(hass):
    with_ball = _runtime(hass, [_person("p"), _pet("d")], ("pet_ball", "rug"))
    plain = _runtime(hass, [_person("p"), _pet("d")], ("rug",))
    start = _at(12)
    flags = {"ball": [], "plain": []}
    for step in range(80):
        for name, runtime in (("ball", with_ball), ("plain", plain)):
            runtime._world_dirty = False
            runtime._plan_residents(start + TICK * step)
            flags[name].append(runtime._world_dirty)
    assert flags["ball"] == flags["plain"]


def test_the_ball_log_is_small_and_not_saved(hass):
    runtime = _runtime(hass, [_person("p"), _pet("d")])
    _run(runtime, _at(12), 60)
    assert set(runtime._ball_log) == {"slot", "pairs"}
    assert "ball_log" not in str(runtime._storage_data())
    runtime.apartment.furniture.pop(BALL)
    _run(runtime, _at(12) + TICK * 60, 2)
    assert runtime._ball_log is None


def test_the_ball_calls_no_services(hass):
    runtime = _runtime(hass, [_person("p"), _pet("d")], ("pet_ball", "rug"))
    runtime.apartment.bindings[f"furniture:{BALL}"] = "light.hall"
    hass.states.async_set("light.hall", "off")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    _run(runtime, _at(12), 120)
    assert calls == []


def test_runs_are_repeatable(hass):
    def scene():
        return _runtime(
            hass,
            [
                _person("p"),
                _person("q", "person_athletic"),
                _pet("d"),
                _pet("c", "cat"),
            ],
            ("pet_ball", "rug"),
        )

    first, second = scene(), scene()
    start = _at(9)
    for step in range(300):
        now = start + TICK * step
        one = _evaluate(first, now, update_plan=True)
        two = _evaluate(second, now, update_plan=True)
        assert {k: tuple(v[key] for key in KEYS) for k, v in one.items()} == {
            k: tuple(v[key] for key in KEYS) for k, v in two.items()
        }


def _sofa_game(hass):
    runtime = _runtime(hass, [_pet("d"), _person("p")], ("pet_ball", "sofa"))
    home = runtime.apartment
    home.furniture[BALL].x, home.furniture[BALL].y = 50, 85
    home.furniture["sofa1"].y = 20
    return runtime


def _start_sofa_game(runtime, now):
    from custom_components.homelife.world_events import WorldEvents

    pet = dict(id="d", current_room_id="home", furniture_id=BALL, x=50, y=85)
    for step in ("chase", "fetch"):
        assert not runtime._ball_opportunities(now - TICK, [dict(pet, ball_step=step)])
    sites = runtime._ball_opportunities(now, [pet])
    assert len(sites) == 1
    assert not runtime._ball_opportunities(now, [pet])
    for i in range(1000):
        state = WorldEvents()
        state.offer(runtime.apartment, str(i), now, sites)
        if state.active:
            runtime.events = state
            return state.active[0]
    raise AssertionError("no sofa ball")


def test_sofa_ball_timeout_and_restore(hass):
    from custom_components.homelife.world_events import WorldEvents

    runtime = _sofa_game(hass)
    home = runtime.apartment
    now = _at(12)
    original = home.furniture[BALL].x, home.furniture[BALL].y
    scene = _start_sofa_game(runtime, now)
    assert runtime.events.cooldowns[f"ball:{BALL}"] == now + 86400
    saved = runtime.events.dump()
    runtime.events = WorldEvents.restore(saved, home, now + 10)
    assert runtime.events.active[0].id == scene.id
    for tick in range(1, 6):
        views = _evaluate(runtime, now + tick * TICK, update_plan=True)
        assert not any(v["ball_step"] for v in views.values())
    runtime._advance_events(now + 300)
    assert not runtime.events.active and not runtime.memories
    assert original == (home.furniture[BALL].x, home.furniture[BALL].y)
    assert any(v["ball_step"] for v in _run(runtime, now + 330, 30)["d"])
    for target in (BALL, "sofa1"):
        item = home.furniture[target]
        item.x += 1
        assert not WorldEvents.restore(saved, home, now + 20).active
        item.x -= 1
        del home.furniture[target]
        assert not WorldEvents.restore(saved, home, now + 20).active
        home.furniture[target] = item
    del home.residents["d"]
    assert not WorldEvents.restore(saved, home, now + 20).active


def test_sofa_ball_help(hass, monkeypatch):
    from datetime import UTC

    from custom_components.homelife import room

    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    now = _at(12)
    runtime = _sofa_game(hass)
    scene = _start_sofa_game(runtime, now)
    now += 5
    runtime.diagnostics_enabled = True
    runtime._tick(dt_util.utcnow())
    assert scene.roles == {"lead": "p", "companion": "d"}
    helper = runtime.decision_history["p"][0]
    assert helper["plan"]["event_id"] == scene.id
    assert helper["checks"][-1]["reason"] == "ball_event"
    assert not runtime.memories
    restored = type(runtime.events).restore(
        runtime.events.dump(), runtime.apartment, now + 1
    )
    assert restored.active[0].roles == scene.roles
    assert restored.active[0].approaching is None
    now += 15
    runtime._tick(dt_util.utcnow())
    runtime._tick(dt_util.utcnow())
    assert scene.phase == "returning"
    (memory,) = runtime.memories
    assert memory["detail"] == scene.id
    assert memory["kind"] == "ball_help" and memory["resident_ids"] == ["p", "d"]
    for member in runtime.apartment.residents.values():
        assert memory["id"] in member.relationship["shared"]
    now += 3
    runtime._tick(dt_util.utcnow())
    assert not runtime.events.active


def test_sofa_ball_only_on_real_end_and_clear_path(hass):
    runtime = _sofa_game(hass)
    home = runtime.apartment
    now = _at(12)
    del home.residents["p"]
    home.residents["d"].fun = 10
    views = runtime._advance_world(now, schedule_save=False)
    assert any(v["ball_step"] == "roll" for v in views)
    assert not runtime._ball_opportunities(now, views)
    assert not runtime._ball_opportunities(now + 1, views)
    home.residents["d"].fun = 95
    now += TICK
    views = runtime._advance_world(now, schedule_save=False)
    assert not any(v["ball_step"] for v in views)
    assert runtime._ball_opportunities(now, views)

    pet = dict(id="d", current_room_id="home", furniture_id=BALL, x=50, y=85)
    for step in ("chase", "roll"):
        assert not runtime._ball_opportunities(now, [dict(pet, ball_step=step)])
        if step == "chase":
            assert not runtime._ball_opportunities(now + 1, [pet])
    home.furniture["block"] = Furniture("block", "home", "desk", 50, 60)
    assert not runtime._ball_opportunities(now + 1, [pet])
    del home.furniture["block"]
    assert not runtime._ball_opportunities(now, [dict(pet, ball_step="roll")])
    home.residents["d"].kind = "person_casual"
    assert not runtime._ball_opportunities(now + 1, [pet])


def test_sofa_ball_queries_interruption_and_departure(hass):
    now = _at(12)
    runtime = _sofa_game(hass)
    scene = _start_sofa_game(runtime, now)
    now += 5
    runtime._advance_events(now)
    before = runtime.events.dump()
    for _ in range(2):
        plans = runtime._advance_world(now, schedule_save=False)
        assert not any(p.get("event_role") for p in plans)
    assert runtime.events.dump() == before
    for member in runtime.apartment.residents.values():
        member.planned_activity = None
    plans = runtime._advance_world(now, schedule_save=False, event_tick=True)
    assert not runtime.events.confirm(now, plans)
    assert scene.approaching == now
    runtime.apartment.residents["p"].hunger = 5
    plans = runtime._advance_world(now + 15, schedule_save=False, event_tick=True)
    assert not runtime.events.confirm(now + 15, plans)
    assert scene.approaching is None and not runtime.memories
    runtime.apartment.residents["d"].room_id = "other"
    runtime._advance_events(now + 16)
    assert not runtime.events.active


def test_direct_throw(hass, monkeypatch):
    # The pets are at something else than the ball, so it is free to throw.
    monkeypatch.setitem(choice.BASE, "groom", 50.0)
    now = _at(12)
    monkeypatch.setattr(dt_util, "utcnow", lambda: dt_util.utc_from_timestamp(now))
    runtime = _runtime(hass, [_pet("d", fun=85), _pet("c", "cat", fun=85)])
    runtime.apartment.bindings[f"furniture:{BALL}"] = "light.hall"
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    published = []
    monkeypatch.setattr(runtime, "_schedule_and_publish", published.append)
    plans = runtime._resident_members_snapshot(now, set())
    for x, y in [(0, 0), (30, 40), (plans[0]["x"], plans[0]["y"])]:
        with pytest.raises(HomeAssistantError, match="ball_unavailable"):
            runtime.async_throw_ball("home", x, y)
    runtime.observation = object()
    runtime.async_throw_ball("home", 85, 85)
    assert runtime.observation is None
    with pytest.raises(HomeAssistantError, match="ball_unavailable"):
        runtime.async_throw_ball("home", 80, 80)
    assert published == [now]
    state = runtime.snapshot(now + 1)["apartment"]
    assert state["throw"]["target"] == BALL
    assert [
        p["id"] for p in state["residents"] if p["x"] == 85 and p["activity"] == "play"
    ] == [state["throw"]["pet"]]
    assert runtime.snapshot(now + 10)["apartment"]["throw"] is None
    now += 11
    runtime.async_throw_ball("home", 85, 85)
    runtime.apartment.spaces["home"].width = 4
    assert runtime.snapshot(now + 1)["apartment"]["throw"] is None
    assert runtime.apartment.furniture[BALL].x == 30
    assert calls == []


def test_direct_throw_respects_sofa_and_fetch(hass, monkeypatch):
    now = _at(12)
    monkeypatch.setattr(dt_util, "utcnow", lambda: dt_util.utc_from_timestamp(now))
    runtime = _sofa_game(hass)
    _start_sofa_game(runtime, now)
    with pytest.raises(HomeAssistantError, match="ball_unavailable"):
        runtime.async_throw_ball("home", 85, 85)
    runtime = _runtime(hass, [_pet("d"), _person("p"), _pet("c", "cat", fun=95)])
    seen = set()
    for _ in range(100):
        plans = runtime._resident_members_snapshot(now, set())
        step = next(p["ball_step"] for p in plans if p["id"] == "d")
        if step in ("chase", "fetch"):
            with pytest.raises(HomeAssistantError, match="ball_unavailable"):
                runtime.async_throw_ball("home", 85, 85)
            seen.add(step)
        if len(seen) == 2:
            break
        now += TICK
    assert seen == {"chase", "fetch"}
