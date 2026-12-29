"""PLAY-19 uses only a won computer turn, never a device service."""

from copy import deepcopy
from types import SimpleNamespace

import pytest

from custom_components.homelife import creativity as art
from custom_components.homelife.apartment import Apartment
from custom_components.homelife.planner.joint import _try_game

from .day_sim import run_day
from .test_computer import DAY, _person, _runtime


def offer(member, sightings=(), weather=None):
    return next(
        goal
        for turn in range(100)
        if (goal := art.computer_goal(member, DAY, turn, sightings, weather))
    )


@pytest.mark.parametrize(
    ("skill", "kind", "minutes"),
    [(0, "utility", 30), (10, "mini_game", 120), (30, "app", 360)],
)
def test_coding(hass, skill, kind, minutes):
    member = _person("a")
    home = _runtime(hass, [member]).apartment
    member.creative.skill["coding"] = skill
    assert not art.candidates(home, member, DAY)
    assert offer(member, weather="snowy").topic == "snow"
    assert offer(member, [("bird1", "b", "bird", DAY)]).cause == "daily"
    goal = art.start(member, offer(member, [("bird1", "a", "bird", DAY)]))
    assert (goal.kind, goal.topic, goal.cause) == (kind, "bird", "bird1")
    duration = minutes * 60
    for offset, stage in [
        (0, "design"),
        (duration // 3, "coding"),
        (duration * 2 // 3, "debug"),
        (duration - 45, "debug"),
    ]:
        art.commit(home, member, DAY + offset, goal.id, "computer0")
        assert goal.stage == stage
    art.commit(home, member, DAY + duration)
    assert home.works[goal.id]["result"] == "software"
    assert member.creative.skill["coding"] == skill + 4
    assert Apartment.restore(home.dump()).works == home.works


def test_draft(hass):
    member = _person("mori", "mori")
    home = _runtime(hass, [member]).apartment
    goal = art.start(member, offer(member))
    art.commit(home, member, DAY, goal.id, "computer0")
    assert not art.put_aside(member)
    art.commit(home, member, DAY + 90)
    assert art.put_aside(member)
    restored = Apartment.restore(home.dump()).residents["mori"]
    assert offer(restored).progress_us == 90 * art.SECOND
    assert art.start(restored, offer(restored)).topic == goal.topic
    assert restored.creative.draft is None


@pytest.mark.parametrize("kind", ["person_casual", "mori"])
def test_computer_turn(hass, kind):
    member = _person("a", kind)
    runtime = _runtime(hass, [member])
    runtime.apartment.bindings["furniture:computer0"] = "switch.pc"
    hass.states.async_set("switch.pc", "off")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    for now in range(DAY, DAY + 55 * 400, 55):
        plan = runtime._evaluate_residents(now, {"home"})[0]
        if plan["computer_mode"] == "design":
            break
    assert plan["computer_mode"] == "design"
    before = deepcopy(member.creative)
    for _ in range(2):
        view = runtime._resident_scene_views(now)[0]
        assert (view["activity"], view["computer_mode"]) == ("computer", "design")
    assert member.creative == before
    member.hunger = 0
    runtime._evaluate_residents(now + 5, {"home"})
    assert member.creative.goal.since_us is None
    assert member.creative.goal.progress_us == 5 * art.SECOND
    assert not calls


def test_trial(hass):
    a, b = _person("a"), _person("b")
    runtime = _runtime(hass, [a, b])
    a.creative.skill["coding"] = 10
    home = runtime.apartment
    goal = art.start(a, offer(a))
    art.commit(home, a, DAY, goal.id, "computer0")
    art.commit(home, a, DAY + 7200)
    plans = [
        dict(current_room_id="home", activity="rest", furniture_id=None, x=10, y=10),
        dict(
            current_room_id="home",
            activity="computer",
            furniture_id="computer0",
            x=20,
            y=40,
        ),
    ]
    awake = list(zip([a, b], plans, strict=True))
    tick = SimpleNamespace(now=DAY + 7201, event_tick=True)
    assert not _try_game(runtime, tick, awake, plans, {"a"})
    tick.now += 86400
    assert not _try_game(runtime, tick, awake, plans, {"a", "b"})
    tick.now -= 86400
    assert _try_game(runtime, tick, awake, plans, {"a", "b"}) == {"a", "b"}
    assert (
        plans[0]["game_screen"] == "computer0" and plans[1]["computer_mode"] == "trial"
    )
    runtime.apartment = Apartment.restore(home.dump())
    assert not _try_game(runtime, tick, awake, plans, {"a", "b"})


async def test_other_skills(monkeypatch):
    async def measure():
        works = []
        with monkeypatch.context() as patch:
            await run_day(patch, seed=1, start="2027-01-11", days=3, works=works)
        skills = {}
        for row in works:
            if row["kind"] in art.TASKS:
                field = art.TASKS[row["kind"]].field
                skills[row["author"], field] = row["skill_after"]
        coding = sum(value for (_, field), value in skills.items() if field == "coding")
        return sum(
            value for (_, field), value in skills.items() if field != "coding"
        ), coding

    after, coding = await measure()
    assert coding > 0
    monkeypatch.setattr(art, "computer_goal", lambda *args: None)
    before, disabled = await measure()
    assert not disabled and before > 0
    assert after >= before * 0.9


def test_launch_after_settlement_and_unlock(hass):
    member = _person("a")
    member.creative.skill["coding"] = 8
    runtime = _runtime(hass, [member])
    for now in range(DAY, DAY + 55 * 400, 55):
        plan = runtime._evaluate_residents(now, {"home"})[0]
        if plan["computer_mode"] == "design":
            break
    goal = member.creative.goal
    goal.progress_us = goal.required_us - 4 * art.SECOND
    assert runtime._evaluate_residents(now + 1, {"home"})[0]["computer_mode"] == "debug"
    assert not runtime.apartment.works
    assert (
        runtime._evaluate_residents(now + 4, {"home"})[0]["computer_mode"] == "launch"
    )
    assert runtime.apartment.works[goal.id]["skill_after"] >= 10
    learned = [e for e in runtime.journal if e["event"] == "resident_work_learned"]
    assert [(e["detail"], e["work_id"]) for e in learned] == [("mini_game", goal.id)]


def test_ordinary_goal_and_no_computer(hass):
    member = _person("a")
    home = _runtime(hass, [member], ("desk",)).apartment
    options = art.candidates(home, member, DAY)
    assert options and all(art.TASKS[kind].field != "coding" for kind, *_ in options)
    goal = art.choose(home, member, DAY)
    assert goal and all(
        not art.computer_goal(member, DAY, t, (), None) for t in range(50)
    )
    view = {"activity": "rest", "project": art.project_view(member)}
    art.scene_view(home, view)
    assert "coding" not in view["project"]["interest"]
    assert not any(
        art.computer_goal(_person("cat", "cat"), DAY, t, (), None) for t in range(50)
    )


@pytest.mark.parametrize("fun", [50, 80])
def test_one_computer_is_shared_and_no_double_booking(hass, fun):
    people = [_person("a", personality="playful"), _person("b", personality="playful")]
    runtime = _runtime(hass, people)
    for member in people:
        member.fun = fun
    modes = {member.id: set() for member in people}
    for now in range(DAY, DAY + 55 * 500, 55):
        urgent = {m.id for m in people if m.planned_activity == "play" and m.fun < 60}
        plans = runtime._evaluate_residents(now, {"home"}, event_tick=True)
        users = [plan for plan in plans if plan["furniture_id"] == "computer0"]
        assert len(users) <= 1
        for user in users:
            if user["id"] in urgent:
                assert user["computer_mode"] in ("type", "video", "game")
            modes[user["id"]].add(user["computer_mode"])
        if all(
            # A play fallback below 60 makes the next turn urgent: it
            # must give access to leisure, not turn that need into coding.
            (fun < 60 or "design" in seen) and seen & {"type", "video", "game"}
            for seen in modes.values()
        ):
            return
    pytest.fail(str(modes))
