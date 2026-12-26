"""The automatic feeder and litter box that follow real devices (HA-13)."""

import json
import logging
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from homeassistant.core import Context, ServiceRegistry
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import Furniture
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.pet_devices import (
    FEEDER_QUIET,
    GATHER,
    GATHER_SECONDS,
    INSPECT,
    LITTER_QUIET,
    classify,
)
from custom_components.homelife.world_events import WorldEvents

from .helpers import _set_state
from .test_memo_board import views

# A time outside the pretend feeding hours (8 and 18).
NOON = datetime(2026, 6, 10, 12, 30, tzinfo=UTC)
NAME = "Very Private Pet Feeder"


@pytest.fixture
async def clock(hass, entry, freezer):
    await hass.config.async_set_time_zone("UTC")
    freezer.move_to(NOON)
    await _set_state(hass, "on")
    runtime = entry.runtime_data
    # Set up ran on the real clock: a tick that fell due since may have dated the event
    # clock after NOON, and it then refuses every offer as one from the past.
    runtime.events = WorldEvents()
    runtime.events.offer = lambda *args, **kwargs: None
    for item_id, item in list(runtime.apartment.furniture.items()):
        if item.room_id != "home" or item.kind in ("desk", "bed", "chair"):
            del runtime.apartment.furniture[item_id]
    return freezer


def now():
    return dt_util.utcnow().timestamp()


def pet(runtime, name, kind="cat"):
    before = set(runtime.apartment.residents)
    runtime.async_add_resident(name, kind, "home")
    (who,) = set(runtime.apartment.residents) - before
    # A fixed ID: what a pet does depends on it, and a random one would make runs differ.
    member = runtime.apartment.residents.pop(who)
    member.id = name
    runtime.apartment.residents[name] = member
    rest(runtime)
    return name


def rest(runtime):
    """Nobody is tired, hungry or holding on to what they did a moment ago."""
    for member in runtime.apartment.residents.values():
        member.energy = member.hunger = member.fun = 100
        member.needs_updated_at = now()
        member.planned_activity = None


def add(runtime, kind, item_id=None, x=40, y=40):
    item_id = item_id or kind
    runtime.apartment.furniture[item_id] = Furniture(item_id, "home", kind, x, y)
    return item_id


def device(hass, *specs):
    """Entities of one device: (platform, domain, translation key, device class)."""
    entry = MockConfigEntry(domain="example_pet", title="Pet device")
    entry.add_to_hass(hass)
    registered = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("example_pet", str(id(specs)))}
    )
    registry = er.async_get(hass)
    return [
        registry.async_get_or_create(
            domain,
            platform,
            f"{id(specs)}-{index}",
            device_id=registered.id,
            translation_key=key,
            original_device_class=cls,
        ).entity_id
        for index, (platform, domain, key, cls) in enumerate(specs)
    ]


FED = ("litterrobot", "sensor", "last_feeding", "timestamp")
FEEDING = ("tuya", "binary_sensor", "feeding", None)
FOOD = ("petlibro", "binary_sensor", "food_low", "problem")
STATUS = ("litterrobot", "sensor", "status_code", "enum")
CYCLE = ("litterrobot", "vacuum", "litter_box", None)


async def put(hass, entity, value, **attrs):
    hass.states.async_set(entity, str(value), {"friendly_name": NAME, **attrs})
    await hass.async_block_till_done()


def stamp(ago=0.0):
    return datetime.fromtimestamp(now() - ago, UTC).isoformat()


async def link(hass, runtime, item_id, entity):
    runtime.async_bind_object("furniture", item_id, entity)
    await hass.async_block_till_done()


def doing(runtime, activity):
    return sorted(
        who for who, view in views(runtime).items() if view["activity"] == activity
    )


def info(runtime, item_id):
    return runtime._apartment_snapshot(now())["bindings"][f"furniture:{item_id}"]


async def timed_feeder(hass, runtime, *specs):
    entities = device(hass, *(specs or (FED,)))
    item = add(runtime, "pet_feeder")
    await put(hass, entities[0], stamp(3600))
    await link(hass, runtime, item, entities[0])
    return item, entities


def later(clock, seconds):
    clock.tick(timedelta(seconds=seconds))


# --------------------------------------------------------------------------- roles


def test_only_the_table_and_standard_direct_links_have_a_role():
    assert (
        classify(
            "sensor", "timestamp", "last_feeding", "litterrobot", "pet_feeder", False
        )
        == "fed"
    )
    assert (
        classify("vacuum", None, "litter_box", "litterrobot", "litter_box", False)
        == "cycle"
    )
    # A time of the next meal, a weight and an amount are never picked.
    for key, cls in (
        ("next_feeding", "timestamp"),
        ("pet_weight", "weight"),
        ("food_dispensed_today", None),
        ("visits_today", None),
    ):
        assert classify("sensor", cls, key, "litterrobot", "pet_feeder", True) is None
    # A feeder's signal is no litter box signal.
    assert (
        classify(
            "sensor", "timestamp", "last_feeding", "litterrobot", "litter_box", False
        )
        is None
    )
    # Something linked by hand with no integration behind it: only standard ones.
    assert classify("sensor", "timestamp", None, "", "pet_feeder", True) == "fed"
    assert classify("sensor", "timestamp", None, "", "pet_feeder", False) is None
    assert classify("binary_sensor", "running", None, "", "pet_feeder", True)
    assert classify("binary_sensor", "motion", None, "", "pet_feeder", True) is None
    assert classify("vacuum", None, None, "", "litter_box", True) == "cycle"


# --------------------------------------------------------------------------- feeding


async def test_a_new_feeding_calls_up_to_three_pets_once(hass, entry, clock):
    runtime = entry.runtime_data
    pets = {
        pet(runtime, name, kind)
        for name, kind in (("a", "cat"), ("b", "dog"), ("c", "fox"), ("d", "cat"))
    }
    item, (entity,) = await timed_feeder(hass, runtime)
    assert doing(runtime, GATHER) == []  # linking says nothing
    rest(runtime)
    await put(hass, entity, stamp(5))
    found = views(runtime)
    gathered = [v for v in found.values() if v["activity"] == GATHER]
    assert len(gathered) == 3 and {v["id"] for v in gathered} <= pets
    assert sorted(v["seat_index"] for v in gathered) == [0, 1, 2]
    assert {v["furniture_id"] for v in gathered} == {item}
    assert runtime._wake_at <= now() + GATHER_SECONDS
    # The same meal again, and another within the quiet time, call nobody else.
    later(clock, GATHER_SECONDS + 1)
    rest(runtime)
    await put(hass, entity, stamp(1))
    assert doing(runtime, GATHER) == []
    later(clock, FEEDER_QUIET)
    rest(runtime)
    await put(hass, entity, stamp(1))
    assert len(doing(runtime, GATHER)) == 3


@pytest.mark.parametrize(
    "values",
    [
        ["unavailable", "fresh"],
        ["unknown", "fresh"],
        ["older"],
        ["future"],
        ["stale"],
        ["2026-06-10 12:30:00", "fresh"],  # no time zone before it
        ["naive"],
        ["12", "nan", "feeding", ""],
    ],
)
async def test_what_is_not_a_new_feeding(hass, entry, clock, values):
    runtime = entry.runtime_data
    pet(runtime, "a")
    item, (entity,) = await timed_feeder(hass, runtime)
    await put(hass, entity, stamp(700))
    later(clock, 1)
    for value in values:
        value = {
            "fresh": stamp(1),
            "older": stamp(900),
            "future": stamp(-3600),
            "stale": stamp(650),
            "naive": "2026-06-10 12:29:59",
        }.get(value, value)
        rest(runtime)
        await put(hass, entity, value)
        assert doing(runtime, GATHER) == []
    info(runtime, item)


async def test_a_feeding_contact_counts_on_its_rising_edge(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    (entity,) = device(hass, FEEDING)
    item = add(runtime, "pet_feeder")
    await put(hass, entity, "on")  # already feeding when linked
    await link(hass, runtime, item, entity)
    for value in ("unavailable", "on", "off"):
        rest(runtime)
        await put(hass, entity, value)
        assert doing(runtime, GATHER) == [], value
    assert info(runtime, item)["pet"] == {"kind": "pet_feeder", "status": "idle"}
    await put(hass, entity, "on")
    assert len(doing(runtime, GATHER)) == 1
    assert info(runtime, item)["pet"]["status"] == "feeding"


async def test_one_meal_told_twice_gathers_once(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    item, (timed, contact) = await timed_feeder(hass, runtime, FED, FEEDING)
    await put(hass, contact, "off")
    rest(runtime)
    await put(hass, contact, "on")
    assert len(doing(runtime, GATHER)) == 1
    later(clock, GATHER_SECONDS + 1)
    rest(runtime)
    await put(hass, timed, stamp(40))
    assert doing(runtime, GATHER) == []


async def test_low_food_is_shown_and_is_no_feeding(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    item, (timed, food) = await timed_feeder(hass, runtime, FED, FOOD)
    await put(hass, food, "off")
    rest(runtime)
    await put(hass, food, "on")
    assert doing(runtime, GATHER) == []
    assert info(runtime, item)["pet"]["status"] == "food_low"


async def test_only_an_awake_idle_pet_comes(hass, entry, clock):
    runtime = entry.runtime_data
    who = pet(runtime, "a")
    owner = runtime.apartment.residents
    item, (entity,) = await timed_feeder(hass, runtime)
    rest(runtime)
    owner[who].energy = 10  # about to sleep
    await put(hass, entity, stamp(2))
    assert doing(runtime, GATHER) == []
    # It waits a little for a free pet, then lets the moment pass.
    later(clock, 130)
    rest(runtime)
    assert doing(runtime, GATHER) == []


async def test_people_and_homes_without_pets_do_nothing(hass, entry, clock):
    runtime = entry.runtime_data
    item, (entity,) = await timed_feeder(hass, runtime)
    rest(runtime)
    await put(hass, entity, stamp(2))
    assert doing(runtime, GATHER) == []


async def test_a_changed_link_forgets_what_was_due(hass, entry, clock):
    runtime = entry.runtime_data
    who = pet(runtime, "a")
    item, (entity,) = await timed_feeder(hass, runtime)
    runtime.apartment.residents[who].energy = 10
    await put(hass, entity, stamp(2))
    await link(hass, runtime, item, None)
    await link(hass, runtime, item, entity)
    rest(runtime)
    assert doing(runtime, GATHER) == []


# --------------------------------------------------------------------------- litter


async def litter(hass, runtime, spec=STATUS, value="rdy"):
    (entity,) = device(hass, spec)
    item = add(runtime, "litter_box")
    await put(hass, entity, value)
    await link(hass, runtime, item, entity)
    return item, entity


async def test_one_visit_is_inspected_once_by_one_cat(hass, entry, clock):
    runtime = entry.runtime_data
    cats = {pet(runtime, "a"), pet(runtime, "b")}
    pet(runtime, "c", "dog")
    item, entity = await litter(hass, runtime)
    rest(runtime)
    await put(hass, entity, "cd")
    (who,) = doing(runtime, INSPECT)
    assert who in cats
    assert views(runtime)[who]["furniture_id"] == item
    # Waiting, cleaning and done of the same visit add nothing.
    for wait, code in ((60, "cst"), (1500, "ccp"), (180, "ccc"), (60, "rdy")):
        later(clock, wait)
        rest(runtime)
        await put(hass, entity, code)
        assert doing(runtime, INSPECT) == [], code
    later(clock, LITTER_QUIET + 1)
    # Alone, so that no other pet can be washing or playing with the cat just now.
    del runtime.apartment.residents["b"], runtime.apartment.residents["c"]
    rest(runtime)
    await put(hass, entity, "ccp")
    assert len(doing(runtime, INSPECT)) == 1


@pytest.mark.parametrize(
    "codes",
    [
        ["unavailable", "cd"],
        ["unknown", "ccp"],
        ["off"],
        ["dfs"],
        ["csf", "rdy"],
        ["12", "nan", ""],
    ],
)
async def test_what_is_no_use_of_the_box(hass, entry, clock, codes):
    runtime = entry.runtime_data
    pet(runtime, "a")
    item, entity = await litter(hass, runtime)
    for code in codes:
        later(clock, 5)
        rest(runtime)
        await put(hass, entity, code)
        assert doing(runtime, INSPECT) == [], code
    info(runtime, item)


async def test_no_cat_no_inspection(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a", "dog")
    item, entity = await litter(hass, runtime)
    rest(runtime)
    await put(hass, entity, "ccp")
    assert doing(runtime, INSPECT) == []


async def test_a_cleaning_cycle_as_a_vacuum_is_no_robot_vacuum(hass, entry, clock):
    runtime = entry.runtime_data
    cat = pet(runtime, "a")
    pet(runtime, "b", "dog")
    person = pet(runtime, "p", "person_casual")
    item, entity = await litter(hass, runtime, CYCLE, "docked")
    rest(runtime)
    await put(hass, entity, "cleaning", supported_features=0x2008)
    seen = {view["activity"] for view in views(runtime).values()}
    assert not seen & {"vacuum", "flee_vacuum", "chase_vacuum", "vacuum_help"}
    assert doing(runtime, INSPECT) == [cat]
    assert views(runtime)[person]["activity"] != "vacuum"
    binding = info(runtime, item)
    assert binding["pet"] == {"kind": "litter_box", "status": "cleaning"}
    assert binding["state"] == "ok"
    for key in ("vacuum_phase", "actions", "clean_rooms", "last_changed", "controls"):
        assert key not in binding


# --------------------------------------------------------------------------- control


@pytest.mark.parametrize(
    ("kind", "entity"),
    [
        ("pet_feeder", "switch.example"),
        ("litter_box", "switch.example"),
        ("litter_box", "vacuum.example"),
    ],
)
async def test_nothing_is_ever_controlled(hass, entry, clock, kind, entity):
    runtime = entry.runtime_data
    item = add(runtime, kind)
    hass.states.async_set(
        entity,
        "off" if entity.startswith("switch") else "docked",
        {"supported_features": 0x3FFF},
    )
    await link(hass, runtime, item, entity)
    with pytest.raises(HomeAssistantError, match="invalid_entity"):
        await runtime.async_toggle_object("furniture", item, context=Context())
    with pytest.raises(HomeAssistantError, match="invalid_entity"):
        await runtime.async_control_vacuum(item, entity, "start", context=Context())
    with pytest.raises(HomeAssistantError, match="unsupported_action"):
        await runtime.async_control_object(
            "furniture", item, entity, "brightness", 50, context=Context()
        )
    assert f"furniture:{item}" not in runtime._request_eligible()
    assert runtime.apartment.requestable_target(f"furniture:{item}") is None


@pytest.mark.parametrize(
    ("kind", "entity"),
    [
        ("pet_feeder", "button.example"),
        ("pet_feeder", "light.example"),
        ("pet_feeder", "vacuum.example"),
        ("litter_box", "fan.example"),
    ],
)
async def test_only_what_is_read_can_be_linked(hass, entry, clock, kind, entity):
    runtime = entry.runtime_data
    item = add(runtime, kind)
    hass.states.async_set(entity, "off")
    with pytest.raises(HomeAssistantError, match="invalid_entity"):
        runtime.async_bind_object("furniture", item, entity)


# --------------------------------------------------------------------------- routine


def meals(runtime, clock, hour, steps=("wait_meal", "feed")):
    """The pretend feeder steps shown over the ticks of a feeding hour."""
    clock.move_to(NOON.replace(day=11, hour=hour, minute=0))
    seen = set()
    for _ in range(4):
        rest(runtime)
        for member in runtime.apartment.residents.values():
            member.hunger = 40
        seen |= {v.get("pet_care_step") for v in views(runtime).values()} & set(steps)
        clock.tick(55)
    return seen


async def test_a_real_feeder_replaces_the_pretend_meal(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    item, (entity,) = await timed_feeder(hass, runtime)
    assert meals(runtime, clock, 8) == set()
    await put(hass, entity, "unavailable")
    assert meals(runtime, clock, 18)
    await link(hass, runtime, item, None)
    assert meals(runtime, clock, 8)


async def test_a_busy_real_box_is_left_alone(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    pet(runtime, "p", "person_casual")
    item, entity = await litter(hass, runtime)

    def used():
        seen = set()
        clock.move_to(NOON.replace(day=11, hour=12))
        for _ in range(120):
            rest(runtime)
            for view in views(runtime).values():
                if view["furniture_id"] == item:
                    seen.add(view.get("pet_care_step") or view.get("household_step"))
            clock.tick(55)
        return seen - {None}

    assert used() & {"dig", "cover", "scoop_litter"}
    for code in ("ccp", "cd"):
        await put(hass, entity, code)
        assert used() == set()


# --------------------------------------------------------------------------- privacy

# A weight to look for in what is kept. Plain digits turn up by chance in the IDs and
# real-clock timestamps of the same data; a sign and a decimal point do not.
WEIGHT = "-43.21"


async def test_quiet_private_and_no_service_call(hass, entry, clock, caplog):
    caplog.set_level(logging.DEBUG)
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    pet(runtime, "Mochi")
    item, (timed, food) = await timed_feeder(hass, runtime, FED, FOOD)
    box, status = await litter(hass, runtime)
    plans = runtime._evaluate_residents(now(), runtime._lit_rooms(), update_plan=False)
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    fed_at = stamp(3)
    with patch.object(ServiceRegistry, "async_call", spy):
        rest(runtime)
        await put(hass, timed, fed_at, weight=WEIGHT, pet_name="Mochi Secret")
        assert doing(runtime, GATHER)
        later(clock, 60)
        rest(runtime)
        await put(hass, status, "ccp", weight=float("nan"), visits=[1, {"a": 2}])
        assert doing(runtime, INSPECT)
        runtime._tick(dt_util.utcnow())
        await hass.async_block_till_done()
        observe(runtime, now(), plans, {})
    assert calls == []
    shown = json.dumps(runtime.snapshot(now())["apartment"]["bindings"])
    for secret in (fed_at, "ccp", WEIGHT, "Mochi Secret", "visits"):
        assert secret not in shown, secret
    stored = runtime._storage_data()
    stored["apartment"].pop("bindings")
    secrets = (GATHER, INSPECT, NAME, timed, food, status, fed_at, "Mochi Secret")
    for text in (
        json.dumps(stored),
        json.dumps(runtime.decision_history),
        json.dumps(runtime.memories),
        json.dumps(runtime.journal),
    ):
        for secret in (*secrets, WEIGHT):
            assert secret not in text, secret
    for member in runtime.apartment.residents.values():
        assert member.planned_activity not in (GATHER, INSPECT)
    ours = [r.getMessage() for r in caplog.records if "homelife" in r.name]
    for secret in (NAME, fed_at, "Mochi Secret", WEIGHT):
        assert not any(secret in message for message in ours), secret


async def test_objects_keep_their_link_and_are_removed(hass, entry, clock):
    runtime = entry.runtime_data
    item, (entity,) = await timed_feeder(hass, runtime)
    runtime.async_remove_furniture(item)
    assert f"furniture:{item}" not in runtime.apartment.bindings
    assert item not in runtime._pet_watch


async def test_the_devices_states_and_times_stay_out_of_the_room_sensors(
    hass, entry, clock
):
    runtime = entry.runtime_data
    fed, food, weight = device(
        hass, FED, FOOD, ("litterrobot", "sensor", "pet_weight", "weight")
    )
    item = add(runtime, "pet_feeder")
    fed_at = stamp(30)
    await put(hass, fed, fed_at)
    await put(hass, food, "off")
    await put(hass, weight, "4.2")
    area = ar.async_get(hass).async_create("Pet corner")
    device_id = er.async_get(hass).async_get(fed).device_id
    dr.async_get(hass).async_update_device(device_id, area_id=area.id)
    next(iter(runtime.apartment.spaces.values())).area_id = area.id
    runtime.async_bind_object("furniture", item, None)
    runtime._watch_light()

    def listed():
        shown = runtime.snapshot(now())
        rooms = [*shown["room_sensors"].values(), *shown["area_sensors"].values()]
        return {sensor["entity_id"] for sensors in rooms for sensor in sensors}

    assert {fed, weight} <= listed()
    await link(hass, runtime, item, fed)
    assert not listed() & {fed, food, weight}
    assert fed_at not in json.dumps(runtime.snapshot(now()), default=str)
    # Unlinked again, the home is as it was.
    await link(hass, runtime, item, None)
    assert {fed, weight} <= listed()
