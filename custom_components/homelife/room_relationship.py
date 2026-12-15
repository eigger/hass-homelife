"""Household relationships and observation rhythms."""

import math
from datetime import UTC, datetime

from homeassistant.util import dt as dt_util

from . import stories

DAILY_LIMIT = 2.0


def clean_relationship(value):
    value = value if isinstance(value, dict) else {}

    hour = value.get("talk_hour")

    def number(key, default=0.0, high=100.0):
        v = value.get(key, default)
        return (
            max(0.0, min(high, float(v)))
            if isinstance(v, (int, float))
            and not isinstance(v, bool)
            and math.isfinite(v)
            else default
        )

    return {
        "familiarity": number("familiarity"),
        "trust": number("trust"),
        "daily_date": value.get("daily_date")
        if isinstance(value.get("daily_date"), str)
        else "",
        "daily_gain": number("daily_gain"),
        "talk_date": value.get("talk_date")
        if isinstance(value.get("talk_date"), str)
        else "",
        "talk_until": number("talk_until", 0.0, 1e12),
        "talk_hour": hour
        if isinstance(hour, int) and not isinstance(hour, bool) and 0 <= hour <= 23
        else 0,
        "interaction_date": value.get("interaction_date")
        if isinstance(value.get("interaction_date"), str)
        else "",
        "shared": [x for x in value.get("shared", []) if isinstance(x, str)][:100]
        if isinstance(value.get("shared"), list)
        else [],
        # P10: the one story told today and what was gone through (a saved "told"
        # list from the first P10 saves is ignored: a story is of today, told once).
        "story": stories.clean_story(value.get("story")),
        "events": stories.clean_events(value.get("events")),
    }


def clean_rhythm(value):
    if not isinstance(value, list) or len(value) != 24:
        return [0.0] * 24
    return [
        min(86400.0, max(0.0, float(x)))
        if isinstance(x, (int, float)) and math.isfinite(x)
        else 0.0
        for x in value
    ]


def local_date(timestamp):
    return dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).date().isoformat()


def add_familiarity(member, timestamp, amount):
    rel = member.relationship
    date = local_date(timestamp)
    if rel["daily_date"] != date:
        rel["daily_date"], rel["daily_gain"] = date, 0.0
    gain = max(0.0, min(amount, DAILY_LIMIT - rel["daily_gain"]))
    rel["familiarity"] = min(100.0, rel["familiarity"] + gain)
    rel["daily_gain"] += gain


class RelationshipMixin:
    def _decay_rhythm(self, date):
        if self.rhythm_date and date > self.rhythm_date:
            days = (
                datetime.fromisoformat(date).date()
                - datetime.fromisoformat(self.rhythm_date).date()
            ).days
            self.user_rhythm = [v * (0.9**days) for v in self.user_rhythm]
        if date > self.rhythm_date:
            self.rhythm_date = date

    def _observe_until(self, now):
        start = self._observed_at
        self._observed_at = now
        if start is None or now <= start:
            return
        # Bound catch-up after a clock jump; minute segments handle DST and fractional-hour offsets.
        start = max(start, now - 7 * 86400)
        while start < now:
            end = min(now, (int(start // 60) + 1) * 60)
            local = dt_util.as_local(datetime.fromtimestamp(start, UTC))
            date = local.date().isoformat()
            self._decay_rhythm(date)
            seconds = end - start
            self.user_rhythm[local.hour] = min(
                86400.0, self.user_rhythm[local.hour] + seconds
            )
            for member in self.apartment.residents.values():
                add_familiarity(member, start, seconds / 3600.0)
            start = end

    def _story_candidates(self, member, date):
        """What happened to this resident on this local date."""
        return stories.candidates(
            member.id,
            date,
            local_date,
            memories=self.memories,
            requests=self.requests,
            events=member.relationship["events"],
        )

    @staticmethod
    def _story_told_today(member, date):
        return (member.relationship["story"] or {}).get("date") == date

    def _pick_story(self, member, date, hour):
        """Today's story for this resident, if it is theirs to tell in this hour.

        One resident per household tells a story in an hour: the one whose story is
        most salient (a hash of date, hour and id breaks ties, so it is fair and
        stable). A resident who lost, or who only greeted, has not used up the day's
        story: they compete again in a later learned hour. Only residents who have
        not told today and did not already have their talk in this very hour compete,
        so the result does not depend on who is asked first.
        """
        if self._onboarding_pinned(member):
            return None
        slot = f"{date}:{hour}"
        residents = sorted(self.apartment.residents.values(), key=lambda m: m.id)
        if any(
            (other.relationship["story"] or {}).get("slot") == slot
            for other in residents
            if other.id != member.id
        ):
            return None
        winner = None
        for other in residents:
            rel = other.relationship
            if self._onboarding_pinned(other) or (
                other.id != member.id
                and (
                    self._story_told_today(other, date)
                    or (rel["talk_date"] == date and rel["talk_hour"] == hour)
                    # Already had its one try this hour: it does not compete again.
                    or (other.id, slot) in self._story_tried
                )
            ):
                continue
            top = stories.best(
                self._story_candidates(other, date), f"{date}:{other.id}"
            )
            if top is None:
                continue
            rank = (top[1]["salience"], stories.unit(f"{slot}:{other.id}"))
            if winner is None or rank > winner[0]:
                winner = (rank, other.id, top[1])
        if winner is None or winner[1] != member.id:
            return None
        story = winner[2]
        return {
            "id": story["id"],
            "kind": story["kind"],
            "key": story["key"],
            "params": story["params"],
            "date": date,
            "slot": slot,
        }

    def _start_talk(self, member, now, hour, story):
        rel = member.relationship
        rel["talk_date"] = (
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().isoformat()
        )
        rel["talk_until"] = now + 60
        rel["talk_hour"] = hour
        rel["story"] = story
        self.store.async_delay_save(self._storage_data, 1)

    def _relationship_talk(self, member, now):
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        self._decay_rhythm(local.date().isoformat())
        # Require at least 30 minutes of prior observation in this hour.
        if self.user_rhythm[local.hour] < 1800:
            return None
        date = local.date().isoformat()
        rel = member.relationship
        if rel["talk_date"] != date:
            # The day's first talk: a greeting, with a story only if it is theirs.
            self._start_talk(
                member, now, local.hour, self._pick_story(member, date, local.hour)
            )
        elif rel["talk_hour"] != local.hour and not self._story_told_today(
            member, date
        ):
            # Greeted already but with no story: another learned hour is another
            # chance (once per hour), and the greeting did not use the story up.
            attempt = (member.id, f"{date}:{local.hour}")
            if attempt not in self._story_tried:
                self._story_tried = {a for a in self._story_tried if a[1][:10] == date}
                self._story_tried.add(attempt)
                if story := self._pick_story(member, date, local.hour):
                    self._start_talk(member, now, local.hour, story)
        if rel.get("talk_hour") == local.hour and now < rel.get("talk_until", 0):
            return "familiar" if rel["familiarity"] >= 10 else "new"
        return None

    def _daily_story(self, member, now):
        """The story being told right now as {kind, key, params}, else None."""
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        rel = member.relationship
        story = rel["story"]
        if (
            story
            and story["date"] == local.date().isoformat()
            and rel["talk_date"] == story["date"]
            and rel["talk_hour"] == local.hour
            and now < rel["talk_until"]
        ):
            return {k: story[k] for k in ("kind", "key", "params")}
        return None
