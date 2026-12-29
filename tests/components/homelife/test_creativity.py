"""Creative goals are committed by the server, never by viewing a resident."""

from copy import deepcopy
from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import creativity as art
from custom_components.homelife.apartment import Apartment, CeilingLight, Furniture
from custom_components.homelife.planner.rules.hobbies import project_places
from custom_components.homelife.room import RoomRuntime

from .helpers import preview

DESK = "starter_desk"
# Books need more than one resident or skill; test_together.py covers them.
GALLERY_TASKS = [
    kind for kind, task in art.TASKS.items() if task.field in art.DESK and not task.book
]


def start(home):
    member = home.residents["mori"]
    goal = art.choose(home, member, 100)
    assert goal is not None
    art.commit(home, member, 100, goal.id, DESK)
    return member, goal


def test_legacy_and_deterministic_choice():
    data = Apartment.starter().dump()
    data.pop("works")
    data.pop("auto_display")
    raw = data["residents"][0]
    raw.pop("creative")
    raw["habits"] = {"read": 10000}
    home = Apartment.restore(data)
    member = home.residents["mori"]
    initial = deepcopy(member.creative)
    member.habits.clear()
    again = Apartment.restore(home.dump())
    assert again.residents["mori"].creative == initial
    assert again.furniture == home.furniture
    goal = art.choose(home, member, 100)
    assert goal == art.choose(again, again.residents["mori"], 100)
    assert art.choose(home, member, 200) is goal
    assert member.creative.sequence == 1


@pytest.mark.parametrize("kind", ["cat", "dog", "robot", "fox"])
def test_ineligible(kind):
    home = Apartment.starter()
    member = home.add_resident("Other", kind, "home")
    assert art.choose(home, member, 100) is None
    assert (
        art.choose(Apartment.starter(minimal=True), home.residents["mori"], 100) is None
    )


def test_split_and_interrupt():
    home = Apartment.starter()
    member, goal = start(home)
    for now in (110, 110, 105, 111.123456, 120):
        art.commit(home, member, now, goal.id, DESK)
    art.commit(home, member, 130, reason="eat")
    assert goal.progress_us == 30_000_000
    assert goal.reason == "eat"
    art.commit(home, member, 300, goal.id, DESK)
    art.commit(home, member, 310)
    other = Apartment.starter()
    second, whole = start(other)
    art.commit(other, second, 140)
    assert goal.progress_us == whole.progress_us == 40_000_000


def test_restart_and_replay(hass):
    runtime = RoomRuntime(hass)
    runtime.apartment = home = Apartment.starter()
    member, goal = start(home)
    end = 100 + goal.required_us / 1e6
    art.commit(home, member, end - 1, goal.id, DESK)
    saved = runtime._storage_data()
    again = RoomRuntime(hass)
    now = end + 86400
    again._restore_world(saved, now)
    restored = again.apartment
    author = restored.residents["mori"]
    art.commit(restored, author, now, goal.id, DESK)
    assert author.creative.goal.progress_us == goal.required_us - 1_000_000
    art.commit(restored, author, now + 10)
    assert len(restored.works) == 1
    assert author.creative.goal is None
    assert author.creative.skill[goal.field] > 0
    assert "creative" not in again._member_view(author)
    data = restored.dump()
    data["residents"][0]["creative"]["goal"] = saved["apartment"]["residents"][0][
        "creative"
    ]["goal"]
    for remove in (False, True):
        if remove:
            data["works"].clear()
        replay = Apartment.restore(data)
        resident = replay.residents["mori"]
        art.commit(replay, resident, now + 100, goal.id, DESK)
        assert resident.creative.goal is None
        assert resident.creative.skill == author.creative.skill
        assert len(replay.works) == int(not remove)


def test_sighting_and_paused_clock():
    home = Apartment.starter()
    member, goal = start(home)
    bird = ("bird-17", "mori", "bird", 110)
    options = art.candidates(home, member, 120, [bird])
    assert options == art.candidates(home, member, 120, [bird, bird])
    assert [row[:3] for row in options if row[1] == "bird"] == [
        ("sketch", "bird", "bird-17")
    ]
    assert art.candidates(home, member, 90000, [bird]) == art.candidates(
        home, member, 90000
    )
    assert art.choose(home, member, 120, [bird]) is goal
    art.commit(home, member, 160, "wrong", DESK)
    home = Apartment.restore(home.dump())
    member = home.residents["mori"]
    goal = member.creative.goal
    art.commit(home, member, 140, goal.id, DESK)
    art.commit(home, member, 165, reason="watch")
    assert goal.progress_us == 65_000_000
    del home.furniture[DESK]
    restored = Apartment.restore(home.dump())
    paused = restored.residents["mori"].creative.goal
    assert paused.id == goal.id and paused.desk is None
    assert paused.reason == "missing_desk"


def test_bad_optional_data():
    home = Apartment.starter()
    start(home)
    data = home.dump()
    state = data["residents"][0]["creative"]
    state.update(
        skill={"art": float("nan"), "writing": 500}, recent=[{}, None, {"kind": []}]
    )
    state["goal"].update(kind=["unknown"])
    data["works"] = {"broken": {"kind": []}, "x": 2}
    restored = Apartment.restore(data)
    member = restored.residents["mori"]
    assert member.creative.skill == {
        "writing": 100,
        "art": 0,
        "gardening": 0,
        "cooking": 0,
        "music": 0,
        "coding": 0,
    }
    assert not restored.works and not member.creative.goal
    assert restored.furniture == home.furniture
    assert art.choose(restored, member, 200)


def test_partial_completion_and_displays():
    home = Apartment.starter()
    member, goal = start(home)
    before = home.dump()
    art.commit(home, member, 5000)
    before["works"] = home.dump()["works"]
    restored = Apartment.restore(before)
    assert restored.residents["mori"].creative == member.creative
    assert restored.works[goal.id]["created_at"] == 1900
    partial = restored.dump()
    partial["residents"][0]["creative"]["completed"] = 0
    assert Apartment.restore(partial).residents["mori"].creative == member.creative
    next_goal = art.choose(home, member, 5001)
    art.commit(home, member, 5001, next_goal.id, DESK)
    art.commit(home, member, 9000)
    for work in home.works.values():
        work["display"] = DESK
    restored = Apartment.restore(home.dump())
    assert [w["display"] for w in restored.works.values()].count(DESK) == 1
    assert restored.works == Apartment.restore(restored.dump()).works


def test_unlocks_without_events():
    home = Apartment.starter()
    member = home.residents["mori"]
    for n in range(50):
        now = 100 + n * 86400
        goal = art.choose(home, member, now)
        assert member.creative.skill[goal.field] >= art.TASKS[goal.kind].minimum
        art.commit(home, member, now, goal.id, DESK)
        art.commit(home, member, now + goal.required_us / 2e6, goal.id, DESK)
        assert goal.stage == art.TASKS[goal.kind].stages[1]
        art.commit(home, member, now + goal.required_us / 1e6)
    assert min(member.creative.skill[area] for area in art.DESK) >= 30
    assert len(member.creative.recent) == art.HISTORY
    assert {row[0] for row in art.candidates(home, member, now)} == set(GALLERY_TASKS)
    assert len(home.works) == 50
    assert Apartment.restore(home.dump()).residents["mori"].creative == member.creative


def test_only_committed_plan_settles(hass):
    runtime = RoomRuntime(hass)
    runtime.apartment = home = Apartment.starter()
    member, goal = start(home)
    preview(runtime, 150, set())
    assert goal.progress_us == 0
    runtime._plan_residents(160)
    assert goal.progress_us == 60_000_000
    assert goal.since_us is None


def creative_home(hass):
    runtime = RoomRuntime(hass)
    home = runtime.apartment = Apartment.starter()
    home.furniture = {DESK: home.furniture[DESK]}
    runtime.light = "on"
    return runtime, home.residents["mori"]


def find_work(runtime, now=43200):
    for stamp in range(now, now + 3600, 55):
        plans = runtime._plan_residents(stamp)
        if any(p["activity"] == "create" for p in plans):
            return stamp
    pytest.fail("no work scheduled")


@pytest.mark.parametrize("kind", GALLERY_TASKS)
def test_planned_projects(hass, kind):
    runtime, member = creative_home(hass)
    home = runtime.apartment
    state = member.creative
    task = art.TASKS[kind]
    state.skill[task.field] = task.minimum
    for _ in range(200):
        goal = art.choose(home, member, 43200)
        if goal.kind == kind:
            break
        state.goal = None
    assert goal.kind == kind
    # Replay the selected sequence through the real leisure planner.
    state.sequence -= 1
    state.goal = None
    now = find_work(runtime)
    goal = state.goal
    assert goal.kind == kind
    assert goal.desk == DESK and goal.since_us == now * art.SECOND
    before = deepcopy(state)
    view = preview(runtime, now + 1, {"home"})[0]
    assert view["project"]["goal"]["stage"] == task.stages[0]
    assert view["activity"] == "create" and state == before
    assert not runtime._readers(now, {"home"})
    member.hunger = 1
    runtime._plan_residents(now + 5)
    assert goal.since_us is None and goal.progress_us == 5 * art.SECOND
    assert goal.reason in ("cook", "snack")
    member.hunger = 100
    resumed = find_work(runtime, now + 10)
    assert state.goal is goal and goal.progress_us == 5 * art.SECOND
    finish = resumed + task.minutes * 60 - 5
    for _ in range(2):
        runtime._plan_residents(finish)
    assert list(home.works) == [goal.id]
    assert home.works[goal.id]["kind"] == kind
    assert state.skill[task.field] == task.minimum + 4
    assert home.works[goal.id]["display"] == DESK
    events = [row["event"] for row in runtime.journal]
    assert events.count("resident_project_started") == 1
    assert events.count("resident_work_finished") == 1
    assert [row.get("work_id") for row in runtime.memories if "work_id" in row] == [
        goal.id
    ]


def test_shared_project_desk_and_removal(hass):
    runtime, member = creative_home(hass)
    home = runtime.apartment
    now = find_work(runtime)
    goal = member.creative.goal
    other = home.add_resident("Other", "person_maker", "home")
    plans = runtime._plan_residents(now)
    assert sum(p["furniture_id"] == DESK for p in plans) == 1
    assert (goal.since_us is not None) == any(
        p["id"] == member.id and p["activity"] == "create" for p in plans
    )
    desk = home.furniture.pop(DESK)
    runtime._plan_residents(now + 8)
    assert goal.reason == "missing_desk" and goal.desk is None
    other.hunger = 1
    home.furniture[DESK] = desk
    for stamp in range(now + 9, now + 900, 55):
        plans = runtime._plan_residents(stamp)
        assert sum(p["furniture_id"] == DESK for p in plans) <= 1
        if goal.since_us is not None:
            break
    assert goal.desk == DESK and goal.since_us is not None


def test_late_settlement_does_not_reroll_on_read(hass):
    runtime, member = creative_home(hass)
    now = find_work(runtime)
    goal = member.creative.goal
    goal.since_us = (now - 120) * art.SECOND
    goal.progress_us = goal.required_us - art.SECOND
    first = runtime._plan_residents(now)[0]
    assert member.creative.goal is None
    assert runtime._plan_residents(now)[0]["activity"] == first["activity"]
    assert member.creative.sequence == 1


def test_starter_day_with_and_without_panel_reads(hass):
    def run(reads):
        runtime, member = creative_home(hass)
        runtime.light = "unavailable"
        start = int(
            datetime(2026, 1, 5, 10, tzinfo=dt_util.get_default_time_zone()).timestamp()
        )
        for now in range(start, start + 10800, 55):
            runtime._advance_world(now, schedule_save=False)
            if reads:
                runtime._resident_members_snapshot(now, set())
                runtime._resident_members_snapshot(now + 1, set())
        assert runtime.apartment.works
        return runtime.apartment.works, member.creative.sequence

    assert run(False) == run(True)


def test_work_stops_at_lights_out_and_unlocks_on_completion(hass):
    runtime, member = creative_home(hass)
    state = member.creative
    now = find_work(runtime)
    goal = state.goal
    state.skill[goal.field] = 8
    assert not art.project_view(member)["unlocked"]
    before = runtime._lit_rooms()
    readers = runtime._readers(now + 1, before)
    runtime.light = "off"
    runtime._react_to_lights_out(before, readers, now + 1)
    runtime._plan_residents(now + 1)
    assert not runtime.traces and goal.reason == "dark"
    assert goal.since_us is None and goal.progress_us == art.SECOND
    runtime.light = "on"
    resumed = find_work(runtime, now + 2)
    view = runtime._plan_residents(resumed + 1799)[0]
    unlocked = "diary" if goal.field == "writing" else "colored_pencil"
    assert unlocked in view["project"]["unlocked"]
    assert unlocked in {
        row[0] for row in art.candidates(runtime.apartment, member, resumed + 1800)
    }


def complete(home, member, now):
    goal = art.choose(home, member, now)
    art.commit(home, member, now, goal.id, DESK)
    art.commit(home, member, now + goal.required_us / art.SECOND)
    return home.works[goal.id]


# Start at night so Mori has no daytime project before the first assertion.
@pytest.mark.freeze_time("2026-01-15 11:00:00+00:00")
async def test_display_commands_and_reload(hass, entry, hass_ws_client):
    from .helpers import _command, _room

    client = await hass_ws_client()
    home = entry.runtime_data.apartment
    member = home.residents["mori"]
    first = complete(home, member, 100)
    other = complete(home, member, 50000)
    assert first["display"] == DESK and not other["display"]

    async def place(work, expected, desk):
        return (
            await _command(
                client, "place_work", work_id=work["id"], expected=expected, desk=desk
            )
        )["success"]

    assert not await place(other, None, DESK)
    assert not await place(first, DESK, "starter_chair")
    assert not await place(first, None, None)
    assert first["display"] == DESK
    assert await place(first, DESK, None)
    assert (await _command(client, "set_auto_display", enabled=False))["success"]
    third = complete(home, member, 100000)
    assert not third["display"]
    assert await place(first, None, DESK)
    assert not await place(other, None, DESK)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    view = (await _room(client))["apartment"]
    assert not view["auto_display"] and not view["display_slots"]
    assert entry.runtime_data.apartment.works[first["id"]] == first
    assert view["works"][0]["seed"] == first["seed"]
    client = await hass_ws_client()
    assert (await _command(client, "remove_furniture", item_id=DESK))["success"]
    assert not entry.runtime_data.apartment.works[first["id"]]["display"]
    assert not await place(other, None, DESK)
    assert (await _command(client, "reset_world", preset="minimal"))["success"]
    assert (
        not entry.runtime_data.apartment.works
        and entry.runtime_data.apartment.auto_display
    )


def test_storage_limit_and_departed_artist(hass):
    runtime, member = creative_home(hass)
    home = runtime.apartment
    other = home.add_resident("Ada", "person_maker", "home")
    display = complete(home, member, 100)
    preserved = complete(home, other, 50000)
    for i in range(50):
        complete(home, member, 100000 + i * 50000)
    runtime._tidy_works(3000000)
    assert len(home.works) == 50
    assert preserved["id"] in home.works and "mori:2" not in home.works
    assert len(runtime.journal) == 2
    assert all(row["event"] == "resident_work_archived" for row in runtime.journal)
    display["display"] = None
    newest = home.works["mori:51"]
    newest["display"] = DESK
    art.choose(home, other, 3000000)
    home.remove_resident(other.id)
    runtime._prune_traces(3000000)
    restored = Apartment.restore(home.dump())
    assert restored.works[preserved["id"]]["name"] == "Ada"
    assert other.id not in restored.residents
    complete(home, member, 3100000)
    runtime._tidy_works(3200000)
    assert preserved["id"] not in home.works
    assert display["id"] in home.works and newest["id"] in home.works
    assert len(home.works) == 50


def test_unlock_journal_once(hass):
    runtime, member = creative_home(hass)
    member.creative.skill.update(writing=8, art=8)
    start_at = find_work(runtime)
    goal = member.creative.goal
    for _ in range(2):
        runtime._plan_residents(start_at + goal.required_us / art.SECOND)
    (learned,) = [e for e in runtime.journal if e["event"] == "resident_work_learned"]
    assert learned["work_id"] == goal.id
    assert learned["detail"] == (
        "diary" if goal.field == "writing" else "colored_pencil"
    )


def test_first_completion_snapshot_and_desk_replacement(hass, monkeypatch):
    runtime, member = creative_home(hass)
    now = find_work(runtime)
    goal = member.creative.goal
    finish = now + goal.required_us / art.SECOND
    snapshot = runtime.snapshot(finish)
    assert snapshot["apartment"]["works"][0]["display"] == DESK
    assert not snapshot["apartment"]["display_slots"]
    legacy = runtime.apartment.dump()
    legacy.pop("auto_display")
    legacy["works"][goal.id].pop("first")
    legacy["works"][goal.id]["version"] = 500
    restored = Apartment.restore(legacy)
    assert restored.auto_display and restored.works[goal.id]["first"]
    assert restored.works[goal.id]["version"] == 500
    assert any(row.get("work_id") == goal.id for row in snapshot["journal"])
    monkeypatch.setattr(runtime, "_changed", lambda now: None)
    desk = runtime._furniture_history_state(DESK)
    runtime.async_apply_furniture_history(DESK, desk, dict(desk, kind="chair"))
    assert runtime.apartment.works[goal.id]["display"] is None


def test_a_room_without_a_lamp_has_daylight_whatever_else_is_connected(hass):
    """PLAY-01: one connected main lamp must not leave every other desk dark."""
    runtime, _ = creative_home(hass)
    home = runtime.apartment
    runtime.onboarding.light_id = "light.main"
    runtime.light = "off"
    # The main lamp stands in the living room, so that room is as dark as the lamp.
    assert not runtime._daylit("home", 12)
    assert runtime._daylit("kitchen", 12)
    assert not runtime._daylit("kitchen", 6) and not runtime._daylit("kitchen", 18)
    runtime.lamp_room_id = "kitchen"
    assert runtime._daylit("home", 12) and not runtime._daylit("kitchen", 12)
    home.lights["ceiling"] = CeilingLight("ceiling", "home")
    assert not runtime._daylit("home", 12)


def away_from_the_desk(hass):
    """A desk in the kitchen, and a resident who lives in the living room."""
    runtime, member = creative_home(hass)
    desk = runtime.apartment.furniture[DESK]
    desk.room_id = "kitchen"
    return runtime, member


def test_a_started_picture_is_resumed_at_a_desk_in_another_room(hass):
    runtime, member = away_from_the_desk(hass)
    items = runtime._room_context("home", set())[0]
    # Nothing new is begun from here: the draw still sees this room's desk only.
    assert not project_places(
        runtime.apartment, runtime._visit_rooms(), "home", items, member
    )
    member.creative.sequence = 1
    member.creative.goal = art.Goal("mori:1", "art", "sketch", "home", "daily", 0, 1800)
    places = project_places(
        runtime.apartment, runtime._visit_rooms(), "home", items, member
    )
    assert [item.id for item in places] == [DESK]
    # Someone sheltering in a room does not leave it for a desk.
    member.refuge = {"room_id": "home", "axis": "cold"}
    assert not project_places(
        runtime.apartment, runtime._visit_rooms(), "home", items, member
    )
    member.refuge = None
    member.creative.goal.required_us = 1800 * art.SECOND
    noon = int(
        datetime(2026, 1, 5, 12, tzinfo=dt_util.get_default_time_zone()).timestamp()
    )
    for now in range(noon, noon + 7200, 55):
        view = runtime._plan_residents(now)[0]
        if view["activity"] == "create":
            break
    assert view["current_room_id"] == "kitchen" and view["furniture_id"] == DESK
    # A read replays the committed desk and changes nothing.
    before = deepcopy(member.creative)
    seen = preview(runtime, now + 1, set())[0]
    assert seen["furniture_id"] == DESK and member.creative == before


def test_a_saved_goal_is_resumed_in_another_room_after_a_restart(hass):
    """The save is unchanged: progress and the started goal carry over."""
    runtime, member = away_from_the_desk(hass)
    member.creative.sequence = 1
    goal = art.Goal("mori:1", "art", "sketch", "home", "daily", 0, 1800 * art.SECOND)
    goal.progress_us = 600 * art.SECOND
    goal.stage = "shade"
    member.creative.goal = goal
    saved = runtime.apartment.dump()
    again = RoomRuntime(hass)
    again.apartment = Apartment.restore(saved)
    again.light = "on"
    member = again.apartment.residents["mori"]
    noon = int(
        datetime(2026, 1, 5, 12, tzinfo=dt_util.get_default_time_zone()).timestamp()
    )
    for now in range(noon, noon + 7200, 55):
        if again._plan_residents(now)[0]["activity"] == "create":
            break
    assert member.creative.goal.since_us is not None
    assert member.creative.goal.desk == DESK
    assert member.creative.goal.progress_us == 600 * art.SECOND


def test_a_first_work_left_waiting_takes_every_turn(hass):
    runtime, member = creative_home(hass)
    home = runtime.apartment

    def offered(now=art.STALLED_AFTER):
        return sum(art.work_turn(home, member, now, turn, now) for turn in range(400))

    # Not yet begun: the ordinary 35 quarters of an hour in 100.
    assert 80 < offered() < 200
    member.creative.sequence = 1
    member.creative.goal = art.Goal("mori:1", "art", "sketch", "home", "daily", 0, 1800)
    assert 80 < offered(art.STALLED_AFTER - 1) < 200
    assert offered() == 400
    member.creative.completed = 1
    assert 80 < offered() < 200


def test_a_taken_desk_elsewhere_is_busy_and_a_removed_one_is_left(hass):
    """The reason follows the desk in the other room, not this room's light."""
    runtime, member = away_from_the_desk(hass)
    home = runtime.apartment
    home.add_resident("Ada", "person_maker", "kitchen")
    other = next(m for m in home.residents.values() if m is not member)
    for who in (member, other):
        who.creative.sequence = 1
        who.creative.goal = art.Goal(
            f"{who.id}:1", "art", "sketch", "home", "daily", 0, 1800 * art.SECOND
        )
    # This room's own lamp is off.
    runtime.onboarding.light_id = "light.main"
    runtime.light = "off"
    noon = int(
        datetime(2026, 1, 5, 12, tzinfo=dt_util.get_default_time_zone()).timestamp()
    )
    reasons = set()
    for now in range(noon, noon + 7200, 55):
        runtime._plan_residents(now)
        goals = [m.creative.goal for m in (member, other)]
        assert sum(g is not None and g.since_us is not None for g in goals) <= 1
        reasons.update(g.reason for g in goals if g)
    assert "busy" in reasons and "dark" not in reasons
    del home.furniture[DESK]
    for stamp in range(noon + 7200, noon + 14400, 55):
        runtime._plan_residents(stamp)
    for who in (member, other):
        if goal := who.creative.goal:
            assert goal.since_us is None and goal.desk is None


def test_a_lamp_on_furniture_decides_its_room(hass):
    runtime, _ = creative_home(hass)
    home = runtime.apartment
    assert runtime._daylit("kitchen", 12)
    home.furniture["lamp"] = Furniture("lamp", "kitchen", "floor_lamp", 50, 50)
    home.bindings["furniture:lamp"] = "light.lamp"
    assert not runtime._daylit("kitchen", 12)


def test_a_waiting_first_work_does_not_silence_the_devices(hass, monkeypatch):
    """A dark desk with a work long waiting leaves reactions as often as before."""
    noon = int(
        datetime(2026, 1, 5, 12, tzinfo=dt_util.get_default_time_zone()).timestamp()
    )

    def reactions(started_at):
        runtime, member = creative_home(hass)
        # Only people give work precedence over a device.
        member.kind = "person_maker"
        runtime.apartment.bindings["furniture:anything"] = "fan.living"
        runtime.onboarding.light_id = "light.main"
        runtime.light = "off"
        member.creative.sequence = 1
        member.creative.goal = art.Goal(
            "mori:1", "art", "sketch", "home", "daily", started_at, 1800 * art.SECOND
        )
        asked = []
        monkeypatch.setattr(
            "custom_components.homelife.planner.rules.devices._member_device_reaction",
            lambda readings, member, items, windows, now, seats: asked.append(now),
        )
        for now in range(noon, noon + 7200, 55):
            runtime._plan_residents(now)
        assert member.creative.goal.progress_us == 0
        return asked

    fresh = reactions(noon)
    assert fresh and reactions(noon - art.STALLED_AFTER) == fresh
