"""Names and numbers more than one part of the planner reads."""

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN

NO_REAL_STATE = (STATE_UNAVAILABLE, STATE_UNKNOWN)

HUMIDIFIER = "humidifier"
REFILL_WATER = "refill_water"
EMPTY_TANK = "empty_tank"
ELECTRIC_BLANKET = "electric_blanket"
WASHBASIN = "washbasin"
CAT_TREE = "cat_tree"
PET_BALL = "pet_ball"
PET_BED = "pet_bed"

# Plan ticks a sleeping pet may miss without starting its sleep over.
BED_GAP = 3
# A bowl with this much or less is filled up (see the bowls in room_snapshot.py).
BOWL_LOW = 95
# A bath lasts one leisure turn, which is this many ticks.
BATH_TICKS = 2
TOILET_PERIOD = 256
# Ticks per unit of a resident's seed, so housemates do not all wash together.
WASH_SPREAD = 37

THERMOMETER = "thermometer"
FAN = "fan"
# A circulator is a fan of its own kind: the same coping option and airflow reaction.
CIRCULATOR = "circulator"
FAN_KINDS = (FAN, CIRCULATOR)
AC_KINDS = ("air_conditioner", "wall_air_conditioner")
# How long (seconds) a resident looks at a thermometer before just waiting it out.
THERMOMETER_GLANCE = 60.0
HEATER = "heater"
WATER_PURIFIER = "water_purifier"
# Where a drink to cope with the weather is poured, the purifier before the counter.
DRINK_KINDS = frozenset({WATER_PURIFIER, "kitchen_counter"})

CHARGING_STATION = "charging_station"
VACUUM_HELP = "vacuum_help"
WAKE_ALARM = "wake_alarm"
RUG_KINDS = ("rug", "runner_rug")
