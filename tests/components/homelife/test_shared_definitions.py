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
            Furniture("curtain", "home", "curtain", 20, 20),
            Furniture("garage", "home", "curtain", 22, 22),
            Furniture("tv", "home", "tv", 30, 30),
            Furniture("radio", "home", "speaker", 40, 40),
        ],
        residents=[_person("a", HOMEBODY)],
    )
    runtime.apartment.openings = {
        "win": Opening("win", "home", "north", 1, "window"),
        "patio": Opening("patio", "home", "south", 1, "patio_door"),
    }
    runtime.apartment.bindings = {
        "furniture:curtain": "cover.curtain",
        "furniture:garage": "cover.garage",
        "furniture:tv": "media_player.tv",
        "furniture:radio": "media_player.radio",
        "opening:win": "cover.blind",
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
    # Window-bound and furniture covers count; a garage class and a patio door do not.
    assert ids == {"cover.curtain", "cover.blind"}
    assert runtime._room_cover_open("home") is False
    view = runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"]
    assert view.curtain.valid and view.curtain.value is False
    # A window-bound cover alone opens the room's curtain...
    hass.states.async_set("cover.blind", "open")
    assert runtime._room_cover_open("home") is True
    view = runtime.perceive(datetime.now(UTC).timestamp()).rooms["home"]
    assert view.curtain.value is True
    # ...and so does a furniture cover alone.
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
