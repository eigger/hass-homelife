"""A water heater makes an evening bath a little likelier, and nothing else (HA-14)."""

# ruff: noqa: F811 - pytest fixtures are imported and then named as arguments

import json
import logging
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import Context, ServiceRegistry
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife import water_heater
from custom_components.homelife.water_heater import STALE_SECONDS, bath_roll, status

from .test_pet_devices import add, clock, later, now, pet, rest  # noqa: F401

HEATER = "water_heater.example"
NAME = "Very Private Boiler"
EVENING = datetime(2026, 6, 10, 20, 10, tzinfo=UTC)


async def put(hass, mode="electric", current=50.0, target=50.0, **attrs):
    hass.states.async_set(
        HEATER,
        mode,
        {
            "friendly_name": NAME,
            "current_temperature": current,
            "temperature": target,
            **attrs,
        },
    )
    await hass.async_block_till_done()


async def bath(hass, runtime, kind="bathtub"):
    item = add(runtime, kind, x=60, y=60)
    await put(hass)
    runtime.async_bind_object("furniture", item, HEATER)
    await hass.async_block_till_done()
    return item


def read(hass, unit="°C"):
    return status(hass.states.get(HEATER), unit, now())


def plans(runtime, update=False):
    return {
        plan["id"]: (plan["activity"], plan["furniture_id"])
        for plan in runtime._evaluate_residents(
            now(), runtime._lit_rooms(), update_plan=update
        )
    }


async def test_ready_is_near_the_set_temperature_in_either_unit(hass, entry, clock):
    for current, expected in (
        (50, "ready"),
        (47, "ready"),
        (46.9, "on"),
        (60, "ready"),
    ):
        await put(hass, current=current)
        assert read(hass) == expected, current
    # 3 °C is 5.4 °F.
    for current, expected in ((116.6, "ready"), (116, "on")):
        await put(hass, current=current, target=122)
        assert read(hass, "°F") == expected, current
    await put(hass, "off")
    assert read(hass) == "off"
    for bad in ("warm", float("nan"), float("inf"), [50], None, True, 900):
        await put(hass, current=bad)
        assert read(hass) == "on", bad
        await put(hass, target=bad)
        assert read(hass) == "on", bad
    for mode in ("unavailable", "unknown"):
        await put(hass, mode)
        assert read(hass) is None
    await put(hass)
    later(clock, STALE_SECONDS + 1)
    assert read(hass) == "on"


async def test_only_a_bath_takes_a_heater_and_nothing_controls_it(hass, entry, clock):
    runtime = entry.runtime_data
    await put(hass)
    sofa = add(runtime, "sofa", x=20, y=20)
    with pytest.raises(HomeAssistantError):
        runtime.async_bind_object("furniture", sofa, HEATER)
    window = next(op for op in runtime.apartment.openings.values())
    with pytest.raises(HomeAssistantError):
        runtime.async_bind_object("opening", window.id, HEATER)
    item = await bath(hass, runtime, "shower_booth")
    with pytest.raises(HomeAssistantError):
        await runtime.async_toggle_object("furniture", item, context=Context())
    assert f"furniture:{item}" not in runtime._request_eligible()
    binding = runtime.snapshot(now())["apartment"]["bindings"][f"furniture:{item}"]
    assert binding["water"] == {"status": "ready"} and binding["state"] == "ok"
    assert binding["current_temperature"] is binding["temperature"] is None
    assert "controls" not in binding
    # A switch on a tub still turns on and off.
    tub = add(runtime, "bathtub", x=80, y=80)
    hass.states.async_set("switch.example", "off")
    runtime.async_bind_object("furniture", tub, "switch.example")
    bound = runtime.snapshot(now())["apartment"]["bindings"][f"furniture:{tub}"]
    assert bound["state"] == "off" and "water" not in bound


async def test_warm_water_adds_one_evening_bath_at_most(hass, entry, clock):
    runtime = entry.runtime_data
    clock.move_to(EVENING)
    people = [pet(runtime, name, "person_casual") for name in ("a", "b")]
    await bath(hass, runtime)
    took = {who: set() for who in people}
    for _ in range(120):
        rest(runtime)
        for who, (activity, _furniture) in plans(runtime, update=True).items():
            if activity == "bathe" and who in took:
                took[who].add(runtime._warm_baths.get(who))
        later(clock, 55)
    assert all(len({turn for turn in found if turn}) <= 1 for found in took.values())
    assert any(took[who] for who in people)


@pytest.mark.parametrize(
    "water",
    [
        {"mode": "off"},
        {"mode": "unavailable"},
        {"current": 20.0},
        {"current": "?"},
    ],
)
async def test_cold_off_or_unknown_water_changes_nothing(hass, entry, clock, water):
    runtime = entry.runtime_data
    clock.move_to(EVENING)
    pet(runtime, "a", "person_casual")
    item = add(runtime, "bathtub", x=60, y=60)
    with patch.object(water_heater, "bath_roll", return_value=True):
        found = []
        for _ in range(12):
            rest(runtime)
            found.append(plans(runtime))
            later(clock, 110)
        clock.move_to(EVENING)
        await put(hass, **water)
        runtime.async_bind_object("furniture", item, HEATER)
        again = []
        for _ in range(12):
            rest(runtime)
            again.append(plans(runtime))
            later(clock, 110)
    assert again == found


async def test_reading_is_quiet_private_and_calls_nothing(hass, entry, clock, caplog):
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    caplog.set_level(logging.DEBUG, logger="custom_components.homelife")
    clock.move_to(EVENING)
    pet(runtime, "a", "person_casual")
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with (
        patch.object(ServiceRegistry, "async_call", spy),
        patch.object(water_heater, "bath_roll", return_value=True),
    ):
        item = await bath(hass, runtime)
        await put(hass, "heat_pump_secret", current=51.37, operation_mode="mode_secret")
        bathed = False
        for _ in range(8):
            rest(runtime)
            before = dict(runtime._warm_baths)
            preview = plans(runtime)
            assert runtime._warm_baths == before
            committed = plans(runtime, update=True)
            assert preview["a"] == committed["a"]
            bathed |= committed["a"] == ("bathe", item)
            runtime._tick(EVENING)
            later(clock, 55)
        assert bathed
    assert calls == []
    snapshot = runtime.snapshot(now())
    shown = json.dumps(snapshot["apartment"]["bindings"])
    stored = runtime._storage_data()
    stored["apartment"].pop("bindings")
    hidden = [
        json.dumps(value)
        for value in (
            stored,
            runtime.decision_history,
            runtime.memories,
            runtime.journal,
        )
    ]
    ours = [r.getMessage() for r in caplog.records if "homelife" in r.name]
    for secret in ("51.37", "mode_secret", "heat_pump_secret"):
        assert secret not in shown, secret
    for secret in ("51.37", "mode_secret", "heat_pump_secret", NAME, HEATER):
        assert not any(secret in text for text in (*hidden, *ours)), secret


def test_the_roll_is_the_same_after_a_reload():
    assert bath_roll("a", 1, 2) == bath_roll("a", 1, 2)
    assert 0.08 < sum(bath_roll("a", 1, turn) for turn in range(3000)) / 3000 < 0.26
