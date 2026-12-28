"""What a media player plays decides the scene: music, video or a game (HA-10)."""

import json
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import ServiceRegistry, State, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from custom_components.homelife import media
from custom_components.homelife.apartment import (
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.const import SIGNAL_ROOM
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.planner.device_inputs import _ambient_due
from custom_components.homelife.room import PUBLISH_DEBOUNCE, RoomRuntime

from .helpers import _advance, _set_state

PLAYER = "media_player.sample"
SECRET = (
    "Secret Title",
    "Secret Artist",
    "Secret Album",
    "Secret App",
    "Secret Source",
)


@pytest.mark.parametrize(
    ("content_type", "device_class", "kind"),
    [
        *[(value, "speaker", "music") for value in sorted(media.MUSIC_TYPES)],
        ("playlist", "tv", None),
        ("music", "tv", "music"),
        ("movie", "tv", "video"),
        ("tvshow", None, "video"),
        ("season", "receiver", "video"),
        ("video", "speaker", None),
        ("episode", "tv", "video"),
        ("episode", "speaker", None),
        ("channel", "tv", "video"),
        ("channels", "receiver", None),
        ("channel", None, None),
        ("game", "tv", "game"),
        ("game", None, "game"),
        ("podcast", "speaker", None),
        ("app", "tv", None),
        ("apps", "tv", None),
        ("url", "speaker", None),
        ("image", "tv", None),
        ("MUSIC", "speaker", None),
        ("something", "tv", None),
        (None, "tv", None),
        (["music"], "speaker", None),
    ],
)
def test_classification(content_type, device_class, kind):
    assert media.media_kind(content_type, device_class) == kind


def test_the_linked_object_has_its_say():
    assert media.item_kind_of("tv", "music") is None
    assert media.item_kind_of("tv", "game") == "game"
    assert media.item_kind_of("game_console", None) == "game"
    assert media.item_kind_of("game_console", "video") == "video"
    assert media.item_kind_of("turntable", None) is None


def test_volume_has_a_margin():
    loud = media.quiet_volume(0.5, None)
    assert not loud and media.quiet_volume(0.29, None)
    # One step up or down around either edge keeps what it was.
    for level in (0.3, 0.25, 0.3, 0.25, 0.21):
        assert not media.quiet_volume(level, False)
    for level in (0.25, 0.3, 0.34, 0.3):
        assert media.quiet_volume(level, True)
    assert media.quiet_volume(0.2, False) and not media.quiet_volume(0.35, True)
    for unknown in (None, "0.1", True, float("nan"), -1, 2):
        assert not media.quiet_volume(unknown, True)


def _state(value, content_type="music", **attributes):
    if content_type is not None:
        attributes["media_content_type"] = content_type
    return State(PLAYER, value, attributes)


def _shown(session, now, item="turntable"):
    return media.scene(session, item, now)[1]


def test_a_scene_outlasts_track_changes_and_short_pauses():
    playing = media.observe(None, _state("playing"), 0)
    assert _shown(playing, 0) == "music" and not playing.resumed
    for state in ("buffering", "idle"):
        between = media.observe(playing, _state(state, None), 100)
        assert _shown(between, 101) == "music"
        again = media.observe(between, _state("playing", None), 110)
        assert again.resumed and again.kind == "music" and again.since == 0

    idle = media.observe(playing, _state("idle"), 100)
    assert media.observe(idle, _state("idle"), 110).until == idle.until == 120
    assert _shown(idle, 120) is None
    assert not media.observe(idle, _state("playing"), 121).resumed

    paused = media.observe(playing, _state("paused"), 100)
    assert paused.until == 220 and _shown(paused, 219) == "music_nod"
    assert media.observe(paused, _state("paused"), 200).until == 220
    assert media.observe(paused, _state("idle"), 150).until == 220
    assert media.observe(paused, _state("buffering"), 219).until == 279
    assert media.observe(paused, _state("playing"), 219).resumed
    assert not media.observe(paused, _state("playing"), 220).resumed
    assert media.observe(paused, _state("paused"), 221) is None  # no revival

    for gone in ("off", "standby", "unavailable", "unknown"):
        assert media.observe(playing, _state(gone), 1) is None
    assert media.observe(playing, None, 1) is None
    # Nothing is assumed of what was on before: only playing starts a scene.
    for state in ("paused", "idle", "buffering", "on"):
        assert media.observe(None, _state(state), 0) is None


def test_muted_and_unknown():
    for attributes in ({"is_volume_muted": True}, {"volume_level": 0}):
        muted = media.observe(None, _state("playing", **attributes), 0)
        assert media.scene(muted, "turntable", 0) == (True, None)
        video = media.observe(None, _state("playing", "movie", **attributes), 0)
        assert _shown(video, 0, "tv") == "tv"
    unknown = media.observe(None, _state("playing", "podcast"), 0)
    assert media.scene(unknown, "turntable", 0) == (False, None)


def now():
    return dt_util.utcnow().timestamp()


def _due(item_id):
    """The start of an ambient window of this item in the evening."""
    base = int(datetime(2026, 11, 4, 19, tzinfo=UTC).timestamp()) // 110 * 110
    for at in range(base, base + 1760, 110):
        if _ambient_due(item_id, at, "music") and not _ambient_due(
            item_id, at - 110, "music"
        ):
            return at
    raise AssertionError("no window")


@pytest.fixture
async def clock(hass, entry, freezer):
    freezer.move_to(datetime.fromtimestamp(_due("player"), UTC))
    await _set_state(hass, "on")  # a lit room
    entry.runtime_data.events.offer = lambda *args, **kwargs: None
    return freezer


def _person(runtime, kind="person_casual", name="Ana"):
    before = set(runtime.apartment.residents)
    runtime.async_add_resident(name, kind, "home")
    (who,) = set(runtime.apartment.residents) - before
    member = runtime.apartment.residents[who]
    member.energy = member.hunger = member.fun = 100
    return who


async def _set(hass, value="playing", content_type="music", device_class=None, **more):
    attributes = {
        "friendly_name": "Very Private Player",
        "media_title": SECRET[0],
        "media_artist": SECRET[1],
        "media_album_name": SECRET[2],
        "app_name": SECRET[3],
        "source": SECRET[4],
        **more,
    }
    if content_type is not None:
        attributes["media_content_type"] = content_type
    if device_class is not None:
        attributes["device_class"] = device_class
    hass.states.async_set(PLAYER, value, attributes)
    await hass.async_block_till_done()


async def _linked(hass, clock, runtime, item_kind="turntable", **state):
    for item_id in list(runtime.apartment.furniture):
        del runtime.apartment.furniture[item_id]
    runtime.apartment.furniture["player"] = Furniture(
        "player", "home", item_kind, 40, 40
    )
    runtime.apartment.furniture["sofa"] = Furniture("sofa", "home", "sofa", 40, 70)
    await _set(hass, "off")
    runtime.async_bind_object("furniture", "player", PLAYER)
    await hass.async_block_till_done()
    await _set(hass, **state)
    await _advance(hass, clock, 13)  # past the look at something starting


def _doing(runtime, who):
    views = runtime._resident_members_snapshot(now(), runtime._lit_rooms())
    return next(view for view in views if view["id"] == who)["activity"]


@pytest.mark.parametrize(
    ("item", "state", "person", "pet"),
    [
        ("turntable", {"volume_level": 0.1}, "music_nod", "pet_groove"),
        ("turntable", {"volume_level": 0.8}, "music", "pet_groove"),
        ("turntable", {}, "music", "pet_groove"),
        ("turntable", {"content_type": None}, "music", "pet_groove"),
        ("turntable", {"content_type": "movie"}, "tv", "pet_watch_tv"),
        ("turntable", {"content_type": "game"}, "watch_game", "pet_watch_tv"),
        ("tv", {"content_type": "tvshow", "device_class": "tv"}, "tv", "pet_watch_tv"),
        ("tv", {"content_type": "game"}, "watch_game", "pet_watch_tv"),
        ("tv", {"volume_level": 0.1}, "tv", "pet_watch_tv"),
        ("game_console", {"content_type": None}, "watch_game", "pet_watch_tv"),
    ],
)
async def test_scene_of_what_is_playing(hass, entry, clock, item, state, person, pet):
    runtime = entry.runtime_data
    human, dog = _person(runtime), _person(runtime, "dog", "Bori")
    await _linked(hass, clock, runtime, item, **state)
    assert _doing(runtime, human) == person
    assert _doing(runtime, dog) == pet


@pytest.mark.parametrize("kind", ["robot", "mori"])
async def test_no_new_motion_for_those_without_one(hass, entry, clock, kind):
    runtime = entry.runtime_data
    other = _person(runtime, kind)
    await _linked(hass, clock, runtime, content_type="game")
    assert _doing(runtime, other) != "watch_game"
    await _set(hass, volume_level=0.1)
    assert _doing(runtime, other) != "music_nod"


async def test_muted_music_is_not_heard(hass, entry, clock):
    runtime = entry.runtime_data
    who = _person(runtime)
    await _linked(hass, clock, runtime, is_volume_muted=True)
    assert _doing(runtime, who) not in ("music", "music_nod")


async def test_volume_steps_do_not_alternate(hass, entry, clock):
    runtime = entry.runtime_data
    who = _person(runtime)
    await _linked(hass, clock, runtime, volume_level=0.6)
    for level, expected in (
        (0.3, "music"),
        (0.25, "music"),
        (0.2, "music_nod"),
        (0.3, "music_nod"),
        (0.25, "music_nod"),
        (0.4, "music"),
    ):
        await _set(hass, volume_level=level)
        assert _doing(runtime, who) == expected, level


@pytest.mark.parametrize("content_type", ["music", "movie", "game"])
async def test_track_changes_and_pauses_keep_the_scene(
    hass, entry, clock, content_type
):
    runtime = entry.runtime_data
    who = _person(runtime)
    await _linked(hass, clock, runtime, content_type=content_type, device_class="tv")
    first = _doing(runtime, who)
    for between in ("buffering", "idle"):
        await _set(hass, between, None, "tv")
        assert _doing(runtime, who) == first
        await _advance(hass, clock, 5)
        await _set(hass, content_type=content_type, device_class="tv")
        assert _doing(runtime, who) == first
    await _set(hass, "paused", content_type, "tv")
    assert _doing(runtime, who) == ("music_nod" if content_type == "music" else first)
    await _advance(hass, clock, 90)
    await _set(hass, content_type=content_type, device_class="tv")
    assert _doing(runtime, who) == first
    # The same scene going on is not a device that just started.
    assert _doing(runtime, who) != "device_start"


@pytest.mark.parametrize(
    ("state", "seconds"), [("paused", 120), ("idle", 20), ("buffering", 60)]
)
async def test_a_held_scene_ends_on_screen(
    hass, entry, clock, hass_ws_client, state, seconds
):
    """Through the real timer: the screen is sent the end without another change."""
    runtime = entry.runtime_data
    who = _person(runtime)
    await _linked(hass, clock, runtime, content_type="game")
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
                row["activity"]
                for row in data["apartment"]["residents"]
                if row["id"] == who
            )
        ),
    )
    await _advance(hass, clock, 3)
    started = now()
    await _set(hass, state, "game")
    await _advance(hass, clock, PUBLISH_DEBOUNCE)
    assert runtime._timer is not None and runtime._wake_at <= started + seconds
    await _advance(hass, clock, seconds - PUBLISH_DEBOUNCE - 1)
    assert seen[-1] == "watch_game"
    await _advance(hass, clock, 2)
    assert seen[-1] != "watch_game"
    unsubscribe()


@pytest.mark.parametrize("gone", ["off", "unavailable"])
async def test_off_ends_at_once(hass, entry, clock, gone):
    runtime = entry.runtime_data
    who = _person(runtime)
    await _linked(hass, clock, runtime, content_type="game")
    await _set(hass, gone, "game")
    assert _doing(runtime, who) != "watch_game"


async def test_nothing_is_assumed_after_a_restart(hass, entry, clock):
    runtime = entry.runtime_data
    who = _person(runtime)
    await _linked(hass, clock, runtime, content_type="game")
    await _set(hass, "paused", "game")
    runtime._media.clear()
    runtime._watch_light()
    assert _doing(runtime, who) != "watch_game"
    await _set(hass, content_type="game")
    runtime._media.clear()
    runtime._watch_light()  # playing right now is not an assumption
    assert _doing(runtime, who) == "watch_game"
    runtime.async_bind_object("furniture", "player", None)
    assert not runtime._media and _doing(runtime, who) != "watch_game"


@pytest.mark.parametrize("content_type", ["music", "game"])
async def test_nothing_of_it_is_kept(hass, entry, clock, content_type):
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    who = _person(runtime)
    await _linked(hass, clock, runtime, content_type=content_type, volume_level=0.123)
    shown = "music_nod" if content_type == "music" else "watch_game"
    decisions = {}
    with patch.object(ServiceRegistry, "async_call") as call:
        plans = runtime._advance_world(now(), event_tick=True, decisions=decisions)
        sample = observe(runtime, now(), plans, decisions)
    assert not call.called
    assert next(p for p in plans if p["id"] == who)["activity"] == shown
    member = runtime.apartment.residents[who]
    assert member.planned_activity == ("music" if content_type == "music" else "tv")
    assert shown not in member.habits
    kept = json.dumps(
        [
            runtime.journal,
            runtime.memories,
            runtime.decision_history,
            runtime._storage_data(),
            sample.payload,
        ],
        default=str,
    )
    assert shown not in kept
    snapshot = json.dumps(runtime.snapshot(now()), default=str)
    for secret in (*SECRET, "media_content_type", "is_volume_muted"):
        assert secret not in kept and secret not in snapshot
    assert "0.123" not in kept


# -- Softer light for an evening video ----------------------------------------------

EVENING = int(datetime(2026, 11, 4, 19, tzinfo=dt_util.UTC).timestamp())


class Cinema:
    def __init__(self, hass, monkeypatch, freezer, at):
        self.hass, self.freezer = hass, freezer
        self.runtime = runtime = RoomRuntime(hass)
        runtime.store.async_delay_save = lambda *args, **kwargs: None
        self.now = at
        freezer.move_to(datetime.fromtimestamp(at, UTC))
        member = ResidentMember(
            "a",
            "a",
            "person_casual",
            "home",
            needs_updated_at=at,
            personality="calm",
            traits={"independence": 0.0, "sociability": 1.0, "sensitivity": 0.5},
        )
        runtime.apartment = Apartment(
            spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
            doors=[],
            furniture={
                "lamp": Furniture("lamp", "home", "floor_lamp", 20, 20),
                "tv": Furniture("tv", "home", "tv", 50, 10),
                "sofa": Furniture("sofa", "home", "sofa", 60, 60),
            },
            bindings={"furniture:lamp": "light.lamp", "furniture:tv": PLAYER},
            residents={"a": member},
            requestable={"furniture:lamp": ["light_down"]},
        )
        runtime.request_settings["quiet_hours"] = ["00:00", "00:00"]
        monkeypatch.setattr(runtime, "_weather_condition", lambda: "cloudy")
        hass.states.async_set("light.lamp", "on", {"brightness": 200})
        self.play()

    def play(self, value="playing", content_type="movie"):
        self.hass.states.async_set(
            PLAYER, value, {"media_content_type": content_type, "device_class": "tv"}
        )
        self.runtime._observe_media(
            PLAYER, self.hass.states.get(PLAYER), dt_util.utcnow().timestamp()
        )

    def run(self, seconds):
        end = self.now + seconds
        while self.now < end:
            self.now = min(end, self.now + 60)
            self.freezer.move_to(datetime.fromtimestamp(self.now, UTC))
            member = self.runtime.apartment.residents["a"]
            member.energy = member.hunger = member.fun = 90
            self.runtime._advance_world(self.now)
            self.runtime._update_requests(self.now)
        return [r["state"] for r in self.runtime.requests if r["kind"] == "light_down"]


@pytest.fixture
async def utc(hass):
    await hass.config.async_set_time_zone("UTC")


async def test_evening_video_asks_for_softer_light(hass, monkeypatch, freezer, utc):
    with patch.object(ServiceRegistry, "async_call") as call:
        cinema = Cinema(hass, monkeypatch, freezer, EVENING)
        assert cinema.run(840) == []  # the existing fifteen minutes still apply
        assert cinema.run(600) == ["pending"]
        member = cinema.runtime.apartment.residents["a"]
        assert "light_down" not in member.desire_since  # no saved time of watching
        cinema.play("off")
        assert cinema.run(120) == ["cancelled"]
    assert not call.called


@pytest.mark.parametrize(
    ("at", "content_type"),
    [
        (EVENING - 7 * 3600, "movie"),
        (EVENING, "music"),
        (EVENING, "game"),
        (EVENING, "app"),
    ],
)
async def test_only_an_evening_video(hass, monkeypatch, freezer, utc, at, content_type):
    cinema = Cinema(hass, monkeypatch, freezer, at)
    cinema.play("off")
    cinema.play(content_type=content_type)
    assert cinema.run(1800) == []


async def test_quiet_hours_and_opt_in_still_apply(hass, monkeypatch, freezer, utc):
    cinema = Cinema(hass, monkeypatch, freezer, EVENING)
    cinema.runtime.request_settings["quiet_hours"] = ["18:00", "23:00"]
    assert cinema.run(1800) == []
    cinema.runtime.request_settings["quiet_hours"] = ["00:00", "00:00"]
    cinema.runtime.apartment.requestable = {}
    assert cinema.run(1800) == []


async def test_dark_room_has_nothing_to_soften(hass, monkeypatch, freezer, utc):
    cinema = Cinema(hass, monkeypatch, freezer, EVENING)
    hass.states.async_set("light.lamp", "off")
    assert cinema.run(1800) == []
