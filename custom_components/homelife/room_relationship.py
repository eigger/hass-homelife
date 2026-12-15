"""Household relationships and observation rhythms."""

import math
from datetime import UTC, datetime

from homeassistant.util import dt as dt_util

DAILY_LIMIT = 2.0


def clean_relationship(value):
    value = value if isinstance(value, dict) else {}

    hour = value.get("talk_hour")

    def number(key, default=0.0, high=100.0):
        v = value.get(key, default)
        return (
            max(0.0, min(high, float(v)))
            if isinstance(v, (int, float)) and math.isfinite(v)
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

    def _relationship_talk(self, member, now):
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        self._decay_rhythm(local.date().isoformat())
        # Require at least 30 minutes of prior observation in this hour.
        if self.user_rhythm[local.hour] < 1800:
            return None
        date = local.date().isoformat()
        if member.relationship["talk_date"] != date:
            member.relationship["talk_date"] = date
            member.relationship["talk_until"] = now + 60
            member.relationship["talk_hour"] = local.hour
            self.store.async_delay_save(self._storage_data, 1)
        if member.relationship.get(
            "talk_hour"
        ) == local.hour and now < member.relationship.get("talk_until", 0):
            return "familiar" if member.relationship["familiarity"] >= 10 else "new"
        return None
