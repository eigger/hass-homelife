"""The stray cat that comes back to the front yard (STRAY-01)."""

# ruff: noqa: F811 - pytest fixtures are imported and then named as arguments

import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from homeassistant.core import ServiceRegistry
from homeassistant.util import dt as dt_util

from custom_components.homelife import visitors
from custom_components.homelife.apartment import Opening
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.world_events import Opportunity, WorldEvents

from .helpers import preview
from .test_pet_devices import clock, later, now, pet, rest  # noqa: F401

PERSON = "ann"
CAT = "tom"


def windows(runtime):
    return visitors.yard_windows(runtime.apartment)


def offer(runtime, chance=1.0):
    """One half hour's draw for the cat alone, on the real clock rules."""
    events = runtime.events
    stub = events.__dict__.pop("offer", None)
    events.slot = -1
    with patch.object(visitors, "STRAY_CHANCE", chance):
        events.offer(
            runtime.apartment,
            runtime.world_id,
            now(),
            [Opportunity("stray", w.room_id, w.id) for w in windows(runtime)],
        )
    if stub:
        events.offer = stub
    return next((s for s in events.active if s.kind == "stray"), None)


def home(runtime):
    """A fixed world, a person and a cat with nothing else to do in the window's room."""
    runtime.world_id = "a" * 32
    pet(runtime, PERSON, "person_casual")
    pet(runtime, CAT)


def tick(runtime):
    rest(runtime)
    for member in runtime.apartment.residents.values():
        member.room_id = "home"
    runtime._tick(dt_util.utcnow())


def watch(clock, runtime, steps=8):
    """Step through the visit until somebody has watched."""
    scene = next(s for s in runtime.events.active if s.kind == "stray")
    for _ in range(steps):
        later(clock, 20)
        tick(runtime)
        if runtime._visitor_looks:
            break
    return scene


def shown(runtime):
    return {
        view["id"]: view
        for view in runtime._resident_members_snapshot(now(), runtime._lit_rooms())
    }


def test_the_front_yard_is_seen_from_south_windows_else_front_side_ones(entry, clock):
    apartment = entry.runtime_data.apartment
    assert {w.side for w in visitors.yard_windows(apartment)} == {"west"}
    apartment.openings["south"] = Opening("south", "home", "south", 1, "window")
    assert [w.id for w in visitors.yard_windows(apartment)] == ["south"]
    for key, opening in list(apartment.openings.items()):
        if opening.kind == "window" and opening.side != "north":
            del apartment.openings[key]
    assert visitors.yard_windows(apartment) == []


async def test_the_same_cat_comes_back_after_a_restart(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    first = offer(runtime)
    assert first and (first.visit, first.level) == (1, 0)
    # Not again for two days, then the same coat.
    later(clock, 86400)
    runtime.events.advance(runtime.apartment, now())
    assert offer(runtime) is None
    saved = json.loads(json.dumps(runtime._storage_data()))
    later(clock, 86400)
    runtime._restore_world(saved, now())
    # Nothing is made up for the time away.
    assert runtime.events.visitors["stray"]["visits"] == 1
    assert not runtime.events.active
    second = offer(runtime)
    assert second.visit == 2
    assert second.seed == first.seed
    assert second.id != first.id


async def test_a_visit_shares_the_clocks_limits(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    events = runtime.events
    day = datetime.fromtimestamp(now(), UTC).date().toordinal()
    events.day, events.count = day, 3
    assert offer(runtime) is None
    events.count = 0
    events.next_response = now() + 60
    assert offer(runtime) is None
    events.next_response = 0
    assert offer(runtime, chance=0) is None
    scene = offer(runtime)
    assert events.count == 1
    assert events.next_response == now() + 1800
    assert 180 <= scene.ends - scene.started <= 420
    events.active.clear()
    events.cooldowns.clear()
    events.next_response = 0
    clock.move_to(datetime.fromtimestamp(now(), UTC) + timedelta(hours=10))
    assert offer(runtime) is None  # 22:30


async def test_only_the_server_clock_chooses_who_watched(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    offer(runtime)
    later(clock, 30)
    runtime.events.advance(runtime.apartment, now())
    rest(runtime)
    before = runtime.events.dump()
    runtime.snapshot(now())
    assert runtime.events.dump() == before
    assert not runtime._visitor_looks
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with patch.object(ServiceRegistry, "async_call", spy):
        scene = watch(clock, runtime)
        await hass.async_block_till_done()
    assert calls == []
    assert set(scene.witnesses) == {PERSON, CAT}
    assert runtime.events.visitors["stray"]["met"] == 1
    assert runtime._wake_at <= now() + visitors.WATCH_SECONDS
    views = shown(runtime)
    spots = set()
    for who in (PERSON, CAT):
        assert views[who]["activity"] == "window"
        assert views[who]["opening_id"] == scene.target
        spots.add((views[who]["x"], views[who]["y"]))
    assert len(spots) == 2
    assert not [m for m in runtime.memories if m.get("kind") == "stray_friend"]
    plans = preview(runtime, now(), runtime._lit_rooms())
    sample = observe(runtime, now(), plans, {})
    issues = query(sample, "validate_world", {})["items"]
    assert not [row for row in issues if row.get("event_id") == runtime._visit().id]
    # The line in the journal comes once, when it leaves, and names somebody who saw it.
    later(clock, 500)
    tick(runtime)
    tick(runtime)
    rows = [r for r in runtime.journal if r["event"] == "resident_saw_stray"]
    assert [(r["resident_id"], r["detail"]) for r in rows] == [(PERSON, scene.id)]
    assert shown(runtime)[PERSON]["opening_id"] != scene.target


async def test_an_unseen_visit_leaves_no_record_of_a_sighting(hass, entry, clock):
    runtime = entry.runtime_data
    runtime.world_id = "a" * 32
    offer(runtime)
    later(clock, 500)
    runtime._tick(dt_util.utcnow())
    assert runtime.events.visitors["stray"] == {
        "visits": 1,
        "met": 0,
        "last": pytest.approx(now() - 500),
    }
    assert not [r for r in runtime.journal if r["event"] == "resident_saw_stray"]


async def test_the_hungry_and_a_closed_curtain_come_first(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    offer(runtime)
    later(clock, 30)
    for member in runtime.apartment.residents.values():
        member.hunger = member.energy = 10
        member.needs_updated_at = now()
    runtime._tick(dt_util.utcnow())
    assert not runtime._visitor_looks
    hass.states.async_set("cover.example", "closed", {"device_class": "curtain"})
    for window in windows(runtime):
        runtime.async_set_window_shade(window.id, "curtain")
        runtime.async_bind_object("shade", f"{window.id}:curtain", "cover.example")
    tick(runtime)
    assert not runtime._visitor_looks


async def test_a_working_mower_keeps_it_away_and_sends_it_off(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    hass.states.async_set("lawn_mower.example", "docked")
    runtime.async_set_request_settings({"lawn_mower_entity": "lawn_mower.example"})
    offer(runtime)
    watch(clock, runtime)
    assert runtime._visitor_looks
    hass.states.async_set("lawn_mower.example", "mowing")
    await hass.async_block_till_done()
    assert not [s for s in runtime.events.active if s.kind == "stray"]
    assert [r for r in runtime.journal if r["event"] == "resident_saw_stray"]
    assert not runtime._stray_may_come()


async def test_friendship_grows_and_is_remembered_once(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    levels = []
    for _ in range(9):
        scene = offer(runtime)
        levels.append(scene.level)
        watch(clock, runtime)
        later(clock, 2 * 86400)
        tick(runtime)
    assert levels == [0, 0, 1, 1, 1, 1, 2, 2, 2]
    kept = [m for m in runtime.memories if m.get("kind") == "stray_friend"]
    assert [(m["resident_id"], m["count"]) for m in kept] == [(PERSON, 1)]


@pytest.mark.parametrize(
    "raw",
    [
        None,
        "cat",
        [],
        {"stray": "cat"},
        {"stray": {"visits": "3"}},
        {"stray": {"visits": True, "met": 4}},
        {"stray": {"visits": -1}},
        {7: {"visits": 1}},
    ],
)
async def test_a_broken_history_starts_over(hass, entry, clock, raw):
    apartment = entry.runtime_data.apartment
    assert WorldEvents.restore({"visitors": raw}, apartment, now()).visitors == {}


async def test_history_is_bounded_and_broken_visits_are_dropped(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    raw = {f"k{n}": {"visits": 10**9, "met": 10**12, "last": "x"} for n in range(20)}
    restored = WorldEvents.restore({"visitors": raw}, runtime.apartment, now())
    assert len(restored.visitors) == visitors.MAX_VISITORS
    assert restored.visitors["k0"] == {"visits": 999, "met": 999, "last": 0}

    assert offer(runtime)
    saved = runtime.events.dump()
    assert WorldEvents.restore(saved, runtime.apartment, now()).active
    for key, value in (("visit", "2"), ("level", 9), ("level", None), ("seed", "x")):
        broken = json.loads(json.dumps(saved))
        broken["active"][0][key] = value
        assert not WorldEvents.restore(broken, runtime.apartment, now()).active
    for window in windows(runtime):
        del runtime.apartment.openings[window.id]
    assert not WorldEvents.restore(saved, runtime.apartment, now()).active


async def test_a_watcher_steps_away_from_a_spot_another_plan_takes(hass, entry, clock):
    runtime = entry.runtime_data
    home(runtime)
    offer(runtime)
    watch(clock, runtime)
    plans = preview(runtime, now(), runtime._lit_rooms())
    look = runtime._visitor_looks[PERSON]
    for plan in plans:
        if plan["id"] == CAT:
            plan.update(x=look["x"], y=look["y"], current_room_id="home")
    runtime._watch_visitor(plans, now())
    assert PERSON not in runtime._visitor_looks
