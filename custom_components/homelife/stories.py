"""Pick one thing that happened today for a resident to tell about.

Pure and deterministic: no Home Assistant objects, no clock, no randomness. The
caller passes in a function that maps a timestamp to a local date. A story is only
ever ``{kind, key, params}``; the frontend writes the sentence.
"""

import math
import re
from collections.abc import Callable, Iterable
from datetime import date as _date
from hashlib import sha256
from typing import Any

MAX_EVENTS = 12
_SLOT = re.compile(r"\d{4}-\d{2}-\d{2}:(?:\d|1\d|2[0-3])")  # "<local date>:<hour>"
EVENT_KEEP = 3 * 86400.0  # coping events older than this are never told
AXIS_FOR_KIND = {
    "heat": "cold",
    "cool": "hot",
    "light_up": "dark",
}  # as in requests_rules
MIN_SALIENCE = 1.0
MOVED_SALIENCE = 1.8
COPED_SALIENCE = 1.4
HUMIDITY_SALIENCE = 1.0
REQUEST_SALIENCE = {"verified": 2.6, "naturally": 1.6, "declined": 1.3}
MEMORY_KINDS = (
    "first_snow",
    "rain_window",
    "tropical_night",
    "first_music",
    "first_request",
    "first_interaction",
)

DateOf = Callable[[float], str]


def unit(key: str) -> float:
    """A stable pseudo-random number in [0, 1) derived from a string."""
    return int.from_bytes(sha256(key.encode()).digest()[:4], "big") / 2**32


def finite(raw: Any) -> float | None:
    """A finite float for a real number (not a bool), else None.

    Saved JSON can hold integers too big for a float; they are garbage, not a crash.
    """
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return None
    try:
        value = float(raw)
    except OverflowError, ValueError, TypeError:
        return None
    return value if math.isfinite(value) else None


def _number(raw: Any, default: float, low: float, high: float) -> float:
    value = finite(raw)
    return default if value is None else max(low, min(high, value))


def clean_params(raw: Any) -> dict[str, Any]:
    """Keep up to four short scalar parameters."""
    if not isinstance(raw, dict):
        return {}
    result: dict[str, Any] = {}
    for key, value in raw.items():
        if len(result) >= 4:
            break
        if not isinstance(key, str) or not key or len(key) > 20:
            continue
        if isinstance(value, str):
            result[key] = value[:40]
        elif finite(value) is not None:
            result[key] = value
    return result


def clean_story(raw: Any) -> dict[str, Any] | None:
    """A story the resident is telling today, or None for anything unusable."""
    if not isinstance(raw, dict):
        return None
    ident, kind, key = raw.get("id"), raw.get("kind"), raw.get("key")
    date, slot = raw.get("date"), raw.get("slot")
    if not all(isinstance(x, str) and x for x in (ident, kind, key, date, slot)):
        return None
    try:
        date = _date.fromisoformat(date).isoformat()
    except ValueError:
        return None
    if not _SLOT.fullmatch(slot) or not slot.startswith(f"{date}:"):
        return None
    return {
        "id": ident[:80],
        "kind": kind[:20],
        "key": key[:40],
        "params": clean_params(raw.get("params")),
        "date": date,
        "slot": slot,
    }


def clean_events(raw: Any) -> list[dict[str, Any]]:
    """Things this resident coped with, kept for a few days."""
    if not isinstance(raw, list):
        return []
    events = []
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("key"), str):
            continue
        at = _number(item.get("at"), -1.0, 0.0, 1e11)
        if at < 0 or not item["key"]:
            continue
        events.append(
            {
                "key": item["key"][:40],
                "at": round(at, 1),
                "salience": round(_number(item.get("salience"), 1.0, 0.0, 10.0), 2),
                "params": clean_params(item.get("params")),
            }
        )
    return events[-MAX_EVENTS:]


def record_event(
    member,
    key: str,
    now: float,
    salience: float,
    params: dict[str, Any] | None = None,
) -> None:
    """Remember something the resident went through, to maybe tell about later."""
    events = member.relationship.setdefault("events", [])
    events[:] = [e for e in events if now - e["at"] <= EVENT_KEEP]
    events.append(
        {
            "key": key,
            "at": round(now, 1),
            "salience": round(salience, 2),
            "params": clean_params(params),
        }
    )
    del events[:-MAX_EVENTS]


def _candidate(
    ident: str, kind: str, key: str, salience: float, params: dict[str, Any]
) -> dict[str, Any]:
    return {
        "id": ident,
        "kind": kind,
        "key": key,
        "salience": salience,
        "params": clean_params(params),
    }


def candidates(
    resident_id: str,
    date: str,
    date_of: DateOf,
    *,
    memories: Iterable[dict[str, Any]],
    requests: Iterable[dict[str, Any]],
    events: Iterable[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Everything notable that happened today to this resident.

    Saved timestamps may be garbage: one that cannot be a date skips its candidate.
    """

    def day(at: Any) -> str | None:
        if isinstance(at, bool) or not isinstance(at, (int, float)):
            return None
        try:
            return date_of(at)
        except ValueError, OverflowError, OSError:
            return None

    event_list = list(events)
    found: list[dict[str, Any]] = []
    for memory in memories:
        if memory.get("resident_id") != resident_id:
            continue
        when = memory.get("last_date")
        if not isinstance(when, str):
            when = day(memory.get("at"))
        if when != date:
            continue
        salience = _number(memory.get("salience"), 2.0, 0.0, 10.0)
        kind = memory.get("kind")
        if kind in MEMORY_KINDS:
            found.append(
                _candidate(
                    f"m:{memory.get('id')}:{date}",
                    "memory",
                    f"memory_{kind}",
                    salience,
                    {},
                )
            )
        elif memory.get("event") in ("habit_memory", "friend_memory"):
            habit = memory["event"] == "habit_memory"
            found.append(
                _candidate(
                    f"m:{memory.get('id') or memory.get('at')}:{date}",
                    "memory",
                    "milestone_habit" if habit else "milestone_friend",
                    salience,
                    {
                        ("activity" if habit else "peer"): str(
                            memory.get("detail") or ""
                        )
                    },
                )
            )
    for request in requests:
        if request.get("resident_id") != resident_id:
            continue
        updated = request.get("updated_at")
        if day(updated) != date:
            continue
        state, resolution = request.get("state"), request.get("resolution")
        if state == "resolved" and resolution in ("verified", "naturally"):
            outcome = resolution
        elif state == "declined" and any(
            e["key"] in (f"coped_{axis}", f"moved_{axis}")
            and e["at"] >= updated
            and day(e["at"]) == date
            for axis in [AXIS_FOR_KIND.get(request.get("kind"))]
            for e in event_list
        ):
            # Told only once the resident really got through it on their own.
            outcome = "declined"
        else:
            continue
        found.append(
            _candidate(
                f"r:{request.get('id')}",
                "request",
                f"request_{outcome}",
                REQUEST_SALIENCE[outcome],
                {"request_kind": str(request.get("kind"))},
            )
        )
    for event in event_list:
        if day(event["at"]) == date:
            found.append(
                _candidate(
                    f"e:{event['at']}:{event['key']}",
                    "coping",
                    event["key"],
                    event["salience"],
                    event["params"],
                )
            )
    return [c for c in found if c["salience"] >= MIN_SALIENCE]


def best(
    found: Iterable[dict[str, Any]], tiebreak: str
) -> tuple[tuple[float, float], dict[str, Any]] | None:
    """The most salient candidate, with its rank (a hash breaks ties).

    There is no list of what was told: a resident tells one story per local day
    (``relationship.story`` of today) and candidates are of today, so nothing can
    be told twice.
    """
    ranked = [((c["salience"], unit(f"{tiebreak}:{c['id']}")), c) for c in found]
    return max(ranked, key=lambda item: item[0]) if ranked else None
