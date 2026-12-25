"""Observe and recall shared experiences as the world advances."""

from datetime import UTC, datetime

from homeassistant.util import dt as dt_util

from . import media, memory_rules, outings
from .room_perception import SOURCE_REAL, normalize_weather
from .sleep_dreams import SleepDreamMixin
from .welcome import ACTIONS as WELCOME_ACTIONS

RAIN_SECONDS = 55  # One full activity tick of the short visit to the window.
TROPICAL_SECONDS = 2 * 3600
MAX_GAP = 5 * 60


class MemoryMixin(SleepDreamMixin):
    def _remember(
        self,
        member,
        kind,
        now,
        room_id,
        *,
        activity=None,
        request_id=None,
        detail=None,
        partner=None,
    ):
        _, season_key = self._season(now)
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        weather = normalize_weather(self._weather_state(), now)
        reading = self._room_temperature_readings(now).get(room_id)
        temp = (
            reading.value
            if reading and reading.valid and not reading.is_stale()
            else None
        )
        episode = memory_rules.candidate(
            kind,
            member.id,
            now,
            room_id,
            season=season_key,
            weather=weather.value if weather.valid and not weather.is_stale() else None,
            temperature=temp,
            # A coincident memory must not timestamp a household arrival.
            activity=None
            if activity in WELCOME_ACTIONS or activity in outings.FAMILY_ACTIVITIES
            else activity,
            mood=member.mood.get("valence"),
            request_id=request_id,
            detail=detail,
            partner=partner,
            time_of_day="night" if local.hour >= 22 or local.hour < 6 else "day",
            date=local.date().isoformat(),
        )
        episode["resident_name"] = member.name
        # A removed first memory must not be recreated after restoring an older world.
        marker = f"episode:{episode['dedupe_key']}"
        if (
            episode["pinned"]
            and marker in member.memory_marks
            and not any(
                m.get("dedupe_key") == episode["dedupe_key"] for m in self.memories
            )
        ):
            return
        retained = memory_rules.retain(self.memories, episode, now)
        # A repeat of an old "first" returns the old record and is not news.
        if retained is episode or (
            retained is not None
            and not retained.get("pinned")
            and retained.get("last_at") == round(now, 1)
        ):
            self.newsletters.add(episode)
            self._note_in_book(episode)
        if retained is not None:
            if episode["pinned"] and marker not in member.memory_marks:
                member.memory_marks.append(marker)
            for who in episode["resident_ids"]:
                refs = self.apartment.residents[who].relationship["shared"]
                if retained["id"] not in refs:
                    refs.append(retained["id"])
            self._prune_shared()
            self._world_dirty = True

    def _observe_memories(self, now, plans):
        weather = normalize_weather(self._weather_state(), now)
        condition = weather.value if weather.valid and not weather.is_stale() else None
        readings = self._room_temperature_readings(now)
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        current = set()
        for plan in plans:
            member = self.apartment.residents.get(plan["id"])
            # Nothing is remembered of a real departure or arrival: it has a time.
            if member is None or outings.real_stage(member, now):
                continue
            room_id = plan["current_room_id"]
            activity = media.stored(plan["activity"])
            reading = readings.get(room_id)
            valid_temp = (
                reading
                and reading.valid
                and reading.source == SOURCE_REAL
                and not reading.is_stale()
            )
            tests = {
                "first_snow": condition in ("snowy", "snowy-rainy"),
                "rain_window": condition in ("rainy", "pouring")
                and activity == "window",
                "tropical_night": (local.hour >= 22 or local.hour < 6)
                and valid_temp
                and reading.value >= 27,
                "first_music": activity == "music"
                and self._room_music_playing(room_id),
            }
            for kind, active in tests.items():
                key = f"{member.id}:{kind}"
                if not active:
                    continue
                current.add(key)
                state = self._memory_observations.get(key)
                if (
                    state is None
                    or now - state["last"] > MAX_GAP
                    or now < state["last"]
                ):
                    state = self._memory_observations[key] = {
                        "since": now,
                        "last": now,
                        "recorded": False,
                    }
                state["last"] = now
                threshold = (
                    RAIN_SECONDS
                    if kind == "rain_window"
                    else TROPICAL_SECONDS
                    if kind == "tropical_night"
                    else 0
                )
                if not state["recorded"] and now - state["since"] >= threshold:
                    self._remember(member, kind, now, room_id, activity=activity)
                    state["recorded"] = True
        self._memory_observations = {
            k: v
            for k, v in self._memory_observations.items()
            if k in current
            or (
                k.partition(":")[0] in self.apartment.residents
                and 0 <= now - v["last"] <= MAX_GAP
            )
        }

    def _retain_milestone(self, entry, marker, now):
        episode = dict(
            entry,
            dedupe_key=f"milestone:{entry['resident_id']}:{marker}",
            salience=2.0,
            pinned=False,
            count=1,
        )
        memory_rules.retain(self.memories, episode, now)
        self._prune_shared()

    def _prune_shared(self):
        retained_ids = {m.get("id") for m in self.memories}
        for resident in self.apartment.residents.values():
            resident.relationship["shared"] = [
                ref for ref in resident.relationship["shared"] if ref in retained_ids
            ]

    def _recall_memory(self, member):
        return next(
            (
                m.get("kind")
                for m in reversed(self.memories)
                if m.get("resident_id") == member.id and m.get("kind")
            ),
            None,
        )
