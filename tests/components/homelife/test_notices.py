"""Backend resident notices, the away summary and persisted desire timers."""

import asyncio
from datetime import timedelta
from pathlib import Path
from unittest.mock import AsyncMock

from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import Apartment
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_notices import MAX_AWAY_ITEMS

from .test_requests import BASE, House, _at, _command

ROOT = Path(__file__).parents[3]
WINDOW = "binary_sensor.kitchen_window"


def _window(state, entity_id=WINDOW, room="kitchen"):
    return {
        room: [
            {
                "entity_id": entity_id,
                "name": "Window",
                "device_class": "window",
                "state": state,
            }
        ]
    }


class Windows:
    """Drive the window sensors and the awake residents of a runtime."""

    def __init__(self, runtime, monkeypatch, awake=()):
        self.runtime = runtime
        self.readings = _window("closed")
        self.awake = list(awake)
        monkeypatch.setattr(runtime, "_sensor_readings", lambda groups: self.readings)
        monkeypatch.setattr(runtime, "_awake_residents", lambda now: self.awake)

    def set(self, state, now):
        self.readings = _window(state)
        self.runtime._refresh_notices(now)


def _person(rid, room, personality="calm"):
    return {"id": rid, "current_room_id": room, "personality": personality}


async def test_window_notice_once_per_opening_episode(hass, entry, monkeypatch):
    """One notice per episode; closing removes it; a quick reopen is the same episode."""
    runtime = entry.runtime_data
    windows = Windows(runtime, monkeypatch, [_person("mori", "home")])
    now = dt_util.utcnow().timestamp()
    windows.set("closed", now)
    assert runtime.notices == []
    windows.set("open", now + 1)
    [notice] = runtime.notices
    assert notice["kind"] == "window_open"
    assert notice["params"]["room_id"] == "kitchen"
    assert notice["params"]["entity_id"] == WINDOW
    windows.set("open", now + 60)
    windows.set("open", now + 120)
    assert len(runtime.notices) == 1
    # Closing ends the notice; reopening within 30 seconds is the same episode.
    windows.set("closed", now + 200)
    assert runtime.notices == []
    windows.set("open", now + 215)
    assert runtime.notices == []
    windows.set("closed", now + 300)
    windows.set("open", now + 400)
    assert len(runtime.notices) == 1


async def test_dismissed_window_notice_stays_dismissed_while_open(
    hass, entry, hass_ws_client, monkeypatch
):
    """Dismissing is for everyone, and the same open window does not come back."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    windows = Windows(runtime, monkeypatch, [_person("mori", "home")])
    now = dt_util.utcnow().timestamp()
    windows.set("open", now)
    [notice] = runtime.notices
    assert (await _command(client, "dismiss_notice", notice_id=notice["id"]))["success"]
    assert runtime.notices == []
    windows.set("open", now + 600)
    assert runtime.notices == []
    missing = await _command(client, "dismiss_notice", notice_id=notice["id"])
    assert missing["error"]["message"] == "invalid_notice"


async def test_window_notice_speaker_follows_the_personality_rules(
    hass, entry, monkeypatch
):
    """The room's resident first, then a social one; nobody awake means no speaker."""
    runtime = entry.runtime_data
    windows = Windows(
        runtime,
        monkeypatch,
        [
            _person("a", "bedroom", "playful"),
            _person("b", "kitchen", "calm"),
            _person("c", "bedroom", "social"),
        ],
    )
    now = dt_util.utcnow().timestamp()
    windows.set("open", now)
    assert runtime.notices[-1]["resident_id"] == "b"
    windows.awake = [
        _person("a", "bedroom", "playful"),
        _person("c", "bedroom", "social"),
    ]
    windows.set("closed", now + 100)
    windows.set("open", now + 200)
    assert runtime.notices[-1]["resident_id"] == "c"
    windows.awake = [_person("a", "bedroom", "playful")]
    windows.set("closed", now + 300)
    windows.set("open", now + 400)
    assert runtime.notices[-1]["resident_id"] is None


async def test_window_notice_notes_the_rain(hass, entry, monkeypatch):
    """Whether it was raining when the window opened travels with the notice."""
    runtime = entry.runtime_data
    windows = Windows(runtime, monkeypatch, [])
    hass.states.async_set("weather.home", "rainy")
    now = dt_util.utcnow().timestamp()
    windows.set("open", now)
    assert runtime.notices[-1]["params"]["rain"] is True
    windows.set("closed", now + 100)
    hass.states.async_set("weather.home", "sunny")
    windows.set("open", now + 200)
    assert runtime.notices[-1]["params"]["rain"] is False


def _forecast(runtime, monkeypatch, date, rain=True):
    monkeypatch.setattr(
        runtime,
        "async_tomorrow_forecast",
        AsyncMock(
            return_value={"date": date, "entity_id": "weather.home", "rain": rain}
        ),
    )


async def test_rain_forecast_notice_once_per_date(hass, entry, monkeypatch):
    """Rain tomorrow is announced once for that date, by an awake playful resident."""
    runtime = entry.runtime_data
    Windows(
        runtime,
        monkeypatch,
        [_person("a", "home", "calm"), _person("b", "home", "playful")],
    )
    today = dt_util.now().date()
    tomorrow = (today + timedelta(days=1)).isoformat()
    _forecast(runtime, monkeypatch, tomorrow)
    await runtime.async_refresh_forecast_notice()
    await runtime.async_refresh_forecast_notice()
    [notice] = runtime.notices
    assert notice["kind"] == "rain_forecast"
    assert notice["resident_id"] == "b"
    assert notice["params"] == {"date": tomorrow, "entity_id": "weather.home"}
    # Dismissing does not make it come back for that date.
    runtime.async_dismiss_notice(notice["id"])
    await runtime.async_refresh_forecast_notice()
    assert runtime.notices == []
    # A dry forecast announces nothing; a new rainy date does.
    _forecast(runtime, monkeypatch, "2999-01-02", rain=False)
    await runtime.async_refresh_forecast_notice()
    assert runtime.notices == []
    _forecast(runtime, monkeypatch, "2999-01-03")
    await runtime.async_refresh_forecast_notice()
    assert [n["params"]["date"] for n in runtime.notices] == ["2999-01-03"]
    # Once that day has passed the notice is gone.
    runtime._refresh_notices(dt_util.utcnow().timestamp() + 1000 * 365 * 86400)
    assert runtime.notices == []


async def test_notices_survive_a_reload_and_are_not_repeated(hass, entry, monkeypatch):
    """Notices and what was already announced are saved with the world."""
    runtime = entry.runtime_data
    windows = Windows(runtime, monkeypatch, [_person("mori", "home")])
    now = dt_util.utcnow().timestamp()
    windows.set("open", now)
    _forecast(runtime, monkeypatch, "2999-01-03")
    await runtime.async_refresh_forecast_notice()
    saved = runtime._storage_data()
    assert {n["kind"] for n in saved["notices"]} == {"window_open", "rain_forecast"}

    again = RoomRuntime(hass)
    again._restore_world(saved, now)
    assert again.notices == runtime.notices
    assert again.notice_state == runtime.notice_state
    monkeypatch.setattr(again, "_sensor_readings", lambda groups: _window("open"))
    again._refresh_notices(now + 10)
    assert again.notices == runtime.notices  # still the same episode
    monkeypatch.setattr(
        again, "async_tomorrow_forecast", runtime.async_tomorrow_forecast
    )
    await again.async_refresh_forecast_notice()
    assert len(again.notices) == 2
    # Junk is dropped.
    saved["notices"] = ["x", {"id": 1}, {"id": "n", "kind": "bogus", "created_at": 1}]
    saved["notice_state"] = "junk"
    saved["last_seen"] = {"u": "never", 3: 4}
    again._restore_world(saved, now)
    assert again.notices == [] and again.last_seen == {}
    assert again.notice_state == {
        "forecast_date": None,
        "windows_open": [],
        "adapted": {},
        "hazards": {},
    }


async def test_every_browser_sees_the_same_notices(hass, entry, hass_ws_client):
    """Notices live in the snapshot, so two subscribers always agree."""
    first, second = await hass_ws_client(), await hass_ws_client()
    runtime = entry.runtime_data
    for client in (first, second):
        assert (await _command(client, "subscribe"))["success"]
        await client.receive_json()
    runtime._add_notice(
        "rain_forecast", "mori", {"date": "2999-01-01", "entity_id": None}, BASE
    )
    runtime._changed(dt_util.utcnow().timestamp())
    seen = []
    for client in (first, second):
        while True:
            event = (await client.receive_json())["event"]
            if event["notices"]:
                seen.append(event["notices"])
                break
    assert seen[0] == seen[1]
    [notice] = seen[0]
    assert set(notice) == {"id", "kind", "resident_id", "params", "created_at"}


def test_the_browser_no_longer_keeps_notice_state():
    """Window and rain notices come from the backend, not from localStorage."""
    source = (
        ROOT / "custom_components/homelife/frontend/view/home-conditions.js"
    ).read_text(encoding="utf-8")
    assert "localStorage" not in source
    assert "RAIN_NOTICE_KEY" not in source


# --------------------------------------------------------------- while you were away


def _ended(runtime, state, resolution, at, kind="heat", rid="mori"):
    request = {
        "id": f"rq_{state}_{resolution}_{at}",
        "resident_id": rid,
        "kind": kind,
        "room_id": "home",
        "entity_id": None,
        "object_key": None,
        "purpose": {},
        "state": state,
        "created_at": at - 100,
        "updated_at": at,
        "expires_at": at,
        "defer_until": None,
        "verify_until": None,
        "away_since": None,
        "response": None,
        "resolution": resolution,
        "message": {"key": f"request_{kind}", "variant": "direct", "params": {}},
    }
    runtime.requests.append(request)
    return request["id"]


async def test_away_summary_is_per_user_since_last_seen_and_capped(hass, entry):
    runtime = entry.runtime_data
    base = dt_util.utcnow().timestamp()
    # The first look has nothing to compare with.
    assert runtime.async_away_summary("ann", base - 10_000) == []
    assert runtime.last_seen["ann"] == base - 10_000
    runtime.last_seen["ann"] = base - 1000
    runtime.last_seen["bob"] = base - 50
    old = _ended(runtime, "expired", "timeout", base - 9000)
    kept = [
        _ended(runtime, "expired", "timeout", base - 800, "heat"),
        _ended(runtime, "resolved", "naturally", base - 700, "music"),
        _ended(runtime, "cancelled", "purpose_gone", base - 600, "light_up"),
    ]
    # What the user answered, or saw settle after they accepted, is not "while away".
    _ended(runtime, "declined", None, base - 500)
    _ended(runtime, "resolved", "verified", base - 400)
    summary = runtime.async_away_summary("ann", base)
    assert [item["id"] for item in summary] == kept[::-1]
    assert old not in {item["id"] for item in summary}
    assert [item["outcome"] for item in summary] == [
        "cancelled",
        "naturally",
        "expired",
    ]
    assert summary[0]["resident_name"] == "Mori"
    assert summary[0]["kind"] == "light_up"
    # Asking marks them as having looked: nothing is new the second time.
    assert runtime.async_away_summary("ann", base + 1) == []
    # Another user has their own last-seen time.
    assert runtime.async_away_summary("bob", base + 2) == []
    # More than five ended: only the newest five.
    runtime.last_seen["ann"] = base
    for index in range(8):
        _ended(runtime, "expired", "timeout", base + 10 + index, "cool")
    summary = runtime.async_away_summary("ann", base + 100)
    assert len(summary) == MAX_AWAY_ITEMS == 5
    assert [item["at"] for item in summary] == [base + 17 - i for i in range(5)]


async def test_away_summary_command_and_leaving_marks_the_user_seen(
    hass, entry, hass_ws_client, hass_admin_user
):
    client = await hass_ws_client()
    runtime = entry.runtime_data
    base = dt_util.utcnow().timestamp()
    runtime.last_seen[hass_admin_user.id] = base - 100
    _ended(runtime, "expired", "timeout", base - 50)
    result = await _command(client, "away_summary")
    assert result["success"]
    [item] = result["result"]["items"]
    assert item["outcome"] == "expired"
    assert runtime.last_seen[hass_admin_user.id] >= base
    assert (await _command(client, "away_summary"))["result"]["items"] == []
    # Leaving updates the time too, so later news is what they come back to.
    runtime.last_seen[hass_admin_user.id] = base - 1000
    await client.send_json_auto_id({"type": "homelife/subscribe"})
    subscription = (await client.receive_json())["id"]
    await client.receive_json()
    await client.send_json_auto_id(
        {"type": "unsubscribe_events", "subscription": subscription}
    )
    await client.receive_json()
    assert runtime.last_seen[hass_admin_user.id] >= base


def test_last_seen_is_saved_with_the_world(hass):
    runtime = RoomRuntime(hass)
    runtime.last_seen = {"ann": 5.0}
    saved = runtime._storage_data()
    assert saved["last_seen"] == {"ann": 5.0}
    runtime.last_seen = {}
    runtime._restore_world(saved, 10.0)
    assert runtime.last_seen == {"ann": 5.0}


# ---------------------------------------------------------------- desire timers


def test_desire_timers_are_cleaned_and_saved_with_the_resident():
    from custom_components.homelife.apartment import ResidentMember

    member = ResidentMember(
        "a",
        "A",
        "person_casual",
        "home",
        desire_since={"music": 12.5, "sunlight": "x", "bogus": 3, "light_down": -4},
    )
    assert member.desire_since == {"music": 12.5, "light_down": 0.0}
    apartment = Apartment.starter()
    apartment.residents["a"] = member
    restored = Apartment.restore(apartment.dump())
    assert restored.residents["a"].desire_since == {"music": 12.5, "light_down": 0.0}
    assert (
        ResidentMember("b", "B", "cat", "home", desire_since="junk").desire_since == {}
    )


def test_desire_timers_survive_a_restart(hass, monkeypatch, freezer):
    """A wish that has lasted a while keeps its clock across a reload."""
    house = House(hass, monkeypatch, freezer)
    runtime = house.runtime
    house.temps["home"] = 21.0
    runtime.apartment.bindings = {"furniture:ac": "media_player.radio"}
    runtime.apartment.requestable = {"furniture:ac": ["music"]}
    member = runtime.apartment.residents["a"]
    member.preferences["music"] = 0.9
    member.fun = 10
    hass.states.async_set("media_player.radio", "idle")
    for _ in range(5):
        member.fun, member.energy = 10, 80
        house.run(60)
    started = member.desire_since["music"]
    assert BASE <= started <= house.now

    saved = runtime._storage_data()
    second = House(hass, monkeypatch, freezer)
    second.runtime._restore_world(saved, house.now)
    assert second.runtime.apartment.residents["a"].desire_since["music"] == started
    # The restored resident carries the clock on rather than restarting it.
    second.now = _at(freezer, house.now + 60)
    resident = second.runtime.apartment.residents["a"]
    resident.fun, resident.energy = 10, 80
    resident.preferences["music"] = 0.9
    second.runtime._advance_world(second.now)
    second.runtime._update_requests(second.now)
    assert resident.desire_since["music"] == started
    # When the wish ends the clock is dropped.
    resident.fun = 100
    second.runtime._update_requests(second.now + 60)
    assert "music" not in resident.desire_since


async def test_stopped_runtime_ignores_a_late_forecast_check(
    hass, entry, monkeypatch, freezer
):
    """A forecast check in flight at unload neither saves, publishes nor re-arms."""
    runtime = entry.runtime_data
    release = asyncio.Event()

    async def slow_forecast():
        await release.wait()
        return {"date": "2999-01-03", "entity_id": "weather.home", "rain": True}

    monkeypatch.setattr(runtime, "async_tomorrow_forecast", slow_forecast)
    Windows(runtime, monkeypatch, [_person("a", "home", "playful")])
    runtime._forecast_checked_at = 0
    runtime.request_forecast_check()
    await asyncio.sleep(0)
    assert runtime._forecast_task is not None

    await runtime.async_stop()
    assert runtime._timer is None
    saves = AsyncMock()
    monkeypatch.setattr(runtime.store, "async_delay_save", saves)
    published = []
    monkeypatch.setattr(
        "custom_components.homelife.room.async_dispatcher_send",
        lambda *args: published.append(args),
    )
    release.set()
    await hass.async_block_till_done()
    # Direct calls are ignored too.
    await runtime.async_refresh_forecast_notice()
    runtime._changed(BASE)
    saves.assert_not_called()
    assert published == []
    assert runtime._timer is None
    assert not any(n["kind"] == "rain_forecast" for n in runtime.notices)
