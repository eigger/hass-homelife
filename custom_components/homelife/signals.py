"""What bound notice entities say, read from their state (never controlled).

Doorbells, mailboxes, calendars, alarm clocks and batteries are read for their *state* only:
a timestamp, an on/off, a device class or a number. Nothing here reads, keeps or returns free
text of an entity (a calendar event's message, description or location, an event's payload,
a notification), and an entity's friendly name is never used. Every function is conservative:
anything it does not clearly understand says "no".
"""

import math
import zlib
from typing import Any

from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.util import dt as dt_util

NO_REAL_STATE = (STATE_UNAVAILABLE, STATE_UNKNOWN)

# How long after a doorbell rang residents still react to it, how long after the mailbox
# sensor turned on someone still checks the mail, how long after the alarm time sleepers
# still wake and how much clock skew between the entity and this clock is forgiven (seconds).
DOORBELL_WINDOW = 120.0
MAIL_WINDOW = 15 * 60.0
ALARM_WINDOW = 5 * 60.0
CLOCK_SKEW = 5.0
# A battery at or below this percentage (and understood) is low.
LOW_BATTERY = 15.0


def parse_timestamp(value: Any) -> float | None:
    """Epoch seconds of an ISO timestamp state; None for anything else (naive ones too)."""
    if not isinstance(value, str) or value in NO_REAL_STATE:
        return None
    try:
        parsed = dt_util.parse_datetime(value)
    except ValueError:
        return None
    if parsed is None or parsed.tzinfo is None:
        return None
    return parsed.timestamp()


def doorbell_ringing(state: Any, now: float) -> bool:
    """Whether a bound entity says the doorbell rang within DOORBELL_WINDOW.

    A directly bound binary contact may lack a class. An ``event`` entity keeps the time
    of its last event as its state; a ``binary_sensor`` is ringing since it last turned ``on``.
    Other event entities (a phone app's door or presence events) say nothing about a doorbell.
    """
    if state is None or state.state in NO_REAL_STATE:
        return False
    cls = state.attributes.get("device_class")
    if cls != "doorbell" and not (state.domain == "binary_sensor" and cls is None):
        return False
    if state.domain == "event":
        stamp = parse_timestamp(state.state)
    elif state.domain == "binary_sensor" and state.state == STATE_ON:
        stamp = state.last_changed.timestamp()
    else:
        return False
    return stamp is not None and -CLOCK_SKEW <= now - stamp <= DOORBELL_WINDOW


def mailbox_usable(state: Any) -> bool:
    """Whether a bound entity is a mailbox sensor that really says full (on) or empty (off)."""
    return (
        state is not None
        and state.domain == "binary_sensor"
        and state.state in (STATE_ON, STATE_OFF)
    )


def mail_waiting(state: Any, now: float) -> bool:
    """Whether the mailbox sensor turned ``on`` within MAIL_WINDOW (and is still on)."""
    if not mailbox_usable(state) or state.state != STATE_ON:
        return False
    return -CLOCK_SKEW <= now - state.last_changed.timestamp() <= MAIL_WINDOW


def calendar_phase(state: Any) -> str | None:
    """``"event"`` while a calendar event is happening, ``"all_day"`` when it lasts all day.

    Only the state and the boolean ``all_day`` are read; the event's message, description
    and location are never touched.
    """
    if state is None or state.domain != "calendar" or state.state != STATE_ON:
        return None
    return "all_day" if state.attributes.get("all_day") is True else "event"


def alarm_ringing(state: Any, now: float) -> bool:
    """Whether a ``device_class: timestamp`` sensor holds a time that passed within ALARM_WINDOW."""
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get("device_class") != "timestamp"
    ):
        return False
    stamp = parse_timestamp(state.state)
    return stamp is not None and -CLOCK_SKEW <= now - stamp <= ALARM_WINDOW


def low_battery(state: Any) -> bool:
    """Whether a battery sensor reports a low charge."""
    if state is not None and state.domain == "binary_sensor":
        return state.attributes.get("device_class") == "battery" and state.state == "on"
    if (
        state is None
        or state.domain != "sensor"
        or state.attributes.get("device_class") != "battery"
        or state.state in NO_REAL_STATE
        or state.attributes.get("unit_of_measurement") not in (None, "%")
    ):
        return False
    try:
        value = float(state.state)
    except TypeError, ValueError:
        return False
    return math.isfinite(value) and 0.0 <= value <= LOW_BATTERY


def day_window(
    item_id: str,
    local_day: int,
    minute: int,
    *,
    start: int,
    spread: int,
    length: int,
    salt: str = "",
) -> bool:
    """Whether the local minute of the day is inside this object's window of today.

    The window starts ``start`` minutes after midnight plus an offset below ``spread`` that
    depends only on the object's ID and the day, and lasts ``length`` minutes. Nothing is
    saved: the same ID, day and minute always give the same answer.
    """
    offset = (zlib.crc32(f"{item_id}{salt}".encode()) + local_day * 37) % spread
    return start + offset <= minute < start + offset + length


__all__ = [
    "ALARM_WINDOW",
    "DOORBELL_WINDOW",
    "LOW_BATTERY",
    "MAIL_WINDOW",
    "alarm_ringing",
    "calendar_phase",
    "day_window",
    "doorbell_ringing",
    "low_battery",
    "mail_waiting",
    "mailbox_usable",
    "parse_timestamp",
]


def thermostat_action(state):
    """Reported actions always win. Infer heating only from finite temperatures."""
    attrs = state.attributes
    if "hvac_action" in attrs or state.state != "heat":
        return attrs.get("hvac_action"), False
    current, target = attrs.get("current_temperature"), attrs.get("temperature")
    if (
        all(type(v) in (int, float) and math.isfinite(v) for v in (current, target))
        and current < target
    ):
        return "heating", True
    return None, False
