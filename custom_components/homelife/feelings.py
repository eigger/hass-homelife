"""Traits, preferences, discomfort and coping for residents.

Everything here is pure and deterministic: no Home Assistant objects, no clock,
no randomness. Callers pass in the readings they perceived and the time.
Readings are duck-typed (``value``, ``source``, ``valid``, ``is_stale()``) so the
module never imports the perception layer.
"""

import math
from collections.abc import Iterable, Mapping
from hashlib import sha256
from typing import Any, Protocol

from . import stories
from .const import MOVEMENT_SECONDS, PET_KINDS, REQUEST_KINDS

TRAIT_KEYS = ("sociability", "activity", "sensitivity", "independence", "curiosity")
PRESET_TRAITS: dict[str, dict[str, float]] = {
    "calm": {
        "sociability": 0.4,
        "activity": 0.3,
        "sensitivity": 0.6,
        "independence": 0.6,
        "curiosity": 0.6,
    },
    "playful": {
        "sociability": 0.6,
        "activity": 0.8,
        "sensitivity": 0.4,
        "independence": 0.5,
        "curiosity": 0.7,
    },
    "social": {
        "sociability": 0.8,
        "activity": 0.5,
        "sensitivity": 0.5,
        "independence": 0.3,
        "curiosity": 0.5,
    },
}
# Applied after the per-id offset, so a kind keeps its character for every resident.
KIND_TRAITS: dict[str, dict[str, float]] = {
    "mori": {"curiosity": 0.9},
    "robot": {"sensitivity": 0.1},
    "cat": {"independence": 0.75},
    "dog": {"sociability": 0.8},
    "dog_shiba": {"sociability": 0.7, "independence": 0.6},
    "dog_husky": {"sociability": 0.8, "activity": 0.8},
    "fox": {"curiosity": 0.8, "independence": 0.7},
}
TRAIT_OFFSET = 0.1

# Temperature: the comfortable band is ideal - tolerance .. ideal + tolerance * HOT_SIDE
# (warmth is tolerated better than chill; ideal 22, tolerance 3 gives 19..27 °C).
HOT_SIDE = 5 / 3
HEAT_RELIEF_C = 25.0
PEOPLE_TEMPERATURE = (22.0, 3.0)
PET_TEMPERATURE = (23.0, 3.0)
ROBOT_TEMPERATURE = (22.0, 12.0)
IDEAL_OFFSET = 0.5

# Relative humidity (%): the comfortable band is ideal +- tolerance. Robots barely care.
PEOPLE_HUMIDITY = (50.0, 15.0)  # 35..65 %
PET_HUMIDITY = (50.0, 20.0)  # 30..70 %
ROBOT_HUMIDITY = (50.0, 45.0)  # 5..95 %: practically never uncomfortable
HUMIDITY_IDEAL_OFFSET = 3.0
HUMIDITY_PRESSURE = 2.5  # discomfort per percentage point beyond the band
HUMIDITY_MOVE_DELTA = 8.0  # another room must be this many points better
HUMIDITY_REFUGE_MARGIN = 5.0
# Humidity cannot be asked for, so coping with it never ends by itself. After this
# long the resident has done what they can and carries on with the day for a while
# (then tries again if the air is still bad).
HUMIDITY_COPE_SECONDS = 1200.0
HUMIDITY_CALM_SECONDS = 3 * 3600.0
WET_WEATHER = ("rainy", "pouring", "snowy", "snowy-rainy", "lightning-rainy", "hail")

# Illuminance (lux): the light a reader needs. A real reading refines how dark an
# unlit room is; without one the lit / unlit switch alone decides, as before.
LUX_ENOUGH = 100.0

AXES = ("cold", "hot", "dark", "humid", "dry", "stuffy")
TEMPERATURE_AXES = ("cold", "hot")
HUMIDITY_AXES = ("humid", "dry")
CLIMATE_AXES = TEMPERATURE_AXES + HUMIDITY_AXES
DEGREE_PRESSURE = 30.0  # discomfort per °C beyond the band for an average resident
DARK_PRESSURE = 60.0  # discomfort at full light preference when reading in the dark
ACTIVE_ON = 25.0
ACTIVE_OFF = 10.0
DECAY_PER_SECOND = 0.2  # a resolved discomfort of 100 is gone in about eight minutes
DURATION_FULL = 3600.0
DURATION_BONUS = 0.5
MOVE_DELTA = 2.0  # another room must be this much better to be worth the walk
COPING_HOLD = 1200.0
# Blanket use occupies only the first five minutes of a 20-minute choice.
BLANKET_SECONDS = 300.0
# After five minutes of in-place heat coping, allow at least twenty minutes of routine.
HEAT_COPE_SECONDS = 300.0
HEAT_CALM_SECONDS = 1200.0
HEAT_REST_PHASES = 3
REDUCED_WEIGHT = 0.5  # estimated or virtual source for a real-world axis
STALE_WEIGHT = 0.5
NEUTRAL_COMFORT = 80.0
DEFAULT_COPING_VALUE = 0.5
JITTER = 0.2
DEFAULT_EXPECTED_ACCEPT = 0.6
REFUGE_HOLD = 3 * 3600.0  # the longest a resident stays away from a room that was bad
REFUGE_MARGIN = 0.5  # the origin must be this far inside the comfortable band
# Once a flight from damp or dry air has brought relief, the next one is this far off.
REFUGE_REST = REFUGE_HOLD

# Learning (P4): everything below is slow, bounded and deterministic.
COPING_ALPHA = 0.2
COPING_SUCCESS_WINDOW = 1800.0  # a way of coping that cleared the feeling within 30 min
COPING_OUTCOME_CLEARED = 1.0
COPING_OUTCOME_LATE = 0.5
COPING_OUTCOME_ESCALATED = 0.3  # the resident still had to ask
COPING_OUTCOME_ABANDONED = 0.0  # it could not be done
LEARNED_COPING = 0.7  # a way of coping this good is "learned" for the card
EXPECTED_ALPHA = 0.25
EXPECTED_SILENT_ALPHA = 0.05  # nobody answered: the user was probably not around
EXPECTED_FLOOR = 0.1  # a resident never fully stops being able to ask
EXPECTED_LOW = 0.35  # below this the resident asks noticeably less
INDEPENDENCE_UP = 0.005
INDEPENDENCE_DOWN = 0.002
INDEPENDENCE_RISE_MAX = 0.2
INDEPENDENCE_FALL_MAX = 0.1
INDEPENDENCE_MIN_EPISODE = (
    1200.0  # a passing flap of discomfort teaches no self-reliance
)

# kind -> (base, {trait: coefficient}); weight = base + sum(coefficient * trait).
COPING_WEIGHTS: dict[str, tuple[float, dict[str, float]]] = {
    "blanket": (1.1, {"activity": -0.6, "independence": 0.2}),
    "warm_drink": (0.5, {"sociability": 0.6, "curiosity": 0.2}),
    "move_warmer": (0.4, {"activity": 0.8, "curiosity": 0.3}),
    "bed_rest": (0.9, {"activity": -0.4}),
    "heater": (0.9, {"independence": -0.3, "activity": -0.2}),
    "electric_blanket": (0.8, {"activity": -0.5, "independence": 0.1}),
    "cold_rest": (0.05, {}),
    "cool_drink": (0.5, {"sociability": 0.6, "curiosity": 0.2}),
    "move_cooler": (0.4, {"activity": 0.8, "curiosity": 0.3}),
    "air_conditioner": (0.9, {"independence": -0.4}),
    "fan": (0.7, {"independence": -0.3, "activity": 0.2}),
    "check_thermometer": (0.15, {"curiosity": 0.4}),
    "hot_rest": (0.05, {}),
    "move_lit": (0.5, {"activity": 0.6, "curiosity": 0.2}),
    "dark_switch": (0.8, {"curiosity": -0.5}),
    "humid_rest": (0.05, {}),
    "window_air": (0.8, {"activity": 0.2, "curiosity": 0.2}),
    "ac_dry": (0.9, {"independence": -0.4}),
    "dehumidifier": (0.9, {"independence": -0.4}),
    "humidifier": (0.9, {"independence": -0.4}),
    "move_drier": (0.4, {"activity": 0.8, "curiosity": 0.3}),
    "dry_rest": (0.05, {}),
    "water_drink": (0.9, {"sociability": 0.2}),
    "move_moister": (0.4, {"activity": 0.8, "curiosity": 0.3}),
    "stuffy_rest": (0.05, {}),
    "air_clean": (0.8, {"activity": 0.1, "curiosity": 0.2}),
    "move_fresh": (0.8, {"activity": 0.6, "curiosity": 0.2}),
}
# Coping drinks (warm/cool/water) are their own activity, not "cook": a glass of
# water is not a meal, so it neither restores hunger nor builds the cooking habit
# (routine.NON_HABIT_ACTIVITIES, growth light activities and memories ignore it).
DRINK_ACTIVITY = "drink"
MOVE_KINDS = (
    "move_warmer",
    "move_cooler",
    "move_lit",
    "move_drier",
    "move_moister",
    "move_fresh",
)
PLAIN_COPING = (
    "cold_rest",
    "hot_rest",
    "dark_switch",
    "humid_rest",
    "dry_rest",
    "check_thermometer",  # a glance at a thermometer fixes nothing
    "stuffy_rest",
)  # just putting up with it
COPING_AXIS = {
    "blanket": "cold",
    "warm_drink": "cold",
    "move_warmer": "cold",
    "bed_rest": "cold",
    "heater": "cold",
    "electric_blanket": "cold",
    "cold_rest": "cold",
    "cool_drink": "hot",
    "move_cooler": "hot",
    "air_conditioner": "hot",
    "fan": "hot",
    "check_thermometer": "hot",  # also offered when cold; never learned from
    "hot_rest": "hot",
    "move_lit": "dark",
    "dark_switch": "dark",
    "humid_rest": "humid",
    "window_air": "humid",
    "ac_dry": "humid",
    "dehumidifier": "humid",
    "humidifier": "dry",
    "move_drier": "humid",
    "dry_rest": "dry",
    "water_drink": "dry",
    "move_moister": "dry",
    "stuffy_rest": "stuffy",
    "air_clean": "stuffy",
    "move_fresh": "stuffy",
}


class ReadingLike(Protocol):
    """What the perception layer's Reading offers."""

    value: Any
    source: str
    valid: bool

    def is_stale(self, max_age: float = ...) -> bool:
        """Whether the observation is old."""
        ...


def clamp(value: float, low: float = 0.0, high: float = 1.0) -> float:
    """Limit a number to a range."""
    return max(low, min(high, value))


def clean_number(
    raw: Any, default: float, low: float = 0.0, high: float = 1.0
) -> float:
    """Return a finite number in range, or the default for anything else."""
    value = stories.finite(raw)
    return default if value is None else clamp(value, low, high)


def unit(key: str) -> float:
    """A stable pseudo-random number in [0, 1) derived from a string."""
    return int.from_bytes(sha256(key.encode()).digest()[:4], "big") / 2**32


def complete_traits(
    saved: Any, resident_id: str, personality: str, kind: str
) -> dict[str, float]:
    """Keep valid saved traits and derive the missing ones from preset and id."""
    preset = PRESET_TRAITS.get(personality, PRESET_TRAITS["calm"])
    derived = {
        key: clamp(
            preset[key] + (unit(f"{resident_id}:trait:{key}") - 0.5) * 2 * TRAIT_OFFSET
        )
        for key in TRAIT_KEYS
    }
    derived.update(KIND_TRAITS.get(kind, {}))
    source = saved if isinstance(saved, dict) else {}
    return {
        key: round(clean_number(source.get(key), derived[key]), 3) for key in TRAIT_KEYS
    }


def complete_preferences(
    saved: Any, resident_id: str, kind: str, traits: Mapping[str, float]
) -> dict[str, Any]:
    """Keep valid saved preferences and derive the missing ones from kind and traits."""
    if kind == "robot":
        ideal, tolerance = ROBOT_TEMPERATURE
    elif kind in PET_KINDS:
        ideal, tolerance = PET_TEMPERATURE
    else:
        ideal, tolerance = PEOPLE_TEMPERATURE
    ideal = round(ideal + (unit(f"{resident_id}:ideal") - 0.5) * 2 * IDEAL_OFFSET, 2)
    if kind == "robot":
        humidity_ideal, humidity_tolerance = ROBOT_HUMIDITY
    elif kind in PET_KINDS:
        humidity_ideal, humidity_tolerance = PET_HUMIDITY
    else:
        humidity_ideal, humidity_tolerance = PEOPLE_HUMIDITY
    humidity_ideal = round(
        humidity_ideal
        + (unit(f"{resident_id}:humidity") - 0.5) * 2 * HUMIDITY_IDEAL_OFFSET,
        1,
    )
    light = round(0.5 + 0.4 * traits["curiosity"], 2)
    if kind == "robot" or kind in PET_KINDS:
        light = 0.3
    sunlight = round(
        clamp(0.3 + 0.5 * traits["activity"] + (0.2 if kind in PET_KINDS else 0)), 2
    )
    music = round(0.2 + 0.6 * traits["sociability"], 2)
    source = saved if isinstance(saved, dict) else {}
    temperature = source.get("temperature")
    temperature = temperature if isinstance(temperature, dict) else {}
    humidity = source.get("humidity")
    humidity = humidity if isinstance(humidity, dict) else {}
    return {
        "temperature": {
            "ideal": round(clean_number(temperature.get("ideal"), ideal, 5, 40), 4),
            "tolerance": round(
                clean_number(temperature.get("tolerance"), tolerance, 0.5, 20), 2
            ),
        },
        "humidity": {
            # Four places: growth (P11) moves these in steps finer than a tenth.
            "ideal": round(
                clean_number(humidity.get("ideal"), humidity_ideal, 10, 90), 4
            ),
            "tolerance": round(
                clean_number(humidity.get("tolerance"), humidity_tolerance, 2, 50), 1
            ),
        },
        "light": round(clean_number(source.get("light"), light), 4),
        "sunlight": round(clean_number(source.get("sunlight"), sunlight), 4),
        "music": round(clean_number(source.get("music"), music), 4),
    }


def clean_discomfort(raw: Any) -> dict[str, dict[str, Any]]:
    """Keep only well-formed saved discomfort entries."""
    result: dict[str, dict[str, Any]] = {}
    if not isinstance(raw, dict):
        return result
    for axis in AXES:
        entry = raw.get(axis)
        if not isinstance(entry, dict):
            continue
        level = clean_number(entry.get("level"), 0.0, 0.0, 100.0)
        if level <= 0:
            continue
        coping = entry.get("coping")
        refuge = entry.get("refuge")
        avoid = entry.get("avoid")
        result[axis] = {
            "level": level,
            "since": clean_number(entry.get("since"), 0.0, 0.0, 1e12),
            "at": clean_number(entry.get("at"), 0.0, 0.0, 1e12),
            "active": bool(entry.get("active")),
            "coping": coping if coping in COPING_WEIGHTS else None,
            "coping_at": clean_number(entry.get("coping_at"), 0.0, 0.0, 1e12),
            "refuge": refuge if isinstance(refuge, str) else None,
        }
        if isinstance(avoid, str) and avoid in COPING_WEIGHTS:
            result[axis]["avoid"] = avoid
        for flag in ("learned", "escalated", "ran", "abandoned"):
            if entry.get(flag) is True:
                result[axis][flag] = True
        if axis in (*HUMIDITY_AXES, "hot") and (
            calm := clean_number(entry.get("calm_until"), 0.0, 0.0, 1e12)
        ):
            result[axis]["calm_until"] = calm
        if rerolls := int(clean_number(entry.get("rerolls"), 0, 0, 100)):
            result[axis]["rerolls"] = rerolls
    return result


DESIRE_KINDS = ("light_down", "sunlight", "music")


def clean_desire_since(raw: Any) -> dict[str, float]:
    """Keep only well-formed saved start times of wishes."""
    if not isinstance(raw, dict):
        return {}
    return {
        kind: clean_number(raw[kind], 0.0, 0.0, 1e12)
        for kind in DESIRE_KINDS
        if kind in raw
        and isinstance(raw[kind], (int, float))
        and not isinstance(raw[kind], bool)
        and math.isfinite(raw[kind])
    }


def clean_expected_accept(raw: Any) -> dict[str, float]:
    """Return how likely each kind of request is expected to be granted."""
    source = raw if isinstance(raw, dict) else {}
    return {
        kind: round(
            clean_number(source.get(kind), DEFAULT_EXPECTED_ACCEPT),
            3,
        )
        for kind in REQUEST_KINDS
    }


def clean_refuge(raw: Any) -> dict[str, Any] | None:
    """Keep a well-formed saved refuge, else none."""
    if not isinstance(raw, dict):
        return None
    room, origin, axis = raw.get("room_id"), raw.get("origin"), raw.get("axis")
    if (
        not isinstance(room, str)
        or not isinstance(origin, str)
        or axis not in AXES
        or room == origin
    ):
        return None
    hold = {
        "room_id": room,
        "origin": origin,
        "axis": axis,
        "at": clean_number(raw.get("at"), 0.0, 0.0, 1e12),
    }
    if "eased" in raw:
        hold["eased"] = clean_number(raw["eased"], 0.0, 0.0, 1e12)
    return hold


def clean_mood(raw: Any) -> dict[str, Any]:
    """Return a well-formed mood."""
    source = raw if isinstance(raw, dict) else {}
    at = source.get("at")
    return {
        "valence": round(clean_number(source.get("valence"), 0.0, -1.0, 1.0), 3),
        "arousal": round(clean_number(source.get("arousal"), 0.3), 3),
        "at": float(at)
        if isinstance(at, (int, float)) and not isinstance(at, bool)
        else None,
    }


def clean_coping_value(raw: Any) -> dict[str, float]:
    """Return learned coping values, defaulting every known option."""
    source = raw if isinstance(raw, dict) else {}
    return {
        kind: round(clean_number(source.get(kind), DEFAULT_COPING_VALUE), 3)
        for kind in COPING_WEIGHTS
    }


def reading_weight(reading: ReadingLike | None, *, real_world: bool = True) -> float:
    """How much to trust a reading: invalid counts for nothing, doubtful for less."""
    if reading is None or not reading.valid or reading.value is None:
        return 0.0
    weight = 1.0
    if real_world and reading.source != "real":
        weight *= REDUCED_WEIGHT
    if reading.is_stale():
        weight *= STALE_WEIGHT
    return weight


def _band(preferences: Mapping[str, Any]) -> tuple[float, float]:
    temperature = preferences["temperature"]
    ideal, tolerance = temperature["ideal"], temperature["tolerance"]
    return ideal - tolerance, max(HEAT_RELIEF_C, ideal + tolerance * HOT_SIDE)


def comfort_band(preferences: Mapping[str, Any]) -> tuple[float, float]:
    """The comfortable temperature range (low, high) of a resident."""
    return _band(preferences)


def sensitivity_factor(traits: Mapping[str, float]) -> float:
    """An average resident (sensitivity 0.5) has factor 1."""
    return 0.5 + traits["sensitivity"]


def temperature_pressures(
    reading: ReadingLike | None,
    preferences: Mapping[str, Any],
    traits: Mapping[str, float],
) -> dict[str, float]:
    """Discomfort the room's temperature pushes toward, per axis (0 when fine)."""
    pressures = {"cold": 0.0, "hot": 0.0}
    weight = reading_weight(reading)
    if not weight:
        return pressures
    low, high = _band(preferences)
    value = float(reading.value)
    scale = DEGREE_PRESSURE * sensitivity_factor(traits) * weight
    if value < low:
        pressures["cold"] = (low - value) * scale
    elif value > high:
        pressures["hot"] = (value - high) * scale
    return pressures


def humidity_band(preferences: Mapping[str, Any]) -> tuple[float, float]:
    """The comfortable relative humidity range (low, high) of a resident."""
    humidity = preferences["humidity"]
    return (
        humidity["ideal"] - humidity["tolerance"],
        humidity["ideal"] + humidity["tolerance"],
    )


def humidity_pressures(
    reading: ReadingLike | None,
    preferences: Mapping[str, Any],
    traits: Mapping[str, float],
) -> dict[str, float]:
    """Discomfort the room's humidity pushes toward, per axis (0 when fine)."""
    pressures = {"humid": 0.0, "dry": 0.0}
    weight = reading_weight(reading)
    if not weight:
        return pressures
    low, high = humidity_band(preferences)
    value = float(reading.value)
    scale = HUMIDITY_PRESSURE * sensitivity_factor(traits) * weight
    if value < low:
        pressures["dry"] = (low - value) * scale
    elif value > high:
        pressures["humid"] = (value - high) * scale
    return pressures


def darkness(lux: ReadingLike | None) -> float:
    """How dark an unlit room is (0..1): 1 without a trustworthy lux reading.

    A bright (daylit) room is not dark though its lamps are off. A stale reading
    is believed only half as much, pulling the answer back toward fully dark.
    """
    weight = reading_weight(lux)
    if not weight or lux.value < 0:
        return 1.0
    return 1.0 - weight * clamp(float(lux.value) / LUX_ENOUGH)


def dark_pressure(
    lit: bool,
    wants_light: bool,
    preferences: Mapping[str, Any],
    traits: Mapping[str, float],
    lux: ReadingLike | None = None,
) -> float:
    """Discomfort of wanting to read in an unlit room, softened by real daylight."""
    if lit or not wants_light:
        return 0.0
    return (
        preferences["light"]
        * DARK_PRESSURE
        * sensitivity_factor(traits)
        * darkness(lux)
    )


def advance_axis(
    entry: Mapping[str, Any] | None, target: float, now: float
) -> dict[str, Any] | None:
    """Grow toward the pressure (more the longer it lasts), decay once resolved.

    Returns the new entry, or None when nothing is left. ``active`` has hysteresis:
    it turns on at ACTIVE_ON and only off below ACTIVE_OFF.
    """
    previous = float(entry["level"]) if entry else 0.0
    last = float(entry["at"]) if entry else now
    elapsed = max(0.0, now - last)
    since = float(entry["since"]) if entry and previous > 0 else None
    goal = 0.0
    if target > 0:
        since = now if since is None else since
        bonus = DURATION_BONUS * clamp((now - since) / DURATION_FULL)
        goal = min(100.0, target * (1 + bonus))
    level = (
        goal if goal >= previous else max(goal, previous - DECAY_PER_SECOND * elapsed)
    )
    if level < 1:
        return None
    was_active = bool(entry and entry.get("active"))
    active = level >= ACTIVE_ON or (was_active and level >= ACTIVE_OFF)
    result = {
        "level": round(level, 1),
        "since": since if since is not None else now,
        "at": now,
        "active": active,
        "coping": entry.get("coping") if entry and active else None,
        "coping_at": entry.get("coping_at", 0.0) if entry and active else 0.0,
        "refuge": entry.get("refuge") if entry and active else None,
    }
    if entry and active:
        # After a no: the way of coping to skip, and how often it was redone; and
        # whether this episode's way of coping was already learned from or escalated.
        for key in (
            "avoid",
            "rerolls",
            "learned",
            "escalated",
            "ran",
            "abandoned",
            "calm_until",
        ):
            if entry.get(key):
                result[key] = entry[key]
    return result


def apply_pressures(member, pressures: Mapping[str, float], now: float) -> bool:
    """Advance the given axes of ``member.discomfort``; return whether any flipped."""
    flipped = False
    for axis, target in pressures.items():
        old = member.discomfort.get(axis)
        new = advance_axis(old, target, now)
        if old and old.get("active") and not (new and new["active"]):
            close_episode(member, old, now, axis)
        if new is None:
            member.discomfort.pop(axis, None)
        else:
            member.discomfort[axis] = new
        flipped = flipped or bool(old and old.get("active")) != bool(
            new and new["active"]
        )
    return flipped


def _pop_opposite_axis(
    member, pressures: Mapping[str, float], pairs: Iterable[tuple[str, str]], now: float
) -> bool:
    flipped = False
    for axis, other in pairs:
        if pressures[axis] > 0:
            popped = member.discomfort.pop(other, None)
            if popped and popped.get("active"):
                close_episode(member, popped, now, other)
                if member.refuge and member.refuge.get("axis") == other:
                    member.refuge = None
                flipped = True
    return flipped


def apply_temperature(member, reading: ReadingLike | None, now: float) -> bool:
    """Feel the room's temperature; being hot ends feeling cold at once, and vice versa."""
    pressures = temperature_pressures(reading, member.preferences, member.traits)
    flipped = _pop_opposite_axis(
        member, pressures, (("cold", "hot"), ("hot", "cold")), now
    )
    # A fresh measurement well below normal heat onset ends residual heat
    # immediately. Keep the refuge hold so residents don't walk back into heat.
    if (
        "hot" in member.discomfort
        and reading is not None
        and reading.value is not None
        and reading.value <= HEAT_RELIEF_C
        and reading_weight(reading) == 1.0
    ):
        hot = member.discomfort.pop("hot")
        if hot["active"]:
            close_episode(member, hot, now, "hot")
            flipped = True
    return apply_pressures(member, pressures, now) or flipped


def apply_humidity(
    member, reading: ReadingLike | None, now: float, *, ends_flight: bool = True
) -> bool:
    """Feel the room's humidity; being dry ends feeling humid at once, and vice versa."""
    pressures = humidity_pressures(reading, member.preferences, member.traits)
    flipped = _pop_opposite_axis(
        member, pressures, (("humid", "dry"), ("dry", "humid")), now
    )
    flipped = apply_pressures(member, pressures, now) or flipped
    hold = member.refuge
    if (
        hold
        and hold["axis"] in HUMIDITY_AXES
        and not member.discomfort.get(hold["axis"], {}).get("active")
        and ends_flight
    ):
        hold.setdefault("eased", now)
    return flipped


# -- Learning from how episodes end -------------------------------------------------


def ema(value: float, target: float, alpha: float) -> float:
    """Move a value a fraction of the way toward a target."""
    return value + alpha * (target - value)


def learn_coping(member, kind: str, outcome: float) -> None:
    """Move what this resident expects of a way of coping toward what just happened."""
    if kind not in COPING_WEIGHTS:
        return
    old = member.coping_value.get(kind, DEFAULT_COPING_VALUE)
    member.coping_value[kind] = round(clamp(ema(old, outcome, COPING_ALPHA)), 3)


def learn_coping_once(member, entry: dict[str, Any], outcome: float) -> bool:
    """Learn from the current way of coping, once per choice."""
    kind = entry.get("coping")
    if not kind or entry.get("learned"):
        return False
    entry["learned"] = True
    learn_coping(member, kind, outcome)
    return True


def mark_escalated(member, axis: str) -> None:
    """The resident had to ask: that way of coping was not enough."""
    entry = member.discomfort.get(axis)
    if not entry or not entry.get("active") or entry.get("escalated"):
        return
    learn_coping_once(member, entry, COPING_OUTCOME_ESCALATED)
    entry["escalated"] = True


def base_independence(member) -> float:
    """What this resident's independence would be before any life experience."""
    return complete_traits(None, member.id, member.personality, member.kind)[
        "independence"
    ]


def nudge_independence(member, delta: float) -> None:
    """Grow or shrink independence a little, never far from where the character began."""
    base = base_independence(member)
    current = member.traits["independence"]
    # A character already outside the range is only never pushed further out.
    value = clamp(
        current + delta,
        min(current, max(0.0, base - INDEPENDENCE_FALL_MAX)),
        max(current, min(1.0, base + INDEPENDENCE_RISE_MAX)),
    )
    member.traits["independence"] = round(value, 3)


def close_episode(
    member, entry: Mapping[str, Any], now: float, axis: str | None = None
) -> None:
    """An active discomfort ended: learn from how it went when no request was needed.

    Humidity can never be asked for, so it says nothing about self-reliance, and it
    only teaches a way of coping that actually ran (temperature can take over).
    """
    kind = entry.get("coping")
    if (
        not entry.get("active")
        or entry.get("escalated")
        or not kind
        or now < entry.get("coping_at", 0.0)
    ):
        return
    axis = axis or COPING_AXIS.get(kind)
    humidity = axis in HUMIDITY_AXES
    if humidity and not entry.get("ran"):
        return
    # A way of coping that could not be done is not something that was gone through.
    abandoned = bool(entry.get("abandoned"))
    if not entry.get("learned") and not abandoned:
        quick = now - float(entry.get("coping_at", 0.0)) <= COPING_SUCCESS_WINDOW
        learn_coping(
            member,
            kind,
            COPING_OUTCOME_CLEARED if quick else COPING_OUTCOME_LATE,
        )
    if now - float(entry.get("since", now)) >= INDEPENDENCE_MIN_EPISODE:
        if not humidity:
            nudge_independence(member, INDEPENDENCE_UP)
        # Nothing about the air is told as a story: a memory would keep its time.
        if kind not in PLAIN_COPING and not abandoned and axis != "stuffy":
            moved = kind in MOVE_KINDS
            stories.record_event(
                member,
                f"{'moved' if moved else 'coped'}_{axis}",
                now,
                stories.HUMIDITY_SALIENCE
                if humidity
                else stories.MOVED_SALIENCE
                if moved
                else stories.COPED_SALIENCE,
                {"axis": axis, "coping": kind},
            )


def pace_humidity(member, axis: str, now: float) -> bool:
    """Bound how long humidity coping takes over the day; return whether it changed.

    After HUMIDITY_COPE_SECONDS of coping the resident goes back to their routine for
    HUMIDITY_CALM_SECONDS; the discomfort itself stays (comfort, mood), and when the
    calm ends a way of coping is chosen again.
    """
    entry = member.discomfort.get(axis)
    if not entry or not entry.get("active"):
        return False
    calm = entry.get("calm_until", 0.0)
    if calm:
        if now < calm:
            return False
        del entry["calm_until"]
        return True
    if not entry.get("coping") or now - entry.get("coping_at", 0.0) < (
        HUMIDITY_COPE_SECONDS
    ):
        return False
    entry["calm_until"] = now + HUMIDITY_CALM_SECONDS
    entry["coping"], entry["refuge"] = None, None
    entry.pop("ran", None)
    entry.pop("learned", None)
    entry.pop("abandoned", None)
    if member.refuge and member.refuge["axis"] == axis:
        member.refuge = None
    return True


def pace_heat(member, now: float, phase: int) -> bool:
    """Pause in-place heat coping while retaining the discomfort and coping choice."""
    entry = member.discomfort["hot"]
    if until := entry.get("calm_until"):
        if now < until and entry.get("coping"):
            return False
        del entry["calm_until"]
        return True
    if (
        entry.get("coping")
        and not entry.get("refuge")
        and now - entry["coping_at"] >= HEAT_COPE_SECONDS
    ):
        entry["calm_until"] = now + HEAT_CALM_SECONDS + phase * HEAT_COPE_SECONDS
        return True
    return False


def coping_paused(member, axis: str | None, now: float) -> bool:
    """Whether the resident can follow their routine while still uncomfortable."""
    entry = member.discomfort.get(axis) if axis else None
    if entry and axis == "cold" and entry.get("coping") == "blanket":
        # A mid-slot event must not start a leisure turn with only seconds left.
        slot_start = (now // MOVEMENT_SECONDS) * MOVEMENT_SECONDS
        start = entry.get("coping_at", now)
        return (
            not entry.get("refuge")
            and slot_start >= start + BLANKET_SECONDS
            and now < start + COPING_HOLD
        )
    return bool(
        entry
        and (
            now < entry.get("calm_until", 0.0)
            or (axis == "hot" and now < entry.get("coping_at", 0.0))
        )
    )


def learn_expected_accept(
    member, kind: str, target: float, alpha: float = EXPECTED_ALPHA
) -> None:
    """Move how likely a request is expected to be granted, never below the floor."""
    if kind not in REQUEST_KINDS:
        return
    old = member.expected_accept.get(kind, DEFAULT_EXPECTED_ACCEPT)
    member.expected_accept[kind] = round(
        clamp(ema(old, target, alpha), EXPECTED_FLOOR, 1.0), 3
    )


def adaptation_summary(member) -> dict[str, list]:
    """What this resident has learned in this home, without any numbers."""
    best: dict[str, tuple[float, str]] = {}
    for kind, value in member.coping_value.items():
        if value < LEARNED_COPING or kind not in COPING_AXIS or kind in PLAIN_COPING:
            continue
        axis = COPING_AXIS[kind]
        if axis not in best or (value, kind) > best[axis]:
            best[axis] = (value, kind)
    return {
        "prefers": [
            {"axis": axis, "kind": best[axis][1]} for axis in AXES if axis in best
        ],
        "asks_less": [
            kind
            for kind in REQUEST_KINDS
            if member.expected_accept.get(kind, DEFAULT_EXPECTED_ACCEPT) < EXPECTED_LOW
        ],
    }


def _active_axis(member, axes: tuple[str, ...]) -> str | None:
    active = [
        (member.discomfort[axis]["level"], axis)
        for axis in axes
        if member.discomfort.get(axis, {}).get("active")
    ]
    return max(active)[1] if active else None


def active_temperature_axis(member) -> str | None:
    """The temperature axis the resident is currently coping with, if any."""
    return _active_axis(member, TEMPERATURE_AXES)


def active_humidity_axis(member) -> str | None:
    """The humidity axis the resident is currently coping with, if any."""
    return _active_axis(member, HUMIDITY_AXES)


def refuge_room(member) -> str | None:
    """A room the resident moved to cope and stays in until the discomfort fades."""
    for axis in AXES:
        entry = member.discomfort.get(axis)
        if entry and entry.get("active") and entry.get("refuge"):
            return entry["refuge"]
    return None


def hold_refuge(member, room_id: str, origin: str, axis: str, now: float) -> None:
    """Remember where the resident went and which room they left."""
    member.refuge = {"room_id": room_id, "origin": origin, "axis": axis, "at": now}


def relieved(member, now: float) -> bool:
    """Whether a flight from damp or dry air was relieved on an earlier tick.

    Not on this one: whoever planned it was still away, and every later look at the
    tick must show the same.
    """
    hold = member.refuge
    if not hold or "eased" not in hold:
        return False
    return int(hold["eased"] // MOVEMENT_SECONDS) != int(now // MOVEMENT_SECONDS)


def rests_from_flight(member, now: float) -> bool:
    """Whether it is too soon after a flight from the air to set out on another."""
    return 0 < member.refuge_rest - now <= REFUGE_REST


def sticky_refuge(
    member,
    readings: Mapping[str, ReadingLike],
    lit_rooms: Iterable[str],
    now: float,
    humidity_readings: Mapping[str, ReadingLike] | None = None,
) -> str | None:
    """The refuge room while it should still hold, else None.

    A resident who moved to a better room stays there until the room they left is
    comfortable again, so the room schedule cannot send them straight back. The hold
    also ends when the refuge itself turns bad, or after REFUGE_HOLD. A flight from
    damp or dry air ends on the tick after the discomfort does; ``refuge_rest`` then
    keeps the same air from sending them off again.
    """
    hold = member.refuge
    if not hold or now - hold["at"] > REFUGE_HOLD:
        return None
    room, origin, axis = hold["room_id"], hold["origin"], hold["axis"]
    if axis == "dark":
        lit = set(lit_rooms)
        return room if room in lit and origin not in lit else None
    if axis in HUMIDITY_AXES:
        if relieved(member, now):
            return None
        low, high = humidity_band(member.preferences)
        # A band narrower than twice the margin must still be able to hold the origin.
        margin = min(
            HUMIDITY_REFUGE_MARGIN, member.preferences["humidity"]["tolerance"] / 2
        )
        readings = humidity_readings or {}
    else:
        low, high = _band(member.preferences)
        margin = min(REFUGE_MARGIN, member.preferences["temperature"]["tolerance"] / 2)
    here, there = readings.get(room), readings.get(origin)
    if reading_weight(here) and not low <= here.value <= high:
        return None
    if reading_weight(there):
        comfortable = (
            there.value >= low + margin
            if axis in ("cold", "dry")
            else there.value <= high - margin
        )
        return None if comfortable else room
    # Nothing is known about the room that was left: stay for a coping hold, then try it.
    return room if now - hold["at"] < COPING_HOLD else None


def better_room(
    axis: str,
    here: str,
    readings: Mapping[str, ReadingLike],
    preferences: Mapping[str, Any],
) -> str | None:
    """The room worth walking to: warmer (cold), cooler (hot), moister (dry) or drier (humid).

    ``readings`` hold the matching quantity. Only a fresh real reading can promise
    a better room.
    """
    humidity = axis in HUMIDITY_AXES
    low, high = humidity_band(preferences) if humidity else _band(preferences)
    delta = HUMIDITY_MOVE_DELTA if humidity else MOVE_DELTA
    current = readings.get(here)
    if reading_weight(current) < REDUCED_WEIGHT:
        return None
    best: tuple[float, str] | None = None
    for room_id in sorted(readings):
        reading = readings[room_id]
        if room_id == here or reading_weight(reading) < 1.0:
            continue
        gain = (
            reading.value - current.value
            if axis in ("cold", "dry")
            else current.value - reading.value
        )
        if gain < delta or not low <= reading.value <= high:
            continue
        if best is None or gain > best[0]:
            best = (gain, room_id)
    return best[1] if best else None


def coping_weight(kind: str, traits: Mapping[str, float]) -> float:
    """How well an option suits this character."""
    base, coefficients = COPING_WEIGHTS[kind]
    return base + sum(coef * traits[trait] for trait, coef in coefficients.items())


def choose_coping(
    level: float,
    traits: Mapping[str, float],
    coping_value: Mapping[str, float],
    options: Iterable[str],
    key: str,
) -> str:
    """Pick the best-scoring option; the same inputs always give the same answer."""
    scored = [
        (
            coping_weight(kind, traits) * (0.5 + level / 200)
            + 0.3 * coping_value.get(kind, DEFAULT_COPING_VALUE)
            + JITTER * unit(f"{key}:{kind}"),
            kind,
        )
        for kind in options
    ]
    return max(scored)[1]


def update_wellbeing(member, now: float, needs: float) -> None:
    """Move comfort and mood toward what the current discomfort and needs imply."""
    worst = max((e["level"] for e in member.discomfort.values()), default=0.0)
    mood = member.mood
    last = mood.get("at")
    elapsed = max(0.0, now - last) if last is not None else None
    comfort_goal = 100.0 - 0.8 * worst
    valence_goal = clamp(
        ((comfort_goal - 50) / 50) * 0.6 + ((needs - 50) / 50) * 0.4, -1.0, 1.0
    )
    arousal_goal = clamp(0.2 + 0.3 * member.traits["activity"] + 0.4 * worst / 100)
    rate = 1.0 if elapsed is None else clamp(elapsed / 300)
    member.comfort = round(
        clamp(member.comfort + (comfort_goal - member.comfort) * rate, 0, 100), 1
    )
    mood["valence"] = round(
        clamp(mood["valence"] + (valence_goal - mood["valence"]) * rate, -1, 1), 3
    )
    mood["arousal"] = round(
        clamp(mood["arousal"] + (arousal_goal - mood["arousal"]) * rate), 3
    )
    mood["at"] = now


def settle_offline(member, elapsed: float, now: float | None = None) -> None:
    """Without an environment to feel, discomfort fades and comfort drifts to neutral."""
    elapsed = max(0.0, elapsed)
    for axis in list(member.discomfort):
        entry = member.discomfort[axis]
        level = entry["level"] - DECAY_PER_SECOND * elapsed
        if level < 1:
            del member.discomfort[axis]
        else:
            active = bool(entry["active"]) and level >= ACTIVE_OFF
            entry.update(level=round(level, 1), active=active)
            if now is not None:
                entry["at"] = now
            if not active:
                entry.update(coping=None, refuge=None)
    rate = clamp(elapsed / 3600)
    if elapsed:
        member.refuge = None
    member.comfort = round(
        member.comfort + (NEUTRAL_COMFORT - member.comfort) * rate, 1
    )
    member.mood["valence"] = round(member.mood["valence"] * (1 - rate), 3)
    if now is not None:
        member.mood["at"] = now


# A reader whose energy is below this goes to bed when the room goes dark.
SLEEPY_ENERGY = 40
# How long a lights-out reaction overrides the normal routine.
LIGHTS_OUT_SECONDS = {"sleep": 100, "read": 45, "rest": 45}


def lights_out_reaction(energy: float, has_seat: bool) -> tuple[str, str, str]:
    """Choose (activity, book location, reason) for a reader whose room went dark."""
    if energy < SLEEPY_ENERGY:
        return "sleep", "desk", "tired"
    if has_seat:
        return "read", "chair", "rested"
    return "rest", "desk", "noChair"
