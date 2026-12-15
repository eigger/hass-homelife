"""What this household turns out to be comfortable with.

One small learned model per house (one household). It only ever grows from things
the user already did: declining a heat or cool request with "I like it this way",
and setpoints the user set themselves. Pure and deterministic: no Home Assistant
objects, no clock. Old evidence fades with a half-life, so the seasons can change it.
"""

from typing import Any

from .feelings import clamp, clean_number

AXES = ("cold", "hot")
HALF_LIFE = 30 * 86400.0
MIN_COUNT = 3.0  # observations (after fading) before the household's view counts
COUNT_SLACK = 0.01  # fading by a few seconds must not undo the third observation
COUNT_CAP = 12.0  # old evidence never outweighs the next few weeks
MARGIN = 1.0  # degrees beyond the learned temperature that are still acceptable
SETPOINT_REPLACE = 600.0  # setpoint nudges within this are one decision, not many
TEMPERATURE_RANGE = (-30.0, 60.0)


def clean_household(raw: Any) -> dict[str, dict[str, Any]]:
    """Return well-formed learned statistics (axes without evidence are absent)."""
    source = raw if isinstance(raw, dict) else {}
    result: dict[str, dict[str, Any]] = {}
    for axis in AXES:
        stat = source.get(axis)
        if not isinstance(stat, dict):
            continue
        count = clean_number(stat.get("count"), 0.0, 0.0, COUNT_CAP)
        if count <= 0:
            continue
        last = stat.get("last")
        result[axis] = {
            "mean": round(clean_number(stat.get("mean"), 20.0, *TEMPERATURE_RANGE), 2),
            "count": round(count, 3),
            "at": clean_number(stat.get("at"), 0.0, 0.0, 1e12),
            "last": round(clean_number(last, 0.0, *TEMPERATURE_RANGE), 2)
            if isinstance(last, (int, float)) and not isinstance(last, bool)
            else None,
            "last_at": clean_number(stat.get("last_at"), 0.0, 0.0, 1e12),
        }
    return result


def effective_count(stat: dict[str, Any], now: float) -> float:
    """The evidence left after fading since it was last updated."""
    elapsed = max(0.0, now - stat["at"])
    return stat["count"] * 0.5 ** (elapsed / HALF_LIFE)


def observe(
    prefs: dict[str, dict[str, Any]],
    axis: str,
    value: float,
    now: float,
    *,
    setpoint: bool = False,
) -> None:
    """Add one observation of a temperature the household is fine with.

    A setpoint changed again soon after counts as the same decision: it replaces
    the previous value instead of adding another observation.
    """
    if axis not in AXES or not TEMPERATURE_RANGE[0] <= value <= TEMPERATURE_RANGE[1]:
        return
    stat = prefs.get(axis)
    if stat is None:
        prefs[axis] = {
            "mean": round(value, 2),
            "count": 1.0,
            "at": now,
            "last": round(value, 2) if setpoint else None,
            "last_at": now if setpoint else 0.0,
        }
        return
    count = effective_count(stat, now)
    if (
        setpoint
        and stat["last"] is not None
        and now - stat["last_at"] <= SETPOINT_REPLACE
    ):
        count = max(count, 1.0)
        mean = stat["mean"] + (value - stat["last"]) / count
    else:
        base = min(count, COUNT_CAP - 1.0)
        mean = (stat["mean"] * base + value) / (base + 1.0)
        count = base + 1.0
    stat.update(
        mean=round(clamp(mean, *TEMPERATURE_RANGE), 2),
        count=round(count, 3),
        at=now,
        last=round(value, 2) if setpoint else None,
        last_at=now if setpoint else 0.0,
    )


def accepts(
    prefs: dict[str, dict[str, Any]], axis: str, reading: float | None, now: float
) -> bool:
    """Whether this household is known to be fine with the current temperature.

    Needs enough evidence; a cold-side reading counts when it is at least about
    the learned temperature, a hot-side one when it is at most about that.
    """
    stat = prefs.get(axis)
    if (
        stat is None
        or reading is None
        or effective_count(stat, now) < MIN_COUNT - COUNT_SLACK
    ):
        return False
    if axis == "cold":
        return reading >= stat["mean"] - MARGIN
    return reading <= stat["mean"] + MARGIN
