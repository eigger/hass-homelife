"""Slow preference learning from current, real environmental experience."""

import math
from datetime import date

MONTHLY_LIMIT = 0.6
ANCHOR_LIMIT = 2.0
ALPHA = 0.05


def clean_growth(value, ideal):
    """P6 saves start at their current preference; malformed growth stays bounded."""
    value = value if isinstance(value, dict) else {}
    anchor = value.get("anchor", ideal)
    if (
        isinstance(anchor, bool)
        or not isinstance(anchor, (int, float))
        or not math.isfinite(anchor)
    ):
        anchor = ideal
    anchor = min(40.0, max(5.0, anchor))
    # An invalid or inconsistent anchor cannot reinterpret an existing preference.
    if abs(anchor - ideal) > ANCHOR_LIMIT:
        anchor = ideal
    last_date = value.get("last_date", "")
    try:
        last_date = date.fromisoformat(last_date).isoformat()
    except TypeError, ValueError:
        last_date = ""
    month = value.get("month", "")
    if (
        not isinstance(month, str)
        or len(month) != 7
        or not last_date
        or month != last_date[:7]
    ):
        month = ""
    used = value.get("used", 0.0)
    if (
        isinstance(used, bool)
        or not isinstance(used, (int, float))
        or not math.isfinite(used)
    ):
        used = 0.0
    return {
        "anchor": float(anchor),
        "month": month,
        "used": max(0.0, min(MONTHLY_LIMIT, used)) if month else 0.0,
        "last_date": last_date,
    }


def learn_temperature(member, reading, local_date):
    """Consume at most one real, fresh sample per local day, never replaying gaps."""
    if (
        not reading
        or not reading.valid
        or reading.source != "real"
        or reading.is_stale()
    ):
        return False
    value = reading.value
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
    ):
        return False
    ideal = member.preferences["temperature"]["ideal"]
    growth = member.growth
    day = local_date.isoformat()
    if day <= growth["last_date"]:
        return False
    month = day[:7]
    if month != growth["month"]:
        growth["month"], growth["used"] = month, 0.0
    growth["last_date"] = day
    target = max(
        max(5.0, growth["anchor"] - ANCHOR_LIMIT),
        min(40.0, growth["anchor"] + ANCHOR_LIMIT, value),
    )
    proposed = ALPHA * (target - ideal)
    available = max(0.0, MONTHLY_LIMIT - growth["used"])
    delta = max(-available, min(available, proposed))
    next_ideal = max(
        max(5.0, growth["anchor"] - ANCHOR_LIMIT),
        min(40.0, growth["anchor"] + ANCHOR_LIMIT, ideal + delta),
    )
    # Quantize toward zero so rounding cannot spend beyond the remaining budget.
    applied = math.floor(abs(next_ideal - ideal) * 10000 + 1e-8) / 10000
    applied = math.copysign(applied, next_ideal - ideal)
    member.preferences["temperature"]["ideal"] = round(ideal + applied, 4)
    growth["used"] = round(growth["used"] + abs(applied), 6)
    return True
