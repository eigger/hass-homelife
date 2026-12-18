"""Current weather edges and passive rainbow sightings."""

from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.world_events import RULES, Opportunity, WorldEvents


@pytest.mark.parametrize(
    "interruption",
    [
        "night",
        "disconnect",
        "switch",
        "late",
        "forecast",
        "sunset",
        "rain",
        "manual",
        "fallback",
    ],
)
async def test_weather_edge(hass, freezer, monkeypatch, interruption):
    now = datetime(2026, 5, 1, 7, tzinfo=dt_util.get_default_time_zone()).timestamp()
    freezer.move_to(datetime.fromtimestamp(now, UTC))
    monkeypatch.setitem(RULES, "rainbow", (300, 720, 0, 1))
    source = "weather.garden"
    hass.states.async_set(
        "sun.sun", "below_horizon" if interruption == "night" else "above_horizon"
    )
    hass.states.async_set(source, "sunny", {"forecast": [{"condition": "rainy"}]})
    runtime = RoomRuntime(hass)
    runtime.apartment.residents.clear()
    runtime.async_start()
    try:
        assert not runtime.events.consumed
        if interruption != "forecast":
            hass.states.async_set(source, "rainy")
            await hass.async_block_till_done()
        if interruption == "disconnect":
            hass.states.async_set(source, "unavailable")
            await hass.async_block_till_done()
        if interruption == "switch":
            hass.states.async_set("weather.other", "cloudy")
            runtime.async_set_weather_source("weather.other")
            runtime.async_set_weather_source(source)
        elapsed = 1801 if interruption == "late" else 1800
        now += elapsed
        freezer.move_to(datetime.fromtimestamp(now, UTC))
        hass.states.async_set(source, "partlycloudy")
        await hass.async_block_till_done()
        if interruption not in ("sunset", "rain", "manual", "fallback"):
            assert not runtime.events.consumed
            return
        (scene,) = runtime.events.active
        assert scene.kind == "rainbow" and 300 <= scene.ends - now <= 720
        assert source not in str(runtime.events.dump())
        hass.states.async_set(source, "sunny")
        await hass.async_block_till_done()
        assert len(runtime.events.consumed) == 1
        now += 10
        freezer.move_to(datetime.fromtimestamp(now, UTC))
        if interruption in ("manual", "fallback"):
            hass.states.async_set("weather.other", "rainy")
            await hass.async_block_till_done()
            assert scene.phase != "fading"
            if interruption == "manual":
                runtime.async_set_weather_source("weather.other")
            else:
                hass.states.async_set(source, "unavailable")
        elif interruption == "sunset":
            hass.states.async_set("sun.sun", "below_horizon")
        else:
            hass.states.async_set(source, "pouring")
        await hass.async_block_till_done()
        assert scene.phase == "fading" and scene.ends == now + 5
        restored = WorldEvents.restore(runtime.events.dump(), runtime.apartment, now)
        assert restored.view(now) == runtime.events.view(now)
        assert not restored.view(now + 5)["active"]
    finally:
        await runtime.async_stop()


def test_rainbow_has_no_roles_and_logs_actual_window_once(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    now = datetime(2026, 5, 1, 7, tzinfo=UTC).timestamp()
    monkeypatch.setitem(RULES, "rainbow", (300, 720, 0, 1))
    site = Opportunity("rainbow", "home", "home", signal="edge", observed=now)
    runtime.events.offer(runtime.apartment, "world", now, [site])
    (scene,) = runtime.events.active
    plan = dict(
        id="mori",
        current_room_id="kitchen",
        opening_id="starter_win_kit",
        activity="window",
    )
    runtime._confirm_rainbow(now, [plan])
    runtime._advance_events(now + 5)
    runtime._confirm_rainbow(
        now + 5,
        [
            dict(plan, activity="rest"),
            dict(plan, event_id="bird"),
            dict(plan, player={"reaction": "wave"}),
            dict(plan, current_room_id="home"),
        ],
    )
    assert not scene.witnesses and not runtime.journal
    runtime._confirm_rainbow(now + 6, [plan])
    runtime._confirm_rainbow(now + 7, [plan])
    assert not scene.roles and scene.witnesses == {"mori": now + 6}
    runtime._advance_events(scene.ends)
    (row,) = runtime.journal
    assert (row["room_id"], row["event"], row["detail"]) == (
        "kitchen",
        "resident_saw_rainbow",
        scene.id,
    )
