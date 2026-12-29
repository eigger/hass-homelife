"""The robot lawn mower outside and the pet that watches it (HA-14)."""

# ruff: noqa: F811 - pytest fixtures are imported and then named as arguments

import json
import logging
from unittest.mock import patch

from homeassistant.core import ServiceRegistry
from homeassistant.util import dt as dt_util

from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.mower import (
    WATCH,
    WATCH_GAP,
    WATCH_PER_DAY,
    WATCH_SECONDS,
)
from custom_components.homelife.requests_rules import clean_settings

from .helpers import preview
from .test_memo_board import views
from .test_pet_devices import clock, later, now, pet, rest  # noqa: F401

MOWER = "lawn_mower.example"
NAME = "Very Private Mower"


async def put(hass, value, **attrs):
    hass.states.async_set(MOWER, value, {"friendly_name": NAME, **attrs})
    await hass.async_block_till_done()


async def choose(hass, runtime, value="docked"):
    await put(hass, value, battery_level=77, gps="55.123,12.456")
    runtime.async_set_request_settings({"lawn_mower_entity": MOWER})
    await hass.async_block_till_done()


def watching(runtime):
    """Pets a look has taken to a window."""
    shown = views(runtime)  # choosing and showing happen together
    return sorted(
        who for who in runtime._mower_looks if shown[who]["activity"] == WATCH
    )


def yard(runtime):
    return runtime._apartment_snapshot(now()).get("mower")


def idle(runtime):
    """Rested pets in a room with windows, whose plan is open to a short look."""
    rest(runtime)
    for member in runtime.apartment.residents.values():
        member.room_id = "home"


def look_within(clock, runtime, seconds=1200):
    """Step on until a pet with nothing else to do is taken to a window."""
    for _ in range(seconds // 60):
        idle(runtime)
        if found := watching(runtime):
            return found
        later(clock, 60)
    return []


def test_saved_settings_without_a_mower_open_as_before():
    old = {"quiet_hours": ["23:00", "07:00"], "daily_limit": 2}
    assert clean_settings(old)["lawn_mower_entity"] is None
    assert (
        clean_settings({"lawn_mower_entity": "switch.x"})["lawn_mower_entity"] is None
    )
    assert clean_settings({"lawn_mower_entity": 7})["lawn_mower_entity"] is None
    assert clean_settings({"lawn_mower_entity": MOWER})["lawn_mower_entity"] == MOWER


async def test_only_an_understood_activity_reaches_the_screen(hass, entry, clock):
    runtime = entry.runtime_data
    assert "mower" not in runtime._apartment_snapshot(now())
    await choose(hass, runtime)
    assert yard(runtime) == {"status": "docked"}
    for value in ("mowing", "returning", "paused", "error", "idle"):
        await put(hass, value)
        assert yard(runtime)["status"] == value
    later(clock, 40)
    assert yard(runtime) == {"status": "idle", "changed_age": 40.0}
    for value in ("unavailable", "unknown", "charging", ""):
        await put(hass, value)
        assert yard(runtime) is None
    hass.states.async_remove(MOWER)
    await hass.async_block_till_done()
    assert yard(runtime) is None
    await put(hass, "mowing")
    runtime.async_set_request_settings({"lawn_mower_entity": None})
    assert yard(runtime) is None


async def test_a_pet_looks_out_now_and_then_while_it_mows(hass, entry, clock):
    runtime = entry.runtime_data
    pets = {pet(runtime, "a"), pet(runtime, "b", "dog")}
    await choose(hass, runtime)
    idle(runtime)
    assert watching(runtime) == []
    await put(hass, "mowing")
    idle(runtime)
    (who,) = watching(runtime)
    assert who in pets
    view = views(runtime)[who]
    assert runtime.apartment.openings[view["opening_id"]].kind == "window"
    assert view["furniture_id"] is None
    assert runtime._wake_at <= now() + WATCH_SECONDS
    later(clock, WATCH_SECONDS + 1)
    idle(runtime)
    assert watching(runtime) == []
    later(clock, WATCH_GAP)
    idle(runtime)
    assert len(watching(runtime)) == 1


async def test_looks_are_capped_in_a_day(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    await choose(hass, runtime, "mowing")
    seen = 0
    for _ in range(WATCH_PER_DAY + 3):
        idle(runtime)
        seen += len(watching(runtime))
        later(clock, WATCH_GAP + 1)
    assert seen == WATCH_PER_DAY


async def test_the_look_ends_with_the_mowing(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    await choose(hass, runtime, "mowing")
    idle(runtime)
    assert watching(runtime)
    for value in ("returning", "docked", "paused", "unavailable"):
        await put(hass, value)
        assert watching(runtime) == []
    assert not runtime._mower_looks


async def test_no_window_or_a_closed_curtain_means_no_look(hass, entry, clock):
    runtime = entry.runtime_data
    pet(runtime, "a")
    await choose(hass, runtime, "mowing")
    windows = [op for op in runtime.apartment.openings.values() if op.room_id == "home"]
    hass.states.async_set("cover.example", "closed", {"device_class": "curtain"})
    for window in windows:
        runtime.async_set_window_shade(window.id, "curtain")
        runtime.async_bind_object("shade", f"{window.id}:curtain", "cover.example")
    idle(runtime)
    assert watching(runtime) == []
    hass.states.async_set("cover.example", "open", {"device_class": "curtain"})
    await hass.async_block_till_done()
    assert look_within(clock, runtime)
    for window in windows:
        runtime.apartment.remove_opening(window.id)
    assert watching(runtime) == []


async def test_looking_changes_no_plan_and_leaks_nothing(hass, entry, clock, caplog):
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    caplog.set_level(logging.DEBUG, logger="custom_components.homelife")
    pet(runtime, "a")
    pet(runtime, "person", "person_casual")
    plans = preview(runtime, now(), runtime._lit_rooms())
    calls = []
    original = ServiceRegistry.async_call

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with patch.object(ServiceRegistry, "async_call", spy):
        await choose(hass, runtime, "mowing")
        idle(runtime)
        assert watching(runtime) == ["a"]
        later(clock, 60)
        runtime._tick(dt_util.utcnow())
        await hass.async_block_till_done()
        observe(runtime, now(), plans, {})
    assert calls == []
    snapshot = runtime.snapshot(now())
    shown = json.dumps(
        [
            snapshot["apartment"]["mower"],
            snapshot["area_sensors"],
            snapshot["room_sensors"],
        ]
    )
    stored = runtime._storage_data()
    # The link itself is saved, as any other link is.
    assert stored["request_settings"].pop("lawn_mower_entity") == MOWER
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
    for secret in ("55.123", "battery", NAME):
        assert secret not in shown, secret
        assert not any(secret in text for text in (*hidden, *ours)), secret
    for secret in ("mowing", "lawn_mower."):
        assert not any(secret in text for text in (*hidden, *ours)), secret
