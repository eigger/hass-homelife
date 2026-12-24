"""What a media player is playing, as a scene: music, video or a game (HA-10).

Only the state, ``media_content_type``, ``device_class``, ``volume_level`` and
``is_volume_muted`` are read: never a title, artist, album, app or source name.
Content types are HA's ``MediaType`` values (checked in 2026.9.3 and 2026.10.4).

A ``Session`` remembers one player across track changes and short pauses. It is
built from state changes only, lives in memory, and is never saved: after a
restart only what is playing right then starts one.
"""

from dataclasses import dataclass, replace
from math import isfinite
from typing import Any

from homeassistant.core import State

MUSIC = "music"
VIDEO = "video"
GAME = "game"

MUSIC_TYPES = frozenset(
    {
        "music",
        "track",
        "album",
        "artist",
        "composer",
        "contributing_artist",
        "genre",
        "playlist",
    }
)
VIDEO_TYPES = frozenset({"movie", "tvshow", "season", "video"})
# A radio station or a podcast has these too: video only on a television.
TV_ONLY_TYPES = frozenset({"episode", "channel", "channels"})

# The scene each kind shows. Quiet or paused music is nodded to instead of danced to.
SCENES = {MUSIC: "music", VIDEO: "tv", GAME: "watch_game"}
NOD = "music_nod"
# What is kept of them wherever a plan outlives the screen (saved data, diagnostics):
# neither the volume nor the content type goes there.
STORED = {NOD: "music", "watch_game": "tv"}

# Volume: quiet at or below QUIET_AT, loud from LOUD_AT, and in between it stays as
# it was, so one step up or down never alternates. A first reading splits at START.
QUIET_AT = 0.2
LOUD_AT = 0.35
START_SPLIT = 0.3

PAUSE_HOLD = 120.0
IDLE_HOLD = 20.0  # between two tracks, or back to a menu
BUFFERING_HOLD = 60.0


def media_kind(content_type: Any, device_class: Any = None) -> str | None:
    """Music, video, game or unknown (None), from HA's own two classifications."""
    if not isinstance(content_type, str):
        return None
    if content_type == "game":
        return GAME
    if content_type in VIDEO_TYPES:
        return None if device_class == "speaker" else VIDEO
    if content_type in TV_ONLY_TYPES:
        return VIDEO if device_class == "tv" else None
    if content_type in MUSIC_TYPES:
        # A playlist on a television may well be one of videos.
        return None if content_type == "playlist" and device_class == "tv" else MUSIC
    return None


def item_kind_of(item_kind: str, kind: str | None) -> str | None:
    """The kind as the object the player is linked to shows it.

    A TV is never a music player (``NON_MUSIC_FURNITURE``), so music on it stays the
    ordinary TV scene. A console plays games unless it says it plays something else.
    """
    if item_kind == "tv" and kind == MUSIC:
        return None
    if item_kind == "game_console" and kind is None:
        return GAME
    return kind


def quiet_volume(volume: Any, before: bool | None) -> bool:
    """Whether music is soft. An unreadable volume is not (the ordinary dance)."""
    if (
        isinstance(volume, bool)
        or not isinstance(volume, (int, float))
        or not isfinite(volume)
        or not 0 <= volume <= 1
    ):
        return False
    if before is None:
        return volume < START_SPLIT
    return volume < LOUD_AT if before else volume <= QUIET_AT


@dataclass(frozen=True, slots=True)
class Session:
    kind: str | None
    quiet: bool = False
    muted: bool = False
    # None while playing, else how long the scene is held and why.
    until: float | None = None
    held: str | None = None
    resumed: bool = False  # this change carried the same scene on
    since: float = 0.0  # when this scene began

    def live(self, now: float) -> bool:
        return self.until is None or now < self.until


def observe(before: Session | None, state: State | None, now: float) -> Session | None:
    """The session after a player reports ``state``; None when there is no scene."""
    if before and not before.live(now):
        before = None
    if state is None:
        return None
    attributes = state.attributes
    if state.state == "playing":
        content_type = attributes.get("media_content_type")
        kind = media_kind(content_type, attributes.get("device_class"))
        if content_type is None and before:
            kind = before.kind  # not told yet for the next track
        volume = attributes.get("volume_level")
        resumed = before is not None and before.kind == kind
        return Session(
            kind,
            quiet=quiet_volume(
                volume, before.quiet if before and before.kind == kind else None
            ),
            muted=attributes.get("is_volume_muted") is True
            or (type(volume) in (int, float) and volume == 0),
            resumed=resumed,
            since=before.since if resumed else now,
        )
    if before is None:
        return None
    if state.state == "paused":
        until = before.until if before.held == "paused" else now + PAUSE_HOLD
        return replace(before, until=until, held="paused", resumed=False)
    if state.state not in ("idle", "buffering", "on"):
        return None  # off, standby, unavailable and anything unknown end it at once
    hold = now + (BUFFERING_HOLD if state.state == "buffering" else IDLE_HOLD)
    if before.held == "paused":
        # Still within the pause; buffering on the way back gets its moment.
        until = max(before.until, hold) if state.state == "buffering" else before.until
        return replace(before, until=until, held="paused", resumed=False)
    until = before.until if before.held == state.state else hold
    return replace(before, until=until, held=state.state, resumed=False)


def scene(
    session: Session | None, item_kind: str, now: float
) -> tuple[bool, str | None]:
    """(decided, activity): undecided leaves the ordinary reaction to the state."""
    if session is None or not session.live(now):
        return False, None
    kind = item_kind_of(item_kind, session.kind)
    if kind is None:
        return False, None
    if kind == MUSIC:
        if session.muted:
            return True, None  # nothing to hear
        if session.quiet or session.held == "paused":
            return True, NOD
    return True, SCENES[kind]


def stored(activity):
    """An activity as it may be kept: see ``STORED``."""
    return STORED.get(activity, activity)
