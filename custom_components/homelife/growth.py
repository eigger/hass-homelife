"""Slow preference learning from current, real environmental experience.

Every axis keeps its own anchor (where the preference stood when it began, or when
the save first met this code), its own monthly budget and at most one nudge per
local day. A nudge is a 5% step toward what was experienced, so growth stays small
and deterministic, and never reaches further than the anchor's limit.

Two kinds of axes learn from two kinds of experience:

* Sampled axes (temperature, humidity) take the first fresh, valid, real reading of
  the local day's daytime window (SAMPLE_FROM..SAMPLE_UNTIL) taken while the resident
  is awake, in the room they are in. A day spent asleep through the window teaches
  nothing, and the night's bedroom climate is never learned as "the" climate.
* Exposure axes (light, sunlight, music) add up how much of the resident's awake time
  was spent in that experience; the day is settled once, when the next local day
  begins. Time is only counted for the gap between two ticks of at most MAX_STEP: a
  restart shorter than that is credited (the load-time world advance), longer
  offline periods are never replayed.

Nothing here reads estimated or virtual values: callers pass only real observations.
"""

import math
from datetime import date
from typing import NamedTuple

from .stories import finite

ALPHA = 0.05  # one nudge moves 5% of the way toward what was experienced
MAX_STEP = (
    900.0  # seconds one tick may account for (the routine STEP); longer gaps count 0
)
MIN_SEEN = 1800.0  # a day with less than 30 minutes of opportunity teaches nothing
# The local hours (SAMPLE_FROM <= hour < SAMPLE_UNTIL) in which a sampled axis may
# take its one reading of the day: the lived-in daytime, not the night's bedroom.
SAMPLE_FROM = 12
SAMPLE_UNTIL = 20

# Temperature (P7), in degrees C. Its range is 5-40 (35), so the monthly budget is
# 0.6 / 35 = 1.7% and the anchor limit 2 / 35 = 5.7% of the range. The other axes
# use about the same fractions of their own range.
MONTHLY_LIMIT = 0.6
ANCHOR_LIMIT = 2.0
# Humidity ideal, in %: range 10-90 (80), so about 2% and 6% of it.
HUMIDITY_MONTHLY_LIMIT = 1.5
HUMIDITY_ANCHOR_LIMIT = 5.0
# Light, sunlight and music preferences are 0..1: about 2% and 6% of that range.
UNIT_MONTHLY_LIMIT = 0.02
UNIT_ANCHOR_LIMIT = 0.06
# What counts as a full diet of an experience (the share of the opportunity that maps
# to a preference of 1.0): light is the mean brightness (1.0 = LUX_ENOUGH or more),
# sunlight the share of bright-day waking time with the curtain open, music the share
# of waking time with music playing in the room.
LIGHT_FULL = 1.0
# Growth's own reference for "a bright room", in lux. Deliberately higher than the
# discomfort threshold (feelings.LUX_ENOUGH = 100, "enough to see by"): with that one
# every ordinary room would count as full and light could only ever climb.
LIGHT_FULL_LUX = 400.0
SUNLIGHT_FULL = 0.8
MUSIC_FULL = 0.5


class Axis(NamedTuple):
    """The bounds of one preference axis."""

    low: float
    high: float
    monthly: float
    anchor: float
    full: float = 1.0


AXES = {
    "temperature": Axis(5.0, 40.0, MONTHLY_LIMIT, ANCHOR_LIMIT),
    "humidity": Axis(10.0, 90.0, HUMIDITY_MONTHLY_LIMIT, HUMIDITY_ANCHOR_LIMIT),
    "light": Axis(0.0, 1.0, UNIT_MONTHLY_LIMIT, UNIT_ANCHOR_LIMIT, LIGHT_FULL),
    "sunlight": Axis(0.0, 1.0, UNIT_MONTHLY_LIMIT, UNIT_ANCHOR_LIMIT, SUNLIGHT_FULL),
    "music": Axis(0.0, 1.0, UNIT_MONTHLY_LIMIT, UNIT_ANCHOR_LIMIT, MUSIC_FULL),
}
SAMPLED_AXES = ("temperature", "humidity")
EXPOSURE_AXES = ("light", "sunlight", "music")
# The temperature state keeps its P7 place at the top of ``growth``; the others nest.
NESTED_AXES = ("humidity", *EXPOSURE_AXES)


def _number(value, default, low, high):
    number = finite(value)
    return default if number is None else min(high, max(low, number))


def current_value(preferences, axis):
    """The preference an axis grows, as it is now."""
    if axis in SAMPLED_AXES:
        return preferences[axis]["ideal"]
    return preferences[axis]


def _set_value(preferences, axis, value):
    if axis in SAMPLED_AXES:
        preferences[axis]["ideal"] = value
    else:
        preferences[axis] = value


def _state(member, axis):
    return member.growth if axis == "temperature" else member.growth[axis]


def _clean_state(value, current, axis, exposure=False):
    """One axis' state; anything missing or inconsistent starts from the preference."""
    spec = AXES[axis]
    value = value if isinstance(value, dict) else {}
    anchor = _number(value.get("anchor"), current, spec.low, spec.high)
    # An invalid or inconsistent anchor cannot reinterpret an existing preference.
    if abs(anchor - current) > spec.anchor + 1e-9:
        anchor = current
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
    used = _number(value.get("used"), 0.0, 0.0, spec.monthly)
    state = {
        "anchor": float(anchor),
        "month": month,
        "used": used if month else 0.0,
        "last_date": last_date,
    }
    if exposure:
        day = value.get("day", "")
        try:
            day = date.fromisoformat(day).isoformat()
        except TypeError, ValueError:
            day = ""
        seen = _number(value.get("seen"), 0.0, 0.0, 86400.0) if day else 0.0
        state.update(
            day=day,
            seen=seen,
            total=_number(value.get("total"), 0.0, 0.0, seen),
            at=_number(value.get("at"), 0.0, 0.0, 1e12),
        )
    return state


def clean_growth(value, preferences):
    """Saves from before an axis existed start it at the current preference."""
    value = value if isinstance(value, dict) else {}
    state = _clean_state(value, preferences["temperature"]["ideal"], "temperature")
    for axis in NESTED_AXES:
        state[axis] = _clean_state(
            value.get(axis),
            current_value(preferences, axis),
            axis,
            exposure=axis in EXPOSURE_AXES,
        )
    return state


def _nudge(member, axis, observed, day):
    """Move the preference one bounded step toward what was experienced on ``day``."""
    spec = AXES[axis]
    state = _state(member, axis)
    current = current_value(member.preferences, axis)
    # Invariant: |anchor - current| <= spec.anchor. Every writer of a preference
    # outside this module must re-run clean_growth (a load does) so it holds here.
    month = day[:7]
    if month != state["month"]:
        state["month"], state["used"] = month, 0.0
    state["last_date"] = day
    low = max(spec.low, state["anchor"] - spec.anchor)
    high = min(spec.high, state["anchor"] + spec.anchor)
    target = max(low, min(high, observed))
    proposed = ALPHA * (target - current)
    available = max(0.0, spec.monthly - state["used"])
    delta = max(-available, min(available, proposed))
    following = max(low, min(high, current + delta))
    # Quantize toward zero so rounding cannot spend beyond the remaining budget.
    applied = math.floor(abs(following - current) * 10000 + 1e-8) / 10000
    applied = math.copysign(applied, following - current)
    _set_value(member.preferences, axis, round(current + applied, 4))
    state["used"] = round(min(spec.monthly, state["used"] + abs(applied)), 6)


def may_sample(awake, local_hour):
    """Whether this tick may offer a sample: awake, inside the daytime window."""
    return bool(awake) and SAMPLE_FROM <= local_hour < SAMPLE_UNTIL


def learn_sample(member, axis, reading, local_date):
    """Consume at most one real, fresh sample per local day, never replaying gaps."""
    if (
        not reading
        or not reading.valid
        or reading.source != "real"
        or reading.is_stale()
    ):
        return False
    value = finite(reading.value)
    if value is None:
        return False
    day = local_date.isoformat()
    if day <= _state(member, axis)["last_date"]:
        return False
    _nudge(member, axis, value, day)
    return True


def learn_temperature(member, reading, local_date):
    """P7: the preferred temperature follows the room's real temperature."""
    return learn_sample(member, "temperature", reading, local_date)


def learn_humidity(member, reading, local_date):
    """P11: the preferred humidity follows the room's real humidity."""
    return learn_sample(member, "humidity", reading, local_date)


def observe(member, axis, local_date, now, opportunity, level):
    """Account one tick of an exposure axis; return whether the saved state moved.

    ``opportunity`` says this tick could have been spent in the experience (and
    counts for the gap since the previous tick); ``level`` (0..1) says how much of it
    was. A day is settled once, at the first tick of a later local day.
    """
    state = member.growth[axis]
    day = local_date.isoformat()
    changed = False
    if state["day"] != day:
        if (
            state["day"]
            and state["seen"] >= MIN_SEEN
            and state["day"] > (state["last_date"])
        ):
            spec = AXES[axis]
            mean = state["total"] / state["seen"]
            share = max(0.0, min(1.0, mean / spec.full))
            _nudge(
                member, axis, spec.low + (spec.high - spec.low) * share, state["day"]
            )
        state.update(day=day, seen=0.0, total=0.0)
        changed = True
    elapsed = now - state["at"] if state["at"] else 0.0
    if not 0.0 < elapsed <= MAX_STEP:
        elapsed = 0.0  # a first tick, a restart or a gap: nothing is replayed
    state["at"] = now
    if opportunity and elapsed:
        state["seen"] = round(min(86400.0, state["seen"] + elapsed), 3)
        state["total"] = round(
            min(state["seen"], state["total"] + elapsed * max(0.0, min(1.0, level))), 3
        )
    return changed
