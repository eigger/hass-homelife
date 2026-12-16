"""What a resident experienced today, for the slow growth of their preferences (P11)."""

from datetime import UTC, datetime

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.util import dt as dt_util

from . import growth
from . import requests_rules as rules
from .room_perception import SUN_ENTITY_ID, normalize_sun

# Up and about in a room that is lived in; resting, sleeping and watching TV (which
# wants it dim) do not say how bright a room should be.
LIGHT_ACTIVITIES = frozenset(
    {
        "read",
        "cook",
        "drink",
        "coffee",
        "mirror",
        "play",
        "wash",
        "sit",
        "social",
        "snack",
        "eat_bowl",
        "refill_bowl",
        "refill_water",
        "empty_tank",
        "music",
    }
)
ASLEEP = frozenset({"sleep", "nap", "charge"})


class GrowthMixin:
    """Read the experience of each tick; the arithmetic lives in ``growth``."""

    def _exposure_context(self, now: float, weather: str | None) -> dict[str, bool]:
        """What the home can offer at all, once per evaluation."""
        sun = normalize_sun(self.hass.states.get(SUN_ENTITY_ID), now)
        return {
            "bright": rules.bright_day(sun.value if sun.valid else None, weather),
            "music": self._home_has_music(),
        }

    def _home_has_music(self) -> bool:
        """Whether a music player (see ``_room_music_players``) is available anywhere."""
        return any(
            state.state not in (STATE_UNAVAILABLE, STATE_UNKNOWN)
            for room_id in self._bound_by_room()
            for state in self._room_music_players(room_id)
        )

    def _grow_samples(self, member, activity, temperature, humidity, now) -> bool:
        """Offer the daytime climate to the sampled axes; return whether it saved.

        Only an awake resident inside the daytime window samples (the first fresh real
        reading of the day wins), so the night's bedroom climate is never learned.
        """
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        if not growth.may_sample(activity not in ASLEEP, local.hour):
            return False
        day = local.date()
        learned_temperature = growth.learn_temperature(member, temperature, day)
        learned_humidity = growth.learn_humidity(member, humidity, day)
        return learned_temperature or learned_humidity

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
            min(1.0, max(0.0, float(lux.value)) / growth.LIGHT_FULL_LUX)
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
        # Sunlight: a bright day, awake, in a room whose curtain or blind can say; the
        # share of that time spent with it open. Rooms without one teach nothing.
        cover_open = self._room_cover_open(room_id)
        sunlit = cover_open is True
        changed |= growth.observe(
            member,
            "sunlight",
            local,
            now,
            awake and context["bright"] and cover_open is not None,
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
