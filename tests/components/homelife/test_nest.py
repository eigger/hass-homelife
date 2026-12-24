"""A bird's nest outside a window and the chick's first flight (NEST-01)."""

# ruff: noqa: F811 - pytest fixtures are imported and then named as arguments

import json
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import ServiceRegistry
from homeassistant.util import dt as dt_util

from custom_components.homelife import nest
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.world_events import Opportunity

from .test_pet_devices import clock, later, now, pet, rest  # noqa: F401

PERSON = "ann"
CAT = "tom"
APRIL = datetime(2027, 4, 5, 12, tzinfo=UTC)


@pytest.fixture
def spring(hass, clock):
    clock.move_to(APRIL)
    hass.config.latitude = 37
    return clock


def window(runtime):
    return next(o for o in runtime.apartment.openings.values() if o.kind == "window")


def home(runtime):
    runtime.world_id = "a" * 32
    pet(runtime, PERSON, "person_casual")
    pet(runtime, CAT)


def offer(runtime, kind):
    """One half hour's draw for one kind of site alone, on the real clock rules."""
    events = runtime.events
    stub = events.__dict__.pop("offer", None)
    events.slot = -1
    events.next_response = 0
    events.cooldowns.clear()
    target = window(runtime)
    # The draw of the window bird is one in ten: try half hours until it is taken.
    for attempt in range(400):
        events.slot = -1
        events.offer(
            runtime.apartment,
            f"{attempt:032d}" if kind == "bird" else runtime.world_id,
            now(),
            [Opportunity(kind, target.room_id, target.id)],
        )
        if kind != "bird" or any(s.kind == kind for s in events.active):
            break
    if stub:
        events.offer = stub
    return next((s for s in events.active if s.kind == kind), None)


def tick(runtime):
    rest(runtime)
    for member in runtime.apartment.residents.values():
        member.room_id = window(runtime).room_id
    runtime._tick(dt_util.utcnow())


def bird_visit(clock, runtime):
    assert offer(runtime, "bird")
    tick(runtime)
    later(clock, 600)
    tick(runtime)


def build(clock, runtime):
    home(runtime)
    for _ in range(nest.MIN_VISITS):
        bird_visit(clock, runtime)
        later(clock, 86400)


def ripen(clock, runtime):
    build(clock, runtime)
    later(clock, 6 * 86400)
    tick(runtime)


async def test_the_nest_follows_the_window_birds_visits_in_spring(hass, entry, spring):
    runtime = entry.runtime_data
    home(runtime)
    bird_visit(spring, runtime)
    assert not runtime.events.nest
    later(spring, 86400)
    bird_visit(spring, runtime)
    assert runtime.events.visitors["bird"]["visits"] == 2
    assert runtime.events.nest["window"] == window(runtime).id
    stages = [runtime._nest_view(now())["stage"]]
    for _ in range(3):
        later(spring, 2 * 86400)
        stages.append(runtime._nest_view(now())["stage"])
    assert stages == ["building", "eggs", "chicks", "ready"]
    # The nest takes no place in the event clock.
    assert not runtime.events.active
    before = runtime.events.dump()
    view = runtime.snapshot(now())["events"]["nest"]
    assert view["target"] == window(runtime).id
    assert runtime.events.dump() == before


@pytest.mark.parametrize(
    ("latitude", "month", "expected"),
    [(37, 7, False), (37, 5, True), (-33, 4, False), (-33, 10, True), (None, 4, True)],
)
async def test_only_a_local_spring_with_time_left_begins_a_nest(
    hass, entry, clock, latitude, month, expected
):
    hass.config.latitude = latitude
    clock.move_to(datetime(2027, month, 5, 12, tzinfo=UTC))
    runtime = entry.runtime_data
    build(clock, runtime)
    assert bool(runtime.events.nest) is expected


async def test_late_spring_is_too_late(hass, entry, clock):
    hass.config.latitude = 37
    clock.move_to(datetime(2027, 5, 24, 12, tzinfo=UTC))
    runtime = entry.runtime_data
    build(clock, runtime)
    assert not runtime.events.nest


async def test_the_first_flight_waits_for_company_then_goes_anyway(hass, entry, spring):
    runtime = entry.runtime_data
    ripen(spring, runtime)
    plans = runtime._evaluate_residents(now(), runtime._lit_rooms(), update_plan=False)
    assert runtime._nest_sites(plans, now())
    assert not runtime._nest_sites([], now())
    later(spring, nest.PATIENCE)
    assert runtime._nest_sites([], now())


async def test_the_flight_shares_the_clocks_limits_and_goes_first(hass, entry, spring):
    runtime = entry.runtime_data
    ripen(spring, runtime)
    events = runtime.events
    events.day, events.count = APRIL.toordinal() + 100, 0
    stub = events.__dict__.pop("offer")
    target = window(runtime)
    sites = [
        Opportunity("parcel", target.room_id, target.room_id),
        Opportunity(nest.FLEDGE, target.room_id, target.id),
    ]
    events.day, events.count = datetime.fromtimestamp(now(), UTC).toordinal(), 3
    events.slot = -1
    events.offer(runtime.apartment, runtime.world_id, now(), sites)
    assert not events.active and not events.nest["flown"]
    events.count = 0
    events.next_response = 0
    events.slot = -1
    events.offer(runtime.apartment, runtime.world_id, now(), sites)
    assert [s.kind for s in events.active] == [nest.FLEDGE]
    assert events.count == 1 and events.next_response == now() + 1800
    assert events.nest["flown"] == now()
    events.offer = stub


async def test_watchers_see_the_flight_once_and_only_they_remember(hass, entry, spring):
    runtime = entry.runtime_data
    ripen(spring, runtime)
    runtime._nest_looks.clear()
    scene = offer(runtime, nest.FLEDGE)
    assert scene and runtime._nest_view(now())["stage"] == "empty"
    tick(runtime)
    assert not scene.witnesses
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with patch.object(ServiceRegistry, "async_call", spy):
        later(spring, scene.ends - now() - 60)
        tick(runtime)
        await hass.async_block_till_done()
    assert calls == []
    assert set(scene.witnesses) == {PERSON, CAT}
    plans = runtime._resident_members_snapshot(now(), runtime._lit_rooms())
    views = {row["id"]: row for row in plans}
    spots = {(views[who]["x"], views[who]["y"]) for who in (PERSON, CAT)}
    assert len(spots) == 2
    assert all(views[who]["activity"] == "window" for who in (PERSON, CAT))
    sample = observe(
        runtime,
        now(),
        runtime._evaluate_residents(now(), runtime._lit_rooms(), update_plan=False),
        {},
    )
    issues = query(sample, "validate_world", {})["items"]
    assert not [row for row in issues if row.get("event_id") == scene.id]
    later(spring, 100)
    tick(runtime)
    tick(runtime)
    rows = [r for r in runtime.journal if r["event"] == "resident_saw_fledge"]
    assert [(r["resident_id"], r["detail"]) for r in rows] == [(PERSON, scene.id)]
    kept = [m for m in runtime.memories if m.get("kind") == "first_flight"]
    assert [m["resident_id"] for m in kept] == [PERSON]
    assert runtime._nest_view(now())["stage"] == "empty"
    assert not runtime._nest_sites(plans, now())


async def test_a_flight_while_off_is_not_retold_and_a_past_spring_is_cleared(
    hass, entry, spring
):
    runtime = entry.runtime_data
    ripen(spring, runtime)
    assert offer(runtime, nest.FLEDGE)
    saved = json.loads(json.dumps(runtime._storage_data()))
    later(spring, 86400)
    runtime._restore_world(saved, now())
    assert not runtime.events.active
    assert runtime._nest_view(now())["stage"] == "empty"
    assert not [r for r in runtime.journal if r["event"] == "resident_saw_fledge"]
    later(spring, 90 * 86400)
    assert runtime._nest_view(now()) is None
    tick(runtime)
    assert runtime.events.nest == {}


async def test_a_removed_window_moves_the_nest_and_retries_a_cut_flight(
    hass, entry, spring
):
    runtime = entry.runtime_data
    ripen(spring, runtime)
    first = window(runtime)
    assert offer(runtime, nest.FLEDGE)
    del runtime.apartment.openings[first.id]
    tick(runtime)
    assert not runtime.events.active and not runtime.events.nest["flown"]
    others = [o for o in runtime.apartment.openings.values() if o.kind == "window"]
    if others:
        assert runtime.events.nest["window"] == min(o.id for o in others)
    for opening in others:
        del runtime.apartment.openings[opening.id]
    assert runtime._nest_view(now()) is None


@pytest.mark.parametrize(
    "raw",
    [
        None,
        "nest",
        [],
        {"season": "2027:summer", "window": "w", "since": 1, "flown": 0},
        {"season": "2027:spring", "window": 3, "since": 1, "flown": 0},
        {"season": "2027:spring", "window": "w", "since": "soon", "flown": 0},
        {"season": "2027:spring", "window": "w", "since": 4e9, "flown": 0},
    ],
)
def test_a_broken_nest_is_dropped(raw):
    assert nest.clean_nest(raw, APRIL.timestamp()) == {}


def test_a_broken_flight_time_leaves_the_chick_unflown():
    raw = {"season": "2027:spring", "window": "w", "since": 10, "flown": "x"}
    assert nest.clean_nest(raw, 20)["flown"] == 0


async def test_now_and_then_somebody_looks_at_the_nest(hass, entry, spring):
    runtime = entry.runtime_data
    build(spring, runtime)
    later(spring, 4 * 86400)
    with patch.object(nest, "GLIMPSE_CHANCE", 1.0):
        given = 0
        for _ in range(8):
            later(spring, 1800)
            runtime._nest_looks.clear()
            tick(runtime)
            given += len(runtime._nest_looks)
    assert given == nest.GLIMPSES_PER_DAY
    assert not [m for m in runtime.memories if m.get("kind") == "first_flight"]
