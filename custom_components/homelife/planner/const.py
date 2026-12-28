"""Names and numbers more than one part of the planner reads."""

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN

from .. import chores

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


# A robot vacuum's dock is where the placed object stands; the robot body is drawn by the scene.
# It is never a seat or a leisure destination, and a bound ``vacuum.*`` that is cleaning makes
# residents watch it ("vacuum", an ordinary device reaction). Residents never control it; only the
# user's own button does (async_control_vacuum).
ROBOT_VACUUM = "robot_vacuum"
# Stage 2: while the bound vacuum cleans, cats and foxes of the same room keep away from it
# ("flee_vacuum": a cat tree, a pet bed, else the room corner farthest from the dock) and dogs
# sometimes follow it for a while ("chase_vacuum"); both are ambient (``_ambient_due``) so they
# never last all day, and neither reacts while asleep or in need. When it reports an error one
# person (the lowest ID of those who are free) goes to it and crouches beside it
# ("vacuum_help") from VACUUM_HELP_DELAY until VACUUM_HELP_WINDOW seconds after the error began:
# an episode is the state's ``last_changed``, so help happens at most once per error and nothing
# is saved. The backend cannot know where the body is (the scene draws the path), so these
# activities target the dock and the scene stands the resident next to the body, keeps a dog
# with it and moves a fleeing pet to the corner farthest from it (frontend vacuum-pets.js).
FLEE_VACUUM = "flee_vacuum"
CHASE_VACUUM = "chase_vacuum"
VACUUM_FLEE_KINDS = ("cat", "fox")
VACUUM_CHASE_KINDS = ("dog", "dog_shiba", "dog_husky")
VACUUM_HELP_DELAY = 5.0
VACUUM_HELP_WINDOW = 120.0
VACUUM_CORNERS = ((15, 15), (85, 15), (15, 85), (85, 85))


# Reactions that gather on the seats before a screen.
SCREEN_REACTIONS = ("tv", "watch_game", "pet_watch_tv")

# Household appliances (O-11b). A washer, dryer or dishwasher bound to its status (or power
# switch) is only ever read. While a cycle runs a resident glances at it now and then
# ("watch_machine", an ambient reaction: 1 turn in AMBIENT_PERIOD, so a two-hour cycle never
# pins anyone). A witnessed completion can start one unloading turn. The fridge and
# water purifier use the contact age instead. Neither history is persisted.
PEEK_FRIDGE = "peek_fridge"
UNLOAD_ACTIVITIES = {
    "washer": "unload_laundry",
    "dryer": "fold_laundry",
    "dishwasher": "unload_dishes",
}
# Chore activities that take a whole furniture piece (one person at a time).
CHORE_ACTIVITIES = frozenset(UNLOAD_ACTIVITIES.values()) | {PEEK_FRIDGE}


# Notice objects (O-11d). Each reads a bound entity's state (a time, an on/off, a number, a
# device class; never a text) and reacts for a short, bounded time:
#  - a doorbell that rang in the last two minutes: one person answers the door, pets glance up;
#  - a mailbox sensor that turned on in the last 15 minutes: one person checks the mail;
#  - a calendar whose event is happening now: an ambient glance (a small "special day"
#    thought when it lasts all day);
#  - an alarm time that passed in the last five minutes: those asleep in that room wake;
#  - wet weather at an umbrella stand and a low battery somewhere (for the battery box): ambient
#    glances at one in AMBIENT_PERIOD turns.
# A mailbox, a calendar and a smart panel with nothing usable to read do a virtual glance in a
# deterministic window of the local day (``day_window``; nothing is saved). A doorbell and an
# alarm clock never fake anything. Everything but the pets' doorbell alert is a single-person
# reaction of people (and robots), and none of it controls a device.
DOORBELL = "doorbell"
MAILBOX = "mailbox"
WALL_CALENDAR = "wall_calendar"
ALARM_CLOCK = "alarm_clock"
UMBRELLA_STAND = "umbrella_stand"
BATTERY_BOX = "battery_box"
SMART_PANEL = "smart_panel"
NOTICE_KINDS = (
    DOORBELL,
    MAILBOX,
    WALL_CALENDAR,
    ALARM_CLOCK,
    UMBRELLA_STAND,
    BATTERY_BOX,
    SMART_PANEL,
)
ANSWER_DOOR = "answer_door"
PET_ALERT = "pet_alert"
CHECK_MAIL = "check_mail"
LOOK_CALENDAR = "look_calendar"
TAKE_UMBRELLA = "take_umbrella"
CHECK_BATTERIES = "check_batteries"
CHECK_PANEL = "check_panel"
# Notice reactions that take a whole piece (one person at a time); a pet's alert does not.
NOTICE_PERSON_ACTIVITIES = frozenset(
    {
        ANSWER_DOOR,
        CHECK_MAIL,
        LOOK_CALENDAR,
        TAKE_UMBRELLA,
        CHECK_BATTERIES,
        CHECK_PANEL,
    }
)
CHORE_ACTIVITIES = CHORE_ACTIVITIES | NOTICE_PERSON_ACTIVITIES
# Daily windows in local minutes after midnight: (start, spread of the per-day offset, length).
VIRTUAL_MAIL_WINDOW = (9 * 60, 120, 10)
VIRTUAL_CALENDAR_WINDOW = (7 * 60, 120, 5)
VIRTUAL_PANEL_WINDOWS = ((7 * 60 + 30, 120, 5), (18 * 60 + 30, 180, 5))

REFILL_BOWL = "refill_bowl"
CHORES = {
    "plant": "water_plant",
    "washer": "laundry",
    "dryer": "fold_laundry",
    "dishwasher": "load_dishwasher",
    "kitchen_counter": "wash_dishes",
    "bathtub": "bathe",
    "shower_booth": "bathe",
}

# What the two leave to begin one. A chore that is left counts as not done.
EVENT_LEAVES = chores.PACED | frozenset(
    (
        "play",
        "rest",
        "sit",
        "sweep",
        "tv",
        "watch_game",
        "read",
        "window",
        "listen",
        "computer",
    )
)
