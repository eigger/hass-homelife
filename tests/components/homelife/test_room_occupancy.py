"""Private area occupancy and deterministic leisure visits."""

import json
from unittest.mock import AsyncMock, patch

from homeassistant.core import ServiceRegistry, State
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import Furniture, ResidentMember
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_perception import MISSING, room_occupancy

from .helpers import _command, _room


def test_aggregate():
    def sensor(kind, value):
        return State(f"binary_sensor.{kind}", value, {"device_class": kind})

    bad = [
        None,
        sensor("door", "on"),
        sensor("presence", "unknown"),
        sensor("occupancy", "unavailable"),
        sensor("motion", "unexpected"),
    ]
    assert room_occupancy(bad, {}, 10) == MISSING
    off = sensor("occupancy", "off")
    assert room_occupancy([*bad, off], {}, 10).value is False
    for kind in ("motion", "occupancy", "presence"):
        assert room_occupancy([off, sensor(kind, "on")], {}, 10).value is True


async def test_area_motion_and_privacy(hass, entry, hass_ws_client):
    runtime = entry.runtime_data
    client = await hass_ws_client()
    area = ar.async_get(hass).async_create("Studio")
    registry = er.async_get(hass)
    key = registry.async_get_or_create(
        "binary_sensor",
        "homelife",
        "private_motion",
        suggested_object_id="private_motion",
    ).entity_id
    registry.async_update_entity(key, area_id=area.id)
    assert (await _command(client, "set_room_area", room_id="home", area_id=area.id))[
        "success"
    ]

    async def change(value, **attrs):
        hass.states.async_set(key, value, {"device_class": "motion", **attrs})
        await hass.async_block_till_done()
        return dt_util.utcnow().timestamp()

    def reading(now):
        return runtime.perceive(now).rooms["home"].occupied

    assert reading(await change("on")) == MISSING
    await change("off")
    assert not (await _command(client, "set_request_settings", room_occupancy="yes"))[
        "success"
    ]
    assert (await _command(client, "set_request_settings", room_occupancy=True))[
        "success"
    ]
    assert reading(dt_util.utcnow().timestamp()).value is False
    assert reading(await change("on")).value is True
    now = await change("off")
    await change("off", battery=44)
    assert reading(now + 299).value is True
    assert reading(now + 300).value is False
    snapshot = await _room(await hass_ws_client())
    saved = runtime._storage_data()
    assert saved["request_settings"]["room_occupancy"] is True
    decisions = {}
    plans = runtime._evaluate_residents(
        now, runtime._lit_rooms(), update_plan=True, decisions=decisions
    )
    sample = observe(runtime, now, plans, decisions)
    for data in (snapshot, saved, runtime.decision_history, json.loads(sample.payload)):
        assert key not in json.dumps(data)
        assert '"occupied"' not in json.dumps(data)
    assert reading(await change("unavailable")) == MISSING
    assert reading(await change("off")).value is False
    await change("on")
    await change("off")
    assert (await _command(client, "set_request_settings", room_occupancy=False))[
        "success"
    ]
    assert not runtime._motion_until
    assert reading(now) == MISSING


def house(hass, enabled):
    runtime = RoomRuntime(hass)
    home = runtime.apartment
    home.spaces = {key: home.spaces[key] for key in ("home", "kitchen")}
    home.spaces["kitchen"].area_id = "studio"
    home.residents = {
        key: ResidentMember(key, key, "person_casual", "home") for key in ("a", "e")
    }
    home.furniture = {key: Furniture(key, key, "sofa", 40, 40) for key in home.spaces}
    home.openings = {}
    runtime._simulation_seed = 17
    runtime.request_settings["room_occupancy"] = enabled
    runtime._area_sensor_sources = {"studio": {"binary_sensor.studio": ""}}
    return runtime


def test_explicit_binding_does_not_expose_presence(hass):
    runtime = house(hass, True)
    key = "binary_sensor.studio"
    hass.states.async_set(key, "on", {"device_class": "presence"})
    runtime.apartment.set_binding("furniture", "home", key)
    now = dt_util.utcnow().timestamp()
    assert runtime.perceive(now).rooms["kitchen"].occupied.value
    binding = runtime._apartment_snapshot(now)["bindings"]["furniture:home"]
    assert binding["state"] == "unavailable"
    assert binding["device_class"] is None
    candidates = runtime.request_settings_data()["presence_candidates"]
    assert any(row["entity_id"] == key for row in candidates)
    assert all("state" not in row for row in candidates)


def test_visit_cannot_claim_another_residents_project_desk(hass):
    hass.states.async_set("binary_sensor.studio", "on", {"device_class": "motion"})
    outcomes = []
    for enabled in (False, True):
        runtime = house(hass, enabled)
        home = runtime.apartment
        home.residents["e"].room_id = "kitchen"
        home.furniture = {
            key: Furniture(key, key, "desk", 40, 40) for key in home.spaces
        }
        home.lights = {}
        plans = runtime._evaluate_residents(
            584 * 55, set(home.spaces), update_plan=True
        )
        outcomes.append({v["id"]: (v["activity"], v["current_room_id"]) for v in plans})
    assert outcomes[0]["e"] == ("create", "kitchen")
    assert outcomes[1] == outcomes[0]


def test_slot_replay_and_urgent_needs(hass):
    runtime = house(hass, True)
    key = "binary_sensor.studio"
    now = 584 * 55
    hass.states.async_set(key, "on", {"device_class": "occupancy"})
    runtime._plan_residents(now)
    plans = runtime._evaluate_residents(now, runtime._lit_rooms(), update_plan=False)
    assert (
        next(row for row in plans if row["id"] == "a")["current_room_id"] == "kitchen"
    )
    assert runtime._visit_preferences[1] == {"a": "kitchen"}
    hass.states.async_set(key, "off", {"device_class": "occupancy"})
    assert (
        runtime._evaluate_residents(now, runtime._lit_rooms(), update_plan=False)
        == plans
    )
    assert runtime._visit_preferences[1] == {"a": "kitchen"}
    runtime.apartment.residents["a"].hunger = 1
    urgent = next(row for row in runtime._plan_residents(now + 1) if row["id"] == "a")
    assert urgent["activity"] == "snack"
    assert urgent["current_room_id"] == "home"


def test_daily_visits(hass):
    baseline, disabled, enabled = (house(hass, flag) for flag in (False, False, True))
    baseline._area_sensor_sources = {}
    changes = []
    key = "binary_sensor.studio"
    enabled._room_sensor_ids = {key}
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call:
        for minute in range(1440):
            now = 86400 + minute * 60
            old = hass.states.get(key)
            hass.states.async_set(
                "binary_sensor.studio",
                "on" if minute % 2 else "off",
                {"device_class": "motion"},
            )
            enabled._observe_motion(key, old, hass.states.get(key), now)
            expected = baseline._plan_residents(now)
            assert disabled._plan_residents(now) == expected
            plans = enabled._plan_residents(now)
            assert len(enabled._visit_preferences[1]) <= 1
            for view in plans:
                original = next(row for row in expected if row["id"] == view["id"])
                if view["current_room_id"] != original["current_room_id"]:
                    assert view["current_room_id"] == "kitchen"
                    assert view["activity"] == original["activity"]
                    changes.append(minute)
        call.assert_not_called()
    assert changes
    assert all(b - a >= 3 for a, b in zip(changes, changes[1:], strict=False))
