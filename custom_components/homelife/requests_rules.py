"""Pure rules for when a resident asks the user for something, and when it is settled.

No Home Assistant objects, no clock, no randomness: callers pass the situation and
the time. A request is only ever a question; nothing here changes a device.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from .const import REQUEST_KINDS
from .feelings import clamp, unit

PENDING = "pending"
ACCEPTED = "accepted"
DEFERRED = "deferred"
DECLINED = "declined"
RESOLVED = "resolved"
EXPIRED = "expired"
CANCELLED = "cancelled"
ACTIVE_STATES = (PENDING, ACCEPTED, DEFERRED)
TERMINAL_STATES = (DECLINED, RESOLVED, EXPIRED, CANCELLED)

# The discomfort axis a kind relieves; the other kinds follow a desire instead.
AXIS_FOR_KIND = {
    "heat": "cold",
    "cool": "hot",
    "light_up": "dark",
    "ventilate": "stuffy",
}
CLIMATE_KINDS = ("heat", "cool")

# How long a feeling must have lasted before a resident considers asking.
MIN_DURATION = {
    "heat": 1200.0,
    "cool": 1200.0,
    "light_up": 180.0,
    "light_down": 900.0,
    "sunlight": 900.0,
    "music": 900.0,
    "ventilate": 1200.0,
}
LEVEL_ON = 25.0
LEVEL_OFF = 10.0

SCORE_THRESHOLD = 0.1
SELECT_SCALE = 0.3
DEFAULT_ACCEPT = 0.6
RELATIONSHIP_FACTOR = 1.0  # neutral default: no trust earned yet
TRUST_SCALE = 500.0  # full trust (100) raises the request score by 20%


def relationship_factor(trust: float) -> float:
    """Scale a request score by earned trust: 1.0 at none, 1.2 at full trust."""
    return RELATIONSHIP_FACTOR + max(0.0, min(100.0, trust)) / TRUST_SCALE


DEFAULT_DAILY_LIMIT = 3
MAX_DAILY_LIMIT = 10
RESIDENT_DAILY_LIMIT = 1
KIND_COOLDOWN = 3 * 3600.0
CATCH_UP_GAP = 300.0  # a longer gap between looks was downtime, not a lived minute

PENDING_TTL = 45 * 60.0
VERIFY_WINDOW = 20 * 60.0
VERIFY_WINDOW_CLIMATE = 40 * 60.0
DEFER_SECONDS = {"30m": 1800.0, "1h": 3600.0}
DEFER_CHOICES = ("30m", "1h", "tonight")
DEFER_MAX = 3 * 3600.0
TONIGHT_HOUR = 20
AWAY_GRACE = 300.0  # leaving the room for good, not walking through it

TEMPERATURE_DELTA = 1.0
TEMPERATURE_DELTA_ACTIVE = 0.5  # enough when the climate itself reports working on it
MAX_CLIMATE_STEP = 1.5  # the largest setpoint change one "do it for me" may make
DEFAULT_CLIMATE_MIN = 18.0
DEFAULT_CLIMATE_MAX = 26.0
CLIMATE_LIMIT_RANGE = (5.0, 35.0)
BRIGHTNESS_DROP = 0.7
NIGHT_START = 21
NIGHT_END = 6
GOOD_WEATHER = ("sunny", "partlycloudy")
SUN_ELEVATION = 15.0

DEFAULT_QUIET_HOURS = ("23:00", "08:00")
_CLOCK = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def parse_clock(value: Any) -> int | None:
    """Minutes since midnight for "HH:MM", else None."""
    if not isinstance(value, str):
        return None
    match = _CLOCK.match(value)
    return int(match[1]) * 60 + int(match[2]) if match else None


def in_quiet_hours(minute: int, quiet: tuple[str, str] | list[str]) -> bool:
    """Whether a minute of the day falls in the quiet window (which may wrap midnight)."""
    start, end = parse_clock(quiet[0]), parse_clock(quiet[1])
    if start is None or end is None or start == end:
        return False
    return start <= minute < end if start < end else minute >= start or minute < end


def default_settings() -> dict[str, Any]:
    """The house-level request settings before anyone changes them."""
    return {
        "quiet_hours": list(DEFAULT_QUIET_HOURS),
        "daily_limit": DEFAULT_DAILY_LIMIT,
        "presence_entity": None,
        "outdoor_pm25_entity": None,
        "lawn_mower_entity": None,
        "room_occupancy": False,
        "welcome_home": False,
        "event_props": True,
        "climate_min": DEFAULT_CLIMATE_MIN,
        "climate_max": DEFAULT_CLIMATE_MAX,
    }


PRESENCE_DOMAINS = ("person", "zone", "binary_sensor", "group")


def clean_settings(raw: Any) -> dict[str, Any]:
    """Return well-formed settings, using defaults for anything unreadable."""
    source = raw if isinstance(raw, dict) else {}
    settings = default_settings()
    quiet = source.get("quiet_hours")
    if (
        isinstance(quiet, (list, tuple))
        and len(quiet) == 2
        and all(parse_clock(item) is not None for item in quiet)
    ):
        settings["quiet_hours"] = list(quiet)
    limit = source.get("daily_limit")
    if isinstance(limit, int) and not isinstance(limit, bool):
        settings["daily_limit"] = max(0, min(MAX_DAILY_LIMIT, limit))
    settings["room_occupancy"] = source.get("room_occupancy") is True
    settings["welcome_home"] = source.get("welcome_home") is True
    settings["event_props"] = source.get("event_props") is not False
    entity = source.get("presence_entity")
    if isinstance(entity, str) and entity.partition(".")[0] in PRESENCE_DOMAINS:
        settings["presence_entity"] = entity
    outside = source.get("outdoor_pm25_entity")
    if isinstance(outside, str) and outside.startswith("sensor."):
        settings["outdoor_pm25_entity"] = outside
    mower = source.get("lawn_mower_entity")
    if isinstance(mower, str) and mower.startswith("lawn_mower."):
        settings["lawn_mower_entity"] = mower
    # Which way the plan's north wall faces; only a home that chose one keeps it.
    if source.get("sky_heading") in ("north", "east", "south", "west"):
        settings["sky_heading"] = source["sky_heading"]
    low = clean_climate_limit(source.get("climate_min"))
    high = clean_climate_limit(source.get("climate_max"))
    if low is not None and high is not None and low < high:
        settings["climate_min"], settings["climate_max"] = low, high
    return settings


def clean_climate_limit(value: Any) -> float | None:
    """A setpoint limit in degrees Celsius within a sane range, else None."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if value != value or not CLIMATE_LIMIT_RANGE[0] <= value <= CLIMATE_LIMIT_RANGE[1]:
        return None
    return round(float(value), 1)


def presence_from_state(domain: str, state: str) -> bool | None:
    """Whether someone is home according to the chosen entity; None if unknown."""
    if state in ("unknown", "unavailable", ""):
        return None
    if domain in ("person", "group"):
        return state in ("home", "on")
    if domain == "binary_sensor":
        return state == "on"
    if domain == "zone":
        try:
            return float(state) > 0
        except ValueError:
            return None
    return None


# -- Desire levels (0..100) for the kinds that are not a discomfort axis ---------


def light_down_level(energy: float, hour: int) -> float:
    """Wanting less light: sleepy in the evening or at night."""
    if not (hour >= NIGHT_START or hour < NIGHT_END) or energy >= 70:
        return 0.0
    return clamp((70 - energy) * 1.5, 0.0, 100.0)


# A video started in a lit room in the evening is a reason of its own to ask for
# softer light. It is as strong as moderate sleepiness.
VIDEO_EVENING_START = 18
VIDEO_LIGHT_LEVEL = 50.0


def video_light_level(video: bool, hour: int) -> float:
    """Wanting less light because something is being watched in the evening."""
    evening = hour >= VIDEO_EVENING_START or hour < NIGHT_END
    return VIDEO_LIGHT_LEVEL if video and evening else 0.0


def sunlight_level(preference: float, bright_day: bool) -> float:
    """Wanting the curtain open on a bright day, as much as the resident likes sun."""
    return preference * 60 if bright_day else 0.0


def bright_day(sun: Mapping[str, Any] | None, weather: str | None) -> bool:
    """Sun well above the horizon and fair weather (both must be known)."""
    if not sun or sun.get("above_horizon") is not True:
        return False
    elevation = sun.get("elevation")
    return (
        isinstance(elevation, (int, float))
        and elevation >= SUN_ELEVATION
        and weather in GOOD_WEATHER
    )


def music_level(preference: float, fun: float) -> float:
    """Wanting music: bored and fond of it."""
    return preference * (100 - fun) if fun < 50 else 0.0


# -- Gates, score and choice --------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Situation:
    """Everything the gates look at for one resident and one kind of request."""

    kind: str
    level: float
    since: float | None
    now: float
    coping_tried: bool = True
    device: bool = True
    reading_real: bool = True
    quiet: bool = False
    present: bool = True
    awake: bool = True
    pinned: bool = False
    catching_up: bool = False
    already_met: bool = False
    household_prefers: bool = False
    house_used: int = 0
    house_limit: int = DEFAULT_DAILY_LIMIT
    resident_used: int = 0
    resident_limit: int = RESIDENT_DAILY_LIMIT
    last_of_kind: float | None = None
    active_kind: bool = False
    active_resident: bool = False


def gate_failure(situation: Situation) -> str | None:
    """The first gate that blocks a request, or None when all of them pass."""
    s = situation
    if s.catching_up:
        return "catching_up"
    if s.pinned:
        return "pinned"
    if not s.awake:
        return "asleep"
    if s.level < LEVEL_ON:
        return "no_feeling"
    if s.since is None or s.now - s.since < MIN_DURATION[s.kind]:
        return "too_short"
    if not s.coping_tried:
        return "no_coping"
    if not s.device:
        return "no_device"
    if not s.reading_real:
        return "bad_reading"
    if s.already_met:
        return "already_met"
    if s.quiet:
        return "quiet_hours"
    if not s.present:
        return "away"
    if s.household_prefers:
        return "household_prefers"
    if s.house_used >= s.house_limit:
        return "house_limit"
    if s.resident_used >= s.resident_limit:
        return "resident_limit"
    if s.last_of_kind is not None and s.now - s.last_of_kind < KIND_COOLDOWN:
        return "cooldown"
    if s.active_kind:
        return "kind_active"
    if s.active_resident:
        return "resident_active"
    return None


def score(
    level: float,
    independence: float,
    expected_accept: float = DEFAULT_ACCEPT,
    relationship: float = RELATIONSHIP_FACTOR,
) -> float:
    """R = discomfort weight x (1 - independence) x expected accept x relationship."""
    return (
        clamp(level / 100)
        * (1 - clamp(independence))
        * clamp(expected_accept)
        * relationship
    )


def is_candidate(value: float) -> bool:
    """A situation only becomes a candidate above the threshold."""
    return value >= SCORE_THRESHOLD


def is_chosen(key: str, value: float) -> bool:
    """Deterministically pick some candidates: stable for one episode of a feeling."""
    return unit(f"request:{key}") < min(1.0, value / SELECT_SCALE)


@dataclass(frozen=True, slots=True)
class Decision:
    """Why a request was or was not made."""

    blocked: str | None
    score: float
    candidate: bool
    chosen: bool

    @property
    def request(self) -> bool:
        """Whether a request should be made."""
        return self.blocked is None and self.candidate and self.chosen


def consider(
    situation: Situation,
    independence: float,
    expected_accept: float,
    key: str,
    relationship: float = RELATIONSHIP_FACTOR,
) -> Decision:
    """Run the gates, then the score and the deterministic choice."""
    blocked = gate_failure(situation)
    value = score(situation.level, independence, expected_accept, relationship)
    candidate = is_candidate(value)
    chosen = is_chosen(key, value) if blocked is None and candidate else False
    return Decision(blocked, value, candidate, chosen)


def message_variant(traits: Mapping[str, float]) -> str:
    """Ask plainly (outgoing, relying on others) or hesitantly (reserved, self-reliant)."""
    outgoing = 0.6 * traits["sociability"] + 0.4 * (1 - traits["independence"])
    return "direct" if outgoing >= 0.5 else "hesitant"


# -- Purpose: what must become true, and when a request is moot ------------------


@dataclass(frozen=True, slots=True)
class Observation:
    """What can be perceived about the request's purpose right now."""

    temperature: float | None = None
    lit: bool | None = None
    curtain_open: bool | None = None
    playing: bool | None = None
    hvac_action: str | None = None
    setpoint: float | None = None
    brightness: int | None = None
    fan_on: bool | None = None


def make_purpose(
    kind: str,
    *,
    temperature: float | None = None,
    bound: float | None = None,
    brightness: int | None = None,
    device_domain: str | None = None,
) -> dict[str, Any]:
    """The purpose record of a new request."""
    if kind in CLIMATE_KINDS:
        return {
            "axis": "temperature",
            "direction": "up" if kind == "heat" else "down",
            "baseline": temperature,
            "target_delta": TEMPERATURE_DELTA,
            "bound": bound,
            "device_domain": device_domain,
        }
    if kind == "ventilate":
        return {"axis": "air"}  # no reading is kept
    if kind in ("light_up", "light_down"):
        return {
            "axis": "light",
            "direction": "up" if kind == "light_up" else "down",
            "baseline_brightness": brightness,
        }
    return {"axis": "sunlight" if kind == "sunlight" else "music"}


def purpose_met(kind: str, purpose: Mapping[str, Any], obs: Observation) -> bool:
    """Whether the real world now shows what the request was for."""
    if kind == "heat":
        baseline = purpose.get("baseline")
        delta = purpose.get("target_delta", TEMPERATURE_DELTA)
        bound = purpose.get("bound")
        if (
            obs.temperature is not None
            and baseline is not None
            and obs.temperature >= baseline + delta
        ):
            return True
        if (
            obs.hvac_action == "heating"
            and obs.temperature is not None
            and baseline is not None
            and obs.temperature >= baseline + TEMPERATURE_DELTA_ACTIVE
        ):
            return True
        return bool(
            obs.hvac_action == "heating"
            and obs.setpoint is not None
            and bound is not None
            and obs.setpoint >= bound
        )
    if kind == "cool":
        baseline = purpose.get("baseline")
        delta = purpose.get("target_delta", TEMPERATURE_DELTA)
        bound = purpose.get("bound")
        if (
            obs.temperature is not None
            and baseline is not None
            and obs.temperature <= baseline - delta
        ):
            return True
        if (
            obs.hvac_action == "cooling"
            and obs.temperature is not None
            and baseline is not None
            and obs.temperature <= baseline - TEMPERATURE_DELTA_ACTIVE
        ):
            return True
        if obs.fan_on is True:
            return True
        return bool(
            obs.hvac_action == "cooling"
            and obs.setpoint is not None
            and bound is not None
            and obs.setpoint <= bound
        )
    if kind == "ventilate":
        return obs.curtain_open is True or obs.fan_on is True
    if kind == "light_up":
        return obs.lit is True
    if kind == "light_down":
        if obs.lit is False:
            return True
        baseline = purpose.get("baseline_brightness")
        return bool(
            baseline
            and obs.brightness is not None
            and obs.brightness <= baseline * BRIGHTNESS_DROP
        )
    if kind == "sunlight":
        return obs.curtain_open is True
    if kind == "music":
        return obs.playing is True
    return False


def verify_window(kind: str) -> float:
    """How long an accepted request is given to show its effect."""
    return VERIFY_WINDOW_CLIMATE if kind in CLIMATE_KINDS else VERIFY_WINDOW


def defer_deadline(choice: str, now: float, evening: float) -> float:
    """When a deferred request comes back: 30 min, 1 h, or this evening (3 h at most)."""
    if choice in DEFER_SECONDS:
        return now + DEFER_SECONDS[choice]
    target = evening if evening > now else now + DEFER_SECONDS["30m"]
    return min(target, now + DEFER_MAX)


@dataclass(frozen=True, slots=True)
class Standing:
    """Whether a request still has a point."""

    resident_exists: bool = True
    asleep: bool = False
    feeling: bool = True
    away_seconds: float = 0.0
    device_ok: bool = True
    pinned: bool = False


def purpose_gone(standing: Standing) -> bool:
    """The need went away: no resident, asleep, no feeling, left the room, or no device."""
    return (
        not standing.resident_exists
        or standing.asleep
        or standing.pinned
        or not standing.feeling
        or standing.away_seconds >= AWAY_GRACE
        or not standing.device_ok
    )


def valid_kind(kind: Any) -> bool:
    """Whether a value is a known request kind."""
    return kind in REQUEST_KINDS
