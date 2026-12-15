"""What a resident experienced today, for the slow growth of their preferences (P11)."""

from datetime import UTC, datetime

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.util import dt as dt_util

from . import feelings, growth
from . import requests_rules as rules
from .room_perception import SUN_ENTITY_ID, normalize_sun, opening_is_open

# Up and about in a room that is lived in; resting, sleeping and watching TV (which
# wants it dim) do not say how bright a room should be.
LIGHT_ACTIVITIES = frozenset(
    {"read", "cook", "play", "sit", "social", "snack", "music"}
)
ASLEEP = frozenset({"sleep", "nap"})


class GrowthMixin:
    """Read the experience of each tick; the arithmetic lives in ``growth``."""

    def _exposure_context(self, now: float, weather: str | None) -> dict[str, bool]:
        """What the home can offer at all, once per evaluation."""
        sun = normalize_sun(self.hass.states.get(SUN_ENTITY_ID), now)
        covers = [self._room_cover_open(room_id) for room_id in self._bound_by_room()]
        return {
            "bright": rules.bright_day(sun.value if sun.valid else None, weather),
            # Without a curtain or blind that reports its state, sun says nothing.
            "covers": any(state is not None for state in covers),
            "music": self._home_has_music(),
        }

    def _room_cover_open(self, room_id: str) -> bool | None:
        """Whether a curtain or blind of this room is open (None: none can say)."""
        known = []
        for _kind, _obj, entity_id in self._bound_by_room().get(room_id, []):
            state = self.hass.states.get(entity_id)
            if (
                entity_id.startswith("cover.")
                and state is not None
                and (is_open := opening_is_open(state)) is not None
            ):
                known.append(is_open)
        return any(known) if known else None

    def _home_has_music(self) -> bool:
        """Whether a media player (not a TV) is bound and available anywhere."""
        for item in self.apartment.furniture.values():
            if item.kind == "tv":
                continue
            entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
            state = self.hass.states.get(entity_id) if entity_id else None
            if (
                state
                and state.domain == "media_player"
                and state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)
            ):
                return True
        return False

    def _grow_exposure(self, member, context, room_id, activity, lux, now) -> bool:
        """Account this tick for light, sunlight and music; return whether it saved."""
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC)).date()
        awake = activity not in ASLEEP
        changed = False
        # Light: real, fresh lux while doing something that wants light. A bare
        # lit/unlit flag is not used: it cannot tell a dim lamp from a bright room.
        real_lux = bool(
            lux
            and lux.valid
            and lux.source == "real"
            and not lux.is_stale()
            and isinstance(lux.value, (int, float))
        )
        level = (
            min(1.0, max(0.0, float(lux.value)) / feelings.LUX_ENOUGH)
            if real_lux
            else 0.0
        )
        changed |= growth.observe(
            member,
            "light",
            local,
            now,
            real_lux and activity in LIGHT_ACTIVITIES,
            level,
        )
        # Sunlight: a bright day, awake, in a home whose curtains can say; the share
        # of that time spent in a room with the curtain open.
        sunlit = self._room_cover_open(room_id) is True
        changed |= growth.observe(
            member,
            "sunlight",
            local,
            now,
            awake and context["bright"] and context["covers"],
            1.0 if sunlit else 0.0,
        )
        # Music: awake, in a home with a player; the share spent where it is playing.
        playing = context["music"] and self._room_music_playing(room_id)
        changed |= growth.observe(
            member,
            "music",
            local,
            now,
            awake and context["music"],
            1.0 if playing else 0.0,
        )
        return changed
