"""Selection and retention rules for shared experiences."""

from hashlib import sha256

from .stories import finite

MAX_MEMORIES = 100
MAX_PER_RESIDENT = 60
DAY = 86400
FIRST_KINDS = frozenset(
    {"first_snow", "first_music", "first_request", "first_interaction"}
)


def candidate(
    kind,
    resident_id,
    at,
    room_id,
    *,
    season,
    weather=None,
    temperature=None,
    activity=None,
    mood=None,
    request_id=None,
    detail=None,
    time_of_day=None,
    date=None,
    partner=None,
):
    """Create a compact episode; raw sensor history is deliberately excluded."""
    first = kind in FIRST_KINDS
    period = (
        season if kind in {"first_snow", "rain_window", "tropical_night"} else "first"
    )
    key = f"{kind}:{resident_id}:{period}"
    if partner:
        key += f":{partner}"
    return {
        "id": sha256(key.encode()).hexdigest()[:20],
        "dedupe_key": key,
        "resident_id": resident_id,
        "resident_ids": [resident_id, partner] if partner else [resident_id],
        "kind": kind,
        "event": f"memory_{kind}",
        "at": round(at, 1),
        "room_id": room_id,
        "env": {
            "season": season,
            "weather": weather,
            "temperature": temperature,
            "time_of_day": time_of_day,
        },
        "activity": activity,
        "mood": mood,
        "request_id": request_id,
        "detail": detail,
        "salience": round(
            (3.0 if first else 2.0)
            + (min(abs(mood), 1.0) if (mood := finite(mood)) is not None else 0.0)
            + (1.0 if request_id or kind == "first_interaction" else 0.0),
            2,
        ),
        "pinned": first,
        "count": 1,
        "last_date": date,
    }


def retain(memories, episode, now):
    """Add or summarize an episode; evict the least salient unpinned memory."""
    for existing in memories:
        if existing.get("dedupe_key") == episode["dedupe_key"]:
            if existing.get("pinned") or existing.get("last_date") == episode.get(
                "last_date"
            ):
                return existing
            existing["last_date"] = episode.get("last_date")
            count = int(c) if (c := finite(existing.get("count", 1))) is not None else 1
            existing["count"] = min(9999, max(1, count) + 1)
            existing["last_at"] = round(now, 1)
            if episode.get("kind") == "ball_help":
                # The summary now describes the latest day's rescue.
                existing["detail"] = episode["detail"]
            return existing
    if episode["salience"] < 2:
        return None
    owner = episode["resident_id"]
    owned = [m for m in memories if m.get("resident_id") == owner]
    pool = (
        owned
        if len(owned) >= MAX_PER_RESIDENT
        else memories
        if len(memories) >= MAX_MEMORIES
        else []
    )
    while pool:
        removable = [m for m in pool if not m.get("pinned")]
        if not removable:
            return None

        def weight(m):
            at = m.get("at", now)
            at = now if (at := finite(at)) is None else at
            salience = m.get("salience", 1)
            salience = 1 if (salience := finite(salience)) is None else salience
            return salience / (1 + max(0, now - at) / (30 * DAY))

        victim = min(removable, key=lambda m: (weight(m), str(m.get("id", ""))))
        memories.remove(victim)
        owned = [m for m in memories if m.get("resident_id") == owner]
        pool = (
            owned
            if len(owned) >= MAX_PER_RESIDENT
            else memories
            if len(memories) >= MAX_MEMORIES
            else []
        )
    memories.append(episode)
    return episode


def live_mark(mark: str) -> bool:
    """Whether a saved memory mark is still used.

    Only a pinned (first) episode records an ``episode:<kind>:...`` mark; older
    saves also hold marks of unpinned episodes, which nothing reads any more.
    """
    if not isinstance(mark, str):
        return False
    prefix, _, rest = mark.partition(":")
    return prefix != "episode" or rest.partition(":")[0] in FIRST_KINDS
