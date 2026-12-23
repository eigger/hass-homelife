"""Dreams of sleep (LIFE-09), kept apart from the growth ambitions also called dreams.

A sleeper dreams of one thing that is already in their own memories or journal
lines of this day, and recalls it once after waking. A dream is only a picture:
it records nothing, rewards nothing and changes no need, plan or random draw.

A "day" runs from 06:00 to 06:00 in Home Assistant local time, so a night that
crosses midnight still belongs to the day that led into it. Each resident dreams
at most once a day. Ambitions (``together``) are unrelated and never read here.
"""

from datetime import UTC, datetime, timedelta

from homeassistant.util import dt as dt_util

from .room_growth import ASLEEP
from .stories import finite

DAY_STARTS = 6
DREAM_SECONDS = 4 * 60
RECALL_SECONDS = 3 * 60
# The dream starts this long after falling asleep. A shorter doze showed nothing,
# so a later sleep may dream instead; a dream once shown is never replaced that day.
ONSET_SECONDS = 60
# A sleeper not seen for this long was not sleeping all along (a stopped server).
MAX_GAP = 30 * 60
# A dream older than this is no longer recalled.
MAX_RECALL_AGE = 18 * 3600
MAX_REF = 120

# Earlier is more worth dreaming about; the latest experience breaks a tie.
SYMBOLS = (
    "star",
    "gift",
    "rainbow",
    "paper",
    "ball",
    "picture",
    "book",
    "snow",
    "rain",
    "heat",
    "music",
    "food",
    "heart",
)
MEMORY_SYMBOLS = {
    "first_snow": "snow",
    "rain_window": "rain",
    "tropical_night": "heat",
    "first_music": "music",
    "first_request": "heart",
    "first_interaction": "heart",
    "ball_help": "ball",
    "gift": "gift",
    "ambition_exhibition": "star",
    "ambition_author": "star",
    "ambition_garden": "star",
    "ambition_chef": "star",
}
# Only these journal lines are something the resident went through.
JOURNAL_SYMBOLS = {
    "resident_ambition": "star",
    "resident_gift": "gift",
    "resident_saw_rainbow": "rainbow",
    "resident_picked_paper": "paper",
    "resident_work_finished": "picture",
    "resident_picture_book": "book",
    "resident_lesson": "book",
    "resident_ate_homegrown": "food",
    "resident_ate_kimchi": "food",
    "resident_kimjang_homegrown": "food",
    "interaction": "heart",
}


def dream_day(at: float) -> str:
    """The local day, from 06:00 to 06:00, that a moment belongs to."""
    local = dt_util.as_local(datetime.fromtimestamp(at, UTC))
    return (local - timedelta(hours=DAY_STARTS)).date().isoformat()


def _number(value) -> float | None:
    value = finite(value)
    return value if value is not None and 0 <= value < 1e11 else None


def clean(value) -> dict:
    """A saved dream record; anything unreadable is simply no dream."""
    if not isinstance(value, dict):
        return {}
    result = {}
    if value.get("asleep") is True:
        result["asleep"] = True
    if (seen := _number(value.get("seen"))) is not None:
        result["seen"] = seen
    day, symbol, ref = value.get("day"), value.get("symbol"), value.get("ref")
    start = _number(value.get("from"))
    if (
        isinstance(day, str)
        and len(day) == 10
        and isinstance(symbol, str)
        and symbol in SYMBOLS
        and isinstance(ref, str)
        and len(ref) <= MAX_REF
        and start is not None
    ):
        result.update(day=day, symbol=symbol, ref=ref)
        result["from"] = start
        if (woke := _number(value.get("woke"))) is not None:
            result["woke"] = woke
    return result


def _journal_ref(row: dict) -> str:
    return f"j:{row.get('event')}:{row.get('resident_id')}:{row.get('at')}"[:MAX_REF]


def experiences(memories, journal, resident_id: str):
    """What this resident went through: (ref, symbol, at), from existing records."""
    for memory in memories:
        kind = memory.get("kind")
        symbol = MEMORY_SYMBOLS.get(kind) if isinstance(kind, str) else None
        ids = memory.get("resident_ids")
        if (
            symbol is None
            or not isinstance(memory.get("id"), str)
            or not (
                memory.get("resident_id") == resident_id
                or (isinstance(ids, list) and resident_id in ids)
            )
            # Snow that fell while they slept is not something they saw.
            or memory.get("activity") in tuple(ASLEEP)
        ):
            continue
        for key in ("last_at", "at"):
            if (at := _number(memory.get(key))) is not None:
                yield f"m:{memory['id']}"[:MAX_REF], symbol, at
                break
    for row in journal:
        event = row.get("event")
        symbol = JOURNAL_SYMBOLS.get(event) if isinstance(event, str) else None
        if symbol is None or resident_id not in (
            row.get("resident_id"),
            row.get("peer_id"),
        ):
            continue
        if (at := _number(row.get("at"))) is not None:
            yield _journal_ref(row), symbol, at


def choose(memories, journal, resident_id: str, now: float) -> tuple[str, str] | None:
    """The one experience of this day to dream about, as (ref, symbol)."""
    day = dream_day(now)
    today = [
        (SYMBOLS.index(symbol), -at, ref, symbol)
        for ref, symbol, at in experiences(memories, journal, resident_id)
        if at <= now and dream_day(at) == day
    ]
    if not today:
        return None
    _, _, ref, symbol = min(today)
    return ref, symbol


def advance(
    record: dict, asleep: bool, now: float, memories, journal, resident_id: str
) -> tuple[dict, bool]:
    """Follow one resident; returns the new record and whether it is worth saving."""
    result = dict(record)
    was = result.get("asleep", False)
    # After a gap the old sleep is over, even if they are asleep again.
    stale = was and now - result.get("seen", now) > MAX_GAP
    if asleep:
        result["seen"] = now
        if was and not stale:
            return result, False
        result["asleep"] = True
        if result.get("day") != dream_day(now):
            for key in ("day", "symbol", "ref", "from", "woke"):
                result.pop(key, None)
            if found := choose(memories, journal, resident_id, now):
                ref, symbol = found
                result.update(day=dream_day(now), symbol=symbol, ref=ref)
                result["from"] = now + ONSET_SECONDS
        return result, True
    if not was:
        return result, False
    result.pop("asleep")
    result.pop("seen", None)
    if "from" in result and "woke" not in result:
        if now < result["from"]:
            for key in ("day", "symbol", "ref", "from"):
                result.pop(key)
        else:
            # An old dream is marked as recalled long ago instead of coming back.
            result["woke"] = now if now - result["from"] <= MAX_RECALL_AGE else 0.0
    return result, True


def view(record: dict, now: float, memories, journal, resident_id: str) -> dict | None:
    """What a screen may show now: the symbol, never the record it came from."""
    if "from" not in record:
        return None
    if record.get("asleep"):
        if "woke" in record:
            return None
        phase, start, length = "dream", record["from"], DREAM_SECONDS
    else:
        if "woke" not in record:
            return None
        phase, start, length = "recall", record["woke"], RECALL_SECONDS
    if not start <= now < start + length:
        return None
    # A forgotten experience takes its dream with it.
    if not any(
        ref == record["ref"]
        for ref, _, _ in experiences(memories, journal, resident_id)
    ):
        return None
    return {
        "symbol": record["symbol"],
        "phase": phase,
        "from": start,
        "until": start + length,
    }


class SleepDreamMixin:
    def _observe_sleep_dreams(self, now: float, plans) -> None:
        for plan in plans:
            member = self.apartment.residents.get(plan["id"])
            if member is None or self._onboarding_pinned(member):
                continue
            if member.family and member.family.stage(now):
                # Waking to leave or on coming home would date it (see family.py),
                # so a sleep under way is forgotten with no time and no recall.
                if member.sleep_dream.get("asleep"):
                    record = dict(member.sleep_dream)
                    record.pop("asleep")
                    record.pop("seen", None)
                    if "from" in record:
                        record.setdefault("woke", 0.0)
                    member.sleep_dream = record
                    self._world_dirty = True
                continue
            record, changed = advance(
                member.sleep_dream,
                plan["activity"] in ASLEEP,
                now,
                self.memories,
                self.journal,
                member.id,
            )
            member.sleep_dream = record
            if changed:
                self._world_dirty = True

    def _sleep_dream_view(self, resident_id: str, now: float) -> dict | None:
        member = self.apartment.residents.get(resident_id)
        if member is None:
            return None
        return view(member.sleep_dream, now, self.memories, self.journal, resident_id)
