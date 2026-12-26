"""Potted plants that follow a real soil-moisture sensor (HA-07)."""

import json
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import ServiceRegistry, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import Apartment, Furniture
from custom_components.homelife.const import SIGNAL_ROOM
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.plants import (
    CHECK,
    CHECK_EVERY,
    CHECK_LIMIT,
    CHECK_SECONDS,
    CHEER,
    CHEER_SECONDS,
    SETTLE_SECONDS,
    STALE_SECONDS,
    WATER_QUIET,
)
from custom_components.homelife.room import PUBLISH_DEBOUNCE
from custom_components.homelife.routine import next_routine_wake

from .helpers import _advance, _command, _set_state

SENSOR = "sensor.soil_probe"
NAME = "Very Private Soil Name"
MOMENT = datetime(2026, 11, 4, 20, 0, tzinfo=UTC)


@pytest.fixture
async def clock(hass, entry, freezer):
    freezer.move_to(MOMENT)
    await _set_state(hass, "on")  # a lit room: nobody is busy coping with the dark
    # No window bird or parcel: whether one comes depends on the random world ID, and
    # an event's participant is rightly not shown looking at a pot.
    entry.runtime_data.events.offer = lambda *args, **kwargs: None
    return freezer


def put(hass, value, entity=SENSOR, unit="%", device_class="moisture"):
    attributes = {"device_class": device_class, "friendly_name": NAME}
    if unit:
        attributes["unit_of_measurement"] = unit
    hass.states.async_set(entity, str(value), attributes)


async def change(hass, value, **kwargs):
    put(hass, value, **kwargs)
    await hass.async_block_till_done()


def person(runtime, name="Ana", kind="person_casual"):
    # Nothing elsewhere to cook or wash, so everyone is free in the living room.
    for item_id, item in list(runtime.apartment.furniture.items()):
        if item.room_id != "home" or item.kind == "desk":  # no project to protect
            del runtime.apartment.furniture[item_id]
    before = set(runtime.apartment.residents)
    runtime.async_add_resident(name, kind, "home")
    (who,) = set(runtime.apartment.residents) - before
    member = runtime.apartment.residents[who]
    member.energy = member.hunger = member.fun = 100
    return who


def pot(runtime, item_id="pot"):
    item = runtime.apartment.furniture[item_id] = Furniture(
        item_id, "home", "plant", 40, 40
    )
    return item


async def linked(hass, runtime, value=50, entity=SENSOR, item_id="pot"):
    item = pot(runtime, item_id)
    await change(hass, value, entity=entity)
    runtime.async_bind_object("furniture", item.id, entity)
    await hass.async_block_till_done()
    return item


def now():
    return dt_util.utcnow().timestamp()


def stage(runtime, item_id="pot"):
    return runtime.snapshot(now())["apartment"]["bindings"][f"furniture:{item_id}"][
        "soil_stage"
    ]


def views(runtime):
    return {
        view["id"]: view
        for view in runtime._resident_members_snapshot(now(), runtime._lit_rooms())
    }


def doing(runtime, activity):
    return [who for who, v in views(runtime).items() if v["activity"] == activity]


async def wait(hass, clock, seconds):
    await _advance(hass, clock, seconds)


async def test_stages_and_hysteresis(hass, entry, clock):
    runtime = entry.runtime_data
    await linked(hass, runtime, 30)
    assert stage(runtime) == "fine"
    for value, expected in (
        (20, "fine"),
        (19, "dry"),
        (9, "parched"),
        (13, "dry"),
        (17, "dry"),
        (21, "dry"),
        (24, "dry"),
        (25, "fine"),
        (22, "fine"),
    ):
        await wait(hass, clock, 3700)  # slow changes, never a watering
        await change(hass, value)
        assert stage(runtime) == expected, value


@pytest.mark.parametrize(
    ("value", "kwargs"),
    [
        ("unavailable", {}),
        ("unknown", {}),
        ("wet", {}),
        ("nan", {}),
        (101, {}),
        (-1, {}),
        (5, {"unit": None}),
        (5, {"unit": "raw"}),
        (5, {"device_class": "humidity"}),
    ],
)
async def test_unusable_readings_show_nothing(hass, entry, clock, value, kwargs):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 50)
    await change(hass, value, **kwargs)
    assert stage(runtime) is None
    assert doing(runtime, CHECK) == doing(runtime, CHEER) == []


async def test_leak_sensor_is_not_soil(hass, entry, clock):
    runtime = entry.runtime_data
    pot(runtime)
    hass.states.async_set("binary_sensor.leak", "on", {"device_class": "moisture"})
    runtime.async_bind_object("furniture", "pot", "binary_sensor.leak")
    assert stage(runtime) is None
    assert not runtime._plant_sensors


async def test_stale_until_reported_again(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 9)
    assert stage(runtime) == "parched"
    clock.tick(STALE_SECONDS + 1)
    assert stage(runtime) is None
    put(hass, 9)  # the same value, only reported
    assert stage(runtime) == "parched"


async def test_value_present_at_startup_waits_for_a_report(hass, entry, clock):
    runtime = entry.runtime_data
    await linked(hass, runtime, 9)
    await hass.config_entries.async_reload(entry.entry_id)
    runtime = entry.runtime_data
    assert stage(runtime) is None
    put(hass, 9)  # restored or retained while HA is still starting
    assert stage(runtime) is None
    clock.tick(SETTLE_SECONDS + 1)
    put(hass, 9)
    assert stage(runtime) == "parched"


async def test_dry_pot_is_checked_by_one_person_a_few_times(hass, entry, clock):
    runtime = entry.runtime_data
    first, second = person(runtime), person(runtime, "Bo")
    person(runtime, "Cat", "cat")
    item = await linked(hass, runtime, 50)
    assert doing(runtime, CHECK) == []
    with patch.object(ServiceRegistry, "async_call") as service:
        await change(hass, 10)
        starts = 0
        for _ in range(CHECK_LIMIT + 3):
            checking = doing(runtime, CHECK)
            if checking:
                starts += 1
                [who] = checking
                assert who in (first, second)
                view = views(runtime)[who]
                assert view["furniture_id"] == item.id
            await wait(hass, clock, CHECK_SECONDS + 1)
            assert doing(runtime, CHECK) == []
            await wait(hass, clock, CHECK_EVERY)
            for who in (first, second):
                member = runtime.apartment.residents[who]
                member.energy = member.hunger = member.fun = 100
            put(hass, 10)  # the sensor keeps reporting
            runtime._refresh_notices(now())
    assert 1 <= starts <= CHECK_LIMIT
    service.assert_not_called()


async def test_one_watering_is_cheered_once(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    person(runtime, "Bo")
    await linked(hass, runtime, 10)
    cheers = 0
    seen = None
    # Poured in steps, then a noisy probe for hours afterwards.
    for value in (13, 17, 24, 33, 40, 34, 41, 35, 41, 34, 40):
        await wait(hass, clock, 300)
        await change(hass, value)
        cheering = doing(runtime, CHEER)
        assert len(cheering) <= 1
        current = runtime._plant_looks.get(cheering[0]) if cheering else None
        if current and current["until"] != seen:
            seen = current["until"]
            cheers += 1
    assert cheers == 1
    assert stage(runtime) == "fine"


async def test_watering_again_much_later_is_cheered_again(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 30)
    await change(hass, 40)
    assert doing(runtime, CHEER) == [who]
    clock.tick(WATER_QUIET + 1)
    member = runtime.apartment.residents[who]
    member.energy = member.hunger = member.fun = 100
    member.needs_updated_at = now()
    put(hass, 30)
    await hass.async_block_till_done()
    await change(hass, 45)
    assert doing(runtime, CHEER) == [who]


async def test_slow_rise_is_not_watering(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 30)
    for value in (32, 34, 36, 38, 40):
        await wait(hass, clock, 1900)
        await change(hass, value)
        assert doing(runtime, CHEER) == []


@pytest.mark.parametrize("gap", ["unavailable", "unknown", "junk"])
async def test_reconnect_is_not_watering(hass, entry, clock, gap):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 10)
    await change(hass, gap)
    await change(hass, 40)
    await change(hass, 60)  # a restored value followed by the live one
    assert not runtime._cheers and doing(runtime, CHEER) == []


async def test_first_value_and_restart_are_not_watering(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    pot(runtime)
    await change(hass, 10)
    runtime.async_bind_object("furniture", "pot", SENSOR)
    await hass.config_entries.async_reload(entry.entry_id)
    runtime = entry.runtime_data
    await change(hass, 60)
    clock.tick(SETTLE_SECONDS + 1)
    await change(hass, 90)  # the old value was written while HA was starting
    assert not runtime._cheers and doing(runtime, CHEER) == []


async def test_value_after_a_dead_sensor_is_not_watering(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 10)
    clock.tick(STALE_SECONDS + 1)
    await change(hass, 60)
    assert not runtime._cheers


async def test_no_pretend_watering_of_a_linked_pot(hass, entry, clock):
    runtime = entry.runtime_data
    for name in ("Ana", "Bo", "Cy"):
        person(runtime, name)
    pot(runtime)

    def waterings():
        seen = 0
        for slot in range(400):
            plans = runtime._evaluate_residents(
                MOMENT.timestamp() + 55 * slot, {"home"}, update_plan=False
            )
            seen += sum(plan["activity"] == "water_plant" for plan in plans)
        return seen

    assert waterings()
    for entity, value in (
        (SENSOR, "30"),
        (SENSOR, "unavailable"),
        ("switch.lamp_plug", "on"),
    ):
        hass.states.async_set(entity, value)
        runtime.async_bind_object("furniture", "pot", entity)
        assert waterings() == 0
    runtime.async_bind_object("furniture", "pot", None)
    assert waterings()


async def test_same_device_sensor_is_found(hass, entry, clock):
    from homeassistant.helpers import device_registry as dr
    from homeassistant.helpers import entity_registry as er
    from pytest_homeassistant_custom_component.common import MockConfigEntry

    owner = MockConfigEntry(domain="test")
    owner.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=owner.entry_id, identifiers={("test", "pot")}
    )
    registry = er.async_get(hass)
    battery = registry.async_get_or_create(
        "sensor", "test", "b", device_id=device.id, original_device_class="battery"
    )
    soil = registry.async_get_or_create(
        "sensor", "test", "s", device_id=device.id, original_device_class="moisture"
    )
    runtime = entry.runtime_data
    pot(runtime)
    hass.states.async_set(battery.entity_id, "80", {"device_class": "battery"})
    put(hass, 9, entity=soil.entity_id)
    runtime.async_bind_object("furniture", "pot", battery.entity_id)
    assert stage(runtime) == "parched"


async def test_look_is_screen_only(hass, entry, clock):
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    who = person(runtime)
    await linked(hass, runtime, 40)
    plans = runtime._evaluate_residents(now(), runtime._lit_rooms(), update_plan=False)
    saved = json.dumps(runtime._storage_data())
    await change(hass, 10)
    assert doing(runtime, CHECK) == [who]
    clock.tick(CHECK_SECONDS + 1)
    await change(hass, 60)
    assert doing(runtime, CHEER) == [who]
    runtime._tick(dt_util.utcnow())
    observe(runtime, now(), plans, {})
    stored = json.dumps(runtime._storage_data())
    for text in (stored, json.dumps(runtime.decision_history), saved):
        for secret in (CHECK, CHEER, NAME, "soil_stage"):
            assert secret not in text
    assert SENSOR not in json.dumps(runtime.decision_history)
    for member in runtime.apartment.residents.values():
        assert member.planned_activity not in (CHECK, CHEER)
    assert SENSOR not in json.dumps(runtime.memories)
    assert SENSOR not in json.dumps(runtime.journal)


async def test_look_goes_with_the_pot_and_the_link(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 10)
    assert doing(runtime, CHECK) == [who]
    runtime.async_bind_object("furniture", "pot", None)
    assert doing(runtime, CHECK) == []
    runtime.async_bind_object("furniture", "pot", SENSOR)
    clock.tick(1)
    runtime._refresh_notices(now())
    assert doing(runtime, CHECK) == [who]
    runtime.async_remove_furniture("pot")
    assert doing(runtime, CHECK) == []
    assert not runtime._soil and not runtime._plant_sensors


async def test_threshold_is_saved_checked_and_removed(
    hass, entry, clock, hass_ws_client, hass_admin_user
):
    runtime = entry.runtime_data
    client = await hass_ws_client(hass)
    await linked(hass, runtime, 30)
    assert stage(runtime) == "fine"

    async def choose(value, item="pot"):
        return await _command(
            client, "set_soil_threshold", item_id=item, threshold=value
        )

    assert (await choose(40))["success"]
    assert stage(runtime) == "dry"
    binding = runtime.snapshot(now())["apartment"]["bindings"]["furniture:pot"]
    assert binding["soil_threshold"] == 40
    for bad in (0, 96, 20.5, "30", True, None):
        assert not (await choose(bad))["success"], bad
    assert not (await choose(30, "missing"))["success"]
    runtime.apartment.furniture["rug"] = Furniture("rug", "home", "rug", 60, 60)
    assert not (await choose(30, "rug"))["success"]

    data = runtime.apartment.dump()
    assert Apartment.restore(data).soil_thresholds == {"pot": 40}
    for broken in ("x", {"pot": 0}, {"pot": "40"}, {"pot": True}, {"gone": 40}):
        data["soil_thresholds"] = broken
        assert Apartment.restore(data).soil_thresholds == {}

    hass_admin_user.groups = []
    assert (await choose(30))["error"]["code"] == "unauthorized"
    runtime.async_remove_furniture("pot")
    assert runtime.apartment.soil_thresholds == {}


async def test_a_pot_linked_while_being_watered_is_left_alone(hass, entry, clock):
    """Watering begun on a pretend pot does not go on once it is a real one."""
    runtime = entry.runtime_data
    who = person(runtime)
    # Mori is asleep in the dark and leaves the watering to the other one.
    runtime.apartment.residents["mori"].energy = 30
    item = pot(runtime)
    for _ in range(8):
        await wait(hass, clock, 55)
        runtime._advance_world(now())
        if doing(runtime, "water_plant"):
            break
    assert doing(runtime, "water_plant") == [who]
    await change(hass, 10)
    runtime.async_bind_object("furniture", item.id, SENSOR)
    assert doing(runtime, "water_plant") == []
    assert doing(runtime, CHECK) == [who]


@pytest.mark.parametrize(("value", "activity"), [(10, CHECK), (90, CHEER)])
async def test_only_somebody_shown_doing_it_uses_up_a_look(
    hass, entry, clock, value, activity
):
    """Somebody the next settlement of needs puts to sleep is not picked."""
    runtime = entry.runtime_data
    tired = person(runtime)
    await linked(hass, runtime, 40)
    member = runtime.apartment.residents[tired]
    settle = runtime._advance_world

    def tire(*args, **kwargs):
        member.energy = 5
        return settle(*args, **kwargs)

    with patch.object(runtime, "_advance_world", tire):
        await change(hass, value)
        assert doing(runtime, activity) == []
    assert not runtime._plant_looks and not runtime._soil_checks
    assert bool(runtime._cheers) == (activity == CHEER)
    member.energy = 100
    member.planned_activity = None
    assert doing(runtime, activity) == [tired]


@pytest.mark.parametrize(
    ("value", "activity", "seconds"),
    [(10, CHECK, CHECK_SECONDS), (90, CHEER, CHEER_SECONDS)],
)
async def test_a_look_ends_on_screen_when_its_time_is_up(
    hass, entry, clock, hass_ws_client, value, activity, seconds
):
    """Through the real timer: the screen is sent the end without another change."""
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 40)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "homelife/subscribe"})
    assert (await client.receive_json())["success"]
    await client.receive_json()
    seen = []
    unsubscribe = async_dispatcher_connect(
        hass,
        SIGNAL_ROOM,
        callback(
            lambda data: seen.extend(
                (now(), row["activity"])
                for row in data["apartment"]["residents"]
                if row["id"] == who
            )
        ),
    )
    # Right after a movement tick, so none falls inside the look to end it late.
    await wait(hass, clock, next_routine_wake(now()) - now() + 1)
    started = now()
    await change(hass, value)
    await wait(hass, clock, PUBLISH_DEBOUNCE)
    assert seen[-1][1] == activity
    await wait(hass, clock, seconds - PUBLISH_DEBOUNCE - 1)
    assert seen[-1][1] == activity
    await wait(hass, clock, 2)
    assert seen[-1][1] != activity and seen[-1][0] <= started + seconds + 2
    unsubscribe()
