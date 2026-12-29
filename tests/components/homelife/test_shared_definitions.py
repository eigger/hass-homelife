"""P13: daytime growth sampling and one definition of cover and music."""

from datetime import UTC, datetime, timedelta

from homeassistant.util import dt as dt_util

from custom_components.homelife import growth
from custom_components.homelife.apartment import Furniture, Opening
from custom_components.homelife.room_perception import Reading

from .test_coping import HOMEBODY, _lit, _person, _readings, _runtime


def _local(day, hour, minute=0):
    tz = dt_util.get_default_time_zone()
    return datetime(2026, 1, 1, hour, minute, tzinfo=tz) + timedelta(days=day)


def test_sampling_window_needs_an_awake_resident_in_the_daytime():
    assert growth.may_sample(True, growth.SAMPLE_FROM)
    assert growth.may_sample(True, growth.SAMPLE_UNTIL - 1)
    assert not growth.may_sample(True, growth.SAMPLE_FROM - 1)
    assert not growth.may_sample(True, growth.SAMPLE_UNTIL)
    assert not growth.may_sample(False, 14)


def test_resident_asleep_through_the_window_samples_nothing(hass):
    member = _person("a", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    real = Reading(30.0, "real", 0, True)
    before = (dict(member.growth), member.preferences["temperature"]["ideal"])
    for hour in range(growth.SAMPLE_FROM, growth.SAMPLE_UNTIL):
        for activity in ("sleep", "nap"):
            now = _local(0, hour).timestamp()
            assert not runtime._grow_samples(member, activity, real, real, now)
    # Awake only before and after the window: nothing either.
    for hour in (2, 8, 11, 20, 23):
        assert not runtime._grow_samples(
            member, "read", real, real, _local(0, hour).timestamp()
        )
    assert (member.growth, member.preferences["temperature"]["ideal"]) == before
    # The next day, awake inside the window: one sample, and only one.
    assert runtime._grow_samples(member, "read", real, real, _local(1, 13).timestamp())
    assert not runtime._grow_samples(
        member, "read", real, real, _local(1, 15).timestamp()
    )
    assert member.growth["last_date"] == _local(1, 13).date().isoformat()
    assert member.growth["humidity"]["last_date"] == member.growth["last_date"]


def test_a_failed_daytime_reading_does_not_use_up_the_day(hass):
    member = _person("a", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    stale = Reading(30.0, "real", 30000, True)
    assert not runtime._grow_samples(
        member, "read", stale, None, _local(0, 12).timestamp()
    )
    real = Reading(30.0, "real", 0, True)
    assert runtime._grow_samples(member, "read", real, None, _local(0, 16).timestamp())


def test_cold_bedroom_nights_do_not_teach_the_preference(hass, monkeypatch):
    """15 degrees every night, 24 by day: the preference follows the day."""
    member = _person("a", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    initial = member.preferences["temperature"]["ideal"]
    assert 15 < initial < 24

    def temperature(now):
        hour = dt_util.as_local(datetime.fromtimestamp(now, UTC)).hour
        return {"home": Reading(24.0 if 8 <= hour < 22 else 15.0, "real", 0.0, True)}

    monkeypatch.setattr(runtime, "_room_temperature_readings", temperature)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    _lit(monkeypatch, runtime, {"home"})
    seen_awake = set()
    for day in range(30):
        for tick in range(96):
            now = _local(day, 0).timestamp() + tick * 900
            plans = runtime._plan_residents(now)
            local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
            if plans[0]["activity"] not in ("sleep", "nap"):
                seen_awake.add(local.hour)
    assert seen_awake  # the resident really was up and about
    assert member.preferences["temperature"]["ideal"] > initial
    assert member.growth["used"] > 0


def _house(hass):
    """One room with every kind of cover and media player."""
    runtime = _runtime(
        hass,
        furniture=[
            Furniture("tv", "home", "tv", 30, 30),
            Furniture("radio", "home", "speaker", 40, 40),
        ],
        residents=[_person("a", HOMEBODY)],
    )
    runtime.apartment.openings = {
        "win": Opening("win", "home", "north", 1, "window"),
        "den": Opening("den", "home", "north", 0, "window"),
        "shed": Opening("shed", "home", "north", 2, "window"),
        "patio": Opening("patio", "home", "south", 1, "patio_door"),
    }
    runtime.apartment.shades = {name: "curtain" for name in ("win", "den", "shed")}
    runtime.apartment.bindings = {
        "shade:den:curtain": "cover.curtain",
        "shade:shed:curtain": "cover.garage",
        "furniture:tv": "media_player.tv",
        "furniture:radio": "media_player.radio",
        "shade:win:curtain": "cover.blind",
        "opening:patio": "cover.patio",
    }
    return runtime


def test_cover_definition_is_shared(hass):
    runtime = _house(hass)
    hass.states.async_set("cover.curtain", "closed")
    hass.states.async_set("cover.blind", "closed")
    hass.states.async_set("cover.garage", "open", {"device_class": "garage"})
    hass.states.async_set("cover.patio", "open")
    ids = {s.entity_id for s in runtime._room_cover_states("home")}
    # Curtains of windows count; a garage class and a patio door do not.
    assert ids == {"cover.curtain", "cover.blind"}
    assert runtime._room_cover_open("home") is False
    view = runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"]
    assert view.curtain.valid and view.curtain.value is False
    # One window's curtain alone opens the room's...
    hass.states.async_set("cover.blind", "open")
    assert runtime._room_cover_open("home") is True
    view = runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"]
    assert view.curtain.value is True
    # ...and so does the other one.
    hass.states.async_set("cover.blind", "closed")
    hass.states.async_set("cover.curtain", "opening")
    assert runtime._room_cover_open("home") is True
    # Nothing that can say: unknown.
    hass.states.async_set("cover.curtain", "unavailable")
    hass.states.async_set("cover.blind", "unknown")
    assert runtime._room_cover_open("home") is None
    assert (
        not runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"].curtain.valid
    )


def test_music_definition_is_shared(hass):
    runtime = _house(hass)
    hass.states.async_set("media_player.tv", "playing")
    hass.states.async_set("media_player.radio", "paused")
    assert not runtime._room_music_playing("home")
    view = runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"]
    assert view.music.valid and view.music.value is False
    hass.states.async_set("media_player.radio", "playing")
    assert runtime._room_music_playing("home")
    view = runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"]
    assert view.music.value is True
    # A TV alone is not music, for anyone.
    del runtime.apartment.bindings["furniture:radio"]
    assert not runtime._room_music_playing("home")
    assert not runtime._home_has_music()
    assert not runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"].music.valid
    runtime.apartment.bindings["furniture:radio"] = "media_player.radio"
    assert runtime._home_has_music()


def test_every_consumer_agrees(hass, monkeypatch):
    """Perception, growth, request signals and memories read one definition."""
    runtime = _house(hass)
    member = runtime.apartment.residents["a"]
    # 14:00 UTC is fine here: exposure growth and memories do not use the daytime
    # sampling window (only the sampled axes do).
    now = datetime(2026, 1, 1, 14, tzinfo=UTC).timestamp()
    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 50})
    hass.states.async_set("cover.curtain", "unavailable")
    hass.states.async_set("cover.garage", "open", {"device_class": "garage"})
    hass.states.async_set("cover.patio", "open")
    hass.states.async_set("cover.blind", "open")
    hass.states.async_set("media_player.tv", "playing")
    hass.states.async_set("media_player.radio", "idle")
    _readings(monkeypatch, runtime, {"home": 21.0})
    # Request signals: a curtain that can say and a player that is not a TV.
    env = runtime.perceive(now)
    infos = {"a": {"current_room_id": "home", "activity": "read"}}
    signals = runtime._request_signals(env, infos, now)
    assert signals["a", "sunlight"].reading_ok
    assert signals["a", "music"].reading_ok
    # Memories: only the speaker counts as music, never the TV.
    plan = [{"id": "a", "current_room_id": "home", "activity": "music"}]
    runtime._observe_memories(now, plan)
    assert not any(m["kind"] == "first_music" for m in runtime.memories)
    hass.states.async_set("media_player.radio", "playing")
    runtime._observe_memories(now + 60, plan)
    assert any(m["kind"] == "first_music" for m in runtime.memories)
    # Growth: the window blind is the open curtain; the garage and patio are not.
    context = runtime._exposure_context(now, "sunny")
    assert context["music"] and context["bright"]
    runtime._grow_exposure(member, context, "home", "read", None, now)
    runtime._grow_exposure(member, context, "home", "read", None, now + 900)
    assert member.growth["sunlight"]["seen"] == 900
    assert member.growth["sunlight"]["total"] == 900  # blind open
    assert member.growth["music"]["total"] == 900  # radio playing
    # Close the blind: only the excluded garage/patio covers are still open.
    hass.states.async_set("cover.blind", "closed")
    runtime._grow_exposure(member, context, "home", "read", None, now + 1800)
    assert member.growth["sunlight"]["seen"] == 1800
    assert member.growth["sunlight"]["total"] == 900


def test_a_room_without_a_curtain_or_speaker_asks_for_neither(hass, monkeypatch):
    runtime = _house(hass)
    runtime.apartment.bindings = {"furniture:tv": "media_player.tv"}
    hass.states.async_set("media_player.tv", "playing")
    now = datetime(2026, 1, 1, 14, tzinfo=UTC).timestamp()
    env = runtime.perceive(now)
    infos = {"a": {"current_room_id": "home", "activity": "read"}}
    signals = runtime._request_signals(env, infos, now)
    assert not signals["a", "sunlight"].reading_ok
    assert not signals["a", "music"].reading_ok


def test_sampling_window_is_local_hour_based(hass):
    import zoneinfo

    member = _person("a", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    real = Reading(30.0, "real", 0, True)
    previous = dt_util.get_default_time_zone()
    dt_util.set_default_time_zone(zoneinfo.ZoneInfo("Asia/Seoul"))
    try:
        base = datetime(2026, 1, 1, tzinfo=UTC).timestamp()
        # 02:00 UTC is 11:00 in Seoul: before the window. 11:00 UTC is 20:00: after.
        assert not runtime._grow_samples(member, "read", real, real, base + 2 * 3600)
        assert not runtime._grow_samples(member, "read", real, real, base + 11 * 3600)
        # 03:00 UTC is 12:00 in Seoul: inside, though it is night in UTC.
        assert runtime._grow_samples(member, "read", real, real, base + 3 * 3600)
    finally:
        dt_util.set_default_time_zone(previous)


def _requests_house(hass, monkeypatch, freezer, bindings, furniture, requestable):
    from .test_requests import House

    house = House(hass, monkeypatch, freezer)
    runtime = house.runtime
    house.temps["home"] = 21.0
    runtime.apartment.furniture.update(furniture)
    runtime.apartment.bindings = bindings
    runtime.apartment.openings = {"win": Opening("win", "home", "north", 1, "window")}
    runtime.apartment.requestable = requestable
    member = runtime.apartment.residents["a"]
    member.preferences["sunlight"] = 0.9
    member.preferences["music"] = 0.9
    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 45})
    hass.states.async_set("weather.home", "sunny")
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    monkeypatch.setattr(
        runtime, "_weather_state", lambda: hass.states.get("weather.home")
    )
    return house


def _run_bored(house, minutes=40):
    member = house.runtime.apartment.residents["a"]
    for _ in range(minutes):
        member.fun = 10
        member.energy = 80
        house.run(60)
    return {(r["kind"], r["entity_id"]) for r in house.runtime.requests}


def test_sunlight_request_needs_a_curtain_that_can_say(hass, monkeypatch, freezer):
    house = _requests_house(
        hass,
        monkeypatch,
        freezer,
        {"shade:win:curtain": "cover.blind"},
        {},
        {"shade:win:curtain": ["sunlight"]},
    )
    house.runtime.apartment.shades = {"win": "curtain"}
    hass.states.async_set("cover.blind", "closed", {"device_class": "curtain"})
    assert ("sunlight", "cover.blind") in _run_bored(house)


def test_music_request_needs_a_speaker_that_can_say(hass, monkeypatch, freezer):
    house = _requests_house(
        hass,
        monkeypatch,
        freezer,
        {"furniture:radio": "media_player.radio"},
        {"radio": Furniture("radio", "home", "speaker", 40, 40)},
        {"furniture:radio": ["music"]},
    )
    hass.states.async_set("media_player.radio", "idle")
    assert ("music", "media_player.radio") in _run_bored(house)


def test_tv_is_never_music_for_requests(hass, monkeypatch, freezer):
    from custom_components.homelife import safety

    assert safety.eligible_kinds("furniture:tv", "media_player", None, "tv") == ()
    assert safety.eligible_kinds("furniture:r", "media_player", None, "speaker") == (
        "music",
    )
    # A legacy TV opt-in plus an un-opted speaker: no music request, and the opt-in
    # is pruned.
    house = _requests_house(
        hass,
        monkeypatch,
        freezer,
        {"furniture:tv": "media_player.tv", "furniture:radio": "media_player.radio"},
        {
            "tv": Furniture("tv", "home", "tv", 30, 30),
            "radio": Furniture("radio", "home", "speaker", 40, 40),
        },
        {"furniture:tv": ["music"]},
    )
    runtime = house.runtime
    hass.states.async_set("media_player.tv", "idle")
    hass.states.async_set("media_player.radio", "idle")
    assert "furniture:tv" not in runtime._request_eligible()
    assert runtime._request_eligible()["furniture:radio"] == ["music"]
    made = _run_bored(house)
    assert not any(kind == "music" for kind, _ in made)
    runtime._prune_requestable()
    assert "furniture:tv" not in runtime.apartment.requestable
    # Opting the TV in is rejected.
    import pytest
    from homeassistant.exceptions import HomeAssistantError

    with pytest.raises(HomeAssistantError):
        runtime.async_set_requestable("furniture:tv", ["music"])
    runtime.async_set_requestable("furniture:radio", ["music"])


def test_active_tv_music_request_is_cancelled(hass, monkeypatch, freezer):
    house = _requests_house(
        hass,
        monkeypatch,
        freezer,
        {"furniture:tv": "media_player.tv"},
        {"tv": Furniture("tv", "home", "tv", 30, 30)},
        {},
    )
    runtime = house.runtime
    hass.states.async_set("media_player.tv", "idle")
    req = {
        "object_key": "furniture:tv",
        "entity_id": "media_player.tv",
        "kind": "music",
    }
    runtime.apartment.requestable = {"furniture:tv": ["music"]}
    assert not runtime._request_device_ok(req)
