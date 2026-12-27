"""Shared memory selection, observation and persistence."""

from datetime import UTC, datetime

from custom_components.homelife import memory_rules
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_perception import Reading


def episode(kind, at=0, *, date="2026-01-01", resident="mori", mood=0):
    return memory_rules.candidate(
        kind, resident, at, "home", season="2026:winter", date=date, mood=mood
    )


def test_dedupe_summary_salience_and_eviction():
    memories = []
    snow = episode("first_snow")
    memory_rules.retain(memories, snow, 0)
    memory_rules.retain(memories, episode("first_snow", 10), 10)
    assert snow["count"] == 1
    rain = episode("rain_window")
    memory_rules.retain(memories, rain, 0)
    memory_rules.retain(memories, episode("rain_window", 10), 10)
    assert rain["count"] == 1
    memory_rules.retain(
        memories, episode("rain_window", 86400, date="2026-01-02"), 86400
    )
    assert rain["count"] == 2
    assert (
        episode("first_request", mood=0.8)["salience"]
        > episode("rain_window")["salience"]
    )
    for i in range(70):
        e = episode("rain_window", i, resident="mori")
        e["dedupe_key"] = f"test:{i}"
        e["id"] = f"test:{i}"
        memory_rules.retain(memories, e, i)
    assert len(memories) == memory_rules.MAX_PER_RESIDENT
    assert snow in memories


def test_world_events_sustained_real_and_restart(hass, monkeypatch):
    from homeassistant.util import dt as dt_util

    monkeypatch.setattr(dt_util, "as_local", lambda value: value)
    runtime = RoomRuntime(hass)
    member = runtime.apartment.residents["mori"]
    now = datetime(2026, 1, 1, 23, tzinfo=UTC).timestamp()
    conditions = {"weather": "snowy", "temperature": Reading(28, "real", 0, True)}
    from homeassistant.core import State

    monkeypatch.setattr(
        runtime,
        "_weather_state",
        lambda: State(
            "weather.test",
            conditions["weather"],
            last_updated=datetime.fromtimestamp(now, UTC),
        ),
    )
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda _now: {"home": conditions["temperature"]},
    )
    plan = [{"id": "mori", "current_room_id": "home", "activity": "window"}]
    runtime._observe_memories(now, plan)
    assert [m["kind"] for m in runtime.memories] == ["first_snow"]
    saved = runtime._storage_data()
    restored = RoomRuntime(hass)
    restored._restore_world(saved, now)
    monkeypatch.setattr(restored, "_weather_state", runtime._weather_state)
    monkeypatch.setattr(
        restored, "_room_temperature_readings", runtime._room_temperature_readings
    )
    restored._observe_memories(now + 60, plan)
    assert restored.memories[0]["count"] == 1
    assert restored.apartment.residents["mori"].relationship["shared"] == [
        restored.memories[0]["id"]
    ]
    conditions["weather"] = "rainy"
    conditions["temperature"] = Reading(28, "virtual", 0, True)
    for seconds in range(0, 7501, 60):
        restored._observe_memories(now + seconds, plan)
    assert any(m["kind"] == "rain_window" for m in restored.memories)
    assert not any(m["kind"] == "tropical_night" for m in restored.memories)
    conditions["temperature"] = Reading(28, "real", 0, True)
    restored._memory_observations = {}
    for seconds in range(0, 7201, 60):
        restored._observe_memories(now + seconds, plan)
    assert any(m["kind"] == "tropical_night" for m in restored.memories)
    assert member.id == "mori"


def test_playback_must_be_playing(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    now = datetime.now(UTC).timestamp()
    plan = [{"id": "mori", "current_room_id": "home", "activity": "music"}]
    monkeypatch.setattr(runtime, "_room_music_playing", lambda room: False)
    runtime._observe_memories(now, plan)
    assert not runtime.memories
    monkeypatch.setattr(runtime, "_room_music_playing", lambda room: True)
    runtime._observe_memories(now + 60, plan)
    assert runtime.memories[0]["kind"] == "first_music"


def test_verified_request_memory_and_natural_is_not_shared(hass, monkeypatch, freezer):
    from .test_requests import House

    house = House(hass, monkeypatch, freezer)
    request = house.asked()
    house.runtime.async_respond_request(request["id"], "accept", user_id="u")
    house.temps["home"] = 15.2
    house.run(60)
    assert request["resolution"] == "verified"
    memories = [m for m in house.runtime.memories if m.get("kind") == "first_request"]
    assert len(memories) == 1 and memories[0]["request_id"] == request["id"]

    other = House(hass, monkeypatch, freezer)
    req = other.asked()
    other.temps["home"] = 15.2
    other.run(60)
    assert req["resolution"] == "naturally"
    assert not any(m.get("kind") == "first_request" for m in other.runtime.memories)


def test_advance_records_snow_without_subscribers(hass, monkeypatch):
    from homeassistant.core import State

    runtime = RoomRuntime(hass)
    now = datetime.now(UTC).timestamp()
    monkeypatch.setattr(
        runtime, "_weather_state", lambda: State("weather.test", "snowy")
    )
    monkeypatch.setattr(
        runtime,
        "_plan_residents",
        lambda *args: [{"id": "mori", "current_room_id": "home", "activity": "rest"}],
    )
    runtime._advance_world(now, schedule_save=False)
    assert any(m.get("kind") == "first_snow" for m in runtime.memories)


def test_actual_playback_binding(hass):
    from custom_components.homelife.apartment import Furniture

    runtime = RoomRuntime(hass)
    runtime.apartment.furniture["radio"] = Furniture("radio", "home", "speaker", 30, 30)
    runtime.apartment.bindings["furniture:radio"] = "media_player.radio"
    hass.states.async_set("media_player.radio", "paused")
    assert not runtime._room_music_playing("home")
    hass.states.async_set("media_player.radio", "playing")
    assert runtime._room_music_playing("home")


def test_ball_help_summary_links_to_latest_retained_event():
    memories = []
    first = dict(episode("ball_help"), detail="ball-1")
    memory_rules.retain(memories, first, 0)
    memory_rules.retain(memories, dict(episode("ball_help", 5), detail="ball-2"), 5)
    assert first["detail"] == "ball-1"
    latest = dict(episode("ball_help", 86400, date="2026-01-02"), detail="ball-3")
    memory_rules.retain(memories, latest, 86400)
    assert first["detail"] == "ball-3"
    assert first["last_at"] == 86400
