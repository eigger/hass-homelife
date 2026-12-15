"""Selection and retention rules for shared experiences."""

import math
from hashlib import sha256

MAX_MEMORIES = 100
MAX_PER_RESIDENT = 60
DAY = 86400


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
):
    """Create a compact episode; raw sensor history is deliberately excluded."""
    first = kind in {"first_snow", "first_music", "first_request", "first_interaction"}
    period = (
        season if kind in {"first_snow", "rain_window", "tropical_night"} else "first"
    )
    key = f"{kind}:{resident_id}:{period}"
    return {
        "id": sha256(key.encode()).hexdigest()[:20],
        "dedupe_key": key,
        "resident_id": resident_id,
        "resident_ids": [resident_id],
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
            + (
                min(abs(mood), 1.0)
                if isinstance(mood, (int, float)) and math.isfinite(mood)
                else 0.0
            )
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
            existing["count"] = min(9999, max(1, int(existing.get("count", 1))) + 1)
            existing["last_at"] = round(now, 1)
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
            at = at if isinstance(at, (int, float)) and math.isfinite(at) else now
            salience = m.get("salience", 1)
            salience = (
                salience
                if isinstance(salience, (int, float)) and math.isfinite(salience)
                else 1
            )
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
