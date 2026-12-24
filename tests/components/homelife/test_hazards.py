"""Water, smoke and gas notices, and the short look they call for (HA-06)."""

import json
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import ServiceRegistry, callback
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import Furniture
from custom_components.homelife.const import SIGNAL_ROOM, WorldPreset
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.hazards import (
    CLASSES,
    LOOK_COOLDOWN,
    LOOK_SECONDS,
    clean_hazards,
)
from custom_components.homelife.room import PUBLISH_DEBOUNCE
from custom_components.homelife.room_notices import MAX_NOTICES, clean_notice_state
from custom_components.homelife.routine import next_routine_wake

from .helpers import _advance, _command

SENSOR = "binary_sensor.water_probe"
NAME = "Very Private Probe Name"
MOMENT = datetime(2026, 11, 4, 20, 0, tzinfo=UTC)


@pytest.fixture
def clock(freezer):
    freezer.move_to(MOMENT)
    return freezer


def detect(hass, value, entity=SENSOR, kind="moisture"):
    hass.states.async_set(entity, value, {"device_class": kind, "friendly_name": NAME})


async def change(hass, value, **kwargs):
    detect(hass, value, **kwargs)
    await hass.async_block_till_done()


def awake(runtime, kind="person_casual", *, stay=True):
    """Give the home one rested person beside Mori, in the living room."""
    if stay:  # nothing elsewhere to visit, whatever the random resident ID
        for item_id, item in list(runtime.apartment.furniture.items()):
            if item.room_id != "home":
                del runtime.apartment.furniture[item_id]
    before = set(runtime.apartment.residents)
    runtime.async_add_resident("Ana", kind, "home")
    (who,) = set(runtime.apartment.residents) - before
    member = runtime.apartment.residents[who]
    member.energy = member.hunger = member.fun = 100
    return who


def link(hass, runtime, entity=SENSOR, kind="sofa"):
    """Link the sensor to a piece of furniture of the living room."""
    item = next(
        (i for i in runtime.apartment.furniture.values() if i.room_id == "home"), None
    )
    if item is None:
        item = runtime.apartment.furniture["s"] = Furniture("s", "home", kind, 40, 40)
    if hass.states.get(entity) is None:
        detect(hass, "off", entity)
    runtime.async_bind_object("furniture", item.id, entity)
    return item


def hazards(runtime):
    return [n for n in runtime._notices_snapshot() if n["kind"] == "hazard"]


def view(runtime, who):
    views = runtime._resident_members_snapshot(
        dt_util.utcnow().timestamp(), runtime._lit_rooms()
    )
    return next(v for v in views if v["id"] == who)


@pytest.mark.parametrize("kind", CLASSES)
async def test_detect_and_clear(hass, entry, clock, kind):
    runtime = entry.runtime_data
    link(hass, runtime)
    await change(hass, "on", kind=kind)
    [notice] = hazards(runtime)
    assert notice["resident_id"] is None
    assert notice["params"] == {
        "entity_id": SENSOR,
        "room_id": "home",
        "hazard": kind,
        "unknown": False,
    }
    await change(hass, "off", kind=kind)
    assert hazards(runtime) == []
    assert runtime.notice_state["hazards"] == {}


async def test_other_classes_and_unlinked_homes_say_nothing(hass, entry, clock):
    runtime = entry.runtime_data
    await change(hass, "on")
    assert hazards(runtime) == []
    link(hass, runtime)
    await change(hass, "on", kind="door")
    assert hazards(runtime) == []


@pytest.mark.parametrize("lost", ["unavailable", "unknown", None, "strange"])
async def test_lost_while_detecting_stays_unconfirmed(hass, entry, clock, lost):
    runtime = entry.runtime_data
    link(hass, runtime)
    # Losing a sensor that was not detecting says nothing.
    await change(hass, "unavailable")
    assert hazards(runtime) == []
    await change(hass, "on")
    [first] = hazards(runtime)
    if lost is None:
        hass.states.async_remove(SENSOR)
        await hass.async_block_till_done()
    else:
        await change(hass, lost)
    [unsure] = hazards(runtime)
    assert unsure["id"] == first["id"] and unsure["params"]["unknown"] is True
    await change(hass, "on")
    assert hazards(runtime) == [first]
    await change(hass, "off")
    assert hazards(runtime) == []


async def test_dismissal_lasts_as_long_as_the_detection(
    hass, entry, clock, hass_ws_client
):
    runtime = entry.runtime_data
    link(hass, runtime)
    await change(hass, "on")
    [notice] = hazards(runtime)
    client = await hass_ws_client()
    reply = await _command(client, "dismiss_notice", notice_id=notice["id"])
    assert reply["success"]
    for value in ("unavailable", "on", "unknown", "on"):
        await change(hass, value)
        assert hazards(runtime) == []
    reply = await _command(client, "dismiss_notice", notice_id=notice["id"])
    assert not reply["success"]
    await change(hass, "off")
    await change(hass, "on")
    [again] = hazards(runtime)
    assert again["id"] != notice["id"]


@pytest.mark.parametrize("dismissed", [False, True])
async def test_restart_keeps_each_sensor(hass, entry, clock, dismissed):
    runtime = entry.runtime_data
    link(hass, runtime)
    await change(hass, "on")
    [notice] = hazards(runtime)
    if dismissed:
        runtime.async_dismiss_notice(notice["id"])
    shown = [] if dismissed else [notice]
    await hass.config_entries.async_unload(entry.entry_id)
    # Not loaded yet when HomeLife comes back.
    hass.states.async_remove(SENSOR)
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    runtime = entry.runtime_data
    assert [n["id"] for n in hazards(runtime)] == [n["id"] for n in shown]
    assert all(n["params"]["unknown"] for n in hazards(runtime))
    await change(hass, "on")
    assert hazards(runtime) == shown
    # A restart finds nothing new, so nobody is called again.
    assert runtime._looks == {}
    await change(hass, "off")
    assert runtime.notice_state["hazards"] == {}


async def test_an_off_read_at_startup_clears(hass, entry, clock):
    runtime = entry.runtime_data
    link(hass, runtime)
    await change(hass, "on")
    await hass.config_entries.async_unload(entry.entry_id)
    detect(hass, "off")
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert hazards(entry.runtime_data) == []


def test_saved_values_are_filtered():
    good = {"id": "hz_1", "hazard": "gas", "room_id": "home"}
    cleaned = clean_hazards(
        {
            SENSOR: {**good, "dismissed": "yes", "unknown": 1, "name": NAME, "at": 5},
            "sensor.other": good,
            "binary_sensor.a": {**good, "hazard": "fire"},
            "binary_sensor.b": {**good, "id": 3},
            "binary_sensor.c": {**good, "room_id": None},
            "binary_sensor.d": [],
        }
    )
    assert cleaned == {SENSOR: {**good, "dismissed": False, "unknown": False}}
    for bad in (None, [], "x", 1):
        assert clean_hazards(bad) == {}
    # A save from before HA-06 has no such key at all.
    assert clean_notice_state({"windows_open": []})["hazards"] == {}


async def test_area_and_object_are_one_notice(hass, entry, clock):
    runtime = entry.runtime_data
    area = ar.async_get(hass).async_create("Utility")
    registry = er.async_get(hass)
    key = registry.async_get_or_create(
        "binary_sensor", "homelife", "leak", suggested_object_id="water_probe"
    ).entity_id
    assert key == SENSOR
    registry.async_update_entity(key, area_id=area.id)
    detect(hass, "off")
    runtime.async_set_room_area("home", area.id)
    await change(hass, "on")
    [first] = hazards(runtime)
    item = link(hass, runtime)
    assert hazards(runtime) == [first]
    # Unlinking the object leaves the area's sensor; unlinking both ends it.
    runtime.async_bind_object("furniture", item.id, None)
    assert hazards(runtime) == [first]
    runtime.async_set_room_area("home", None)
    await hass.async_block_till_done()
    assert hazards(runtime) == []
    assert runtime.notice_state["hazards"] == {}


@pytest.mark.parametrize("how", ["unlink", "delete"])
async def test_taking_the_link_away_ends_the_notice(hass, entry, clock, how):
    runtime = entry.runtime_data
    item = link(hass, runtime)
    await change(hass, "on")
    assert hazards(runtime)
    if how == "unlink":
        runtime.async_bind_object("furniture", item.id, None)
    else:
        runtime.async_remove_furniture(item.id)
    assert runtime.notice_state["hazards"] == {}
    assert runtime._looks == {}


async def test_nothing_newer_pushes_a_safety_notice_out(hass, entry, clock):
    runtime = entry.runtime_data
    link(hass, runtime)
    await change(hass, "on")
    now = dt_util.utcnow().timestamp()
    for index in range(MAX_NOTICES + 5):
        runtime._add_notice("adapted", "mori", {"coping": str(index)}, now)
    runtime.request_settings["quiet_hours"] = ["00:00", "23:59"]
    runtime.request_settings["daily_limit"] = 0
    notices = runtime._notices_snapshot()
    assert notices[0]["kind"] == "hazard"
    assert len(notices) == MAX_NOTICES + 1


async def test_the_awake_people_of_the_room_look_briefly(hass, entry, clock):
    runtime = entry.runtime_data
    who = awake(runtime)
    pet = awake(runtime, "cat")
    item = link(hass, runtime)
    calls = []
    with patch.object(
        ServiceRegistry, "async_call", side_effect=lambda *a, **k: calls.append(a)
    ):
        await change(hass, "on")
        looking = view(runtime, who)
        assert looking["activity"] == "safety_look"
        assert looking["furniture_id"] == item.id
        assert view(runtime, "mori")["activity"] != "safety_look"
        assert view(runtime, pet)["activity"] != "safety_look"
        assert runtime.apartment.residents[who].planned_activity != "safety_look"
        clock.tick(LOOK_SECONDS)
        assert view(runtime, who)["activity"] != "safety_look"
        # The detection goes on, and a flapping sensor does not call them again.
        await change(hass, "off")
        await change(hass, "on")
        assert view(runtime, who)["activity"] != "safety_look"
        clock.tick(LOOK_COOLDOWN)
        await change(hass, "off")
        await change(hass, "on")
        assert view(runtime, who)["activity"] == "safety_look"
        await change(hass, "off")
        assert view(runtime, who)["activity"] != "safety_look"
    assert calls == []


@pytest.mark.parametrize("state", ["asleep", "elsewhere"])
async def test_sleepers_and_other_rooms_are_left_alone(hass, entry, clock, state):
    runtime = entry.runtime_data
    who = awake(runtime, stay=False)
    member = runtime.apartment.residents[who]
    link(hass, runtime)
    if state == "asleep":
        member.energy = 5
    else:
        member.room_id = "kitchen"
    await change(hass, "on")
    shown = view(runtime, who)
    # Somebody from the kitchen may be visiting the living room just then.
    if state == "asleep" or shown["current_room_id"] != "home":
        assert who not in runtime._looks
        assert shown["activity"] != "safety_look"


async def test_a_look_changes_no_plan(hass, entry, clock):
    """What the household does next is what it would have done without the sensor."""
    runtime = entry.runtime_data
    who = awake(runtime)
    link(hass, runtime)
    now = dt_util.utcnow().timestamp()
    view(runtime, who)  # settle the household as any screen would
    before = runtime._evaluate_residents(now, {"home"}, update_plan=False)
    await change(hass, "on")
    assert view(runtime, who)["activity"] == "safety_look"
    after = runtime._evaluate_residents(now, {"home"}, update_plan=False)
    drop = ("needs", "daily_talk", "daily_story", "memory_recall")
    assert [{k: v for k, v in p.items() if k not in drop} for p in before] == [
        {k: v for k, v in p.items() if k not in drop} for p in after
    ]


async def test_nothing_of_it_leaks(hass, entry, clock):
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    who = awake(runtime)
    link(hass, runtime)
    await change(hass, "on")
    for _ in range(3):
        runtime._tick(dt_util.utcnow())
        clock.tick(55)
    saved = runtime._storage_data()
    assert saved["notice_state"]["hazards"][SENSOR] == {
        "id": hazards(runtime)[0]["id"],
        "hazard": "moisture",
        "room_id": "home",
        "dismissed": False,
        "unknown": False,
    }
    now = dt_util.utcnow().timestamp()
    decisions = {}
    plans = runtime._evaluate_residents(
        now, runtime._lit_rooms(), update_plan=True, decisions=decisions
    )
    sample = observe(runtime, now, plans, decisions)
    private = [
        saved["journal"],
        saved["memories"],
        saved["newsletters"],
        {k: v for k, v in saved["apartment"].items() if k != "bindings"},
        saved["traces"],
        runtime.decision_history,
        json.loads(sample.payload),
        query(sample, "get_resident", {"resident_id": who}),
    ]
    text = json.dumps(private, default=str)
    for secret in (SENSOR, NAME, "safety_look", "hazard", "moisture"):
        assert secret not in text, secret
    assert NAME not in json.dumps(saved)
    assert NAME not in json.dumps(runtime._notices_snapshot())


async def test_reset_forgets(hass, entry, clock):
    runtime = entry.runtime_data
    link(hass, runtime)
    await change(hass, "on")
    await runtime.async_reset_world(WorldPreset.MINIMAL)
    assert runtime.notice_state["hazards"] == {}
    assert runtime._looks == {}


async def test_a_look_goes_only_to_somebody_who_is_shown_doing_it(hass, entry, clock):
    """Somebody the next settlement of needs puts to sleep is not picked."""
    runtime = entry.runtime_data
    who = awake(runtime)
    link(hass, runtime)
    member = runtime.apartment.residents[who]
    settle = runtime._advance_world

    def tire(*args, **kwargs):
        member.energy = 5
        return settle(*args, **kwargs)

    with patch.object(runtime, "_advance_world", tire):
        await change(hass, "on")
        assert view(runtime, who)["activity"] != "safety_look"
    assert not runtime._looks
    assert SENSOR not in runtime._looked_at


async def test_a_look_ends_on_screen_after_its_twenty_seconds(
    hass, entry, clock, hass_ws_client
):
    """Through the real timer: the screen is sent the end without another change."""
    runtime = entry.runtime_data
    who = awake(runtime)
    link(hass, runtime)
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
                (dt_util.utcnow().timestamp(), row["activity"])
                for row in data["apartment"]["residents"]
                if row["id"] == who
            )
        ),
    )
    # Right after a movement tick, so none falls inside the look to end it late.
    await _advance(
        hass,
        clock,
        next_routine_wake(dt_util.utcnow().timestamp())
        - dt_util.utcnow().timestamp()
        + 1,
    )
    started = dt_util.utcnow().timestamp()
    await change(hass, "on")
    await _advance(hass, clock, PUBLISH_DEBOUNCE)
    assert seen[-1][1] == "safety_look"
    await _advance(hass, clock, LOOK_SECONDS - PUBLISH_DEBOUNCE - 1)
    assert seen[-1][1] == "safety_look"
    await _advance(hass, clock, 2)
    assert seen[-1][1] != "safety_look" and seen[-1][0] <= started + LOOK_SECONDS + 2
    unsubscribe()
