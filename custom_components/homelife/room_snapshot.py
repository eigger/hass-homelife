"""Building the state snapshot sent to the frontend."""

import math
import zlib
from copy import deepcopy
from dataclasses import fields, replace
from datetime import UTC, datetime
from functools import partial
from hashlib import blake2b
from typing import Any

from homeassistant.components.light import DOMAIN as LIGHT_DOMAIN
from homeassistant.const import (
    ATTR_UNIT_OF_MEASUREMENT,
    STATE_ON,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import (
    callback,
)
from homeassistant.util import dt as dt_util

from . import activity as pacing
from . import (
    birthday,
    chores,
    christmas,
    comforts,
    creativity,
    cycles,
    energy,
    family,
    feelings,
    holidays,
    housework,
    jangdok,
    kimjang,
    meals,
    media,
    memo,
    outings,
    pet_care,
    pet_devices,
    pyeongsang,
    snowman,
    together,
    water_heater,
    yutnori,
)
from . import (
    device_reactions as devices,
)
from .apartment import (
    BOWL_FULL,
    FURNITURE_SIZES,
    OPENING_KINDS,
    PROP_SIZES,
    ROOM_SIZES,
)
from .appliances import (
    CLEANING,
    DOCKED,
    DONE,
    ERROR,
    FRIDGE_PEEK_WINDOW,
    RUNNING,
    door_open,
    vacuum_actions,
    vacuum_areas,
    vacuum_mopping,
    vacuum_phase,
)
from .choice import (
    FUN_ONLY,
    IDLE,
    LEISURE_ACTIVITIES,
    NAP_FIRST,
    NAP_FROM,
    NAP_UNTIL,
    PET_LEISURE,
    QUIET,
)
from .const import MOVEMENT_SECONDS, PET_KINDS, READING_KINDS, ROOM_ID
from .device_roles import LINK_DOMAINS as SHOWN_ONLY
from .diagnostic_behavior import Decision, checkpoint
from .direct_play import throw_site
from .hazards import is_hazard
from .paper import plan_paper
from .parcel import plan_parcel
from .plants import PLANT, SOIL_KINDS, linked_pots
from .resident_spacing import separate_targets
from .room_choice import ChoiceMixin
from .room_perception import OCCUPANCY_CLASSES, normalize_temperature, normalize_weather
from .routine import (
    ASLEEP_PLANS,
    HUNGER_LOSS,
    MEAL_BELOW,
    POTTER,
    WATCH_WEATHER,
    choose_activity,
    connected,
    habit_slot,
    is_night,
    resident_room,
    sleeps_through_night,
)
from .signals import (
    alarm_ringing,
    calendar_phase,
    day_window,
    doorbell_ringing,
    low_battery,
    mail_waiting,
    mailbox_usable,
    thermostat_action,
)
from .snowman import SnowmanMixin
from .sofa_ball import plan_ball
from .welcome import ACTIONS as WELCOME_ACTIONS
from .world_events import Opportunity
from .yard import YARD_FURNITURE, YARD_ONLY, YardMixin

WINDOW_STAND_BACK = 0.55
# Allow the widest resident (fox) to turn and watch without overlapping a peer.
WATCH_RADIUS = 0.25
CAT_NOTICE_DISTANCE = 1.6


# What a resident does at a computer; the order starts differently per personality.
COMPUTER_MODES = {
    "calm": ("type", "video", "game"),
    "playful": ("game", "video", "type"),
    "social": ("video", "game", "type"),
}


def _computer_mode(member, slot: int) -> str:
    """Typing, gaming or watching video: stable for a few minutes, never random."""
    order = COMPUTER_MODES.get(member.personality, COMPUTER_MODES["calm"])
    return order[(slot // 8) % len(order)]


# Where a cup of coffee is carried to, in order of preference.
COFFEE_SEATS = ("armchair", "sofa", "chair", "dining_table")


def _coffee_stage(slot: int) -> str:
    """Only an even slot may start a cup. The next slot finishes it."""
    return "brew" if slot % 2 == 0 else "sip"


# Getting ready at a full-length mirror: three plan ticks, always in this order.
MIRROR_STEPS = ("brush", "turn", "straighten")
# A resident's turn at the mirror comes round this often (in plan ticks of 55 s):
# about every two hours in the morning, every six hours through the rest of the day.
# Residents' turns are spread apart by this many ticks per unit of their seed, so
# housemates (whose seeds are close) do not all want the one mirror together.
# It is 1 mod 4, so a turn keeps the phase of the resident's own slot modulo 4
# and still never meets the room-visit tick.
MIRROR_SPREAD = 37
MIRROR_PERIODS = {"morning": 128, "day": 384}


def _mirror_step(slot: int, hour: int) -> str | None:
    """The grooming step of this plan tick, or None when it is not mirror time.

    Derived from the resident's own slot and the local hour alone, so the same
    time always gives the same answer and nothing needs to be remembered. The
    turn starts two ticks into the period, which keeps its three ticks clear of
    the room visit that falls on ``slot % 4 == 1``.
    """
    if 6 <= hour < 10:
        period = MIRROR_PERIODS["morning"]
    elif 10 <= hour < 22:
        period = MIRROR_PERIODS["day"]
    else:
        return None
    offset = slot % period - 2
    return MIRROR_STEPS[offset] if 0 <= offset < len(MIRROR_STEPS) else None


# Washing up at a washbasin: a short turn on plan ticks 10, 11 and 12 of every WASH_RETRY
# (in the resident's own spread slot), only inside one of the windows of the day, and
# only for persons. What is washed depends on the window: the morning is face, teeth and
# a towel; after lunch hands and a towel; before bed teeth and a towel. A resident washes
# once per window: a turn that ran to its towel is done, but one that was interrupted, or
# that found no free basin, is simply tried again WASH_RETRY ticks later (about a quarter
# of an hour), until the window ends. Nobody waits at a basin. The turn clock is 10 mod 16
# while the mirror's turn is 2 mod 128, so one resident's wash and mirror never share a
# tick (a morning has both); 10, 11 and 12 are 2, 3 and 0 mod 4, so a turn also keeps clear
# of the room-visit tick (``slot % 4 == 1``), as the mirror does.
TOILET_PERIOD = 256
TOILET_RETRY = 16
TOILET_START = 6
TOILET_STEPS = ("use", "flush", "hands")

WASHBASIN = "washbasin"
WASH_ACTIVITY = "wash"
WASH_WINDOWS = ((6, 10, "morning"), (12, 14, "midday"), (21, 24, "night"))
WASH_STEPS = {
    "morning": ("face", "teeth", "dry"),
    "midday": ("hands", "dry"),
    "night": ("teeth", "dry"),
}
WASH_RETRY = 16
WASH_START = 10
WASH_SPREAD = 37


def _wash_window(hour: int) -> str | None:
    """The window of the day a wash turn may start in at this local hour, if any."""
    return next(
        (name for start, end, name in WASH_WINDOWS if start <= hour < end), None
    )


def _wash_tick(slot: int) -> int | None:
    """Which tick of a wash turn this slot of the resident's own clock is, if any."""
    offset = slot % WASH_RETRY - WASH_START
    return offset if 0 <= offset < 3 else None


# A pet bowl: a hungry pet eats BOWL_BITE portions per plan slot from a bowl that
# still has some; a bowl with BOWL_LOW or less is filled up by a resident who is not a
# pet. A meal (meals.py) is seven such bites, 70 portions, so BOWL_LOW is one
# meal's worth with a little to spare: a bowl that is filled once it holds less than
# that always has a whole meal in it. A day of meals takes about as much as before.
BOWL_BITE = 10
BOWL_LOW = 95
EAT_BOWL = "eat_bowl"
REFILL_BOWL = "refill_bowl"

# Air objects. A humidifier is one kind for both roles: a bound entity whose device_class
# is "dehumidifier" is one (its tank is emptied), anything else - or no binding - is a
# humidifier (its tank is refilled). With no usable real state (unbound, unavailable or
# unknown) a person occasionally does that chore in a short, deterministic window of the
# shared clock: TANK_TURNS turns of two plan slots in every TANK_PERIOD turns (about twice
# a day), at a point that depends only on the unit's ID. Nothing is saved or controlled.
HUMIDIFIER = "humidifier"
THERMOMETER = "thermometer"
FAN = "fan"
# A circulator is a fan of its own kind: the same coping option and airflow reaction.
CIRCULATOR = "circulator"
FAN_KINDS = (FAN, CIRCULATOR)
AC_KINDS = ("air_conditioner", "wall_air_conditioner")
REFILL_WATER = "refill_water"
EMPTY_TANK = "empty_tank"
TANK_PERIOD = 400
TANK_TURNS = 2
# How long (seconds) a resident looks at a thermometer before just waiting it out.
THERMOMETER_GLANCE = 60.0
# Air objects are not seats and not leisure destinations.
AIR_KINDS = (THERMOMETER, HUMIDIFIER, *FAN_KINDS)
# Warmth and charging objects (O-11c) are not seats and not leisure destinations either.
HEATER = "heater"
ELECTRIC_BLANKET = "electric_blanket"
CHARGING_STATION = "charging_station"
WARM_KINDS = (HEATER, ELECTRIC_BLANKET, CHARGING_STATION)
NO_REAL_STATE = (STATE_UNAVAILABLE, STATE_UNKNOWN)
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
VACUUM_HELP = "vacuum_help"
VACUUM_FLEE_KINDS = ("cat", "fox")
VACUUM_CHASE_KINDS = ("dog", "dog_shiba", "dog_husky")
VACUUM_HELP_DELAY = 5.0
VACUUM_HELP_WINDOW = 120.0
VACUUM_CORNERS = ((15, 15), (85, 15), (15, 85), (85, 85))


# Reactions that gather on the seats before a screen.
SCREEN_REACTIONS = ("tv", "watch_game", "pet_watch_tv")

# Ambient devices (an air purifier that is always on, floor heating that runs for hours)
# would otherwise pin every resident of the room to one reaction all day. They react only
# in a short share of a shared AMBIENT_PERIOD-turn cycle (a turn is two plan slots),
# offset by the item's ID: floor heating for 2 turns in 8, a purifier for 1 in 8.
AMBIENT_PERIOD = 8
AMBIENT_TURNS = {
    "airflow": 2,
    "music": 2,
    "music_nod": 2,
    "tv": 2,
    "watch_game": 2,
    "await_finish": 1,
    "wait_cooking": 1,
    "smell_coffee": 1,
    "enjoy_mist": 1,
    "warm_floor": 2,
    "warm_hands": 2,
    "fresh_air": 1,
    "watch_machine": 1,
    "look_calendar": 1,
    "take_umbrella": 1,
    "check_batteries": 1,
    "flee_vacuum": 4,
    "chase_vacuum": 1,
}


def _ambient_due(item_id: str, now: float, activity: str) -> bool:
    """Whether an ambient device reaction shows at this time."""
    turns = AMBIENT_TURNS.get(activity)
    if turns is None:
        return True
    turn = int(now // 55) // 2 + zlib.crc32(item_id.encode())
    return turn % AMBIENT_PERIOD < turns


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
WATER_PURIFIER = "water_purifier"
# Where a drink to cope with the weather is poured, the purifier before the counter.
DRINK_KINDS = frozenset({WATER_PURIFIER, "kitchen_counter"})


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
WAKE_ALARM = "wake_alarm"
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


def _tank_due(unit_id: str, turn: int) -> bool:
    """Whether this shared turn (two plan slots) is inside the unit's chore window."""
    start = zlib.crc32(unit_id.encode()) % TANK_PERIOD
    return (turn - start) % TANK_PERIOD < TANK_TURNS


# A pet bed: a pet that sleeps or naps in a room that has one curls up in a free one
# (else on a free rug, else as it always did). Arriving it circles once, then curls up
# for as long as it sleeps; the first tick after it wakes, if it stays idle, it
# stretches at the bed. The steps are derived from a small unsaved log of the sleep.
PET_BED_STEPS = ("circle", "curl", "stretch")
# What a pet that has just woken may replace with a stretch: only idle choices.
STRETCH_AFTER = frozenset({"rest", "play", "groom", "window"})
PET_BED = "pet_bed"
# Plan ticks a sleeping pet may miss without starting its sleep over.
BED_GAP = 3
RUG_KINDS = ("rug", "runner_rug")

# A cat tree: a cat that is about to play climbs it, looks round from the top and comes
# down: three plan ticks, always in this order, as a leisure choice that replaces a
# floor play (the activity stays "play", so fun recovers exactly as before). Only
# cats use it (dogs and foxes keep playing on the floor), one cat at a time; a cat
# that finds it taken just plays as it did, without waiting.
CAT_TREE = "cat_tree"
CAT_TREE_STEPS = ("climb", "perch", "descend")
# A cat's turn at the tree comes round this often (in plan ticks), spread by this many
# ticks per unit of the cat's seed so housemates do not all want it together. Both are
# chosen so the three ticks keep the phase of the cat's own slot modulo 4 and never meet
# the room-visit tick (``slot % 4 == 1``), as the mirror's turn does.
# Saved bookkeeping of a work that no screen needs.
WORK_INTERNALS = (
    "sequence",
    "skill_after",
    "coauthor_skill_after",
    "extra_skill",
    "sources",
    "booked",
)
CAT_TREE_PERIOD = 20
CAT_TREE_SPREAD = 41
# Picks a climb never replaces: the cat sleeps when it is sleepy.
CAT_TREE_KEEPS = frozenset({"sleep", "nap"})


# A toy ball. A pet that is about to play, in a room with a free ball, plays at it: alone it
# rolls it ("roll"). Now and then (the ball's own clock) a person who is about to play too
# throws it for a dog: the person "throw"s while the dog gives "chase"; on the next tick the
# dog brings it back ("fetch") while the person holds out a hand ("wait"). Only a pick of
# "play" is ever replaced, in either tick, and the activity stays "play" throughout, so
# needs and habits are exactly those of the play it replaces. Only dogs fetch; cats and foxes only roll
# the ball alone. The pair is a ball pair, not a conversation (``social_peer_id`` is left to
# the friends' pairing), so the partner is a separate field.
PET_BALL = "pet_ball"
BALL_PERIOD = 12
BALL_SPREAD = 41
BALL_FETCHERS = ("dog", "dog_shiba", "dog_husky")
# A round of fetch is two ticks of the ball's clock (period offsets 2 and 3).
BALL_CLOCK = {2: "throw", 3: "back"}


def _ball_tick(slot: int) -> str | None:
    """Whether this tick of the ball's clock throws it, brings it back, or neither."""
    return BALL_CLOCK.get(slot % BALL_PERIOD)


def _cat_tree_step(slot: int) -> str | None:
    """The step of a turn at the cat tree this plan tick belongs to, or None.

    Derived from the cat's own slot alone; whether the turn really runs is decided
    by the caller (a free tree, an idle pick, and for perch and descend the step
    before it having really been taken)."""
    offset = slot % CAT_TREE_PERIOD - 2
    return CAT_TREE_STEPS[offset] if 0 <= offset < len(CAT_TREE_STEPS) else None


# When in a 53-tick cycle a person uses each object, and what they do. Objects may share
# their ticks, but only all of them: then a run is never cut in two by the other one, and
# in a room that has both they take turns, one cycle each (``_occasional_leisure``). An
# object that is closed at times (the telescope, the freezer) shares with nobody.
HUMAN_LEISURE_SCHEDULE = {
    "dumbbells": {8: "lift", 9: "lift", 10: "rest"},
    "treadmill": {1: "walk", 2: "run", 3: "walk", 4: "rest"},
    "exercise_mat": {17: "stretch", 18: "yoga", 19: "rest"},
    "shoe_cabinet": {25: "shoes", 26: "shoes"},
    "trash_bin": {34: "bag", 35: "bag"},
    "piano": {12: "piano", 13: "piano"},
    "guitar": {21: "guitar", 22: "guitar"},
    "easel": {28: "paint", 29: "paint", 30: "admire"},
    "aquarium": {37: "fish", 38: "feed_fish", 39: "clean_tank"},
    "planter_box": {48: "sow", 49: "water", 50: "harvest"},
    "turntable": {43: "music", 44: "music", 45: "music"},
    "comic_shelf": {23: "comic", 24: "comic_laugh"},
    "sewing_machine": {40: "cut_cloth", 41: "sew", 42: "show_sewing"},
    "telescope": {51: "focus_scope", 52: "stargaze", 0: "point_star"},
    "camera": {5: "frame_shot", 6: "take_photo", 7: "check_photo"},
    "headphone_stand": {
        31: "headphones_pick",
        32: "headphones",
        33: "headphones_groove",
    },
    "ice_cream_freezer": {15: "pick_ice_cream", 16: "ice_cream"},
    "blender": {46: "blend", 47: "juice"},
    "food_waste_bin": {11: "scrape_plate", 36: "scrape_plate"},
    "ironing_board": {40: "lay_shirt", 41: "iron", 42: "show_shirt"},
    "cleaning_cabinet": {28: "take_cloth", 29: "wipe", 30: "return_cloth"},
    "storage_box": {34: "search_box", 35: "found_item"},
    ROBOT_VACUUM: {25: "take_dustbin", 26: "empty_dustbin"},
    "litter_box": {20: "scoop_litter"},
    jangdok.JARS: {jangdok.PHASE: jangdok.CHECK},
}
EXERCISE_KINDS = ("dumbbells", "exercise_mat", "treadmill")
# Steps that settle as rest. Every other step of the schedule settles as play.
RESTFUL_STEPS = frozenset(
    (
        "rest",
        "shoes",
        "bag",
        "scrape_plate",
        *HUMAN_LEISURE_SCHEDULE["ironing_board"].values(),
        *HUMAN_LEISURE_SCHEDULE["cleaning_cabinet"].values(),
        *HUMAN_LEISURE_SCHEDULE["storage_box"].values(),
        *HUMAN_LEISURE_SCHEDULE[ROBOT_VACUUM].values(),
        *HUMAN_LEISURE_SCHEDULE["litter_box"].values(),
        jangdok.CHECK,
    )
)
# Steps done at another piece of the room while one is free, else at the object itself.
WIPE_KINDS = ("table", "side_table", "console", "dresser")
STEP_PLACES = {"wipe": WIPE_KINDS, "empty_dustbin": ("trash_bin",)}
# Objects that lend something out for such a step. They stay reserved until the run ends,
# and a later step is only taken by whoever took the one before it.
LENDING_KINDS = tuple(
    kind
    for kind, steps in HUMAN_LEISURE_SCHEDULE.items()
    if STEP_PLACES.keys() & set(steps.values())
)
# Weather that hides the stars. Unknown weather counts as a clear sky.
STARLESS_WEATHER = (
    *feelings.WET_WEATHER,
    "cloudy",
    "windy-variant",
    "fog",
    "lightning",
)


def _stars_out(hour: int, weather: str | None) -> bool:
    """Whether somebody at the telescope would see anything."""
    return (hour >= 20 or hour < 5) and weather not in STARLESS_WEATHER


ICE_CREAM_CELSIUS = 26.0


# Ticks ahead in which a hobby keeps somebody from lying down for a nap: about as
# long as a nap takes, as nothing new interrupts one.
HOBBY_SOON = 28


def _ice_cream_weather(month: int, reading) -> bool:
    """Whether a room is hot enough for ice cream; the season decides without a sensor."""
    if reading is not None and reading.valid and not reading.is_stale():
        return reading.value >= ICE_CREAM_CELSIUS
    return 6 <= month <= 9


def _occasional_leisure(
    items, seats, member, slot, schedule, *, closed=(), busy=(), errand=None
):
    """Choose where to go, the scheduled leisure step there and the object it belongs to.

    Objects of the room that share this tick take turns, one cycle each. Whose turn it
    is depends on what stands in the room, not on who is using it, so it holds for a
    whole run; an object in use is not replaced by the other one. ``closed`` holds kinds
    and IDs that cannot be used now, ``busy`` the IDs of furniture somebody is at, and
    ``errand`` the member's step of the tick before at an object that lends things out.
    """
    cycle, phase = divmod(slot + sum(ord(ch) for ch in member.id), 53)
    here = {item.kind for item in items}
    kinds = [
        kind for kind, steps in schedule.items() if phase in steps and kind in here
    ]
    if not kinds:
        return None, None, None
    kind = kinds[cycle % len(kinds)]
    if kind in closed:
        return None, None, None

    def free(*wanted):
        return [
            i
            for i in items
            if i.kind in wanted and i.id not in closed and not seats.full(i, member.id)
        ]

    options = free(kind)
    step = schedule[kind][phase]
    if kind in LENDING_KINDS and (before := schedule[kind].get(phase - 1)):
        options = [
            i
            for i in options
            if errand and (errand["source"], errand["step"]) == (i.id, before)
        ]
    if not options:
        return None, None, None
    item = options[0]
    places = sorted(
        (i for i in free(*STEP_PLACES.get(step, ())) if i.id not in busy),
        key=lambda place: place.id,
    )
    turn = cycle // len(kinds)
    return (places[turn % len(places)] if places else item), step, item


def _pet_spot(items, seats, member, own_bed=None, blankets=frozenset()):
    """Where a pet curls up in a room with a pet bed: a free bed (its own one first),
    else a free electric blanket that is on (or not connected to anything; ``blankets``
    holds the IDs of those), else a free rug; None without any pet bed or usable
    blanket in the room, so homes without one are untouched, and None when none of
    them is free (the usual places stay)."""
    beds = sorted(
        (item for item in items if item.kind == PET_BED),
        key=lambda item: (item.id != own_bed, item.id),
    )
    warm = sorted(
        (
            item
            for item in items
            if item.kind == ELECTRIC_BLANKET and item.id in blankets
        ),
        key=lambda item: item.id,
    )
    if not beds and not warm:
        return None
    free = next(
        (item for item in (*beds, *warm) if not seats.full(item, member.id)), None
    )
    if free is not None:
        return free
    return next(
        (
            item
            for item in items
            if item.kind in RUG_KINDS and not seats.full(item, member.id)
        ),
        None,
    )


CHORES = {
    "plant": "water_plant",
    "washer": "laundry",
    "dryer": "fold_laundry",
    "dishwasher": "load_dishwasher",
    "kitchen_counter": "wash_dishes",
    "bathtub": "bathe",
    "shower_booth": "bathe",
}
# A bath lasts one leisure turn, which is this many ticks.
BATH_TICKS = 2


# Shared leisure: first tick in the 53-tick cycle and how many ticks it lasts.
SHARED_WINDOWS = {
    "dining_table": (0, 3),
    "tea_table": (13, 3),
    "board_game": (26, 4),  # the last one puts the game away
    "game_console": (39, 3),
    "photo_booth": (8, 3),
    "home_theater": (46, 4),  # the last one is the applause at the end
    "dartboard": (3, 3),
    "karaoke": (17, 4),
    "puzzle_table": (30, 4),
    "floor_table": (50, 3),
}
# What each of two people does tick by tick. "win" stands for the result, which alternates.
SHARED_STEPS = {
    "photo_booth": (
        ("booth_pose", "booth_pose"),
        ("booth_heart", "booth_heart"),
        # One holds the strip of pictures, the other looks at it.
        ("booth_print", "booth_look"),
    ),
    "dartboard": (
        ("dart_throw", "dart_watch"),
        ("dart_watch", "dart_throw"),
        ("win", "win"),
    ),
    "karaoke": (
        ("karaoke_sing", "karaoke_clap"),
        ("karaoke_clap", "karaoke_sing"),
        ("karaoke_duet", "karaoke_duet"),
        ("karaoke_bow", "karaoke_bow"),
    ),
    "puzzle_table": (
        ("puzzle_sort", "puzzle_sort"),
        ("puzzle_place", "puzzle_find"),
        ("puzzle_find", "puzzle_place"),
        ("puzzle_done", "puzzle_done"),
    ),
}
# The same without company.
SOLO_STEPS = {
    "photo_booth": ("booth_pose", "booth_heart", "booth_print"),
    "dartboard": ("dart_throw", "dart_throw", "dart_bull"),
    "karaoke": ("karaoke_sing", "karaoke_sing", "karaoke_sing", "karaoke_bow"),
    "puzzle_table": ("puzzle_sort", "puzzle_place", "puzzle_place", "puzzle_done"),
}
# What one person can also enjoy without company.
SOLO_SHARED = ("game_console", "home_theater", "floor_table", *SOLO_STEPS)
# A meal cooked on a portable burner at the floor table: what two people do, then what one
# does alone. Stew and pork take turns by the cycle, so the dish stays the same when
# somebody joins or leaves in between.
FLOOR_MEALS = (
    (
        (("stew_cook", "stew_wait"), ("stew_eat", "stew_eat")),
        ("stew_cook", "stew_eat"),
    ),
    (
        (("pork_grill", "pork_wait"), ("pork_feed", "pork_taste")),
        ("pork_grill", "pork_eat"),
    ),
)
FLOOR_TIDY = ("floor_clear", "floor_wipe")
MEAL_TABLES = frozenset({"dining_table", "floor_table"})
# What is watched from the seats of the room instead of having its own.
SCREEN_KINDS = ("game_console", "home_theater")
# Furniture kinds with more than one seat. Every other kind has a single place.
SEAT_COUNTS = {
    "sofa": 2,
    "dining_table": 2,
    "tea_table": 2,
    "board_game": 2,
    "photo_booth": 2,
    "dartboard": 2,
    "karaoke": 2,
    "puzzle_table": 2,
    "floor_table": 2,
    kimjang.MAT: 2,
    pyeongsang.MAT: 2,
    holidays.MAT: 2,
    yutnori.MAT: 2,
    birthday.MAT: 2,
    christmas.TRIM.MAT: 2,
    christmas.GIFTS.MAT: 2,
    **{one.MAT: 2 for one in comforts.COMFORTS},
    pet_care.PET_FEEDER: 3,
}
MORI_SLEEP_FURNITURE = ("bed", "sofa")
HUMAN_SLEEP_FURNITURE = (*MORI_SLEEP_FURNITURE, "armchair")


COOKING_KINDS = frozenset(
    {"induction", "rice_cooker", "oven", "toaster", "microwave", "fruit_basket"}
)

# Rice with kimchi needs no cooking. Offered only while there is kimchi to take.
MEAL_KINDS = COOKING_KINDS | {kimjang.KIMCHI_FRIDGE}


def _new_meal(items, seats, who, slot, turn, seed, room_id, *, cooks, kimchi):
    """Begin a meal where the food is: at an appliance, else the fridge and counter.

    Only people (``cooks``) use the appliances, and only they are served from them.
    The appliance rotates from meal to meal.
    """
    before = slot - 1  # Nothing of it is committed yet: this slot is its first.
    free = [item for item in items if not seats.full(item, who)]
    sources = [
        item
        for item in free
        if cooks
        and item.kind in MEAL_KINDS
        and (kimchi or item.kind != kimjang.KIMCHI_FRIDGE)
    ]
    if sources:
        source = sources[(turn + seed) % len(sources)]
        return meals.Meal(
            before, 0, turn, room_id, (source.id,), source.id, source.kind
        )
    prep = tuple(
        item.id
        for kind in ("fridge", "kitchen_counter")
        if (item := next((i for i in free if i.kind == kind), None))
    )
    return meals.Meal(before, 0, turn, room_id, prep)


class _Seats:
    """Seat reservations of one plan evaluation, keyed by furniture ID.

    A furniture piece is free while at least one seat is left. Lying down on a
    sofa takes every seat, and is only possible while the sofa is empty.
    ``memory`` maps resident ID to the (furniture ID, seat) of the previous
    plan: a resident keeps that seat while it is free, and seats of residents
    not yet evaluated are held back from others, so sitters are not shuffled
    when someone gets up or a newcomer with a lower ID arrives.
    """

    def __init__(self, memory: dict[str, tuple[str, int]] | None = None) -> None:
        self.reactions = {}
        self.targets = {}
        self._used: dict[str, set[int]] = {}
        self._memory = dict(memory or {})
        self._lent: dict[str, str] = {}
        self.decision: Decision | None = None

    @staticmethod
    def count(item) -> int:
        return SEAT_COUNTS.get(item.kind, 1)

    def _held(self, item, who: str | None) -> set[int]:
        used = self._used.get(item.id, set())
        return {
            seat
            for rid, (fid, seat) in self._memory.items()
            if fid == item.id and rid != who and seat not in used
        }

    def done(self, who: str) -> None:
        """The resident is planned: their remembered seat is no longer held."""
        self._memory.pop(who, None)
        self._lent = {item: rid for item, rid in self._lent.items() if rid != who}

    def hold(self, item_id: str, who: str) -> None:
        """Keep the place somebody sleeps at until they are planned: lying down has no
        seat of its own to remember."""
        if all(kept != item_id for kept, _ in self._memory.values()):
            self._memory.setdefault(who, (item_id, 0))

    def lend(self, item_id: str, who: str) -> None:
        """Keep an object for whoever has its cloth or dustbin, until they are planned."""
        self._lent[item_id] = who

    def lent_away(self, item, who: str | None) -> bool:
        return self._lent.get(item.id, who) != who

    def full(self, item, who: str | None = None) -> bool:
        taken = self._used.get(item.id, set()) | self._held(item, who)
        full = len(taken) >= self.count(item) or (self._lent.get(item.id, who) != who)
        if full and self.decision:
            self.decision.record("seats_full", target_id=item.id)
        return full

    def empty(self, item, who: str | None = None) -> bool:
        empty = not self._used.get(item.id) and not self._held(item, who)
        if not empty and self.decision:
            self.decision.record("not_empty", target_id=item.id)
        return empty

    def take(self, item, who: str | None = None, *, whole: bool = False) -> int | None:
        """Reserve one seat (its index is returned) or, with whole, every seat."""
        used = self._used.setdefault(item.id, set())
        if whole:
            used.update(range(self.count(item)))
            return None
        remembered = self._memory.get(who)
        held = self._held(item, who)
        if remembered and remembered[0] == item.id and remembered[1] not in used:
            seat = remembered[1]
        else:
            seat = next(
                (
                    index
                    for index in range(self.count(item))
                    if index not in used and index not in held
                ),
                None,
            )
        if seat is None:
            return None
        used.add(seat)
        return seat if self.count(item) > 1 else None


class _Look:
    """Seats as they are, for asking what a rule would do without anybody sitting down."""

    def __init__(self, seats: _Seats) -> None:
        self._seats = seats

    def full(self, item, who=None) -> bool:
        decision, self._seats.decision = self._seats.decision, None
        full = self._seats.full(item, who)
        self._seats.decision = decision
        return full

    def take(self, item, who=None, *, whole=False) -> None:
        return None


def _sleep_spot(apartment, seats, who, room_id, kinds, *, local_only=False):
    """Prefer furniture kind, then a place nobody else is keeping, then the current
    room, then stable furniture ID."""
    return min(
        (
            item
            for item in apartment.furniture.values()
            if item.kind in kinds
            and item.room_id in apartment.spaces
            and (not local_only or item.room_id == room_id)
            and seats.empty(item, who)
        ),
        key=lambda item: (
            kinds.index(item.kind),
            seats.lent_away(item, who),
            item.room_id != room_id,
            item.id,
        ),
        default=None,
    )


def _armchair_activity(item, member) -> str:
    """Calm residents read in an armchair, everyone else (pets too) sits back."""
    if item.kind == "armchair" and member.personality == "calm":
        return "read" if member.kind not in PET_KINDS else "sit"
    return LEISURE_ACTIVITIES[item.kind]


def _comfortable_leisure_spot(
    items, seats, member, activity, target, lit, turn, *, lights=(), lux=None
):
    """Occasionally favor a quiet desk or sofa near a rug within the same activity.

    A nearby TV is a simple proxy for a potentially noisy reading corner.
    """
    if activity not in ("read", "sit") or target is None or turn % 5:
        return target
    candidates = [
        i
        for i in items
        if i.kind in LEISURE_ACTIVITIES
        and not seats.full(i, member.id)
        and _armchair_activity(i, member) == activity
    ]

    def near(a, b):
        return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= 1600

    if activity == "read" and (lit or not feelings.darkness(lux)):
        spots = [
            i
            for i in candidates
            if i.kind == "desk"
            and not any(near(i, other) for other in items if other.kind == "tv")
        ]
        if lit and len(spots) > 1:
            sources = tuple(lights)
            nearby = [i for i in spots if any(near(i, light) for light in sources)]
            spots = nearby or spots
    elif activity == "sit":
        spots = [
            i
            for i in candidates
            if i.kind == "sofa"
            and any(near(i, other) for other in items if other.kind in RUG_KINDS)
        ]
    else:
        spots = []
    return sorted(spots, key=lambda i: i.id)[turn % len(spots)] if spots else target


def _chore_options(
    items, free, member, log, slot, day, *, running, real_pots, taken, washed
):
    """Return a held chore, all chore furniture and jobs available to start.

    Items may span rooms. Keep each dishwasher's effect local to its kitchen,
    even when occupied. A claim outranks a new job, but never a real machine
    or a plant that has since acquired a sensor. The caller supplies free
    places and decides whether the resident has time for a new chore.
    """
    if member.kind in PET_KINDS:
        return None, [], []
    dishwashers = {i.room_id for i in items if i.kind == "dishwasher"}
    tasks, available = [], []
    held = None
    for item in free:
        activity = CHORES.get(item.kind)
        if not activity or item.id in real_pots or (washed and activity == "bathe"):
            continue
        paced = log is not None and activity in chores.PACED
        if (
            paced
            and item.id not in running
            and log.holds(activity, item.id, member.id, slot)
        ):
            held = (activity, item)
        if item.kind == "kitchen_counter" and item.room_id in dishwashers:
            continue
        tasks.append(item)
        if not paced or (
            # Do not begin a two-tick chore on the last tick before a meal.
            member.hunger - HUNGER_LOSS * MOVEMENT_SECONDS / 3600 >= MEAL_BELOW
            and item.id not in running
            and chores.key_of(activity, item.id) not in taken
            and log.open(activity, item.id, slot, day)
        ):
            available.append(item)
    return held, tasks, available


def _supply_job(free, slot, refill, tanks):
    """A low bowl on its turn, otherwise a tank in its maintenance window."""
    if slot // 2 % 2 == 0:
        for item in free:
            if item.id in refill:
                return REFILL_BOWL, item
    for item in free:
        if item.id in tanks:
            return tanks[item.id], item
    return None


def _bored_leisure(items, seats, member, slot):
    """What somebody badly bored does at once: an urgent need, not a free choice."""
    free = [i for i in items if not seats.full(i, member.id)]
    # A computer in use is still chosen when a free desk is left to read at.
    desk_free = any(item.kind in READING_KINDS for item in free)
    choices = [
        item
        for item in items
        if (item in free or (item.kind == "computer" and desk_free))
        and LEISURE_ACTIVITIES.get(item.kind) in FUN_ONLY
        and (member.kind not in PET_KINDS or item.kind in PET_LEISURE)
    ]
    if not choices:
        return "play", None
    turn = slot // 2
    favourites = [i for i in choices if i.kind in ("rug", "runner_rug", "table")]
    pool = favourites if favourites and turn % 5 != 3 else choices
    target = pool[turn % len(pool)]
    return _armchair_activity(target, member), target


def _bird_spots(home, space, win, lamp):
    """Find clear floor on the room side, in the same units as resident routes."""
    horizontal = win.side in ("north", "south")
    depth = space.height if horizontal else space.width
    back = (
        WINDOW_STAND_BACK
        if win.side in ("north", "west")
        else depth - WINDOW_STAND_BACK
    )
    center = win.offset + 0.5
    blockers = []
    for item in (*home.floor_items(), lamp):
        if (
            not item
            or item.room_id != space.id
            or home._placement_layer(item.kind) != "floor"
        ):
            continue
        width, height = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        blockers.append(
            (
                item.x * space.width / 100,
                item.y * space.height / 100,
                width / 2 + WATCH_RADIUS,
                height / 2 + WATCH_RADIUS,
            )
        )

    spots = []
    for along in (center, center - 0.5, center + 0.5):
        x, y = (along, back) if horizontal else (back, along)
        if min(x, y, space.width - x, space.height - y) < WATCH_RADIUS:
            continue
        if any(abs(x - bx) < dx and abs(y - by) < dy for bx, by, dx, dy in blockers):
            continue
        spots.append((100 * x / space.width, 100 * y / space.height))

    return spots


def _shared_leisure(home, slot, candidates, views, update_plan):
    """Replace only idle plans, once both people's higher priorities are known."""
    cycle, tick = divmod(slot, 53)
    kind = next(
        (
            k
            for k, (start, ticks) in SHARED_WINDOWS.items()
            if start <= tick < start + ticks
        ),
        None,
    )
    if not kind or not candidates:
        return
    phase = tick - SHARED_WINDOWS[kind][0]
    for room in {v["current_room_id"] for _, v in candidates}:
        items = [i for i in home.furniture.values() if i.room_id == room]
        if kind in MEAL_TABLES and {i.kind for i in items} >= MEAL_TABLES:
            # The dining table comes right after the floor table. Nobody eats twice in a
            # row: they take turns, two cycles each so that both dishes are cooked.
            floor_turn = (cycle - (kind == "dining_table")) // 2 % 2 == 0
            if floor_turn != (kind == "floor_table"):
                continue
        people = [(m, v) for m, v in candidates if v["current_room_id"] == room]
        pair = next(
            (
                [a, b]
                for n, a in enumerate(people)
                for b in people[n + 1 :]
                if connected(a[0], b[0])
            ),
            None,
        )
        if not pair and kind not in SOLO_SHARED:
            continue
        players = pair or people[:1]
        # Their ordinary seats can be reused. A sofa without a seat index is
        # occupied in full (nap). Keep all other plans, including TV viewers.
        ids = {m.id for m, _ in players}
        busy = {
            (v["furniture_id"], v["seat_index"]) for v in views if v["id"] not in ids
        }

        def free(item, seat=None, busy=busy):
            return (item.id, None) not in busy and (item.id, seat) not in busy

        tv = None
        if kind in SCREEN_KINDS:
            station = next((i for i in items if i.kind == kind and free(i)), None)
            watching = {v["tv_id"] for v in views if v["id"] not in ids}
            # A home theater is its own screen.
            tv = (
                station
                if kind == "home_theater"
                else next(
                    (
                        i
                        for i in items
                        if i.kind == "tv" and i.id not in watching and free(i)
                    ),
                    None,
                )
            )
            places = [
                (i, seat)
                for chair in ("sofa", "armchair", "chair")
                for i in items
                if i.kind == chair
                for seat in ((0, 1) if chair == "sofa" else (None,))
                if free(i, seat)
            ]
            if not station or not tv or not places:
                continue
            if len(places) == 1 and len(players) == 2:
                # If the only chair already has a sitter, let that person play.
                players = [
                    next(
                        (p for p in players if p[1]["furniture_id"] == places[0][0].id),
                        players[0],
                    )
                ]
                if any(
                    v["tv_id"] == tv.id and v["id"] != players[0][0].id for v in views
                ):
                    continue
        else:
            station = next(
                (i for i in items if i.kind == kind and free(i, 0) and free(i, 1)), None
            )
            if not station:
                continue
            places = [(station, 0), (station, 1)]
        for n, (member, view) in enumerate(players):
            item, seat = places[n]
            if kind == "dining_table":
                activity, step = "snack", "meal"
            elif kind == "tea_table":
                activity, step = ("drink", "tea") if phase < 2 else ("sit", "clear")
            elif kind == "floor_table":
                # Only the tick at the food feeds them.
                activity = ("play", "snack", "sit")[phase]
                together, alone = FLOOR_MEALS[cycle % 2]
                if phase == 2:
                    step = FLOOR_TIDY[n]
                elif len(players) == 2:
                    step = together[phase][n]
                else:
                    step = alone[phase]
            elif kind in SHARED_STEPS:
                activity = "play"
                if len(players) == 1:
                    step = SOLO_STEPS[kind][phase]
                else:
                    step = SHARED_STEPS[kind][phase][n]
                    if step == "win" and cycle % 2 != n:
                        step = "lose"
            elif kind == "home_theater":
                activity = "play"
                if phase == 0:
                    # Popcorn is shared within reach, on the same sofa.
                    together = len(players) == 2 and places[0][0].id == places[1][0].id
                    step = (
                        ("popcorn_share", "popcorn_take")[n] if together else "popcorn"
                    )
                elif phase == 2:
                    # A comedy and a scary film take turns.
                    step = "movie_laugh" if cycle % 2 else "movie_scare"
                else:
                    step = "movie" if phase == 1 else "movie_clap"
            elif phase == 3:
                activity, step = "sit", "clear"
            else:
                activity = "play"
                if phase == 2:
                    step = "win" if cycle % 2 == n else "lose"
                elif tv:
                    step = "console"
                else:
                    step = "move" if phase == n else "think"
            view.update(
                activity=activity,
                shared_step=step,
                shared_id=station.id,
                shared_peer_id=players[1 - n][0].id if len(players) == 2 else None,
                furniture_id=item.id,
                furniture_kind=item.kind,
                seat_index=seat,
                x=item.x,
                y=item.y,
                tv_id=tv.id if tv else None,
            )
            if update_plan:
                # A voluntary meal/game must not trigger the continuation
                # thresholds for an urgent hunger/fun recovery on the next read.
                member.planned_activity = {
                    "snack": "shared_meal",
                    "play": "shared_game",
                }.get(activity, activity)


# What two friends do together step by step at one piece of furniture, each in its season.
EVENTS = (
    kimjang,
    pyeongsang,
    *holidays.HOLIDAYS,
    yutnori,
    *birthday.PARTIES,
    *christmas.CHRISTMAS,
    *comforts.COMFORTS,
)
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


# What is left for something with a friend, or for one of the things to enjoy alone.
SHARED_LEAVES = EVENT_LEAVES - chores.PACED - {"listen"}


# What somebody in the middle of something with a friend was planned to do.
SHARED_PLANS = ("shared_game", "shared_meal", "drink")


def _shared_event(
    home, slot, event, run, people, views, update_plan, party=None, come=None
):
    """Show this tick of ``event`` for the two who can take part; return the run or None.

    ``people`` are free for it and ``run`` is the one under way. A later step needs the
    same two at the same mat; the first one takes the first pair by room and ID. For what
    one may do alone, too, ``party`` holds who may take part and whether they may come to
    a room from elsewhere. ``come`` says whether two may come to a prop that was laid
    out for them: nobody chose its room, so they are not expected to be there already.
    """
    phase = event.phase_of(slot)
    if phase is None:
        return None
    if run:
        mat = home.furniture.get(run["mat"]) or home.props.get(run["mat"])
        pairs = [[p for who in run["pair"] for p in people if p[0].id == who]]
        mats = [mat] if mat else []
    elif party:
        pairs, _ = party
        mats = home.floor_items()
    else:
        pairs = [
            [a, b]
            for n, a in enumerate(people)
            for b in people[n + 1 :]
            if connected(a[0], b[0])
        ]
        mats = home.floor_items()
    mats = sorted((i for i in mats if i.kind == event.MAT), key=lambda item: item.id)
    size = len(run["pair"]) if run else 2
    if party and not run:
        found = next(
            (
                (item, pair)
                for pair in pairs
                # A table in the room of whose birthday it is goes first.
                for item in sorted(
                    mats, key=lambda i: i.room_id != pair[0][1]["current_room_id"]
                )
                if party[1](item.room_id, pair)
                or all(view["current_room_id"] == item.room_id for _, view in pair)
            ),
            None,
        )
    else:
        found = next(
            (
                (item, pair)
                # Those who are there already go before those who have to come.
                for coming in (False, True)
                for item in mats
                for pair in pairs
                if len(pair) == size
                and (
                    come is not None
                    and item.id in home.props
                    and come(item.room_id, pair)
                    if coming
                    else all(
                        view["current_room_id"] == item.room_id for _, view in pair
                    )
                )
            ),
            None,
        )
    if not found:
        return None
    mat, pair = found
    if event is yutnori:
        steps = yutnori.steps_at(slot)
    elif len(pair) == 1:
        steps = (event.ALONE[phase],)
    else:
        steps = event.STEPS[phase]
    cast = []
    for n, (member, view) in enumerate(pair):
        item, seat, step = mat, n, steps[n]
        if step == "kimjang_store":
            taken = {v["furniture_id"] for v in views if v["id"] != member.id}
            fridge = next(
                (
                    i
                    for i in sorted(home.furniture.values(), key=lambda i: i.id)
                    if i.kind == kimjang.KIMCHI_FRIDGE
                    and i.room_id == mat.room_id
                    and i.id not in taken
                ),
                None,
            )
            if fridge:
                item, seat = fridge, None
            else:
                step = "kimjang_tidy"
        restful = step in pyeongsang.RESTFUL or step in comforts.RESTFUL
        meal = step in birthday.MEALS
        view.update(
            activity="rest" if restful else "snack" if meal else "play",
            shared_step=step,
            shared_id=mat.id,
            shared_peer_id=pair[1 - n][0].id if len(pair) == 2 else None,
            current_room_id=mat.room_id,
            furniture_id=item.id,
            furniture_kind=item.kind,
            seat_index=seat,
            opening_id=None,
            x=item.x,
            y=item.y,
            tv_id=None,
        )
        if event is birthday.DOL:
            view["dol_pick"] = birthday.pick_of(pair[0][0].id)
        if event is christmas.GIFTS:
            view["present"] = christmas.present_for(member.id)
        cast.append(
            {
                key: view.get(key)
                for key in (
                    "id",
                    "activity",
                    "furniture_id",
                    "seat_index",
                    "x",
                    "y",
                    "present",
                )
            }
            | {"step": step}
        )
        if update_plan:
            member.planned_activity = (
                "rest" if restful else "shared_meal" if meal else "shared_game"
            )
    return {
        "mat": mat.id,
        "pair": tuple(member.id for member, _ in pair),
        "slot": slot,
        "phase": phase,
        # What each tick showed, for the scene of the memory book.
        "trail": [
            tick for tick in (run or {}).get("trail", ()) if tick["phase"] < phase
        ]
        + [{"phase": phase, "cast": cast}],
    }


def _pair_friends(awake):
    """Pair only residents who ended up in the same room, keeping both poses."""
    for index, (member, view) in enumerate(awake):
        if view["social_peer_id"] is not None:
            continue
        for peer, other in awake[index + 1 :]:
            if (
                other["social_peer_id"] is None
                and view["current_room_id"] == other["current_room_id"]
                and connected(member, peer)
            ):
                view["social_peer_id"] = peer.id
                other["social_peer_id"] = member.id
                break


IDLE_PET = ("play", "rest", "groom")
# Seconds until a meal below which nobody lies down for a nap.
NAP_WORTH = 900


def _meal_soon(member) -> bool:
    """Whether they get up to eat before a nap would be worth lying down for."""
    left = member.hunger - MEAL_BELOW
    return 0 <= left < HUNGER_LOSS * NAP_WORTH / 3600


def _stroll_spot(who: str, slot: int) -> tuple[int, int]:
    """Where somebody walking about their room is: round it, a corner each tick."""
    corner = (sum(map(ord, who)) + slot) % 4
    aside = blake2b(f"{who}\x1f{slot}".encode(), digest_size=2).digest()
    return (
        (20 if corner in (0, 3) else 66) + aside[0] % 15,
        (24 if corner in (0, 1) else 64) + aside[1] % 13,
    )


def _pet_play_candidate(member, activity, furniture_kind, cat_phase) -> bool:
    """Only interrupt unoccupied floor time, rug play or a dog's cushion rest."""
    if member.kind in BALL_FETCHERS and furniture_kind == "dog_cushion":
        return True
    if furniture_kind is not None and furniture_kind not in RUG_KINDS:
        return False
    if pet_care.pair_step(member.kind, cat_phase) and activity in IDLE_PET:
        return True
    if member.kind == "cat":
        return cat_phase in (2, 3, 10, 18) and activity in IDLE_PET
    return member.kind.startswith("person_") and activity in ("play", "rest", "sweep")


def _pair_pet_play(apartment, candidates, slot, update_plan) -> None:
    """Match an idle person to one idle pet, after shared activities.

    A dog on its cushion is stroked. Otherwise a brush or leash whose tick it is comes
    first, and a cat without one plays with a wand.
    """
    if len(candidates) < 2:
        return
    people = {}
    toys = {}
    for item in sorted(apartment.furniture.values(), key=lambda item: item.id):
        if item.kind in ("cat_wand", "pet_brush", "leash_stand"):
            toys.setdefault((item.room_id, item.kind), []).append(item)
    pets = []
    for member, view in sorted(candidates, key=lambda pair: pair[0].id):
        if view["ball_step"] or view.get("shared_step"):
            continue
        if member.kind.startswith("person_"):
            people.setdefault(view["current_room_id"], []).append(view)
        else:
            pets.append(view)
    for pet in pets:
        room = pet["current_room_id"]
        if not people.get(room):
            continue
        care = pet_care.pair_step(pet["kind"], pet_care.phase_of(slot, pet["id"]))
        if pet["furniture_kind"] == "dog_cushion":
            item = apartment.furniture[pet["furniture_id"]]
            person_step, pet_step = "stroke", "nuzzle"
        elif care and toys.get((room, care[0])):
            item = toys[room, care[0]].pop(0)
            _, person_step, pet_step = care
        elif pet["kind"] == "cat" and toys.get((room, "cat_wand")):
            item = toys[room, "cat_wand"].pop(0)
            person_step, pet_step = "wave", "pounce"
        else:
            continue
        person = people[room].pop(0)
        for view, partner, step in (
            (person, pet, person_step),
            (pet, person, pet_step),
        ):
            view.update(
                furniture_id=item.id,
                furniture_kind=item.kind,
                x=item.x,
                y=item.y,
                seat_index=0 if view is pet else None,
                pet_step=step,
                activity="play",
                pet_partner_id=partner["id"],
            )
            if update_plan:
                # Count voluntary play without starting urgent fun recovery.
                apartment.residents[view["id"]].planned_activity = "shared_game"


def _claim_ball_pets(pets, people, balls, views) -> None:
    """Persons who were playing in a pet's room claim its chase or fetch.

    A chase is claimed by the first person (by ID) in the room, a fetch only by the
    person it was thrown by; the person's view then shows the ball step and the ball.
    Persons are patched here, after everyone is evaluated, so the order in which
    residents pick their places is the same with or without a ball."""
    for person_id, (room_id, view) in sorted(people.items()):
        for pet_id, entry in sorted(pets.items()):
            if (
                entry["claimed"]
                or entry["room"] != room_id
                or entry["step"] not in ("chase", "fetch")
                or entry["person"] not in (None, person_id)
                or (entry["person"] is None and entry["step"] != "chase")
            ):
                continue
            ball = balls[entry["ball"]]
            entry["claimed"], entry["person"] = True, person_id
            view.update(
                furniture_id=ball.id,
                furniture_kind=ball.kind,
                x=ball.x,
                y=ball.y,
                seat_index=None,
                ball_step="throw" if entry["step"] == "chase" else "wait",
                ball_partner_id=pet_id,
            )
            break


def _add_light_temperature(item: dict[str, Any], value: Any) -> None:
    """Forward the optional light color for rendering without persisting it."""
    if type(value) is int and 0 < value <= 100_000:
        item["color_temp_kelvin"] = value


def _listen_to_recitals(awake, urgent, views):
    """Residents with nothing else going on listen to a song played in their room.

    Only the outgoing view says so: their activity, seat and needs stay as planned.
    """
    for performer in views:
        if performer.get("music", {}).get("step") != "recital":
            continue
        for member, view in awake:
            if (
                together.eligible(member)
                and member.id not in urgent
                and view["current_room_id"] == performer["current_room_id"]
                and view["activity"] in ("rest", "sit", "window", "play")
                and not view.get("player", {}).get("reaction")
                and not view.get("event_id")
            ):
                view["listening_to"] = performer["id"]


# Parts of a resident that are not sent as they are: growth and creative work stay home,
# the dream and the trip have a short public view of their own.
_KEPT_HOME = frozenset({"growth", "creative", "sleep_dream", "outing", "relationship"})


def _copied(value):
    """Saved data (nested dicts and lists of plain values) as a copy of its own."""
    if isinstance(value, dict):
        return {key: _copied(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_copied(item) for item in value]
    return value


class SnapshotMixin(ChoiceMixin, SnowmanMixin, YardMixin):
    """Building the state snapshot sent to the frontend."""

    @staticmethod
    def _member_view(member) -> dict[str, Any]:
        """The saved resident as a snapshot sends it: internals of growth and stories stay home."""
        # Only what is sent is copied: this runs for everybody on every plan.
        view = {
            item.name: _copied(getattr(member, item.name))
            for item in fields(member)
            if item.name not in _KEPT_HOME
        }
        if project := creativity.project_view(member):
            view["project"] = project
        view["relationship"] = {
            key: _copied(value)
            for key, value in member.relationship.items()
            if key not in ("events", "story")
        }
        return view

    @callback
    def snapshot(self, now: float) -> dict[str, Any]:
        """Read the authoritative room for both camera views."""
        state = (
            self.hass.states.get(self.onboarding.light_id)
            if self.onboarding.light_id
            else None
        )
        season = self._record_season(now)
        events = self.events.view(now)
        self._mark_yard_visitor(events, now)
        if nest := self._nest_view(now):
            events["nest"] = nest
        return {
            "id": ROOM_ID,
            "world_id": self.world_id,
            "season": season,
            "events": events,
            "event_time": now,
            "weather_entity_id": self.weather_entity_id,
            "apartment": self._apartment_snapshot(now),
            "lamp": {
                "id": "lamp",
                "entity_id": self.onboarding.light_id,
                "name": state.name if state else self.onboarding.light_id,
                "state": self.light,
                "room_id": self.lamp_room_id or ROOM_ID,
                "position": list(self.lamp_position) if self.lamp_position else None,
                "hidden": self.lamp_hidden,
                **self._object_controls(self.onboarding.light_id),
            },
            "onboarding": {
                "state": self.onboarding.state,
                "light_id": self.onboarding.light_id,
            },
            "traces": [dict(trace) for trace in self.traces],
            "environment": self._environment_snapshot(),
            "environment_view": self.perceive(now).as_dict(),
            "room_sensors": self._sensor_readings(self._room_sensor_sources),
            "area_sensors": self._sensor_readings(self._area_sensor_sources),
            "local_date": dt_util.as_local(datetime.fromtimestamp(now, UTC))
            .date()
            .isoformat(),
            "journal": list(self.journal),
            "memories": list(self.memories),
            "newsletters": self.newsletters.view(now),
            "memory_book": self.memory_book.view(),
            "unlocks": sorted(self.unlocks),
            "requests": self._requests_snapshot(),
            "notices": self._notices_snapshot(),
            "request_settings": dict(self.request_settings),
        }

    def _room_temperatures(self) -> dict[str, float]:
        """Read temperature sensors and climate current_temperature per room in °C."""
        readings = self._room_temperature_readings(dt_util.utcnow().timestamp())
        return {
            room_id: reading.value
            for room_id, reading in readings.items()
            if reading.valid
        }

    def _weather_condition(self) -> str | None:
        reading = normalize_weather(self._weather_state(), dt_util.utcnow().timestamp())
        return reading.value if reading.valid else None

    def _environment_snapshot(self) -> dict[str, Any]:
        environment = {
            "room_temperatures": self._room_temperatures(),
            "weather": self._weather_condition(),
        }
        if any(item.kind == BATTERY_BOX for item in self.apartment.indoor_furniture()):
            # How many batteries are low somewhere, for the battery box's light; no names.
            environment["low_batteries"] = self._low_battery_count()
        return environment

    def _low_battery_count(self) -> int:
        return sum(
            1
            for domain in ("sensor", "binary_sensor")
            for state in self.hass.states.async_all(domain)
            if low_battery(state)
        )

    def _shade_shown_open(self, item_id: str, clock: datetime) -> bool:
        """Whether a curtain or blind object is drawn open right now."""
        stamp = getattr(self, "_shades", {}).get(item_id)
        if stamp and stamp[:2] == (clock.date().toordinal(), clock.hour):
            return stamp[1] == 7
        return 8 <= clock.hour <= 19

    def _virtual_shade(self, item) -> bool:
        """A curtain or blind with no real cover: only the drawing opens and shuts it."""
        return item.kind in housework.SHADES and not self.apartment.bindings.get(
            f"furniture:{item.id}", ""
        ).startswith("cover.")

    def _window_spots(self, space, window) -> list[tuple[float, float]]:
        """Clear floor at a window, the same spots a visiting bird is watched from."""
        return _bird_spots(self.apartment, space, window, self._placed_lamp())

    @staticmethod
    def _device_activity(item, state) -> str | None:
        """The read-only reaction an item's bound entity state calls for, if any.

        Unavailable and unknown states never react. A heat-only climate (a boiler or
        floor heating: no cooling, fan or dry mode and no fan speeds) warms the floor
        instead of moving air.
        """
        # A feeder or litter box (a "vacuum" one too) only shows its own look (HA-13).
        if item.kind in pet_devices.LINK_DOMAINS:
            return None
        # A water heater says nothing about a bath being run (HA-14).
        if state.domain == water_heater.HEATER_DOMAIN:
            return None
        # A leak or smoke sensor on an appliance says nothing about its running.
        if state.state in NO_REAL_STATE or is_hazard(state):
            return None
        domain, value = state.domain, state.state
        if item.kind == "thermostat":
            # A boiler controller never produces airflow, even without hvac_modes.
            if (
                domain == "climate"
                and value not in ("off", "cool", "fan_only", "dry")
                and thermostat_action(state)[0] == "heating"
            ):
                return "warm_floor"
            return None
        if item.kind == HEATER:
            # A heater only ever warms hands: a switch that is on, or a climate that is
            # heating (not idle or off). Any other entity of the device says nothing.
            if domain == "switch" and value == STATE_ON:
                return "warm_hands"
            if (
                domain == "climate"
                and value == "heat"
                and state.attributes.get("hvac_action") not in ("idle", "off")
            ):
                return "warm_hands"
            return None
        if domain == "vacuum" and vacuum_phase(domain, value) == "cleaning":
            return "vacuum"
        if item.kind == "tv":
            return "tv" if value in ("playing", "on") else None
        if item.kind == HUMIDIFIER:
            return (
                "enjoy_mist"
                if domain in ("humidifier", "switch")
                and value == "on"
                and state.attributes.get("device_class") != "dehumidifier"
                else None
            )
        if item.kind == "turntable" and domain == "switch" and value == STATE_ON:
            return "music"
        if domain == "media_player" and value == "playing":
            return "music"
        if item.kind == "air_purifier" and domain in ("fan", "switch"):
            return "fresh_air" if value == "on" else None
        if domain == "fan" and value == "on":
            return "airflow"
        if domain == "switch" and item.kind in FAN_KINDS and value == "on":
            return "airflow"
        if domain == "climate" and value in ("cool", "heat", "fan_only"):
            if state.attributes.get("hvac_action") in ("idle", "off"):
                return None
            if value == "heat":
                modes = state.attributes.get("hvac_modes")
                if (
                    isinstance(modes, (list, tuple))
                    and modes
                    and not state.attributes.get("fan_modes")
                    and not set(modes)
                    & {"cool", "fan_only", "heat_cool", "auto", "dry"}
                ):
                    return "warm_floor"
            return "airflow"
        return None

    def _contact(self, key):
        signal = self._roles.get(key, {}).get("door")
        entity_id = signal.entity_id if signal else self.apartment.bindings.get(key)
        state = self.hass.states.get(entity_id) if entity_id else None
        if (
            state
            and state.attributes.get("device_class") in (None, "door", "opening")
            and door_open(state.domain, state.state)
        ):
            return state
        return None

    def _ringing(self, key, state, now):
        if not doorbell_ringing(state, now):
            return False
        return state.domain == "event" or self._bell_edges.get(key) == (
            state.entity_id,
            state.last_changed.timestamp(),
        )

    def _appliance_reaction(self, member, room_items, seats, now: float):
        """The read-only reaction of a resident to a bound appliance in this room, if any.

        Returns (activity, item) or None. Unloading a finished machine and peeking into an
        open fridge are single-person chores of people only: the item is reserved here, and
        a second person (or a pet) just carries on. Running cycles compete with
        other ambient reactions in _resident_device_reaction.
        """
        pet = member.kind in PET_KINDS
        for item in room_items:
            if item.kind in ("fridge", WATER_PURIFIER):
                state = self._contact(f"furniture:{item.id}")
                if (
                    not pet
                    and state
                    and 0 <= now - state.last_changed.timestamp() <= FRIDGE_PEEK_WINDOW
                    and not seats.full(item, member.id)
                ):
                    if item.kind == WATER_PURIFIER:
                        # The existing exclusive drink assignment reserves this seat.
                        return feelings.DRINK_ACTIVITY, item
                    seats.take(item, member.id, whole=True)
                    return PEEK_FRIDGE, item
                continue
            if item.kind not in UNLOAD_ACTIVITIES:
                continue
            phase = cycles.current(self, f"furniture:{item.id}", now)
            if (
                phase == DONE
                and not pet
                and not seats.full(item, member.id)
                and self._cycles[f"furniture:{item.id}"].may_unload(member.id, now)
            ):
                seats.take(item, member.id, whole=True)
                return UNLOAD_ACTIVITIES[item.kind], item
        return None

    def _notice_context(
        self, now: float, weather: str | None, local_day: int, minute: int
    ) -> dict[str, Any] | None:
        """What each notice object in the home says right now, from states and the clock alone.

        None when the home has no notice object. Otherwise the IDs of the objects that are due
        for a reaction (``ring``, ``mail``, ``calendar`` mapping to its step, ``umbrella``,
        ``batteries``, ``panel``) and, per room, the alarm clock that is ringing (``alarms``).
        Nothing is read from an entity but its state, a few attributes that are booleans or
        device classes, and ``last_changed``; no text of any entity is looked at.
        """
        items = sorted(
            (
                item
                for item in self.apartment.indoor_furniture()
                if item.kind in NOTICE_KINDS and item.room_id in self.apartment.spaces
            ),
            key=lambda item: item.id,
        )
        if not items:
            return None
        context: dict[str, Any] = {
            "ring": set(),
            "mail": set(),
            "calendar": {},
            "alarms": {},
            "umbrella": set(),
            "batteries": set(),
            "panel": set(),
        }
        low_batteries: int | None = None
        for item in items:
            entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
            state = self.hass.states.get(entity_id) if entity_id else None
            if item.kind == DOORBELL:
                # Never faked: an unbound or silent doorbell does not ring.
                if self._ringing(f"furniture:{item.id}", state, now):
                    context["ring"].add(item.id)
            elif item.kind == MAILBOX:
                if mailbox_usable(state):
                    if mail_waiting(state, now):
                        context["mail"].add(item.id)
                elif day_window(
                    item.id,
                    local_day,
                    minute,
                    start=VIRTUAL_MAIL_WINDOW[0],
                    spread=VIRTUAL_MAIL_WINDOW[1],
                    length=VIRTUAL_MAIL_WINDOW[2],
                ):
                    context["mail"].add(item.id)
            elif item.kind == WALL_CALENDAR:
                phase = calendar_phase(state)
                if phase:
                    if _ambient_due(item.id, now, LOOK_CALENDAR):
                        context["calendar"][item.id] = (
                            "special" if phase == "all_day" else None
                        )
                elif (
                    state is None
                    or state.domain != "calendar"
                    or state.state in NO_REAL_STATE
                ) and day_window(
                    item.id,
                    local_day,
                    minute,
                    start=VIRTUAL_CALENDAR_WINDOW[0],
                    spread=VIRTUAL_CALENDAR_WINDOW[1],
                    length=VIRTUAL_CALENDAR_WINDOW[2],
                    salt="calendar",
                ):
                    context["calendar"][item.id] = None
            elif item.kind == ALARM_CLOCK:
                # Never faked either: without a bound alarm time nobody is woken.
                if alarm_ringing(state, now):
                    context["alarms"].setdefault(item.room_id, item)
            elif item.kind == UMBRELLA_STAND:
                condition = weather
                if (
                    state is not None
                    and state.domain == "weather"
                    and state.state not in NO_REAL_STATE
                ):
                    condition = state.state
                if condition in feelings.WET_WEATHER and _ambient_due(
                    item.id, now, TAKE_UMBRELLA
                ):
                    context["umbrella"].add(item.id)
            elif item.kind == BATTERY_BOX:
                if low_batteries is None:
                    low_batteries = self._low_battery_count()
                if low_batteries and _ambient_due(item.id, now, CHECK_BATTERIES):
                    context["batteries"].add(item.id)
            elif item.kind == SMART_PANEL and any(
                day_window(
                    item.id,
                    local_day,
                    minute,
                    start=start,
                    spread=spread,
                    length=length,
                    salt=str(index),
                )
                for index, (start, spread, length) in enumerate(VIRTUAL_PANEL_WINDOWS)
            ):
                context["panel"].add(item.id)
        return context

    @staticmethod
    def _notice_reaction(member, room_items, seats, notices):
        """The notice reaction of a resident to the objects of this room, if any.

        Returns (activity, item, step) or None. A doorbell makes every pet look up; people
        (and robots) take one reaction at a time per object, the first of them in resident-ID
        order, so a second person simply carries on. The order of the objects is the order of
        ``NOTICE_KINDS``: the doorbell, the mailbox, the calendar, the umbrella stand, the
        battery box, the panel.
        """
        if notices is None:
            return None
        pet = member.kind in PET_KINDS
        for item in sorted(
            (item for item in room_items if item.kind in NOTICE_KINDS),
            key=lambda item: (NOTICE_KINDS.index(item.kind), item.id),
        ):
            step = None
            if item.kind == DOORBELL and item.id in notices["ring"]:
                if pet:
                    return PET_ALERT, item, None
                activity = ANSWER_DOOR
            elif pet:
                continue
            elif item.kind == MAILBOX and item.id in notices["mail"]:
                activity = CHECK_MAIL
            elif item.kind == WALL_CALENDAR and item.id in notices["calendar"]:
                activity, step = LOOK_CALENDAR, notices["calendar"][item.id]
            elif item.kind == UMBRELLA_STAND and item.id in notices["umbrella"]:
                activity = TAKE_UMBRELLA
            elif item.kind == BATTERY_BOX and item.id in notices["batteries"]:
                activity = CHECK_BATTERIES
            elif item.kind == SMART_PANEL and item.id in notices["panel"]:
                activity = CHECK_PANEL
            else:
                continue
            if seats.full(item, member.id):
                continue
            seats.take(item, member.id, whole=True)
            return activity, item, step
        return None

    def _robot_in_phase(self, room_items, phase: str):
        """The first robot vacuum (by ID) of this room whose bound vacuum is in ``phase``,
        as (item, state), or None."""
        for item in sorted(room_items, key=lambda item: item.id):
            if item.kind != ROBOT_VACUUM:
                continue
            entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
            state = self.hass.states.get(entity_id) if entity_id else None
            if state and vacuum_phase(state.domain, state.state) == phase:
                return item, state
        return None

    def _dustbin_in_reach(self, item) -> bool:
        """Whether an object can be used now: a robot vacuum only while it stands in its dock.

        One that follows a real vacuum is there when that says so; without a usable
        state nobody knows where it is.
        """
        if item.kind != ROBOT_VACUUM:
            return True
        entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
        if not entity_id:
            return True
        state = self.hass.states.get(entity_id)
        return bool(state) and vacuum_phase(state.domain, state.state) == DOCKED

    def _pet_vacuum_reaction(self, member, room_items, seats, now: float):
        """What a pet does while a robot vacuum of its room cleans, as
        (activity, item, spot, tree) or None: cats and foxes keep away (a cat tree for a
        cat, a free pet bed, else the farthest corner as a spot in percent), dogs follow."""
        found = self._robot_in_phase(room_items, CLEANING)
        if found is None:
            return None
        robot = found[0]
        if member.kind in VACUUM_CHASE_KINDS:
            if _ambient_due(robot.id, now, CHASE_VACUUM):
                return CHASE_VACUUM, robot, None, False
            return None
        if member.kind not in VACUUM_FLEE_KINDS or not _ambient_due(
            robot.id, now, FLEE_VACUUM
        ):
            return None
        places = (
            sorted(
                (item for item in room_items if item.kind == CAT_TREE),
                key=lambda item: item.id,
            )
            if member.kind == "cat"
            else []
        )
        for item in places:
            if not seats.full(item, member.id):
                seats.take(item, member.id)
                return FLEE_VACUUM, item, None, True
        for item in sorted(
            (item for item in room_items if item.kind == PET_BED),
            key=lambda item: item.id,
        ):
            if not seats.full(item, member.id):
                seats.take(item, member.id)
                return FLEE_VACUUM, item, None, False
        corner = max(
            VACUUM_CORNERS,
            key=lambda c: (c[0] - robot.x) ** 2 + (c[1] - robot.y) ** 2,
        )
        return FLEE_VACUUM, None, corner, False

    def _error_robot(self, room_items, now: float):
        """The robot vacuum of this room that is in an error that wants a hand now, or None."""
        found = self._robot_in_phase(room_items, ERROR)
        if found is None:
            return None
        age = now - found[1].last_changed.timestamp()
        return found[0] if VACUUM_HELP_DELAY <= age <= VACUUM_HELP_WINDOW else None

    def _member_device_reaction(self, member, items, windows, now: float, seats):
        """The device reaction of one resident as (activity, item, window, spot, tree).

        A pet never just watches a cleaning vacuum: it flees or chases (or, asleep, ignores it).
        """
        # Only a robot vacuum object makes a pet flee or chase; any other bound vacuum is
        # watched as before.
        pet = member.kind in PET_KINDS and self._robot_in_phase(items, CLEANING)
        if pet and (reaction := self._pet_vacuum_reaction(member, items, seats, now)):
            activity, item, spot, tree = reaction
            return activity, item, None, spot, tree
        reaction = self._resident_device_reaction(
            items, windows, now, skip_vacuum=bool(pet), member=member, seats=seats
        )
        return (*reaction, None, False) if reaction else None

    def _resident_device_reaction(
        self,
        room_items,
        room_windows,
        now,
        *,
        skip_vacuum=False,
        member=None,
        seats=None,
    ):
        """Rank eligible targets without changing history on snapshot reads."""
        choices = []
        pet = member and member.kind in PET_KINDS
        human = not member or member.kind.startswith("person_")
        for item in (*room_items, *room_windows):
            window = item in room_windows
            key = f"opening:{item.id}" if window else f"furniture:{item.id}"
            bound, kind, entity, role, platform = devices.source(self, key, item.kind)
            if not bound:
                continue
            state = self.hass.states.get(entity)
            edge = self._device_edges.get(key)
            flash = edge.current(now) if edge and edge.source[0] == bound else None
            if not state or state.state in NO_REAL_STATE:
                continue
            activity = devices.running_activity(
                self, item, key, state, role, platform, human, now
            )
            if flash == "window" and not (
                room_windows
                and self._exposure_context(now, self._weather_condition())["bright"]
            ):
                flash = None
            if flash == "device_start" and activity in (
                "tv",
                "watch_game",
                "warm_floor",
                "warm_hands",
            ):
                # Gathering at the screen or approaching the warmth is the start pose.
                flash = activity
            if activity == "vacuum":
                flash = None
            if (
                flash == "device_start"
                and member
                and edge.observer
                and edge.observer != member.id
            ):
                continue
            if flash and (human or pet and flash != "cooking_done"):
                activity = flash
            elif activity not in ("vacuum", "watch_cover") and not _ambient_due(
                item.id, now, activity
            ):
                continue
            if not activity or (skip_vacuum and activity == "vacuum"):
                continue
            if not human:
                # Pets, the robot and Mori have no motion of their own for these.
                activity = media.stored(activity)
            if not human and activity in devices.HUMAN_ONLY:
                continue
            if not human and not pet and activity in ("watch_cover", "device_start"):
                continue
            if pet:
                activity = devices.PET_ACTION.get(activity, activity)
            limit = 1 if activity in ("cooking_done", "device_start") else 2
            if activity in SCREEN_REACTIONS:
                if (
                    seats
                    and seats.full(item, member.id)
                    and not any(
                        i.kind in ("sofa", "armchair", "chair")
                        and not seats.full(i, member.id)
                        for i in room_items
                    )
                ):
                    continue
            elif (
                seats
                and activity not in ("music", "music_nod", "pet_groove", "vacuum")
                and seats.reactions.get(entity, 0) >= limit
            ):
                continue
            # Replay the pre-turn ranking throughout both slots and on preview reads.
            last, previous = self._device_recent.get(entity, (-1, -1))
            recent = previous if last == int(now // 110) else last
            priority = 0 if flash else 1 if activity in ("vacuum", "watch_cover") else 2
            choices.append(((priority, recent, key), activity, item, window, entity))
        if not choices:
            return None
        _, activity, item, window, entity = min(choices, key=lambda c: c[0])
        if seats:
            seats.reactions[entity] = seats.reactions.get(entity, 0) + 1
            seats.targets[member.id] = (entity, activity)
        if activity == "window" and not window:
            return activity, None, room_windows[0]
        return (activity, None, item) if window else (activity, item, None)

    def _watch_bird(self, scene, awake, urgent, plans, confirms):
        """Offer two free spots after ordinary claims. Only a tick takes on a new watcher."""
        home = self.apartment
        win = home.openings.get(scene.target)
        if not win or win.room_id != scene.room or win.kind != "window":
            return
        space = home.spaces[scene.room]
        spots = _bird_spots(home, space, win, self._placed_lamp())

        def distance(plan, spot):
            return (
                ((plan["x"] - spot[0]) * space.width / 100) ** 2
                + ((plan["y"] - spot[1]) * space.height / 100) ** 2
            ) ** 0.5

        roles = {who: role for role, who in scene.roles.items()}
        available = ["lead", "companion"]
        for member, plan in sorted(
            awake,
            key=lambda pair: (
                pair[0].id not in roles,
                pair[0].kind != "cat",
                pair[0].id,
            ),
        ):
            if not available or not spots:
                break
            if (
                plan["current_room_id"] != scene.room
                or member.id in urgent
                or plan["social_peer_id"]
                or plan["player"]["reaction"]
                or plan["furniture_id"]
                or plan["activity"] not in ("rest", "window", "play", "groom")
                or (not confirms and member.id not in roles)
                or (
                    member.kind == "cat"
                    and distance(plan, spots[0]) > CAT_NOTICE_DISTANCE
                )
            ):
                continue
            for spot in spots:
                if any(
                    other is not plan
                    and other["current_room_id"] == scene.room
                    and distance(other, spot) < 2 * WATCH_RADIUS - 1e-9
                    for other in plans
                ):
                    continue
                role = roles.get(member.id, available[0])
                available.remove(role)
                plan.update(
                    activity="window",
                    opening_id=win.id,
                    x=spot[0],
                    y=spot[1],
                    event_id=scene.id,
                    event_role=role,
                )
                break

    def _start_project(self, member, drawn, room_id, now):
        goal = creativity.start(member, drawn)
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=room_id,
            event="resident_project_started",
            detail=goal.kind,
        )
        return goal

    def _project_places(self, room_id, room_items, member):
        """Desks of this room, then planters and stoves here before other rooms.

        A writing or a picture already under way is also worth walking to a desk
        in another room for, or it would wait until its owner happened to be
        there. A new one is still only begun at a desk in the resident's room.
        """
        desks = [i for i in room_items if i.kind == "desk"]
        goal = member.creative.goal
        resumed = goal is not None and goal.field in creativity.DESK
        rooms = self._visit_rooms()
        wanted = {
            kind
            for task in creativity.TASKS.values()
            if task.field not in creativity.DESK or resumed
            for kind in task.furniture
        }
        others = sorted(
            (
                i
                for i in self.apartment.indoor_furniture()
                if i.kind in wanted and i not in desks and i.room_id in rooms
                if i.room_id == room_id or not member.refuge
            ),
            key=lambda i: (i.room_id != room_id, i.room_id, i.id),
        )
        return desks + others

    def _commit_unloading(self, plans, now):
        if not self._cycles:
            return
        owners = {
            f"furniture:{plan['furniture_id']}": plan["id"]
            for plan in plans
            if plan.get("activity") == UNLOAD_ACTIVITIES.get(plan.get("furniture_kind"))
            and plan.get("furniture_id")
        }
        for key, cycle in self._cycles.items():
            cycle.commit(owners.get(key), now)

    def _plan_residents(self, now: float, lit_rooms=None) -> list[dict[str, Any]]:
        """Update deterministic resident activity plans without building a snapshot."""
        lit_rooms = self._lit_rooms() if lit_rooms is None else lit_rooms
        return self._evaluate_residents(now, lit_rooms, update_plan=True)

    def _read_plan(self, now: float) -> list[dict[str, Any]]:
        """The stored plan as a copy of its own, with each resident as they are now.

        The plan is not made again, so reading it changes nothing.
        """
        plan, urgent = self._plan
        views = deepcopy(plan)
        for view in views:
            # Mood and memories settle after a view is made.
            member = self.apartment.residents[view["id"]]
            fresh = self._member_view(member)
            # The plan's "comfort" is its own word for the room, not the need.
            del fresh["comfort"]
            view.update(fresh, needs=self._needs_view(member))
        self.conversations.annotate(views, urgent, now)
        return views

    def _night_of(self, now: float) -> int:
        """The night a moment belongs to: from one local noon to the next."""
        local = dt_util.as_local(datetime.fromtimestamp(now - 43200, UTC))
        return local.date().toordinal()

    def _note_night_sleep(self, resident_id: str, asleep: bool, now: float) -> None:
        """Remember a sleep of this night; kept in memory only.

        Whoever is noted goes back to sleep until morning after an interruption. A
        restart takes it up again from the saved plan (see ``_restore_world``).
        """
        if not asleep or not is_night(
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).hour
        ):
            return
        if getattr(self, "_night_sleep", None) is None:
            self._night_sleep = {}
        self._night_sleep[resident_id] = self._night_of(now)

    @staticmethod
    def _needs_view(member) -> dict[str, int]:
        return {
            need: round(getattr(member, need))
            for need in ("energy", "hunger", "fun", "comfort")
        }

    def _resident_members_snapshot(
        self, now: float, lit_rooms: set[str]
    ) -> list[dict[str, Any]]:
        """Compute live room, furniture target and activity for added residents."""
        throw = self._throw
        if throw and not throw["started"] <= now < throw["ends"]:
            self._throw = throw = None
        if not self.apartment.residents:
            self._throw = None
            return []
        self._advance_world(now, lit_rooms=lit_rooms)
        plans = self._read_plan(now)
        for plan in plans:
            creativity.scene_view(self.apartment, plan)
        if throw:
            self._throw = throw_site(
                self.apartment,
                self._placed_lamp(),
                self.events.active,
                plans,
                throw["room"],
                throw["x"],
                throw["y"],
                now,
                throw,
            )
            if self._throw:
                pet = next(p for p in plans if p["id"] == throw["pet"])
                space = self.apartment.spaces[throw["room"]]
                pet.update(
                    activity="play",
                    opening_id=None,
                    x=throw["x"],
                    y=throw["y"] - 25 / space.height,
                )
        self._stage_looks(plans, now)
        # Those who are out are shown, but never planned (see outings.py).
        plans.extend(
            self._away_view(member, now)
            for member in self.apartment.residents.values()
            if not outings.at_home(member, now)
        )
        # Those in the yard too: nothing indoors may choose them or move them.
        plans.extend(self._yard_views(now))
        return plans

    def _evaluate_residents(
        self,
        now: float,
        lit_rooms: set[str],
        *,
        update_plan: bool,
        parcel_candidates=None,
        event_tick=False,
        decisions=None,
        conversation_turn=None,
    ) -> list[dict[str, Any]]:
        """Evaluate live room, furniture target and activity for added residents."""
        if not self.apartment.residents:
            if update_plan:
                self._plan = ([], set())
            self._urgent = set()
            return []
        if update_plan:
            self._advance_yard(now)
        # The sensors of every room are grouped from the bindings once per evaluation.
        self._bound_cache = self._bound_by_room()
        try:
            result = self._evaluate_all(
                now,
                lit_rooms,
                update_plan=update_plan,
                parcel_candidates=parcel_candidates,
                event_tick=event_tick,
                decisions=decisions,
                conversation_turn=conversation_turn,
            )
        finally:
            self._bound_cache = None
        if update_plan:
            self._plan = (deepcopy(result), self._urgent)
        return result

    def _evaluate_all(
        self,
        now: float,
        lit_rooms: set[str],
        *,
        update_plan: bool,
        parcel_candidates=None,
        event_tick=False,
        decisions=None,
        conversation_turn=None,
    ) -> list[dict[str, Any]]:
        """Evaluate every resident (the bindings are grouped by the caller)."""
        temp_readings = self._room_temperature_readings(now)
        humidity_readings = self._room_humidity_readings(now)
        lux_readings = self._room_illuminance_readings(now)
        air_readings = self._air_readings(now)
        if update_plan:
            self._drop_air_holds()
        weather = self._weather_condition()
        exposure = self._exposure_context(now, weather) if update_plan else None
        space_ids = self._visit_rooms()
        result: list[dict[str, Any]] = []
        # A publish after a commit must not immediately roll another choice.
        previous_at, turns, prior_seats = self._activity_input
        # Whoever is out takes no part in anything here (see outings.py), and
        # nor does whoever is out in the yard (see yard.py).
        outside = self._yard_guests(now)
        present = {
            who: member
            for who, member in self.apartment.residents.items()
            if outings.at_home(member, now) and who not in outside
        }
        slot_base = int(now // MOVEMENT_SECONDS)
        same_tick = (
            previous_at is not None and previous_at // MOVEMENT_SECONDS == slot_base
        )
        # Reads replay the last plan's seats and schedule throughout its slot.
        # A live replan later in that slot can still advance a timed hold.
        replay_input = (
            same_tick
            and (not update_plan or previous_at == now)
            and self._activity_turns.keys() == present.keys()
        )
        decision_at = previous_at if replay_input else now
        if not replay_input:
            turns = self._activity_turns
        # Arrivals change the seat order, but do not restart anybody else's tick.
        before = self._activity_before if same_tick else {}
        ended_refuges = set()
        activity_before = {
            who: before.get(who, member.planned_activity)
            for who, member in present.items()
        }
        simulation_seed = getattr(self, "_simulation_seed", 0)
        # Each one's choice for this tick, for those whose time is their own.
        picks = {}
        occupied_rooms = frozenset(
            room
            for room, reading in self._occupied_readings(now).items()
            if reading.value
        )
        runs = {}
        cooking = {}
        previous_meals = getattr(self, "_cooking", {})
        meal_turns = getattr(self, "_meal_turns", None)
        if meal_turns is None:
            meal_turns = self._meal_turns = {}
        previous_runs = getattr(self, "_housework", {})
        real_pots = linked_pots(self.apartment)
        shades = dict(getattr(self, "_shades", {}))
        lids = dict(getattr(self, "_lids", {}))
        occupied: dict[str, set[tuple[int, int]]] = {}
        # Replay the same seat inputs during a shared turn. A freed sofa seat
        # can otherwise turn an armchair reader into an invitee on a panel read.
        seat_input = (
            prior_seats
            if replay_input
            else self._held_seats(getattr(self, "_seat_memory", None), present, now)
        )
        replay = getattr(self, "_shared_seat_input", None)
        if replay and replay[0] == slot_base and replay[1] == present.keys():
            seat_input = replay[2]
        seats = _Seats(seat_input)
        if seat_input:
            for departed in seat_input.keys() - present.keys():
                seats.done(departed)
        # Humidifiers with no usable real state do their chore in a shared window.
        tanks: dict[str, str] = {}
        for item in self.apartment.indoor_furniture():
            if item.kind != HUMIDIFIER:
                continue
            entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
            state = self.hass.states.get(entity_id) if entity_id else None
            if (state is None or state.state in NO_REAL_STATE) and _tank_due(
                item.id, slot_base // 2
            ):
                tanks[item.id] = (
                    EMPTY_TANK
                    if self._humidifier_role(item) == "dehumidifier"
                    else REFILL_WATER
                )
        # Electric blankets a pet may curl up on: switched on, or not connected to anything.
        warm_blankets = frozenset(
            item.id
            for item in self.apartment.indoor_furniture()
            if item.kind == ELECTRIC_BLANKET and self._blanket_usable(item)
        )
        heat_phases = {
            resident_id: index % feelings.HEAT_REST_PHASES
            for index, resident_id in enumerate(sorted(self.apartment.residents))
        }

        # Pet bowls. ``levels`` is this evaluation's view of the food left: it takes in
        # what the residents evaluated so far eat or pour, for reads as well as plan
        # ticks, but only a plan tick stores it. ``bowl_log`` remembers (not saved) who
        # ate or poured in the current slot, so a plan evaluated again within the same
        # slot - a snapshot, a command - neither eats twice nor changes its mind.
        bowl_items = {
            item.id: item
            for item in self.apartment.indoor_furniture()
            if item.kind == "pet_bowl"
        }
        levels = {key: self.apartment.bowl_level(key) for key in bowl_items}
        bowl_log = getattr(self, "_bowl_log", None)
        if bowl_log is None:
            bowl_log = self._bowl_log = {}
        bowl_meals: dict[str, set[str]] = {}
        pours: dict[str, str] = {}

        # Pet beds. ``bed_log`` (not saved) remembers each pet's last sleep at a pet
        # bed: {pet ID: {"bed", "state" ("sleep" or "stretch"), "since", "last",
        # "prev"}}, with plan slots as the clock. Every decision of a slot is taken
        # from the record as it stood before the slot (``prev`` once the slot has
        # written its own), and the first plan tick of a slot that has something to
        # record writes it and freezes it: later re-plans of the slot (each read of
        # the world advances needs and plans again, which can flip a pet between
        # asleep and awake within one slot) never rewrite it, so a pet cannot
        # circle or stretch twice in a row. What a re-plan of the same slot shows
        # can still differ from the first (it may wake, or not), as for any
        # activity; the step it shows is always the one the record gives.
        pet_beds = {
            item.id: item
            for item in self.apartment.indoor_furniture()
            if item.kind == PET_BED
        }
        bed_log = getattr(self, "_bed_log", None)
        if bed_log is None:
            bed_log = self._bed_log = {}
        bed_updates: dict[str, dict | None] = {}
        # The last slot each pet was shown asleep in a pet bed, by the slot's latest
        # plan: a stretch follows only a sleep that was seen.
        bed_seen = getattr(self, "_bed_seen", None)
        if bed_seen is None:
            bed_seen = self._bed_seen = {}

        def bed_record(res) -> dict | None:
            """The pet's sleep record as it stood before this slot."""
            entry = bed_log.get(res.id)
            if entry and entry["last"] == slot_base:
                entry = entry["prev"]
            if entry and entry["bed"] in pet_beds:
                return entry
            return None

        def sleeping_run(res) -> dict | None:
            """The pet's sleep at a pet bed that reaches into this slot, if any.

            A pet whose last plan still says it sleeps keeps its run over a few
            missed plan ticks (a late timer), so it does not circle afresh."""
            entry = bed_record(res)
            if not entry or entry["state"] != "sleep":
                return None
            asleep = activity_before.get(res.id, res.planned_activity) in (
                "sleep",
                "nap",
            )
            if entry["last"] >= slot_base - (BED_GAP if asleep else 1):
                return entry
            return None

        # Sleeping places. ``sleep_log`` (not saved) keeps the furniture a person or
        # Mori sleeps or naps on, so they stay there instead of picking again:
        # {ID: {"slot", "item", "prev"}}. ``prev`` is the place as it stood before the
        # slot; it settles who chooses first, so a later look at the slot agrees.
        sleep_log = getattr(self, "_sleep_log", None)
        if sleep_log is None:
            sleep_log = self._sleep_log = {}

        def sleep_furniture(res, item_id):
            """That furniture, if this resident can still sleep on it."""
            if res.kind.startswith("person_"):
                kinds = HUMAN_SLEEP_FURNITURE
            elif res.kind == "mori":
                kinds = MORI_SLEEP_FURNITURE
            else:
                return None
            item = self.apartment.furniture.get(item_id)
            if (
                item is None
                or item.kind not in kinds
                or item.room_id not in self.apartment.indoor_spaces()
            ):
                return None
            return item

        def sleeping_place(res):
            """Where a person or Mori sleeps by the last plan, while it can be kept."""
            entry = sleep_log.get(res.id)
            # Woken by an alarm, somebody is still where they slept.
            if not entry or res.planned_activity not in ("sleep", "nap", WAKE_ALARM):
                return None
            return sleep_furniture(res, entry["item"])

        def place_before(res):
            """Where they slept as it stood before this slot."""
            entry = sleep_log.get(res.id)
            if entry and entry["slot"] == slot_base:
                return sleep_furniture(res, entry["prev"])
            return sleeping_place(res)

        def sleeper_rank(res) -> int:
            """People in bed choose first, then other sleeping people, then everybody
            else. A sleeping Mori does not go first: a person who needs its bed has it."""
            place = place_before(res) if res.kind.startswith("person_") else None
            return 2 if place is None else 0 if place.kind == "bed" else 1

        for one in present.values():
            # Nobody sits down where Mori sleeps; a person who has to sleep still may.
            if one.kind == "mori" and (spot := place_before(one)):
                seats.lend(spot.id, one.id)
            elif spot := place_before(one):
                seats.hold(spot.id, one.id)

        # Cat trees. ``tree_log`` (not saved) remembers each cat's last step on a tree:
        # {cat ID: {"tree", "step", "slot", "prev"}}. A perch or a descent is only ever
        # shown for a cat whose record from the slot just before says it took the step
        # before, so a step is never orphaned however the cat was interrupted. The first
        # plan tick of a slot that records a step freezes it; later re-plans of the slot
        # read the record from before it (``prev``), so every plan and read of a slot
        # agrees with it.
        trees = {
            item.id: item
            for item in self.apartment.indoor_furniture()
            if item.kind == CAT_TREE
        }
        tree_log = getattr(self, "_tree_log", None)
        if tree_log is None:
            tree_log = self._tree_log = {}

        def tree_prior(res) -> dict | None:
            """The cat's last step on a tree as it stood before this slot."""
            entry = tree_log.get(res.id)
            if entry and entry["slot"] == slot_base:
                entry = entry["prev"]
            if entry and entry["tree"] in trees:
                return entry
            return None

        # Cloths and dustbins that are out. ``errand_log`` (not saved) keeps each person's
        # last step at an object that lends something: {person ID: {"source", "step",
        # "slot", "prev"}}, read and frozen like ``tree_log``.
        errand_log = getattr(self, "_errand_log", None)
        if errand_log is None:
            errand_log = self._errand_log = {}
        errands = {}
        for who, entry in errand_log.items():
            if entry["slot"] == slot_base:
                entry = entry["prev"]
            if entry and entry["slot"] == slot_base - 1:
                errands[who] = entry
                source = self.apartment.furniture.get(entry["source"])
                if (
                    source
                    and who in self.apartment.residents
                    and entry["step"]
                    != [*HUMAN_LEISURE_SCHEDULE[source.kind].values()][-1]
                ):
                    seats.lend(source.id, who)

        def tree_due(res) -> str | None:
            """The step of a turn at the tree this cat is due, if it can take it."""
            if res.kind != "cat" or not trees:
                return None
            step = _cat_tree_step(
                slot_base + CAT_TREE_SPREAD * sum(ord(ch) for ch in res.id)
            )
            if step is None or step == CAT_TREE_STEPS[0]:
                return step
            before = tree_prior(res)
            if (
                before
                and before["slot"] == slot_base - 1
                and before["step"] == CAT_TREE_STEPS[CAT_TREE_STEPS.index(step) - 1]
            ):
                return step
            return None

        # Washbasins. ``wash_state`` (not saved) keeps each person's last wash step:
        # {person ID: {"window": (local day, name), "step", "basin", "slot", "done"}}. The
        # slot's first plan tick decides every turn from it and writes it, then marks the
        # slot (``_wash_slot``): later plans and reads of that slot show exactly the step
        # recorded (a slot whose first plan recorded nothing never starts a turn in a
        # re-plan). A later step is only ever taken after the step before it was planned
        # on the tick before, so a step is never orphaned however the turn was cut short.
        washbasins = sorted(
            (
                item
                for item in self.apartment.indoor_furniture()
                if item.kind == WASHBASIN and item.room_id in self.apartment.spaces
            ),
            key=lambda item: item.id,
        )
        wash_state = getattr(self, "_wash_state", None)
        if wash_state is None or not washbasins:
            wash_state = self._wash_state = {}
        wash_frozen = (
            bool(washbasins) and getattr(self, "_wash_slot", None) == slot_base
        )

        toilets = sorted(
            (
                item
                for item in self.apartment.indoor_furniture()
                if item.kind == "toilet" and item.room_id in self.apartment.spaces
            ),
            key=lambda item: item.id,
        )
        toilet_log = getattr(self, "_toilet_log", None)
        if toilet_log is None:
            toilet_log = self._toilet_log = {}
        toilet_frozen = getattr(self, "_toilet_slot", None) == slot_base

        def toilet_turn(res):
            if not toilets or not res.kind.startswith("person_"):
                return None
            record = toilet_log.get(res.id)
            if toilet_frozen:
                return record if record and record["slot"] == slot_base else None
            if (
                record
                and record["slot"] == slot_base - 1
                and res.planned_activity == "toilet"
                and record["step"] in ("use", "flush")
            ):
                return {
                    **record,
                    "step": "flush" if record["step"] == "use" else "hands",
                }
            clock = slot_base + WASH_SPREAD * sum(ord(ch) for ch in res.id)
            cycle = clock // TOILET_PERIOD
            if clock % TOILET_RETRY == TOILET_START and not (
                record and record["cycle"] == cycle and record["done"]
            ):
                return {"step": "use", "toilet": None, "cycle": cycle, "done": False}
            return None

        # Toy balls. ``ball_log`` (not saved) is the record of the slot's first plan tick:
        # {"slot", "pairs": {pet ID: {"step", "person", "ball"}}}. A slot with a record
        # shows exactly it (a later re-plan never starts a round or changes a partner, and
        # a step is only shown while its partner shows the matching one); a slot without
        # one decides afresh, and a fetch or a wait needs the chase before it, in the slot
        # just before. Pets give their step as they are
        # evaluated and the persons who were playing claim them afterwards, so nobody is
        # evaluated in a different order for the ball.
        sofa_balls = {
            s.target: s.id
            for s in self.events.active
            if s.kind == "ball" and s.started <= now < s.ends
        }
        hidden_balls = set(sofa_balls)
        throw = self._throw
        if throw and throw["started"] <= now < throw["ends"]:
            hidden_balls.add(throw["target"])
        else:
            throw = None
        balls = {
            item.id: item
            for item in self.apartment.indoor_furniture()
            if item.kind == PET_BALL and item.id not in hidden_balls
        }
        ball_log = getattr(self, "_ball_log", None) if balls else None
        ball_frozen = ball_log is not None and ball_log["slot"] == slot_base
        if ball_frozen or ball_log is not None and ball_log["slot"] == slot_base - 1:
            ball_record = ball_log["pairs"]
        else:
            ball_record = {}
        ball_pets: dict[str, dict] = {}
        ball_people: dict[str, tuple[str, dict]] = {}
        ball_views: dict[str, dict] = {}

        def ball_clock(ball) -> str | None:
            return _ball_tick(slot_base + BALL_SPREAD * sum(ord(ch) for ch in ball.id))

        def logged(bowl_id: str) -> dict:
            entry = bowl_log.get(bowl_id)
            if entry and entry["slot"] == slot_base:
                return entry
            return {"slot": slot_base, "eaters": set(), "refiller": None}

        def bowl_has_food(bowl, who: str) -> bool:
            # Food just poured is for the next slot's meal: whoever pours holds
            # the bowl for this one, whatever order the residents are read in.
            if who in logged(bowl.id)["eaters"]:
                return True
            poured = bowl.id in pours or logged(bowl.id)["refiller"] is not None
            return levels[bowl.id] > 0 and not poured

        def bowl_wants_food(bowl, who: str) -> bool:
            return levels[bowl.id] <= BOWL_LOW or logged(bowl.id)["refiller"] == who

        def local_hour(timestamp: float) -> int:
            return dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour

        local_day = (
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().toordinal()
        )
        local_clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        # The first plan of a tick settles the day, whether the jars stand open and who
        # covers them, for its reads and replans too.
        settled = getattr(self, "_lids_seen", None)
        if settled and settled[0] == slot_base:
            _, airing, lid_day = settled
        else:
            settled = None
            airing = jangdok.airing(local_clock.hour, weather in feelings.WET_WEATHER)
            lid_day = local_day
            if update_plan:
                self._lids_seen = (slot_base, airing, lid_day)

        def jar_to_cover(who, room_id):
            """An open jar this person can put the lid on now, one of this room first."""
            if airing:
                return None
            rule = jangdok.covered_by if settled else jangdok.to_cover
            return min(
                (
                    item
                    for item in self.apartment.indoor_furniture()
                    if item.kind == jangdok.JARS
                    and item.room_id in self.apartment.spaces
                    and rule(lids.get(item.id), slot_base, lid_day, who)
                    and not seats.full(item, who)
                ),
                key=lambda item: (item.room_id != room_id, item.id),
                default=None,
            )

        # A home with a real feeder that can tell has no pretend meals by the clock.
        feeding = (
            None
            if self._real_feeder()
            else pet_care.feeding_step(
                dt_util.as_local(
                    datetime.fromtimestamp(slot_base * MOVEMENT_SECONDS, UTC)
                )
            )
        )
        notices = self._notice_context(
            now, weather, local_day, local_clock.hour * 60 + local_clock.minute
        )

        def wash_turn(res) -> tuple[int, str | None, tuple[int, str]] | None:
            """The step of a wash turn this person is due now, if any, as (step number,
            basin it continues at or None, window): a recorded step of this slot, else
            the step after the one planned on the tick before, else a turn starting on
            the clock in a window the person has not washed in yet."""
            if not washbasins or not res.kind.startswith("person_"):
                return None
            entry = wash_state.get(res.id)
            if wash_frozen:
                if entry and entry["slot"] == slot_base:
                    return entry["step"], entry["basin"], entry["window"]
                return None
            if (
                entry
                and entry["slot"] == slot_base - 1
                and res.planned_activity == WASH_ACTIVITY
                and entry["step"] + 1 < len(WASH_STEPS[entry["window"][1]])
            ):
                return entry["step"] + 1, entry["basin"], entry["window"]
            window = _wash_window(local_hour(now))
            key = (local_day, window)
            if (
                window
                and _wash_tick(slot_base + WASH_SPREAD * sum(ord(ch) for ch in res.id))
                == 0
                and not (entry and entry["window"] == key and entry["done"])
            ):
                return 0, None, key
            return None

        def base_room(res) -> tuple[str, bool]:
            """Where a resident is before coping moves them, and whether a held
            refuge has just ended (the caller clears it; this reads only)."""
            res_pinned = self._onboarding_pinned(res)
            res_reaction = (
                res.reaction
                if res.reaction and now < res.reaction.get("until", 0)
                else None
            )
            if res_pinned and ROOM_ID in self.apartment.spaces:
                return ROOM_ID, False
            if res_reaction and res_reaction.get("room_id") in self.apartment.spaces:
                return res_reaction["room_id"], False
            room_id = resident_room(res, space_ids, now)
            # A sleeper is not sent on rounds.
            start = choice_start(res)
            if start.slept:
                room_id = start.room_id
            if res_pinned or res_reaction is not None:
                return room_id, False
            if not res.refuge and (held := self._air_refuge(res, air_readings, now)):
                return held, False
            if res.refuge:
                refuge = feelings.sticky_refuge(
                    res, temp_readings, lit_rooms, decision_at, humidity_readings
                )
            else:
                refuge = feelings.refuge_room(res)
            if refuge in self.apartment.spaces:
                return refuge, False
            return room_id, bool(res.refuge)

        error_helpers: dict[str, str | None] = {}

        def error_helper(room_id: str) -> str | None:
            """The person who helps a robot vacuum in error in this room: the lowest ID of
            those who were in the room as the tick began, awake and in no urgent need."""
            # Those at a party in another room are not here to help. On its first tick
            # that is still open, for the plan as for later looks.
            gone = (
                event_run["pair"]
                if event_run and event_phase and event_mat.room_id != room_id
                else ()
            )
            if room_id not in error_helpers:
                error_helpers[room_id] = min(
                    (
                        res.id
                        for res in present.values()
                        if res.kind.startswith("person_")
                        and res.planned_activity not in ("sleep", "nap", "charge")
                        and res.energy >= 25
                        and res.hunger >= 30
                        and res.fun >= 20
                        and res.id not in gone
                        and choice_start(res).room_id == room_id
                    ),
                    default=None,
                )
            return error_helpers[room_id]

        # A seasonal event: the tick's step while it can be held, and the run it continues.
        # One may be under way while the next is about to start, so they are kept apart.
        event = event_phase = event_key = event_run = event_mat = None
        event_wait = 0
        # Whether this tick's plan has already found that the event does not start.
        event_missed = False
        event_rooms = set()
        # The room each resident got away from, while that hold lasts.
        left_rooms: dict[str, str | None] = {}
        # Those who come to it from other rooms: for a birthday, whose it is and friends.
        event_guests = set()
        event_hosts = set()
        event_people = []
        last_run = getattr(self, "_event_run", None)
        if last_run and last_run["slot"] not in (slot_base, slot_base - 1):
            last_run = None
        # The event the first plan of this tick reckoned with, and its key.
        seen_slot, *held = getattr(self, "_event_seen", None) or (None,)
        seen = seen_slot == slot_base
        for one in EVENTS:
            wait = one.START - slot_base % 53
            if not -one.LAST <= wait < 8:
                continue
            mats = {i.id: i for i in self.apartment.floor_items() if i.kind == one.MAT}
            if not mats:
                continue
            if seen and wait <= 0:
                # Neither the hour nor a new mat changes that until the next tick.
                key = held[1] if held[0] is one else None
            else:
                key = self._event_key(one, now + max(wait, 0) * MOVEMENT_SECONDS)
            if key is None:
                continue
            done = self._event_done(one, key)
            run = last_run if last_run and last_run["mat"] in mats else None
            shown = run and run["slot"] == slot_base
            # Hobbies and chores follow a clock of 53 ticks too, so one that is always
            # under way when the event starts would block it for good. Those near the mat
            # that would still be on by then are not begun, rather than cut off.
            if wait >= 0 and not done:
                event_wait = wait
                event_rooms = {i.room_id for i in mats.values()}
                event_guests = set()
                event_hosts = set()
                if one in birthday.PARTIES:
                    for host in self._birthdays_due(one, key):
                        event_hosts.add(host.id)
                        event_guests.add(host.id)
                        event_guests.update(
                            who.id for who in birthday.friends_of(self.apartment, host)
                        )
                elif one is christmas.TRIM or any(
                    k in self.apartment.props for k in mats
                ):
                    # Everybody may come to the tree, and to a prop laid out for them.
                    event_guests.update(
                        who.id
                        for who in self.apartment.residents.values()
                        if who.kind.startswith("person_")
                    )
            if (
                wait > 0
                # A later step needs the run it continues.
                or (wait < 0 and not run)
                # One given up earlier in this tick is over.
                or (wait < 0 and seen and not shown)
                # The tick that finished it still shows its last step.
                or (done and not shown)
            ):
                continue
            event, event_key, event_run = one, key, run
            event_phase = one.phase_of(slot_base)
            event_mat = mats[run["mat"]] if run else None
            # Whether it starts is settled once, by the first plan of the tick. Later
            # looks at the same tick still hold back what that plan held back.
            event_missed = seen and not shown

        def at_ease(who) -> bool:
            """Whether no discomfort keeps somebody from the event.

            On a hot day the bench is for those who have just cooled off and carry on, and
            so are the fire and the warm floor on a cold one.
            As everywhere, humidity waits while the temperature is felt.
            """
            axis = feelings.active_temperature_axis(
                who
            ) or feelings.active_humidity_axis(who)
            return not axis or (
                event in (pyeongsang, *comforts.COMFORTS)
                and feelings.coping_paused(who, axis, now)
            )

        def kimchi_left(who) -> bool:
            """Whether a portion is left besides those others are carrying to a table."""
            if event is kimjang and event_run and event_phase == kimjang.LAST:
                # The new kimchi is on its way in: it is there from the next tick on.
                return False
            waiting = {
                other
                for other, meal in {**previous_meals, **cooking}.items()
                if other != who
                and other in present
                and meals.current(meal, slot_base)
                and meal.kind == kimjang.KIMCHI_FRIDGE
                and not meal.taken
            }
            return kimjang.portions(self.apartment) > len(waiting)

        chore_log = self._chore_log
        # Utility rooms need an errand, not an incidental one-tick visit.
        homes = {member.room_id for member in present.values()}
        by_room = {}
        for item in self.apartment.indoor_furniture():
            by_room.setdefault(item.room_id, []).append(item)
        utility = {
            room: sorted(by_room[room], key=lambda item: item.id)
            for room in space_ids
            if room in by_room
            and room not in homes
            and all(
                item.kind in ("washer", "dryer", "plant", "dishwasher")
                for item in by_room[room]
            )
        }

        # A room with a chair as well as a washer still needs a deliberate
        # visit. Include tanks even in rooms the ordinary visit cycle skips.
        errand_rooms = dict(utility)
        for room, items in sorted(by_room.items()):
            if room not in utility and any(
                i.kind in CHORES or i.kind == "pet_bowl" or i.id in tanks for i in items
            ):
                errand_rooms[room] = sorted(items, key=lambda i: i.id)

        def comfortable_job(member, room):
            for readings, band in (
                (temp_readings, feelings.comfort_band),
                (humidity_readings, feelings.humidity_band),
            ):
                reading = readings.get(room)
                if feelings.reading_weight(reading):
                    low, high = band(member.preferences)
                    if not low <= reading.value <= high:
                        return False
            return True

        taken: set[str] = set()  # chores picked on this tick
        chored: set[str] = set()  # who picked one
        awake = []
        shared_candidates = []
        pet_candidates = []
        urgent = set()
        welcoming = self._welcome.active(now)
        greeted = False

        def continuing_turn(res) -> bool:
            """Whether the resident is in the middle of a turn at the mirror or a basin."""
            if (turn := wash_turn(res)) is not None and turn[0] > 0:
                return True
            return (
                res.planned_activity == "mirror"
                and _mirror_step(
                    slot_base + MIRROR_SPREAD * sum(ord(ch) for ch in res.id),
                    local_hour(now),
                )
                in MIRROR_STEPS[1:]
            )

        def continuing_meal(res) -> bool:
            """Whether the pet is in the middle of a meal at a bowl that has food."""
            return (
                res.kind in PET_KINDS
                and res.planned_activity == EAT_BOWL
                and meals.under_way(
                    previous_meals.get(res.id), slot_base, res.hunger, False
                )
                and any(level > 0 for level in levels.values())
            )

        shower_log = getattr(self, "_shower_log", None)
        if shower_log is None:
            shower_log = self._shower_log = {}
        shower_frozen = getattr(self, "_shower_slot", None) == slot_base

        def bathing(who) -> bool:
            """Whether the bath of this turn started on the tick before."""
            bath = self._baths.get(who)
            return bool(bath and 0 < slot_base - bath[1] < BATH_TICKS)

        def drying(who):
            """The towel keeps its place in line on the plan and its reads."""
            record = shower_log.get(who)
            return record and (
                (record["slot"] == slot_base - 1 and record["step"] == "shower")
                or (
                    shower_frozen
                    and record["slot"] == slot_base
                    and record["step"] == "dry"
                )
            )

        def washed(who) -> bool:
            """Whether an ordinary bath or shower is over for today. The one under way,
            on its own tick or the next of its turn, is not."""
            bath = self._baths.get(who)
            if (
                bath
                and bath[0] == local_day
                and not 0 <= slot_base - bath[1] < BATH_TICKS
            ):
                return True
            shower = shower_log.get(who)
            return bool(
                shower
                and shower["step"] == "dry"
                and shower["day"] == local_day
                and shower["slot"] != slot_base
                and not shower["warm"]
            )

        def company_of(res):
            """The rooms where a friend was resting before this tick.

            Nobody linked to a real person draws anybody: a dated choice of a room
            would say that they were at home (see family.py). Nor does whoever was
            linked until just now, of whom nothing done is known any more.
            """
            return frozenset(
                turns[who].key[1]
                for who, friend in present.items()
                if who != res.id
                and who in turns
                and who not in self.family_links
                and who in self._done
                and turns[who].activity in QUIET
                and connected(res, friend)
            )

        def choice_start(res):
            return self._choice_start(
                res,
                slot_base,
                turns.get(res.id),
                activity_before[res.id] in ("sleep", "nap", "charge"),
                partial(company_of, res),
                update_plan,
            )

        def wanted_in(member, rooms, start, slot, hour) -> tuple[str | None, bool]:
            """The room where something with a time of its own is due for this resident.

            Reads only. Everything here has a rule of its own further down, which takes
            the place of an idle moment; this only sees to it that they are there. The
            second value says whether that something is a game.
            """
            look = _Look(seats)
            who = member.id
            items_of = {room: self._room_context(room, lit_rooms)[0] for room in rooms}
            clock_room = resident_room(member, space_ids, now)
            if clock_room in rooms and not start.slept:
                items = items_of[clock_room]
                # As often as ever: when their rounds would have them there.
                if self._appliance_reaction(
                    member, items, look, now
                ) or self._notice_reaction(member, items, look, notices):
                    return clock_room, False
            if member.kind.startswith("person_"):
                run = previous_runs.get(who)
                for room in rooms:
                    items = items_of[room]
                    if housework.choose(
                        self.apartment, items, look, who, slot_base, run
                    ):
                        return room, False
                for room in rooms:
                    if _occasional_leisure(
                        items_of[room],
                        look,
                        member,
                        slot_base,
                        HUMAN_LEISURE_SCHEDULE,
                        closed=closed_now(items_of[room], room, hour),
                        busy={view["furniture_id"] for view in result},
                        errand=errands.get(who),
                    )[0]:
                        return room, False
            if member.kind not in PET_KINDS:
                return None, False
            step = tree_due(member)
            wanted = []
            if step is not None:
                before = tree_prior(member)
                wanted.append(
                    lambda item: (
                        item.kind == CAT_TREE
                        and (step == CAT_TREE_STEPS[0] or before["tree"] == item.id)
                    )
                )
            phase = pet_care.phase_of(slot_base, who)
            if member.kind == "cat" and phase in (6, 7, 14, 15):
                prop = "scratching_post" if phase in (6, 7) else "cardboard_box"
                wanted.append(lambda item: item.kind == prop)
            if feeding:
                wanted.append(lambda item: item.kind == pet_care.PET_FEEDER)
            if solo := pet_care.solo_step(member.kind, phase):
                wanted.append(
                    lambda item: (
                        item.kind == solo[0]
                        and item.id
                        not in self._busy_litter_boxes(items_of[item.room_id])
                    )
                )
            for fits in wanted:
                for room in rooms:
                    if any(fits(i) and not look.full(i, who) for i in items_of[room]):
                        return room, True
            return None, False

        def hobby_soon(member, rooms, hour) -> bool:
            """Whether one of a person's hobbies comes up in the next few minutes."""
            look = _Look(seats)
            for room in rooms:
                items, _, _ = self._room_context(room, lit_rooms)
                closed = closed_now(items, room, hour)
                if any(
                    _occasional_leisure(
                        items,
                        look,
                        member,
                        slot_base + ahead,
                        HUMAN_LEISURE_SCHEDULE,
                        closed=closed,
                    )[0]
                    for ahead in range(1, HOBBY_SOON)
                ):
                    return True
            return False

        def closed_now(items, room_id, hour) -> set[str]:
            """Kinds and IDs of the things of a room that a hobby cannot use now."""
            closed = {i.id for i in items if not self._dustbin_in_reach(i)}
            if not _stars_out(hour, weather):
                closed.add("telescope")
            closed |= self._busy_litter_boxes(items)
            if not airing:
                closed.add(jangdok.JARS)
            if not _ice_cream_weather(local_clock.month, temp_readings.get(room_id)):
                closed.add("ice_cream_freezer")
            return closed

        # Pinned residents choose first so nobody takes their desk; a turn at the
        # mirror, a meal at a bowl or a sleep in a pet bed that is under way keeps its
        # place before a new one starts (or a refill: the pourer waits for the next
        # turn, not the eater).
        for member in sorted(
            present.values(),
            key=lambda item: (
                not self._onboarding_pinned(item),
                not continuing_turn(item),
                not (
                    toilet_turn(item) is not None and toilet_turn(item)["step"] != "use"
                ),
                not (drying(item.id) or bathing(item.id)),
                not continuing_meal(item),
                not (
                    choice_start(item).napping
                    or (item.kind in PET_KINDS and sleeping_run(item))
                ),
                sleeper_rank(item),
                tree_due(item) in (None, CAT_TREE_STEPS[0]),
                item.id,
            ),
        ):
            decision = None
            if decisions is not None:
                decision = Decision(len(decisions) + 1)
                decisions[member.id] = seats.decision = decision
                if throw and member.id == throw["pet"]:
                    decision.display_override = {
                        "activity": "play",
                        "reason": "direct_throw",
                        "applied": "not_observed",
                        "target_id": throw["target"],
                    }
            human = member.kind.startswith("person_")
            pinned = self._onboarding_pinned(member)
            reaction = (
                member.reaction
                if member.reaction and now < member.reaction.get("until", 0)
                else None
            )
            if update_plan and member.reaction and reaction is None:
                member.reaction = None
                self._world_dirty = True
            hour = local_hour(decision_at)
            # Restore two extra points before leaving rest (15 minutes awake,
            # about 7 asleep). The margin affects decisions, never stored needs.
            # A plan writes planned_activity. Later reads must not interpret that
            # result as a need already being handled when this tick began.
            planned_before = activity_before[member.id]
            resting = member.planned_activity in (
                "tired_rest",
                "sleep",
                "nap",
                "charge",
            )
            sleep_energy = member.energy - (2 if resting else 0)
            # Asleep earlier tonight: however rested, they sleep until morning. A
            # meal that urgent hunger started is finished first, but a short one.
            night_sleeper = sleeps_through_night(member.kind)
            slept_tonight = (
                night_sleeper
                and is_night(hour)
                and getattr(self, "_night_sleep", {}).get(member.id)
                == self._night_of(now)
            )
            urgent_food = member.hunger < 30 or meals.under_way(
                previous_meals.get(member.id), slot_base, member.hunger, slept_tonight
            )
            routine = choose_activity(
                sleep_energy,
                member.hunger,
                member.fun,
                hour,
                member.personality,
                member.habits,
                habit_slot=habit_slot(
                    dt_util.as_local(datetime.fromtimestamp(now, UTC))
                    .date()
                    .toordinal(),
                    member.id,
                )
                + simulation_seed,
                asleep=slept_tonight and not urgent_food,
            )
            night = hour < 7 or hour >= 22 or routine == "sleep"
            dark_bedtime = not human or night
            # By day only a tired one lies down because the lamps are out; whoever is
            # already asleep sleeps on until rested.
            asleep_before = planned_before in ("sleep", "nap", "charge")
            dark_sleep_below = 90 if night or asleep_before else 65
            if night_sleeper and asleep_before and is_night(hour):
                # However rested, they do not doze off and get up all night long.
                dark_sleep_below = math.inf
            seed = sum(ord(ch) for ch in member.id)
            slot = slot_base + seed
            # Boredom waits for the morning: only hunger gets a sleeper up.
            urgent_fun = not slept_tonight and (
                member.fun < 20 or (planned_before == "play" and member.fun < 60)
            )

            urgent_sleep = (
                member.energy < 25
                or (
                    member.planned_activity == "tired_rest"
                    and sleep_energy < 25
                    and not (urgent_food or urgent_fun)
                )
                or (planned_before in ("sleep", "nap", "charge") and member.energy < 55)
            )
            start = choice_start(member)
            if start.at_ease is None:
                # The plan of this tick may ease it, or let somebody feel it.
                start.at_ease = all(
                    not axis or feelings.coping_paused(member, axis, decision_at)
                    for axis in (
                        feelings.active_temperature_axis(member),
                        feelings.active_humidity_axis(member),
                    )
                )
            if start.napping and not pinned and reaction is None:
                # The nap runs until they are rested, whatever its room is.
                urgent_sleep = False
                if routine == "sleep":
                    routine = "rest"
            lay_before = place_before(member)
            place = sleeping_place(member)
            if pinned or reaction:
                place = None
            # A nap on a sofa or an armchair is finished where it began, unless the
            # resident is hungry or a safety sensor of that room is raising an alert.
            nap_held = False
            if (
                place is not None
                and place.kind != "bed"
                and member.energy < NAP_UNTIL
                and member.planned_activity != WAKE_ALARM
                and not urgent_food
                # Cold, heat and damp are coped with first, by a nap or otherwise.
                and not member.refuge
                and not (
                    (
                        axis := feelings.active_temperature_axis(member)
                        or feelings.active_humidity_axis(member)
                    )
                    and not feelings.coping_paused(member, axis, now)
                )
                and not any(
                    record["room_id"] == place.room_id
                    for record in self.notice_state["hazards"].values()
                )
            ):
                nap_held = not urgent_sleep
                urgent_sleep = True

            # The previous displayed brew is the only source of a sip.
            # A visit, a skipped tick, or a restored activity alone cannot make one.
            brew = self._coffee_brews.get(member.id)
            machine = (
                self.apartment.furniture.get(brew[1])
                if brew
                and brew[0] == slot_base - 1
                and slot % 2 == 1
                and member.planned_activity == "coffee"
                else None
            )
            if machine and (
                machine.kind != "coffee_machine"
                or machine.room_id != brew[2]
                or machine.room_id not in space_ids
            ):
                machine = None

            def continuing_coffee(items, machine=machine):
                return machine is not None and machine in items

            # Getting ready: this tick is a step of the resident's turn at a
            # mirror. A turn starts at its first step; the later steps only
            # continue a turn that was under way on the previous tick.
            mirror_step = _mirror_step(
                slot_base + MIRROR_SPREAD * seed, local_hour(now)
            )
            # Washing up: a step of a turn at a washbasin (see ``wash_turn``). The two
            # clocks never meet on one tick; should they ever, the wash goes first.
            wash = wash_turn(member)
            wants_wash = bool(
                wash is not None
                and routine == "rest"
                and not pinned
                and reaction is None
            )
            wants_mirror = bool(
                mirror_step
                and not wants_wash
                and routine == "rest"
                and not pinned
                and reaction is None
                and member.kind.startswith("person_")
                and (
                    mirror_step == MIRROR_STEPS[0]
                    or member.planned_activity == "mirror"
                )
            )
            toilet = toilet_turn(member)
            wants_toilet = bool(
                toilet
                and routine == "rest"
                and not (
                    pinned
                    or reaction
                    or urgent_sleep
                    or urgent_food
                    or urgent_fun
                    or wants_wash
                    or wants_mirror
                    or member.refuge
                )
                and not feelings.active_temperature_axis(member)
                and not feelings.active_humidity_axis(member)
            )
            # Meals, sleep and work in progress are not spent away for the air.
            air_free = (
                human
                and routine in ("rest", "play")
                and not (pinned or reaction or urgent_sleep or urgent_food)
                and not urgent_fun
                and not (
                    member.creative.goal and member.creative.goal.since_us is not None
                )
            )
            if update_plan and not air_free:
                self._air_holds.pop(member.id, None)
            current_room_id, refuge_ended = base_room(member)
            # Where from, whoever is sheltering: a flight that ends and one that begins
            # may fall on the same tick.
            fled_from = flight = None
            if member.refuge and not refuge_ended:
                fled_from, flight = (member.refuge.get(k) for k in ("origin", "at"))
            # The plan clears the refuge below. Until the next plan that
            # release still preempts a held seat or a return to a pet bed.
            if not update_plan and replay_input and member.id in self._ended_refuges:
                refuge_ended = True
            if refuge_ended:
                ended_refuges.add(member.id)
            air_refuge = self._air_refuge(member, air_readings, now)
            if (
                current_room_id in utility
                and not air_refuge
                and not (member.refuge or refuge_ended or reaction or pinned)
                and member.room_id in space_ids
                and comfortable_job(member, member.room_id)
            ):
                current_room_id = member.room_id
            if member.refuge and not refuge_ended:
                left_rooms[member.id] = member.refuge.get("origin")
            prior = turns.get(member.id)
            # Free to join; once it is under way the two come back for every step.
            event_free = (
                event_phase is not None
                and human
                and routine in ("rest", "play")
                and not (pinned or reaction)
                # Whoever got away from the heat or the dry air and feels well again may
                # join, and the end of that hold takes nobody out of what has begun.
                # Those called in are only called to a room that is comfortable.
                # Asked of a hold that lasts, as a read after the plan has none left.
                and not (
                    member.id in left_rooms
                    and member.refuge.get("axis") not in feelings.CLIMATE_AXES
                )
                and not (urgent_sleep or urgent_food or urgent_fun)
                and at_ease(member)
            )
            at_event = bool(event_free and event_run and member.id in event_run["pair"])
            # The tick it may start on: no coffee and no project work is begun then,
            # however often the tick is looked at and whether or not it has started.
            event_start = (
                event_free
                and not at_event
                and event_phase == 0
                and (
                    current_room_id in event_rooms
                    or member.id in event_hosts
                    # A friend elsewhere finishes a turn of work already under way. The
                    # cycle is odd, so the next one starts between two turns.
                    or (
                        member.id in event_guests
                        and not (
                            slot % 2 == 1
                            and member.creative.goal
                            and member.creative.goal.since_us is not None
                        )
                    )
                )
            )
            sipping = False
            if at_event:
                current_room_id = event_mat.room_id
                wants_wash = wants_mirror = wants_toilet = False
            elif start.napping:
                wants_wash = wants_mirror = wants_toilet = False
            elif machine and not (
                pinned
                or reaction
                or urgent_sleep
                or urgent_food
                or urgent_fun
                or member.refuge
                or air_refuge
                or refuge_ended
                or routine in ("cook", "sleep")
            ):
                current_room_id = machine.room_id
                sipping = True
            # Let an ongoing task finish before starting a new leisure turn.
            # A resident can work where they are sheltering, never leave it.
            job = None
            sheltering = bool(air_refuge or (member.refuge and not refuge_ended))
            chore_item = self.apartment.furniture.get(
                chore_log.under_way(member.id, slot_base)
            )
            # Only a deliberate trip to a tub claims a second tick away
            # from home. An incidental bath keeps its ordinary turn.
            tub = None
            if bathing(member.id) and prior and prior.activity == "bathe":
                tub_id = self._baths[member.id][2]
                tub = self.apartment.furniture.get(tub_id)
                if (
                    tub
                    and tub.kind == "bathtub"
                    and tub.room_id == prior.key[1]
                    and tub.room_id in errand_rooms
                    and not seats.full(tub, member.id)
                ):
                    chore_item = tub
            if (
                (routine == "rest" or (routine == "play" and chore_item))
                and member.kind not in PET_KINDS
                and not (
                    at_event
                    or start.napping
                    or pinned
                    or reaction
                    or urgent_sleep
                    or urgent_food
                    or urgent_fun
                    or ((wants_wash or wants_mirror or wants_toilet) and not chore_item)
                    or (refuge_ended and not chore_item)
                )
                and start.at_ease
            ):
                if (
                    errand_rooms
                    and not (machine or event_start)
                    # Nobody gets up straight into a chore.
                    and (chore_item or not start.slept)
                ):
                    # Where they are living just now, sheltering or not.
                    base = current_room_id if sheltering else member.room_id
                    for room, items in errand_rooms.items():
                        if chore_item and room != chore_item.room_id:
                            continue
                        if room != base and not (
                            not sheltering
                            # What is begun is finished, however their room is.
                            and (
                                chore_item
                                or (9 <= hour < 18 and comfortable_job(member, base))
                            )
                            and comfortable_job(member, room)
                        ):
                            continue
                        if chore_item and chore_item is tub:
                            job = ("bathe", tub)
                            break
                        free = [i for i in items if not seats.full(i, member.id)]
                        held, _, due = _chore_options(
                            items,
                            free,
                            member,
                            chore_log,
                            slot_base,
                            local_day,
                            running={
                                i.id
                                for i in items
                                if i.kind in UNLOAD_ACTIVITIES
                                and cycles.current(self, f"furniture:{i.id}", now)
                                in (RUNNING, "paused")
                            },
                            real_pots=real_pots,
                            taken=taken,
                            washed=washed(member.id) or not human,
                        )
                        # A linked plant or a running washer invalidates its
                        # turn. A replacement needs a fresh start of its own.
                        if chore_item and not held:
                            chore_item = None
                            break
                        job = held or _supply_job(
                            free,
                            slot,
                            {
                                i.id
                                for i in free
                                if i.kind == "pet_bowl"
                                and bowl_wants_food(i, member.id)
                            },
                            tanks,
                        )
                        if not job and due:
                            job = CHORES[due[0].kind], due[0]
                        if job:
                            chore_item = job[1]
                            break
            else:
                chore_item = None
            if (
                chore_item
                and chore_item.id not in real_pots
                and chore_item.room_id in self.apartment.indoor_spaces()
                and (not sheltering or current_room_id == chore_item.room_id)
                and (not event_start or chore_item.room_id in event_rooms)
            ):
                current_room_id = chore_item.room_id
                # Staying at the chore can keep them beside an event that starts.
                event_start = event_start or (
                    event_free and event_phase == 0 and current_room_id in event_rooms
                )
            # What is left of the tick is their own.
            pick = errand_room = None
            errand_play = False
            if fled_from is None and (
                hold := air_refuge and self._air_holds.get(member.id)
            ):
                fled_from, flight = hold["origin"], hold["at"]
            if start.free is None:
                start.flight = flight
                start.free = (
                    routine in ("rest", "play")
                    and not (urgent_sleep or urgent_food or urgent_fun)
                    and (start.at_ease or start.napping)
                )
                start.avoid = self._avoided(
                    member, (temp_readings, humidity_readings), fled_from
                )
            if start.free and not (
                pinned
                or reaction
                or at_event
                or sipping
                or chore_item
                or outings.stage(member, now)
            ):
                rooms = [
                    room
                    for room in dict.fromkeys(
                        (start.room_id, member.room_id, *space_ids)
                    )
                    if room in space_ids and room not in start.avoid
                ] or [start.room_id]
                held = self._choices.get(member.id)
                gathering = event_start or (
                    event_phase == 0 and event_free and current_room_id in event_rooms
                )
                if gathering and (
                    start.slept
                    or start.napping
                    or (
                        held
                        and held.room_id != current_room_id
                        and held.ends > start.tick * MOVEMENT_SECONDS
                    )
                ):
                    # Their rounds have them there as it starts, as ever. What they
                    # were at elsewhere waits for a tick.
                    if not start.napping:
                        errand_room = current_room_id
                elif gathering:
                    # If it does not start, they do something there.
                    rooms = [current_room_id]
                elif start.napping:
                    pass
                elif (
                    routine == "rest"
                    and outings.has_book(member, now)
                    and (
                        nook := next(
                            (
                                room
                                for room in sorted(
                                    rooms,
                                    key=lambda room: (
                                        not self._room_context(room, lit_rooms)[2]
                                    ),
                                )
                                if any(
                                    i.kind in outings.READING_SEATS
                                    and i.room_id == room
                                    and not seats.full(i, member.id)
                                    for i in self.apartment.furniture.values()
                                )
                            ),
                            None,
                        )
                    )
                ):
                    # A borrowed book is read where there is somewhere to sit.
                    errand_room = nook
                elif start.errand is not None and start.errand in ("", *rooms):
                    errand_room = start.errand or None
                    errand_play = member.kind in PET_KINDS and not start.slept
                elif not start.slept:
                    errand_room, errand_play = wanted_in(
                        member, rooms, start, slot, hour
                    )
                    start.errand = errand_room or ""
                if errand_room is None and start.slept and not start.napping:
                    # Up, and nothing taken up yet: a stretch beside the bed.
                    errand_room = start.room_id
                    start.errand = errand_room
                if errand_room is None:
                    seen_home = self._home_seen(
                        member,
                        start,
                        rooms,
                        seats,
                        lit_rooms=lit_rooms,
                        lux=lux_readings,
                        picks=picks,
                        warm=warm_blankets,
                        occupied=occupied_rooms,
                        wet=weather in WATCH_WEATHER,
                        # Nobody starts a coffee at the sip, or as company
                        # may be about to gather.
                        closed=frozenset(
                            item.id
                            for item in self.apartment.furniture.values()
                            if item.kind == "coffee_machine"
                            and (slot % 2 == 1 or event_start)
                        ),
                    )
                    pick = self._pick(
                        member,
                        start,
                        seen_home,
                        now,
                        own_bed=(
                            sleeping_run(member) or {}
                            if member.kind in PET_KINDS
                            else {}
                        ).get("bed"),
                        fun_only=routine == "play",
                        expected=NAP_FIRST <= start.energy < NAP_FROM
                        and (
                            _meal_soon(member)
                            or (human and hobby_soon(member, rooms, hour))
                        ),
                        seed=simulation_seed,
                    )
                    if (
                        not pick.kept
                        and pick.choice.furniture_id
                        and member.kind not in PET_KINDS
                        and routine == "rest"
                    ):
                        # Now and then a better lit desk or a quieter sofa.
                        usual = self.apartment.furniture[pick.choice.furniture_id]
                        items, _, lit = self._room_context(usual.room_id, lit_rooms)
                        spot = _comfortable_leisure_spot(
                            items,
                            _Look(seats),
                            member,
                            pick.choice.activity,
                            usual,
                            lit,
                            slot // 2,
                            lights=self._reading_lights(usual.room_id, items),
                            lux=lux_readings.get(usual.room_id),
                        )
                        pick = replace(
                            pick,
                            choice=replace(
                                pick.choice,
                                furniture_id=spot.id,
                                furniture_kind=spot.kind,
                            ),
                        )
                    picks[member.id] = pick
                    if decision:
                        if pick.ended:
                            decision.record("choice_ended", cause=pick.ended)
                        if not pick.kept:
                            for item_id in sorted(seen_home.full)[:2]:
                                decision.record("seats_full", target_id=item_id)
                        if pick.top:
                            decision.record(
                                "candidates",
                                candidates=[
                                    {
                                        "activity": one.candidate.activity,
                                        "room_id": one.candidate.room_id,
                                        "target_id": one.candidate.furniture_id,
                                        **{
                                            key: round(getattr(one, key), 3)
                                            for key in (
                                                "score",
                                                "base",
                                                "need",
                                                "recent",
                                                "taste",
                                                "distance",
                                                "noise",
                                                "habit",
                                                "company",
                                                "interest",
                                            )
                                        },
                                    }
                                    for one in pick.top
                                ],
                            )
                # Whoever got away on this very tick is in the refuge already, as they
                # will be shown: what they chose before that waits.
                if flight == start.flight or flight is None:
                    current_room_id = errand_room or (
                        pick.choice.room_id if pick else current_room_id
                    )
            # A one-tick room visit can start a shower. Stay for the following
            # towel only if neither room has a higher-priority reason to do otherwise.
            shower_before = shower_log.get(member.id)
            shower_booth = (
                self.apartment.furniture.get(shower_before["booth"])
                if shower_before
                else None
            )

            def shower_room_preempted(
                room_id,
                member=member,
                dark_bedtime=dark_bedtime,
                dark_sleep_below=dark_sleep_below,
            ):
                items, windows, lit = self._room_context(room_id, lit_rooms)
                return bool(
                    self._resident_device_reaction(items, windows, now)
                    or continuing_coffee(items)
                    or (
                        not lit
                        and dark_bedtime
                        and member.energy < dark_sleep_below
                        and any(i.kind == "bed" for i in items)
                    )
                )

            if (
                shower_before
                and shower_booth
                and shower_booth.kind == "shower_booth"
                and shower_booth.room_id in self.apartment.spaces
                and drying(member.id)
                and (
                    shower_before["step"] == "dry"
                    or member.planned_activity == "shower"
                )
                and routine == "rest"
                and not (
                    pinned
                    or reaction
                    or urgent_sleep
                    or urgent_food
                    or urgent_fun
                    or wants_wash
                    or wants_mirror
                    or member.refuge
                )
                and not feelings.active_temperature_axis(member)
                and not feelings.active_humidity_axis(member)
                and not seats.full(shower_booth, member.id)
                and not shower_room_preempted(current_room_id)
                and not shower_room_preempted(shower_booth.room_id)
            ):
                current_room_id = shower_booth.room_id
                if toilet and toilet["step"] == "use":
                    wants_toilet = False
            # Only visit a toilet when ordinary room priorities allow it; a hand
            # wash also needs a free basin in that same room before moving there.
            if wants_toilet:
                candidates = [
                    i
                    for i in toilets
                    if (toilet["toilet"] is None or i.id == toilet["toilet"])
                    and (toilet["step"] == "hands" or not seats.full(i, member.id))
                    and (
                        toilet["step"] != "hands"
                        or any(
                            basin.room_id == i.room_id
                            and not seats.full(basin, member.id)
                            for basin in washbasins
                        )
                    )
                ]
                chosen = None
                if not shower_room_preempted(current_room_id):
                    chosen = next(
                        (i for i in candidates if i.room_id == current_room_id), None
                    )
                    chosen = chosen or next(
                        (i for i in candidates if not shower_room_preempted(i.room_id)),
                        None,
                    )
                if chosen and not shower_room_preempted(chosen.room_id):
                    current_room_id = chosen.room_id
                else:
                    wants_toilet = False
            if (
                member.kind in PET_KINDS
                and urgent_food
                and not urgent_sleep
                and not pinned
                and reaction is None
                and not member.refuge
                and not feelings.active_temperature_axis(member)
                and not feelings.active_humidity_axis(member)
            ):
                # A hungry pet goes to a bowl with food: this room's, else the
                # first room (by ID) that has one. With none, the usual way of
                # eating stays as it was. Only the plan is moved: shared-time
                # accounting (advance_social) keeps the schedule's room rule, so a
                # meal in another room counts its time with the schedule's room for
                # the roughly 80 minutes it lasts (a known, documented difference).
                fed = sorted(
                    (
                        item
                        for item in bowl_items.values()
                        if item.room_id in self.apartment.spaces
                        and not seats.full(item, member.id)
                        and bowl_has_food(item, member.id)
                    ),
                    key=lambda item: item.id,
                )
                if fed and all(item.room_id != current_room_id for item in fed):
                    current_room_id = fed[0].room_id
            if (
                wants_mirror
                and not member.refuge
                and not feelings.active_temperature_axis(member)
                and not feelings.active_humidity_axis(member)
            ):
                # The turn goes to a room with a free mirror: this one if it
                # has one, else the first that does (like a short visit). Only
                # the plan is moved: shared-time accounting keeps the room rule
                # of the schedule, as it does for a refuge from the climate.
                mirrors = [
                    item
                    for item in self.apartment.indoor_furniture()
                    if item.kind == "full_length_mirror"
                    and item.room_id in self.apartment.spaces
                    and not seats.full(item, member.id)
                ]
                if mirrors and all(item.room_id != current_room_id for item in mirrors):
                    current_room_id = mirrors[0].room_id
            if (
                wants_wash
                and not (urgent_sleep or urgent_food or urgent_fun)
                and not member.refuge
                and not feelings.active_temperature_axis(member)
                and not feelings.active_humidity_axis(member)
            ):
                # The turn goes to a room with a free washbasin (the one it began at,
                # for a later step): this one if it has one, else the first room that
                # does. Only the plan is moved: shared-time accounting keeps the room
                # rule of the schedule, as for a mirror turn or a refuge.
                basins = [
                    item
                    for item in washbasins
                    if (wash[1] is None or item.id == wash[1])
                    and not seats.full(item, member.id)
                ]

                def wash_preempted(room_id):
                    items, windows, _ = self._room_context(room_id, lit_rooms)
                    return bool(
                        self._resident_device_reaction(items, windows, now)
                        or continuing_coffee(items)
                    )

                if (
                    basins
                    and all(item.room_id != current_room_id for item in basins)
                    and not wash_preempted(current_room_id)
                ):
                    destination = next(
                        (
                            item.room_id
                            for item in basins
                            if not wash_preempted(item.room_id)
                        ),
                        None,
                    )
                    if destination is not None:
                        current_room_id = destination
            if (
                member.kind in PET_KINDS
                and planned_before in ("sleep", "nap")
                and not refuge_ended
                and not urgent_food
                and not pinned
                and reaction is None
                and not member.refuge
                and not feelings.active_temperature_axis(member)
                and not feelings.active_humidity_axis(member)
                and (run := sleeping_run(member))
                and pet_beds[run["bed"]].room_id in self.apartment.spaces
            ):
                # A pet asleep in a pet bed stays in its room when the schedule
                # sends it visiting for a tick; otherwise it would circle again
                # on coming back. Only the plan is held: shared-time accounting
                # (advance_social) keeps the schedule's room rule, so that tick
                # counts with the schedule's room (as for a refuge or a meal).
                current_room_id = pet_beds[run["bed"]].room_id
            # Keep the committed place on reads and same-instant replans. The
            # plan may already have preferred a sofa in the refuge to a bed.
            committed_sleep = (
                replay_input and sleep_log.get(member.id, {}).get("slot") == slot_base
            )
            if place is not None:
                # At night, or worn out, a sofa or armchair is left for a free bed.
                # Having reached it they keep it, so this happens once.
                if (
                    not committed_sleep
                    and place.kind != "bed"
                    and (hour >= 22 or hour < 7 or member.energy < 25)
                ):
                    bed = _sleep_spot(
                        self.apartment, seats, member.id, place.room_id, ("bed",)
                    )
                    # Nobody gets up to take the bed Mori is keeping.
                    if bed and not seats.lent_away(bed, member.id):
                        place = bed
                if not seats.empty(place, member.id):
                    place = None
            # A sleeper stays in the room of their bed when the schedule sends them
            # visiting. As for a pet, only the plan is held: shared-time accounting
            # keeps the schedule's room rule.
            if (
                place is not None
                and not (urgent_food and not urgent_sleep)
                and not (member.refuge or wants_wash or wants_mirror or wants_toilet)
                and (
                    urgent_sleep
                    or routine == "sleep"
                    or (
                        place.kind == "bed"
                        and dark_bedtime
                        and member.energy < dark_sleep_below
                        and not self._room_context(place.room_id, lit_rooms)[2]
                    )
                )
            ):
                current_room_id = place.room_id
            if refuge_ended and update_plan:
                # The hold ended (or its room is gone): the room that was left
                # is not an order any more, or the resident would be sent back
                # there every tick.
                held = member.discomfort.get(member.refuge["axis"])
                if held:
                    held["refuge"] = None
                member.refuge = None
                self._world_dirty = True
            room_items, room_windows, room_lit = self._room_context(
                current_room_id, lit_rooms
            )
            felt = [
                member.discomfort[axis]
                for axis in (
                    feelings.active_temperature_axis(member),
                    feelings.active_humidity_axis(member),
                )
                if axis
            ]
            if start.worse is None:
                start.worse = self._worse(
                    member, start, (temp_readings, humidity_readings)
                )
            if (
                start.slept
                and start.lain is not None
                and (start.napping or (night_sleeper and routine == "sleep"))
            ):
                # Whoever lay down between two spells of coping sleeps until rested, or
                # until the room gets worse. Humidity waits while the temperature is felt.
                curled_up = bool(
                    felt
                    and not start.worse
                    and felt[0].get("coping")
                    and felt[0].get("coping_at", now) <= start.lain[0]
                )
            else:
                # A pet curled up sleeps its short sleep out and has a stretch, and only
                # then minds the room; one that sleeps because of it goes on coping.
                curled_up = (
                    member.kind in PET_KINDS
                    and start.slept
                    and not any(entry.get("coping") for entry in felt)
                )
            temp_axis = None
            temp_felt = None
            humidity_axis = None
            humidity_felt = None
            if not pinned:
                if update_plan and feelings.apply_temperature(
                    member, temp_readings.get(current_room_id), now
                ):
                    self._world_dirty = True
                temp_felt = feelings.active_temperature_axis(member)
                temp_axis = temp_felt
                if temp_axis:
                    if (
                        temp_axis == "hot"
                        and update_plan
                        and not curled_up
                        and feelings.pace_heat(member, now, heat_phases[member.id])
                    ):
                        self._world_dirty = True
                    if curled_up or feelings.coping_paused(
                        member, temp_axis, decision_at
                    ):
                        temp_axis = None
                if temp_axis and reaction is None and update_plan:
                    self._choose_temperature_coping(
                        member,
                        temp_axis,
                        current_room_id,
                        room_items,
                        temp_readings,
                        now,
                        heat_phase=heat_phases[member.id],
                    )
                    new_refuge = member.discomfort.get(temp_axis, {}).get("refuge")
                    if (
                        new_refuge in self.apartment.spaces
                        and new_refuge != current_room_id
                    ):
                        current_room_id = new_refuge
                        room_items, room_windows, room_lit = self._room_context(
                            current_room_id, lit_rooms
                        )
                    if feelings.coping_paused(member, temp_axis, decision_at):
                        temp_axis = None
                # Humidity is felt too, but temperature is the louder complaint.
                if update_plan and feelings.apply_humidity(
                    member, humidity_readings.get(current_room_id), now
                ):
                    self._world_dirty = True
                humidity_axis = feelings.active_humidity_axis(member)
                # Humidity cannot be fixed, so coping with it is bounded.
                if (
                    humidity_axis
                    and not temp_felt
                    and update_plan
                    and not curled_up
                    and feelings.pace_humidity(member, humidity_axis, now)
                ):
                    self._world_dirty = True
                humidity_felt = humidity_axis
                if curled_up or feelings.coping_paused(
                    member, humidity_axis, decision_at
                ):
                    humidity_axis = None
                if humidity_axis and not temp_felt and reaction is None and update_plan:
                    self._choose_temperature_coping(
                        member,
                        humidity_axis,
                        current_room_id,
                        room_items,
                        humidity_readings,
                        now,
                        weather=weather,
                    )
                    new_refuge = member.discomfort.get(humidity_axis, {}).get("refuge")
                    if (
                        new_refuge in self.apartment.spaces
                        and new_refuge != current_room_id
                    ):
                        current_room_id = new_refuge
                        room_items, room_windows, room_lit = self._room_context(
                            current_room_id, lit_rooms
                        )
            stuffy_felt = False
            if not pinned:
                if update_plan and self._feel_air(
                    member, current_room_id, air_readings, now
                ):
                    self._world_dirty = True
                entry = member.discomfort.get("stuffy")
                stuffy_felt = bool(entry and entry["active"])
                # Cold, heat and damp are the louder complaints.
                if (
                    stuffy_felt
                    and not (temp_felt or humidity_felt)
                    and reaction is None
                    and update_plan
                ):
                    moved = self._cope_with_air(
                        member,
                        current_room_id,
                        room_items,
                        air_readings,
                        (temp_readings, humidity_readings),
                        now,
                        air_free and not member.refuge,
                    )
                    if moved != current_room_id:
                        current_room_id = moved
                        room_items, room_windows, room_lit = self._room_context(
                            current_room_id, lit_rooms
                        )
            tv_id = None
            climate_axis = temp_axis or (None if temp_felt else humidity_axis)
            # Discomfort first felt on this very tick is coped with before the nap.
            if nap_held and (climate_axis or member.refuge):
                urgent_sleep = False
            comfort = (
                temp_felt or humidity_felt or ("stuffy" if stuffy_felt else "cozy")
            )
            coping: dict[str, str] | None = None
            # Whether the chosen way of coping really ran (None: no climate coping).
            climate_coped: bool | None = None

            target_item = None
            target_window = None
            # Where a pet that keeps away from a vacuum goes when no furniture is free
            # (percent of the room), and whether it is on a cat tree.
            vacuum_spot = None
            vacuum_tree = False
            activity = "rest"
            # Whether the activity is a leisure pick (a cat tree may take its place).
            leisure_pick = False
            cover_jar = None
            # The step of a calendar glance ("special" when the event lasts all day).
            calendar_step = None
            # The pet bed this pet has been sleeping in, which it keeps while it can.
            own_run = sleeping_run(member) if member.kind in PET_KINDS else None
            own_bed = own_run["bed"] if own_run else None
            # A free mirror in this room, for the turn this tick belongs to.
            mirror = None
            if wants_mirror:
                mirror = next(
                    (
                        item
                        for item in room_items
                        if item.kind == "full_length_mirror"
                        and not seats.full(item, member.id)
                    ),
                    None,
                )
            # A free washbasin in this room, for the step this tick belongs to.
            basin = None
            if wants_wash:
                basin = next(
                    (
                        item
                        for item in room_items
                        if item.kind == WASHBASIN
                        and (wash[1] is None or item.id == wash[1])
                        and not seats.full(item, member.id)
                    ),
                    None,
                )
            toilet_target = None
            if wants_toilet:
                if toilet["step"] == "hands":
                    toilet_target = next(
                        (
                            i
                            for i in room_items
                            if i.kind == WASHBASIN and not seats.full(i, member.id)
                        ),
                        None,
                    )
                else:
                    toilet_target = next(
                        (
                            i
                            for i in room_items
                            if i.kind == "toilet"
                            and (toilet["toilet"] is None or i.id == toilet["toilet"])
                            and not seats.full(i, member.id)
                        ),
                        None,
                    )
            welcome_door = None
            outing = outings.stage(member, now)
            outing_step = None
            if pinned:
                reason = "onboarding"
                target_item = next(
                    (i for i in room_items if i.kind in READING_KINDS), None
                )
                activity = "read" if target_item else "rest"
            elif reaction:
                reason = "reaction"
                activity = reaction["activity"]
                target_item = next(
                    (i for i in room_items if i.id == reaction.get("furniture_id")),
                    None,
                )
            elif outing and (door := outings.entry_door(self.apartment)):
                reason = "outing"
                if outings.real_stage(member, now):
                    activity = (
                        outings.FAMILY_LEAVE
                        if outing == "prepare"
                        else outings.FAMILY_RETURN
                    )
                else:
                    activity = (
                        outings.PREPARE if outing == "prepare" else outings.RETURN
                    )
                current_room_id = door.room_id
                room_items, room_windows, room_lit = self._room_context(
                    current_room_id, lit_rooms
                )
                if outing == "prepare" and (
                    cabinet := next(
                        (
                            i
                            for i in room_items
                            if i.kind == "shoe_cabinet" and not seats.full(i, member.id)
                        ),
                        None,
                    )
                ):
                    # Shoes on at the cabinet by the door (the motion of ACT-36).
                    target_item, outing_step = cabinet, "shoes"
                else:
                    welcome_door = door
            elif urgent_sleep:
                reason = "urgent_sleep"
                activity = "sleep"
            elif urgent_food:
                reason = "urgent_food"
                activity = "cook"
            elif urgent_fun:
                reason = "urgent_fun"
                activity, target_item = _bored_leisure(room_items, seats, member, slot)
                leisure_pick = True
            elif climate_axis:
                reason = "climate"
                fallback = f"{climate_axis}_rest"
                kind = member.discomfort[climate_axis].get("coping") or fallback
                if kind == "check_thermometer" and (
                    now - member.discomfort[climate_axis].get("coping_at", now)
                    >= THERMOMETER_GLANCE
                ):
                    # The glance is short; after it the resident waits it out.
                    kind = fallback
                chosen = self._coping_target(
                    kind,
                    room_items,
                    bool(room_windows),
                    {
                        item.id: self._humidifier_role(item)
                        for item in room_items
                        if item.kind == HUMIDIFIER
                    },
                )
                climate_coped = chosen is not None
                if chosen is None:
                    if update_plan:
                        self._coping_abandoned(member, climate_axis)
                    kind, chosen = fallback, self._coping_target(fallback, room_items)
                activity, target_item = chosen
                coping = {"axis": climate_axis, "kind": kind}
            elif (
                not room_lit
                and dark_bedtime
                and mirror is None
                and basin is None
                and member.energy < dark_sleep_below
                and (beds := [i for i in room_items if i.kind == "bed"])
            ):
                reason = "dark_bedtime"
                # Only a human bed starts this (a pet bed changes where a pet
                # sleeps, never when); a pet is moved to a pet bed below.
                target_item = beds[0]
                activity = "sleep"
            else:
                help_robot = (
                    self._error_robot(room_items, now) if human and not pinned else None
                )
                if (
                    help_robot is not None
                    and error_helper(current_room_id) == member.id
                ):
                    reason = "vacuum_help"
                    activity, target_item = VACUUM_HELP, help_robot
                elif routine in ("sleep", "cook"):
                    reason = "routine"
                    # The reservation pass below finds a free bed or cooking spot.
                    activity = routine
                elif continuing_coffee(room_items):
                    reason = "continue_coffee"
                    # The sip continues the brew of the previous tick: it is not a
                    # fresh pick, and does not need the machine to be free.
                    activity = "coffee"
                elif toilet_target is not None:
                    reason = "toilet"
                    activity, target_item = "toilet", toilet_target
                    seats.take(target_item, member.id)
                elif basin is not None:
                    reason = "wash"
                    # Washing up at a free basin. With none (or taken) this is
                    # skipped, the resident goes on with the normal pick without
                    # waiting, and the next try is a retry interval later. Taken
                    # here, before darkness coping, like the mirror.
                    activity, target_item = WASH_ACTIVITY, basin
                    seats.take(basin, member.id)
                elif mirror is not None:
                    reason = "mirror"
                    # Getting ready at a free mirror. With none (or taken) this
                    # is skipped and the resident goes on with the normal pick,
                    # without waiting. Taken here, before darkness coping, so
                    # nothing can replace it unjudged.
                    activity, target_item = "mirror", mirror
                    seats.take(mirror, member.id)
                elif (
                    welcoming
                    and ((human and not greeted) or member.kind in PET_KINDS)
                    and not family.just_arrived(member, now)
                    and (self._welcome.cast is None or member.id in self._welcome.cast)
                    and not (at_event or member.refuge or continuing_meal(member))
                    and not (
                        member.creative.goal
                        and member.creative.goal.since_us is not None
                    )
                    and not (
                        (meal := previous_meals.get(member.id))
                        and meal.last >= slot_base - 1
                    )
                    and not (throw and member.id == throw["pet"])
                ):
                    reason = "welcome"
                    activity = "welcome_home" if human else "pet_welcome"
                    greeted |= human
                    doors = self.apartment.openings.values()
                    welcome_door = next(
                        (op for op in doors if op.kind == "entry_door"), None
                    )
                    if welcome_door:
                        current_room_id = welcome_door.room_id
                        room_items, room_windows, room_lit = self._room_context(
                            current_room_id, lit_rooms
                        )
                    else:
                        welcome_door = next(
                            (
                                op
                                for op in doors
                                if op.room_id == current_room_id
                                and op.kind in ("door", "patio_door")
                            ),
                            None,
                        )
                elif appliance := self._appliance_reaction(
                    member, room_items, seats, now
                ):
                    # An exclusive chore follows personal routines and precedes
                    # ambient reactions, so a running device cannot hide a completion.
                    activity, target_item = appliance
                    reason = "appliance"
                elif notice := self._notice_reaction(
                    member, room_items, seats, notices
                ):
                    # The notice objects come right after the appliances, for the same
                    # reason: a bounded reaction to a state of the home that no personal
                    # flow gives way to, and that only the idle picks below give way to.
                    activity, target_item, calendar_step = notice
                    reason = "notice"
                elif at_event:
                    # A step under way goes before the idle picks only, like the notices.
                    # Where they stand is settled below, once both are known to be free.
                    reason = "shared_event"
                elif (
                    not event_start
                    and not own_run
                    and not any(
                        member.id in scene.roles.values()
                        for scene in self.events.active
                    )
                    and not (
                        human
                        and self.apartment.bindings
                        and creativity.work_turn(
                            self.apartment,
                            member,
                            now,
                            slot // 2,
                            (slot_base - slot % 2) * 55,
                            # A work left waiting, perhaps in the dark, must
                            # not silence the devices around it.
                            catch_up=False,
                        )
                        and any(i.kind == "desk" for i in room_items)
                    )
                    and not (
                        member.creative.goal
                        and member.creative.goal.since_us is not None
                    )
                    and (
                        device_reaction := self._member_device_reaction(
                            member, room_items, room_windows, now, seats
                        )
                    )
                ):
                    reason = "device_reaction"
                    activity, target_item, target_window, vacuum_spot, vacuum_tree = (
                        device_reaction
                    )
                elif (
                    pick is None and routine == "rest" and outings.has_book(member, now)
                ):
                    reason = "library_book"
                    activity = "read"
                    target_item = next(
                        (
                            i
                            for kind in outings.READING_SEATS
                            for i in room_items
                            if i.kind == kind and not seats.full(i, member.id)
                        ),
                        None,
                    )
                elif job and job[1] in room_items:
                    reason = "leisure"
                    activity, target_item = job
                    leisure_pick = True
                elif pick and pick.choice.room_id == current_room_id:
                    reason = "keep_choice" if pick.kept else "leisure"
                    activity = pick.choice.activity
                    if activity in IDLE:
                        activity = "rest"
                    target_item = self.apartment.furniture.get(pick.choice.furniture_id)
                    leisure_pick = True
                else:
                    # Somebody expected here, or whose plans just fell through.
                    reason = "leisure"
                    activity = "play" if errand_play else "rest"
                    leisure_pick = True
            if decision:
                decision.choice(reason, activity, target_item)
            leisure_step = None
            leisure_source = None
            chore = None
            if (
                member.kind.startswith("person_")
                and leisure_pick
                and activity in ("play", "rest", "sit", "sweep", "laundry")
                and not (pinned or reaction or coping or climate_axis)
                and not (urgent_sleep or urgent_food or urgent_fun)
            ):
                chore = housework.choose(
                    self.apartment,
                    room_items,
                    seats,
                    member.id,
                    slot_base,
                    previous_runs.get(member.id),
                )
                leisure_item = None
                make_room = current_room_id in event_rooms or member.id in event_guests
                if (
                    chore
                    and make_room
                    and chore[2].start == slot_base
                    and len(chore[2].steps) > event_wait
                ):
                    chore = None
                if chore:
                    leisure_item, leisure_step, run = chore
                elif hour in (7, 19):
                    for shade in room_items:
                        if shade.kind not in housework.SHADES or seats.full(
                            shade, member.id
                        ):
                            continue
                        stamp = shades.get(shade.id)
                        if (
                            stamp
                            and stamp[:2] == (local_day, hour)
                            and stamp[2:] != (slot_base, member.id)
                        ):
                            continue
                        leisure_item = shade
                        leisure_step = "open_shade" if hour == 7 else "close_shade"
                        break
                if leisure_item is None and activity != "laundry":
                    closed = closed_now(room_items, current_room_id, hour)
                    leisure_item, leisure_step, leisure_source = _occasional_leisure(
                        room_items,
                        seats,
                        member,
                        slot_base,
                        HUMAN_LEISURE_SCHEDULE,
                        closed=closed,
                        busy={view["furniture_id"] for view in result},
                        errand=errands.get(member.id),
                    )
                    if (
                        make_room
                        and leisure_source
                        and all(
                            (slot_base + seed + n) % 53
                            in HUMAN_LEISURE_SCHEDULE[leisure_source.kind]
                            for n in range(event_wait + 1)
                        )
                    ):
                        leisure_item = leisure_step = leisure_source = None
                if leisure_item is not None:
                    activity = "rest" if leisure_step in RESTFUL_STEPS else "play"
                    if chore or leisure_item.kind in housework.SHADES:
                        activity = "rest"
                    target_item = leisure_item
                    seats.take(leisure_item, member.id)
                    if leisure_source not in (None, leisure_item):
                        seats.take(leisure_source, member.id)
            if decision:
                decision.choice("housework", activity, target_item)
            # A cat's turn at a cat tree: a climb takes the place of a floor play, a
            # perch or a descent follows a climb (or a perch) taken on the tick before
            # in place of whatever idle choice was made. Nothing else is replaced, so
            # needs, reactions, climate, darkness and sleep keep their priority.
            tree_turn = tree_due(member) if leisure_pick else None
            if tree_turn is not None and (
                activity == "play"
                if tree_turn == CAT_TREE_STEPS[0]
                else activity not in CAT_TREE_KEEPS
            ):
                before = tree_prior(member)
                tree = next(
                    (
                        item
                        for item in sorted(room_items, key=lambda item: item.id)
                        if item.kind == CAT_TREE
                        and (
                            tree_turn == CAT_TREE_STEPS[0] or before["tree"] == item.id
                        )
                        and not seats.full(item, member.id)
                    ),
                    None,
                )
                if tree is not None:
                    activity, target_item = "play", tree
                    seats.take(tree, member.id)
                else:
                    tree_turn = None
            else:
                tree_turn = None
            cat_prop_step = None
            cat_phase = pet_care.phase_of(slot_base, member.id)
            cat_kind = (
                "scratching_post"
                if cat_phase in (6, 7)
                else "cardboard_box"
                if cat_phase in (14, 15)
                else None
            )
            if (
                member.kind == "cat"
                and leisure_pick
                and cat_kind
                and activity in ("play", "groom", "rest")
                and (target_item is None or target_item.kind in RUG_KINDS)
                and tree_turn is None
                and not (pinned or reaction or coping or climate_axis)
                and not (urgent_sleep or urgent_food or urgent_fun)
            ):
                prop = next(
                    (
                        item
                        for item in room_items
                        if item.kind == cat_kind and not seats.full(item, member.id)
                    ),
                    None,
                )
                if prop is not None:
                    target_item = prop
                    seats.take(prop, member.id)
                    cat_prop_step = (
                        ("scratch", "stretch")
                        if cat_kind == "scratching_post"
                        else ("hide", "peek")
                    )[cat_phase % 2]
            if decision:
                decision.choice("cat_play", activity, target_item)
            # A toy ball: only a play is replaced (by a pet's step; a person's follows).
            ball_role = None
            can_offer_ball = (
                (balls or hidden_balls)
                and member.kind in PET_KINDS
                and (not throw or member.id != throw["pet"])
                and leisure_pick
                and tree_turn is None
                and cat_prop_step is None
                and not (target_item is not None and target_item.kind == CAT_TREE)
                and activity == "play"
            )
            if can_offer_ball and decision and hidden_balls:
                for item in room_items:
                    if item.id in sofa_balls:
                        decision.record(
                            "reserved_by_sofa_event",
                            target_id=item.id,
                            event_id=sofa_balls[item.id],
                        )
                    elif item.id in hidden_balls:
                        decision.record("reserved_by_direct_throw", target_id=item.id)
            if can_offer_ball and balls:
                ball_role = self._ball_offer(
                    member,
                    (item for item in room_items if item.id in balls),
                    current_room_id,
                    seats,
                    ball_frozen,
                    ball_record,
                    ball_clock,
                    ball_pets,
                )
                if ball_role is not None:
                    activity, target_item = "play", ball_role[0]
            if decision:
                decision.choice("ball_target", activity, target_item)
            # Pet supplies, for a pet with nothing else to do. Only what it does on the
            # floor or a rug is replaced, and the activity stays what it was.
            care_step = None
            care_seat = None
            # The stretch after a sleep in a pet bed comes first.
            woke = sleeping_run(member) if member.kind in PET_KINDS else None
            if (
                member.kind in PET_KINDS
                and not (woke and woke["last"] == slot_base - 1)
                and leisure_pick
                and activity in IDLE_PET
                and (target_item is None or target_item.kind in RUG_KINDS)
                and tree_turn is None
                and cat_prop_step is None
                and ball_role is None
                and not (pinned or reaction or coping or climate_axis)
                and not (urgent_sleep or urgent_food or urgent_fun)
            ):
                busy_boxes = self._busy_litter_boxes(room_items)
                offers = [pet_care.solo_step(member.kind, cat_phase)]
                if feeding:
                    offers.insert(0, (pet_care.PET_FEEDER, feeding))
                for kind, step in filter(None, offers):
                    supply = next(
                        (
                            item
                            for item in room_items
                            if item.kind == kind
                            and item.id not in busy_boxes
                            and not seats.full(item, member.id)
                        ),
                        None,
                    )
                    if supply is not None:
                        target_item, care_step = supply, step
                        care_seat = seats.take(supply, member.id)
                        break
            if decision:
                decision.choice("pet_care", activity, target_item)
            # Warm water may turn an idle evening into a bath; nothing else is replaced.
            record = shower_log.get(member.id)
            day_turn = (local_day, slot_base // 2)
            if (
                leisure_pick
                and reason == "leisure"
                and member.kind.startswith("person_")
                and activity in water_heater.IDLE
                and (target_item is None or target_item.kind in RUG_KINDS)
                and hour in water_heater.BATH_HOURS
                and leisure_step is None
                and care_step is None
                and not event_start
                and not (pinned or reaction or coping or climate_axis)
                and not (urgent_sleep or urgent_food or urgent_fun)
                and not (
                    member.creative.goal and member.creative.goal.since_us is not None
                )
                and (
                    tub := self._warm_bath(
                        member.id,
                        room_items,
                        seats,
                        now,
                        *day_turn,
                        bool(
                            record
                            and record["step"] == "dry"
                            and record["day"] == local_day
                        ),
                    )
                )
            ):
                activity, target_item = "bathe", tub
                if update_plan:
                    self._warm_baths[member.id] = day_turn
            # The booth takes an ordinary bath choice, without adding another daily
            # clock. A towel follows only a shower planned on the previous tick.
            # The first plan of a slot freezes its stage, including no stage.
            shower_step = None
            record = shower_log.get(member.id)
            shower_candidate = None
            if (
                leisure_pick
                and member.kind.startswith("person_")
                and not (urgent_sleep or urgent_food or urgent_fun)
            ):
                if shower_frozen:
                    if record and record["slot"] == slot_base:
                        shower_candidate = (record["booth"], record["step"])
                elif (
                    record
                    and record["slot"] == slot_base - 1
                    and record["step"] == "shower"
                    and member.planned_activity == "shower"
                ):
                    shower_candidate = (record["booth"], "dry")
                elif (
                    activity == "bathe"
                    and target_item
                    and target_item.kind == "shower_booth"
                    # Nobody leaves the tub half way because the booth came free.
                    and not bathing(member.id)
                    and (
                        not record
                        or (
                            not (record["step"] == "dry" and record["day"] == local_day)
                            and slot_base - record["slot"] >= 16
                        )
                    )
                ):
                    shower_candidate = (target_item.id, "shower")
            if shower_candidate:
                booth = next(
                    (
                        i
                        for i in room_items
                        if i.id == shower_candidate[0]
                        and i.kind == "shower_booth"
                        and not seats.full(i, member.id)
                    ),
                    None,
                )
                if booth:
                    activity, target_item, shower_step = (
                        "shower",
                        booth,
                        shower_candidate[1],
                    )
                    seats.take(booth, member.id)
            # A completed turn stays complete on reads and replans too. Check
            # only after resolving a recorded stage so the towel remains visible.
            if (
                activity == "bathe"
                and target_item
                and target_item.kind == "shower_booth"
            ):
                completed_today = bool(
                    record and record["step"] == "dry" and record["day"] == local_day
                )
                target_item = (
                    None
                    if completed_today
                    else next(
                        (
                            i
                            for i in room_items
                            if i.kind == "bathtub" and not seats.full(i, member.id)
                        ),
                        None,
                    )
                )
                if target_item is None:
                    activity = "rest"
            if decision:
                decision.choice("bath", activity, target_item)
            # Rain or evening at open jars. Whoever is free puts the lid on, from another
            # room too; a reaction to the home, a chore, a game, a meal or work under way
            # is not cut off for it, as the lid can wait for the next tick.
            meal_before = previous_meals.get(member.id)
            if (
                human
                and reason in ("leisure", "keep_choice")
                # The lid can wait until a chore is finished.
                and activity in EVENT_LEAVES - chores.PACED
                and leisure_step is None
                and not event_start
                and not (pinned or reaction or coping or climate_axis)
                and not (member.refuge or refuge_ended)
                and not (urgent_sleep or urgent_food or urgent_fun)
                and member.planned_activity not in SHARED_PLANS
                and not (meal_before and meal_before.last == slot_base - 1)
                and not (
                    member.creative.goal and member.creative.goal.since_us is not None
                )
                and (cover_jar := jar_to_cover(member.id, current_room_id))
            ):
                activity, target_item = "rest", cover_jar
                leisure_step = jangdok.COVER
                seats.take(cover_jar, member.id)
                if cover_jar.room_id != current_room_id:
                    current_room_id = cover_jar.room_id
                    room_items, room_windows, room_lit = self._room_context(
                        current_room_id, lit_rooms
                    )
            if decision:
                decision.choice("jars", activity, target_item)
            # Before the first plan, preview the same offer without starting
            # a goal. After the plan, replay the committed desk.
            offer_project = (
                update_plan or not same_tick or member.id not in self._activity_before
            )
            if update_plan and creativity.expire(self.apartment, member, now):
                self._world_dirty = True
            goal = member.creative.goal
            working = goal is not None and goal.since_us is not None
            pause = None
            drawn = None

            def usable(room_id, lit_rooms=lit_rooms, hour=hour):
                """Whether there is enough light to work in this room."""
                if self._room_context(room_id, lit_rooms)[2]:
                    return True
                # An unconnected starter home still has daytime light. A real
                # reading or a configured light takes precedence over that.
                lux = lux_readings.get(room_id)
                if lux is not None:
                    return not feelings.darkness(lux)
                return self._daylit(room_id, hour)

            # A finished song is played once, in one leisure turn of its composer.
            recital = None
            if update_plan and creativity.drop_recital(member, now, slot // 2):
                self._world_dirty = True
            if (
                leisure_pick
                and not event_start
                and not urgent_fun
                and leisure_step is None
                and (
                    activity in ("read", "rest", "window", "sit")
                    or (activity == "play" and target_item is None)
                )
                and (
                    song := creativity.recital_due(
                        member, now, slot // 2, (slot_base - slot % 2) * 55
                    )
                )
            ):
                free = [
                    i
                    for i in self._project_places(current_room_id, room_items, member)
                    if i.kind in creativity.INSTRUMENTS
                    and not seats.full(i, member.id)
                    and usable(i.room_id)
                ]
                spot = next((i for i in free if i.id == song["spot"]), None)
                if spot or (update_plan and free):
                    spot = spot or free[0]
                    recital = song
                    activity, target_item = "create", spot
                    if spot.room_id != current_room_id:
                        current_room_id = spot.room_id
                        room_items, room_windows, room_lit = self._room_context(
                            current_room_id, lit_rooms
                        )
                    if update_plan and song["turn"] is None:
                        song.update(turn=slot // 2, spot=spot.id)
                        self._world_dirty = True
                        self._log_journal(
                            now,
                            resident_id=member.id,
                            resident_name=member.name,
                            room_id=current_room_id,
                            event="resident_recital",
                            detail=song["kind"],
                            work_id=song["work"]
                            if song["work"] in self.apartment.works
                            else None,
                        )
            if (
                leisure_pick
                and not event_start
                and not urgent_fun
                and self._completed_turns.get(member.id) != slot // 2
                and leisure_step is None
                and (
                    activity in ("read", "rest", "window", "sit")
                    or (activity == "play" and target_item is None)
                )
                and (
                    working
                    if not offer_project
                    else creativity.work_turn(
                        self.apartment,
                        member,
                        now,
                        slot // 2,
                        (slot_base - slot % 2) * 55,
                    )
                )
            ):
                # A workplace in another room is worth walking to, unless the
                # resident is sheltering in this one.
                places = self._project_places(current_room_id, room_items, member)
                # Someone who left stuffy air still goes back to work at their desk.
                places += self._left_desks(member.id, current_room_id)

                if not goal and offer_project:
                    # Only places that can really be used now are drawn from, so
                    # a dark kitchen never holds back a lit desk.
                    drawn = creativity.draw(
                        self.apartment,
                        member,
                        now,
                        places={
                            i.kind
                            for i in places
                            if not seats.full(i, member.id) and usable(i.room_id)
                        }
                        # A garden in the yard is chosen here and worked on there.
                        | (
                            {"planter_box"}
                            if self._yard_garden_open(member, now)
                            else set()
                        ),
                        season=self._season(now)[0],
                        weather=weather if room_windows else None,
                    )
                    if (
                        drawn
                        and creativity.outdoors(self.apartment, drawn.kind)
                        and update_plan
                    ):
                        goal = self._start_project(member, drawn, current_room_id, now)
                project = goal or drawn
                kinds = (
                    creativity.TASKS[project.kind].furniture if project else ("desk",)
                )
                desks = [i for i in places if i.kind in kinds]
                free = [i for i in desks if not seats.full(i, member.id)]
                desk = next((i for i in free if goal and i.id == goal.desk), None)
                spot = desk
                if not desk or (offer_project and not usable(desk.room_id)):
                    # A second stove in a lit room is as good as the goal's own.
                    # A view replays the committed spot and never picks another.
                    spot = next(
                        (i for i in free if usable(i.room_id)),
                        desk or (free[0] if free else None),
                    )
                # A workplace in another room is dark only if a free spot there
                # is; with none free it is busy, whatever this room is like.
                dark = (
                    not usable(spot.room_id)
                    if spot
                    else not (project and desks) and not usable(current_room_id)
                )
                waiting = (
                    not desks
                    and project is not None
                    and creativity.outdoors(self.apartment, project.kind)
                )
                if waiting:
                    # No lamp indoors would help it.
                    pause = "yard"
                elif dark:
                    pause = "dark"
                elif not spot:
                    if desks:
                        pause = "busy" if kinds == ("desk",) else "busy_place"
                    elif project:
                        pause = creativity.missing_reason(project.kind)
                    else:
                        pause = "missing_desk"
                elif offer_project or desk:
                    activity, target_item = "create", spot
                    if update_plan and spot in self._left_desks(
                        member.id, current_room_id
                    ):
                        self._air_holds.pop(member.id, None)
                    if spot.room_id != current_room_id:
                        current_room_id = spot.room_id
                        room_items, room_windows, room_lit = self._room_context(
                            current_room_id, lit_rooms
                        )

            if (
                update_plan
                and goal
                and not recital
                and (pause in ("dark", "yard") or activity == "create")
            ):
                # Held by darkness, or by a yard nobody goes to, for a day, a garden
                # or kitchen goal is given up.
                if creativity.shade(member, now, pause in ("dark", "yard")):
                    self._world_dirty = True
                if member.creative.goal is None:
                    goal, working = None, False
            if decision:
                decision.choice("creative_project", activity, target_item)
            if (
                leisure_pick
                and leisure_step is None
                and cat_prop_step is None
                and care_step is None
                and tree_turn is None
                and ball_role is None
                and activity in ("rest", "sit", "window", "play")
                and (
                    activity != "play"
                    or target_item is None
                    or target_item.kind in RUG_KINDS
                )
                and not (urgent_sleep or urgent_food or urgent_fun)
                and not (pinned or reaction or coping or climate_axis)
            ):
                offer = update_plan and conversation_turn is not None
                for interest in self.conversations.interests(member.id, now, offer):
                    if interest.kind == "bird":
                        win = self.apartment.openings.get(interest.target)
                        if win not in room_windows:
                            continue
                        activity, target_item, target_window = "window", None, win
                    else:
                        display = self.apartment.furniture.get(interest.target)
                        if (
                            member.kind in PET_KINDS
                            or display not in room_items
                            or seats.full(display, member.id)
                        ):
                            continue
                        activity, target_item = "admire", display
                    if offer:
                        conversation_turn.offered[member.id] = interest
                    break

            seat_index: int | None = care_seat
            if activity in SCREEN_REACTIONS and target_item:
                tv_id = target_item.id
                target_item = next(
                    (
                        item
                        for kind in ("sofa", "armchair", "chair")
                        for item in room_items
                        if item.kind == kind and not seats.full(item, member.id)
                    ),
                    target_item,
                )
                seat_index = seats.take(target_item, member.id)
            elif target_item and (
                activity in CHORES.values()
                or activity in CHORE_ACTIVITIES
                or (activity == "nap" and not human and member.kind != "mori")
            ):
                if activity == "nap" and (
                    seats.full(target_item, member.id)
                    or (
                        target_item.kind == "sofa"
                        and not seats.empty(target_item, member.id)
                    )
                ):
                    # Lying down needs the whole sofa: take another bed or an
                    # empty sofa, or nap without furniture.
                    target_item = next(
                        (
                            item
                            for item in room_items
                            if item.kind in ("bed", "sofa", "armchair")
                            and (
                                item.kind != "armchair" or member.kind not in PET_KINDS
                            )
                            and not seats.full(item, member.id)
                            and seats.empty(item, member.id)
                        ),
                        None,
                    )
                # A robot may still switch from a nap to charging.
                if target_item and not (activity == "nap" and member.kind == "robot"):
                    seats.take(target_item, member.id, whole=True)

            if activity == "computer":
                # One seat at the monitor; without a free computer, read at a desk
                # (before darkness coping, so that read is judged like any other).
                if (
                    target_item is None
                    or target_item.kind != "computer"
                    or seats.full(target_item, member.id)
                ):
                    target_item = next(
                        (
                            item
                            for item in room_items
                            if item.kind == "computer"
                            and not seats.full(item, member.id)
                        ),
                        None,
                    )
                if target_item is None:
                    target_item = next(
                        (
                            item
                            for kind in READING_KINDS
                            for item in room_items
                            if item.kind == kind and not seats.full(item, member.id)
                        ),
                        None,
                    )
                    activity = "read" if target_item else "rest"

            coffee_stage = None
            beside_machine = None
            if activity == "coffee":
                # Resolved before darkness coping, like the computer's desk read,
                # so whatever replaces coffee is judged like any other activity.
                coffee_stage = _coffee_stage(slot)
                machine = next(
                    (
                        item
                        for item in room_items
                        if item.kind == "coffee_machine"
                        and not seats.full(item, member.id)
                    ),
                    None,
                )
                seat = None
                if coffee_stage == "sip":
                    seat = next(
                        (
                            item
                            for kind in COFFEE_SEATS
                            for item in room_items
                            if item.kind == kind and not seats.full(item, member.id)
                        ),
                        None,
                    )
                if seat is not None:
                    # The cup is carried to a free seat, claimed through the ledger.
                    target_item = seat
                    seat_index = seats.take(seat, member.id)
                elif machine is not None:
                    # Brewing, or finishing the cup beside the machine.
                    target_item = machine
                    seats.take(machine, member.id)
                elif coffee_stage == "sip" and (
                    beside_machine := next(
                        (i for i in room_items if i.kind == "coffee_machine"), None
                    )
                ):
                    # Someone else brews: finish the cup at a spot next to it.
                    target_item = None
                else:
                    # Defensive: with no free machine have a plain drink elsewhere.
                    activity, target_item, coffee_stage = (
                        feelings.DRINK_ACTIVITY,
                        None,
                        None,
                    )

            if activity == REFILL_BOWL and target_item is not None:
                # One pourer at a bowl; taken, the resident just does something else.
                if seats.full(target_item, member.id):
                    activity, target_item = "rest", None
                else:
                    seats.take(target_item, member.id)
                    levels[target_item.id] = BOWL_FULL
                    pours[target_item.id] = member.id
            elif activity in (REFILL_WATER, EMPTY_TANK) and target_item is not None:
                # One person at a unit; taken, the resident just does something else.
                if seats.full(target_item, member.id):
                    activity, target_item = "rest", None
                else:
                    seats.take(target_item, member.id)
            elif (
                activity == "cook"
                and member.kind in PET_KINDS
                and reaction is None
                and coping is None
            ):
                # A hungry pet joins a meal of the feeder, else eats at a bowl that has
                # food and is not in use; without one it eats the way it always did
                # (hunger recovers alike).
                feeder = next(
                    (
                        item
                        for item in room_items
                        if feeding == "feed"
                        and item.kind == pet_care.PET_FEEDER
                        and not seats.full(item, member.id)
                    ),
                    None,
                )
                bowl = feeder or next(
                    (
                        item
                        for item in room_items
                        if item.kind == "pet_bowl"
                        and not seats.full(item, member.id)
                        and bowl_has_food(item, member.id)
                    ),
                    None,
                )
                if bowl is not None:
                    activity, target_item = EAT_BOWL, bowl
                    seat = seats.take(bowl, member.id)
                if feeder is not None:
                    seat_index, care_step = seat, feeding
                elif bowl is not None:
                    if member.id not in logged(bowl.id)["eaters"]:
                        levels[bowl.id] = max(0, levels[bowl.id] - BOWL_BITE)
                    bowl_meals.setdefault(bowl.id, set()).add(member.id)

            if (
                member.kind in PET_KINDS
                and not pinned
                and reaction is None
                and coping is None
                and (
                    (
                        activity == "sleep"
                        and (
                            target_item is None or target_item.kind in ("bed", PET_BED)
                        )
                    )
                    or (activity == "nap" and target_item is None)
                )
            ):
                # A pet that sleeps where there is a pet bed curls up in a free one
                # (its own first), else on a free rug; with neither the usual bed
                # or spot below stays. A sleeping pet's bed is reserved below.
                spot = _pet_spot(room_items, seats, member, own_bed, warm_blankets)
                if spot is not None:
                    target_item = spot
                    if spot.kind != PET_BED:
                        activity = "nap"
                    if activity == "nap":
                        seats.take(spot, member.id, whole=True)

            if decision:
                decision.choice("furniture_selection", activity, target_item)
            if (
                not pinned
                and reaction is None
                and coping is None
                # A borrowed book is read by daylight where no lamp says otherwise,
                # or a home without lights would keep it for good.
                and not (
                    reason == "library_book" and self._daylit(current_room_id, hour)
                )
            ):
                current_room_id, room_items, room_lit, activity, target_item, coping = (
                    self._cope_with_darkness(
                        member,
                        now,
                        lux=lux_readings.get(current_room_id),
                        update_plan=update_plan,
                        lit_rooms=lit_rooms,
                        room_id=current_room_id,
                        room_items=room_items,
                        room_lit=room_lit,
                        activity=activity,
                        target_item=target_item,
                    )
                )

            if decision:
                decision.choice("darkness", activity, target_item)
            if (
                member.kind == "robot"
                and not pinned
                and reaction is None
                and coping is None
                and activity in ("sleep", "nap")
                and (
                    station := _sleep_spot(
                        self.apartment,
                        seats,
                        member.id,
                        current_room_id,
                        (CHARGING_STATION,),
                    )
                )
            ):
                current_room_id = station.room_id
                activity, target_item = "charge", station
                seats.take(station, member.id, whole=True)
            elif member.kind == "robot" and activity == "nap" and target_item:
                seats.take(target_item, member.id, whole=True)

            # Furniture used for solitary activities is reserved in stable resident-ID order.
            exclusive = {
                "sleep": ("bed",),
                "sit": ("armchair", "chair", "sofa", "dining_table"),
                "read": ("desk", "bookcase", "armchair"),
                "create": (target_item.kind,) if target_item else ("desk",),
                "admire": ("desk",),
                "computer": ("computer",),
                "cook": ("kitchen_counter", "fridge", "dining_table"),
                feelings.DRINK_ACTIVITY: (
                    WATER_PURIFIER,
                    "kitchen_counter",
                    "fridge",
                    "dining_table",
                ),
            }
            meal = meal_kind = meal_spot = None
            # Somebody pottering at the counter for something to do is not at a meal.
            if activity in ("cook", EAT_BOWL) and not (
                pinned or reaction or coping or leisure_pick
            ):
                meal = previous_meals.get(member.id)
                if not meals.under_way(meal, slot_base, member.hunger, slept_tonight):
                    meal = None
                if meal and (
                    meal.room not in self.apartment.spaces
                    or (member.refuge and meal.room != current_room_id)
                ):
                    # The meal goes along: what it has taken and how far it is stay.
                    meal = replace(
                        meal,
                        room=current_room_id,
                        prep=(),
                        source=None,
                        table="" if member.kind in PET_KINDS else None,
                        kind=meal.kind if meal.taken else None,
                    )
                    if not meal.taken and member.kind not in PET_KINDS:
                        # Nothing taken yet: the food may come from what is here.
                        found = _new_meal(
                            room_items,
                            seats,
                            member.id,
                            slot_base,
                            meal.turn,
                            seed,
                            current_room_id,
                            cooks=human,
                            kimchi=kimchi_left(member.id),
                        )
                        meal = replace(meal, source=found.source, kind=found.kind)
                if meal and activity == "cook" and meal.room != current_room_id:
                    # Finish it even if the ordinary room visit just ended.
                    current_room_id = meal.room
                    room_items, _, room_lit = self._room_context(
                        current_room_id, lit_rooms
                    )
                if meal and not meal.taken and meal.source:
                    source = self.apartment.furniture.get(meal.source)
                    if (
                        source is None
                        or source.kind != meal.kind
                        or source.room_id != meal.room
                    ):
                        meal = replace(meal, prep=(), source=None, kind=None)
                if meal is None:
                    turn = meal_turns.get(member.id, 0)
                    if member.kind in PET_KINDS:
                        # At its bowl, or wherever it is: never at a table.
                        meal = meals.Meal(
                            slot_base - 1, 0, turn, current_room_id, table=""
                        )
                    else:
                        if not member.refuge:
                            kitchen = self._kitchen_of(
                                current_room_id,
                                space_ids,
                                cooks=human,
                                kimchi=kimchi_left(member.id),
                            )
                            if kitchen != current_room_id:
                                current_room_id = kitchen
                                room_items, room_windows, room_lit = self._room_context(
                                    current_room_id, lit_rooms
                                )
                        meal = _new_meal(
                            room_items,
                            seats,
                            member.id,
                            slot_base,
                            turn,
                            seed,
                            current_room_id,
                            cooks=human,
                            kimchi=kimchi_left(member.id),
                        )
                    if update_plan:
                        meal_turns[member.id] = turn + 1
                step = meal.step(slot_base)
                meal = replace(meal, last=slot_base, done=step)
                meal_kind = meal.kind
                if activity == "cook":
                    at = meal.prep[step - 1] if step <= len(meal.prep) else None
                    station = next(
                        (
                            item
                            for item in room_items
                            if item.id == at and not seats.full(item, member.id)
                        ),
                        None,
                    )
                    if station:
                        target_item = station
                    else:
                        # At the table it began at, else standing up.
                        table = next(
                            (
                                item
                                for item in room_items
                                if item.kind == "dining_table"
                                and meal.table in (None, item.id)
                                and not seats.full(item, member.id)
                            ),
                            None,
                        )
                        meal = replace(meal, table=table.id if table else "")
                        activity, target_item = "snack", table
                        if table:
                            seat_index = seats.take(table, member.id)
                        elif source := self.apartment.furniture.get(meal.source or ""):
                            meal_spot = (source.x, min(84, source.y + 14))
                        else:
                            meal_spot = (34 + seed % 33, 38 + seed * 3 % 30)
                cooking[member.id] = meal
            if (
                activity != "shower"
                or not target_item
                or target_item.kind != "shower_booth"
            ):
                shower_step = None
            if shower_step and update_plan and not shower_frozen:
                shower_log[member.id] = {
                    "slot": slot_base,
                    "booth": target_item.id,
                    "step": shower_step,
                    "day": local_day,
                    # The extra one of warm water, up to its towel.
                    "warm": record["warm"]
                    if shower_step == "dry"
                    else self._warm_baths.get(member.id) == day_turn,
                }
            # The extra bath of warm water has its own count and does not use this one up.
            if activity == "bathe" and target_item and update_plan:
                bath = self._baths.get(member.id)
                if (
                    not (bath and 0 <= slot_base - bath[1] < BATH_TICKS)
                    and self._warm_baths.get(member.id) != day_turn
                ):
                    self._baths[member.id] = (
                        local_day,
                        slot_base,
                        target_item.id if job and job[1] is target_item else None,
                    )
            toilet_step = (
                toilet["step"]
                if toilet and activity == "toilet" and target_item
                else None
            )
            if toilet_step and update_plan and not toilet_frozen:
                toilet_log[member.id] = {
                    "slot": slot_base,
                    "step": toilet_step,
                    "toilet": target_item.id
                    if toilet_step == "use"
                    else toilet["toilet"],
                    "cycle": toilet["cycle"],
                    "done": toilet_step != "use",
                }
            planned = activity
            if decision:
                decision.choice("meal_or_charge", activity, target_item)
            if (human or member.kind == "mori") and activity in ("sleep", "nap"):
                # Asleep again, they lie down where they lay, unless coping or a
                # reaction is settling it in the room they are in.
                kinds = HUMAN_SLEEP_FURNITURE if human else MORI_SLEEP_FURNITURE
                keeps = (
                    place is not None
                    and coping is None
                    and reaction is None
                    and seats.empty(place, member.id)
                )
                if (
                    keeps
                    and not committed_sleep
                    and member.refuge
                    and place.room_id != current_room_id
                ):
                    # They sleep in the refuge if it has somewhere to lie down.
                    spot = _sleep_spot(
                        self.apartment,
                        seats,
                        member.id,
                        current_room_id,
                        kinds,
                        local_only=True,
                    )
                    # The one Mori is keeping there does not count.
                    if spot is not None and not seats.lent_away(spot, member.id):
                        keeps, target_item = False, spot
                if keeps:
                    target_item = place
                elif (
                    target_item is None
                    or (
                        member.kind == "mori"
                        and target_item.kind not in MORI_SLEEP_FURNITURE
                    )
                    or not seats.empty(target_item, member.id)
                    # The bed of a dark room may be the one Mori is keeping.
                    or (
                        coping is None
                        and reaction is None
                        and seats.lent_away(target_item, member.id)
                    )
                ):
                    # Whoever shelters lies down there if they can: the better bed of the
                    # room they left would only send them off again.
                    target_item = next(
                        (
                            spot
                            for local in (
                                (True,)
                                if coping or reaction
                                else (True, False)
                                if member.refuge
                                else (False,)
                            )
                            if (
                                spot := _sleep_spot(
                                    self.apartment,
                                    seats,
                                    member.id,
                                    current_room_id,
                                    kinds,
                                    local_only=local,
                                )
                            )
                        ),
                        None,
                    )
                if start.rose is None and start.slept and target_item:
                    start.rose = target_item.room_id != start.room_id and (
                        target_item.room_id
                    )
                if start.rose:
                    # Nobody is carried from one bed to another asleep: they get up and
                    # walk there first.
                    current_room_id = start.rose
                    activity, target_item = "rest", None
                elif target_item:
                    current_room_id = target_item.room_id
                    if target_item.kind != "bed":
                        activity = "nap"
                    seats.take(target_item, member.id, whole=True)
                elif human:
                    activity = "tired_rest" if activity == "sleep" else "sweep"
                else:
                    activity = "nap"
            slept_on = (
                target_item.id
                if (human or member.kind == "mori")
                and activity in ("sleep", "nap")
                and target_item is not None
                else None
            )
            if (
                notices is not None
                and human
                and not pinned
                and reaction is None
                and coping is None
                and activity in ("sleep", "nap")
                and (clock := notices["alarms"].get(current_room_id)) is not None
            ):
                # An alarm time that has just passed wakes people asleep or napping in that
                # room (their bed having been settled above). It lasts as long as the alarm
                # window and is a plan of the moment only: nothing is saved, and afterwards
                # the usual routine decides again.
                activity, target_item = WAKE_ALARM, clock
            if decision:
                decision.choice("sleep_or_alarm", activity, target_item)
            reservation = (
                "sit"
                if activity in ("hot_rest", "tired_rest") and target_item is None
                else activity
            )
            if reservation in exclusive and not (
                (human or member.kind == "mori") and activity == "sleep"
            ):
                if target_item is None or seats.full(target_item, member.id):
                    target_item = next(
                        (
                            item
                            for kind in exclusive[reservation]
                            for item in room_items
                            if item.kind == kind and not seats.full(item, member.id)
                        ),
                        None,
                    )
                if target_item is None:
                    activity = {
                        "sleep": "nap",
                        "cook": "snack",
                        "hot_rest": "hot_rest",
                        "tired_rest": "tired_rest",
                    }.get(activity, "cold_rest" if comfort == "cold" else "rest")
                else:
                    seat_index = seats.take(target_item, member.id)
                    if (
                        activity == "cook"
                        and target_item.kind == "dining_table"
                        and not reaction
                        and not coping
                    ):
                        activity = "snack"
            if decision:
                decision.choice("reservation", activity, target_item)
            # An idle dog can curl up on a free cushion without changing its activity.
            if (
                member.kind in BALL_FETCHERS
                and activity in ("rest", "play", "groom")
                and (slot_base + sum(ord(ch) for ch in member.id)) % 5 == 0
                and target_item is None
                and seat_index is None
                and not (pinned or reaction or coping or climate_axis)
                and not (urgent_sleep or urgent_food or urgent_fun)
            ):
                cushion = next(
                    (
                        item
                        for item in room_items
                        if item.kind == "dog_cushion"
                        and not seats.full(item, member.id)
                    ),
                    None,
                )
                if cushion is not None:
                    target_item = cushion
                    seat_index = seats.take(cushion, member.id)
            pet_bed_step = None
            if member.kind in PET_KINDS:
                run = sleeping_run(member)
                new_record = None
                if (
                    target_item is not None
                    and target_item.kind == PET_BED
                    and activity in ("sleep", "nap")
                ):
                    since = (
                        run["since"] if run and run["bed"] == target_item.id else None
                    )
                    since = slot_base if since is None else since
                    pet_bed_step = "circle" if since == slot_base else "curl"
                    new_record = {
                        "bed": target_item.id,
                        "state": "sleep",
                        "since": since,
                        "last": slot_base,
                    }
                elif (
                    run
                    # A slot whose first plan already recorded a sleep is not
                    # followed by a stretch in the same slot (a re-plan may wake).
                    and not (
                        bed_log.get(member.id, {}).get("last") == slot_base
                        and bed_log[member.id]["state"] == "sleep"
                    )
                    and run["last"] == slot_base - 1
                    and bed_seen.get(member.id) == slot_base - 1
                    and pet_beds[run["bed"]].room_id == current_room_id
                    and activity in STRETCH_AFTER
                    and seat_index is None
                    and tree_turn is None
                    and ball_role is None
                    and not (pinned or reaction or coping or climate_axis)
                    and not (urgent_sleep or urgent_food or urgent_fun)
                    and not seats.full(pet_beds[run["bed"]], member.id)
                ):
                    # Just woken and idle: stretch at the bed before moving on.
                    target_item = pet_beds[run["bed"]]
                    target_window = None
                    activity = "rest"
                    seats.take(target_item, member.id)
                    pet_bed_step = "stretch"
                    new_record = {
                        "bed": target_item.id,
                        "state": "stretch",
                        "since": run["since"],
                        "last": slot_base,
                    }
                if new_record is not None:
                    before = bed_record(member)
                    new_record["prev"] = (
                        {k: v for k, v in before.items() if k != "prev"}
                        if before
                        else None
                    )
                bed_updates[member.id] = new_record
            cat_tree_step = None
            if vacuum_tree and activity == FLEE_VACUUM:
                # A cat that keeps away from the vacuum sits on top of its tree.
                cat_tree_step = "perch"
            if (
                tree_turn is not None
                and activity == "play"
                and target_item is not None
                and target_item.kind == CAT_TREE
            ):
                # Taken after everything that could still replace the play: the
                # step shown is the step the record keeps.
                cat_tree_step = tree_turn
                if update_plan:
                    written = tree_log.get(member.id)
                    if written is None or written["slot"] != slot_base:
                        before = tree_prior(member)
                        tree_log[member.id] = {
                            "tree": target_item.id,
                            "step": tree_turn,
                            "slot": slot_base,
                            "prev": {k: v for k, v in before.items() if k != "prev"}
                            if before
                            else None,
                        }
            if target_item is None or target_item.kind != cat_kind:
                cat_prop_step = None
            if target_item is None or target_item.kind not in pet_care.SUPPLIES:
                care_step = None
            wash_step = None
            if (
                wash is not None
                and activity == WASH_ACTIVITY
                and target_item is not None
                and target_item.kind == WASHBASIN
            ):
                # Taken after everything that could still replace the wash: the step
                # shown is the step the record keeps (a re-plan of a recorded slot
                # shows the record, and never rewrites it).
                wash_step = WASH_STEPS[wash[2][1]][wash[0]]
                if update_plan and not wash_frozen:
                    wash_state[member.id] = {
                        "window": wash[2],
                        "step": wash[0],
                        "basin": target_item.id,
                        "slot": slot_base,
                        "done": wash[0] == len(WASH_STEPS[wash[2][1]]) - 1,
                    }
            if coping is not None and activity != planned:
                # The place for the chosen way of coping was taken.
                climate_coped = False if climate_coped is not None else None
                if update_plan:
                    self._coping_abandoned(member, coping["axis"])
                coping = (
                    {"axis": coping["axis"], "kind": f"{coping['axis']}_rest"}
                    if coping["axis"] in feelings.CLIMATE_AXES
                    else None
                )

            if (
                update_plan
                and not pinned
                and (
                    self._grow_samples(
                        member,
                        activity,
                        temp_readings.get(current_room_id),
                        humidity_readings.get(current_room_id),
                        now,
                    )
                    | self._grow_exposure(
                        member,
                        exposure,
                        current_room_id,
                        activity,
                        lux_readings.get(current_room_id),
                        now,
                    )
                )
            ):
                self._world_dirty = True

            if update_plan and climate_coped is not None:
                self._note_coping_ran(member, climate_axis, climate_coped)

            if update_plan and activity == "read" and room_lit:
                before = len(self.traces)
                self.traces = [
                    trace for trace in self.traces if trace["resident_id"] != member.id
                ]
                self._world_dirty = self._world_dirty or len(self.traces) != before

            # Account for this chosen plan until the next state change or schedule tick.
            if update_plan:
                old_skill = member.creative.skill[goal.field] if goal else None
                if activity == "create" and not recital:
                    if not goal:
                        goal = self._start_project(
                            member,
                            drawn or creativity.draw(self.apartment, member, now),
                            current_room_id,
                            now,
                        )
                    before_work = (goal.since_us, goal.desk)
                    creativity.commit(
                        self.apartment, member, now, goal.id, target_item.id
                    )
                    if before_work != (goal.since_us, goal.desk):
                        self._world_dirty = True
                elif goal and (
                    working
                    or (pause and pause != goal.reason)
                    or (goal.desk and goal.desk not in self.apartment.furniture)
                ):
                    # The reason is saved: it must not say a real person left.
                    creativity.commit(
                        self.apartment,
                        member,
                        now,
                        reason=("recital" if recital else pause)
                        or (
                            "rest"
                            if activity in outings.FAMILY_ACTIVITIES
                            else activity
                        ),
                    )
                    self._world_dirty = True
                if goal and member.creative.goal is None:
                    # The final tick may settle work completed in an earlier turn.
                    # Repeated panel reads must not start another goal this turn.
                    self._completed_turns[member.id] = slot // 2
                    if work := self.apartment.works.get(goal.id):
                        self._record_work(work, current_room_id, old_skill, now)
                    elif row := self.apartment.pantry.get(goal.id):
                        self._record_produce(row, current_room_id, old_skill, now)
            if chore:
                if target_item is chore[0]:
                    runs[member.id] = run
                else:
                    leisure_step = None
            elif leisure_step in ("open_shade", "close_shade"):
                if target_item is leisure_item:
                    shades[target_item.id] = (local_day, hour, slot_base, member.id)
                else:
                    leisure_step = None
            elif leisure_step in (jangdok.CHECK, jangdok.COVER):
                if target_item is (cover_jar or leisure_item):
                    lids[target_item.id] = jangdok.after(
                        lids.get(target_item.id),
                        slot_base,
                        lid_day,
                        member.id,
                        leisure_step,
                    )
                else:
                    leisure_step = leisure_source = None
            elif leisure_source is not None and leisure_source.kind in LENDING_KINDS:
                if target_item is not leisure_item:
                    leisure_step = leisure_source = None
                elif update_plan:
                    written = errand_log.get(member.id)
                    if written is None or written["slot"] != slot_base:
                        errand_log[member.id] = {
                            "source": leisure_source.id,
                            "step": leisure_step,
                            "slot": slot_base,
                            "prev": errands.get(member.id)
                            and {**errands[member.id], "prev": None},
                        }
            if (
                update_plan
                and target_item is not None
                and target_item.kind == "turntable"
                and (activity == "music" or leisure_step == "music")
                and creativity.listen(
                    member,
                    now,
                    dt_util.as_local(datetime.fromtimestamp(now, UTC))
                    .date()
                    .toordinal(),
                )
            ):
                self._world_dirty = True

            if update_plan:
                if member.planned_activity is None:
                    member.needs_updated_at = now
                # Play with an object is a game: plain play would become urgent when fun is
                # low, and the reads of this slot would then drop the step.
                member.planned_activity = (
                    "rest"
                    if activity in WELCOME_ACTIONS
                    else "shared_game"
                    if activity == "play" and (care_step or cat_prop_step)
                    else POTTER
                    if activity in ("cook", "snack") and leisure_pick
                    else media.stored(activity)
                )
            if update_plan:
                # An alarm that wakes a sleeper does not forget the night's sleep.
                # Only tiredness starts one: who lies down rested in a dark room
                # still gets up when the light comes on.
                self._note_night_sleep(
                    member.id,
                    night_sleeper
                    and routine == "sleep"
                    and not (pinned or reaction)
                    and (planned in ASLEEP_PLANS or activity in ASLEEP_PLANS),
                    now,
                )
                lying = slept_on if activity in ("sleep", "nap", WAKE_ALARM) else None
                if lying or lay_before:
                    sleep_log[member.id] = {
                        "slot": slot_base,
                        "item": lying,
                        "prev": lay_before.id if lay_before else None,
                    }
                else:
                    sleep_log.pop(member.id, None)

            opening_id = None
            if target_item is not None:
                x = target_item.x
                y = target_item.y
                if target_item.kind == "tv":
                    y = min(84, y + 18)
                elif target_item.kind == "table":
                    y += 24 if y <= 60 else -24
                elif target_item.kind == "pet_bowl":
                    y = min(84, y + 8)
                elif target_item.kind in (
                    "kitchen_counter",
                    "bookcase",
                    "plant",
                    "fridge",
                    "washer",
                    "dryer",
                    "dishwasher",
                    WATER_PURIFIER,
                    *MEAL_KINDS,
                    "bathtub",
                    "coffee_machine",
                    "full_length_mirror",
                    WASHBASIN,
                    *AIR_KINDS,
                    HEATER,
                    *NOTICE_KINDS,
                ) or activity in (
                    "music",
                    "music_nod",
                    "pet_groove",
                    "pet_breeze",
                    "pet_bask",
                    "watch_cover",
                    "device_start",
                    "enjoy_mist",
                    "vacuum",
                    CHASE_VACUUM,
                    VACUUM_HELP,
                    "airflow",
                    "fresh_air",
                    "warm_hands",
                ):
                    y = min(84, y + 14)
                furniture_id = target_item.id
                furniture_kind = target_item.kind
            elif welcome_door or (
                activity in ("window", "fresh_air", "watch_cover", "device_start")
                and room_windows
            ):
                win = welcome_door or target_window or room_windows[0]
                space = self.apartment.spaces[current_room_id]
                along = win.offset + 0.5
                if win.side in ("north", "south"):
                    x = 100 * along / space.width
                    depth = 100 * WINDOW_STAND_BACK / space.height
                    y = depth if win.side == "north" else 100 - depth
                else:
                    y = 100 * along / space.height
                    depth = 100 * WINDOW_STAND_BACK / space.width
                    x = depth if win.side == "west" else 100 - depth
                opening_id = win.id
                furniture_id = None
                furniture_kind = None
            elif meal_spot is not None:
                x, y = meal_spot
                furniture_id = None
                furniture_kind = None
            elif vacuum_spot is not None:
                x, y = vacuum_spot
                furniture_id = None
                furniture_kind = None
            elif beside_machine is not None:
                x = min(90, beside_machine.x + 12)
                y = min(84, beside_machine.y + 14)
                furniture_id = None
                furniture_kind = None
            else:
                # Somebody at one thing on the bare floor stays where they began it.
                held = pick.choice if pick and activity == "rest" else None
                if held and held.activity == "stroll":
                    x, y = _stroll_spot(member.id, slot_base)
                else:
                    still = held and held.activity in IDLE
                    at = seed + int(held.started // MOVEMENT_SECONDS) if still else slot
                    x = 34 + ((seed + at) % 33)
                    y = 38 + ((seed * 3 + at) % 30)
                furniture_id = None
                furniture_kind = None

            # Keep residents in the same room at distinct positions, including shared targets.
            used = occupied.setdefault(current_room_id, set())
            base_x, base_y = x, y
            # A brief glance turns in place instead of spending the whole edge walking.
            if (
                activity == "device_start"
                and (last := self._device_positions.get(member.id))
                and last[0] == current_room_id
            ):
                x, y = last[1:]
                base_x, base_y = x, y
            if (x, y) in used and seat_index is None:
                for index in range(1, 81):
                    candidate = (
                        10 + (base_x - 10 + index * 7) % 81,
                        10 + (base_y - 10 + index * 11) % 81,
                    )
                    if candidate not in used:
                        x, y = candidate
                        break
            used.add((x, y))
            daily_talk = (
                self._relationship_talk(member, now)
                if self._observed_at is not None
                else None
            )
            # A meal takes at most one dish and one portion of kimchi, at its first
            # committed bite, and shows them for as long as it is eaten.
            dish = kimchi = None
            if meal and activity == "snack":
                # A basket meal is the fruit on screen, not somebody's cooking.
                if (
                    update_plan
                    and not meal.taken
                    and meal_kind not in (None, "fruit_basket")
                ):
                    side = (
                        kimjang.take(self.apartment)
                        if meal_kind == kimjang.KIMCHI_FRIDGE
                        else None
                    )
                    meal = cooking[member.id] = replace(
                        meal,
                        taken=True,
                        dish=creativity.serve(self.apartment),
                        kimchi=side,
                    )
                    if meal.dish or side:
                        self._world_dirty = True
                    if meal.dish:
                        self._record_eaten(meal.dish, member, current_room_id, now)
                    if side and side["first"]:
                        self._log_journal(
                            now,
                            resident_id=member.id,
                            resident_name=member.name,
                            room_id=current_room_id,
                            event="resident_ate_kimchi",
                        )
                dish, kimchi = meal.dish, meal.kimchi
            seats.done(member.id)
            # A real appliance's reaction shares a name with a chore but is not one.
            if leisure_pick and activity in chores.PACED and furniture_id:
                chored.add(member.id)
                taken.add(chores.key_of(activity, furniture_id))
            borrowed = reason == "library_book" and activity == "read"
            if update_plan and outings.has_book(member, now):
                self._read_borrowed(member, now, borrowed)
            result.append(
                {
                    **self._member_view(member),
                    **({"borrowed_book": True} if borrowed else {}),
                    "current_room_id": current_room_id,
                    "activity": activity,
                    "x": x,
                    "y": y,
                    "furniture_id": furniture_id,
                    "furniture_kind": furniture_kind,
                    "opening_id": opening_id,
                    "seat_index": seat_index,
                    "meal_kind": meal_kind,
                    **({"dish": dict(dish)} if dish else {}),
                    **({"kimchi": True} if kimchi else {}),
                    "computer_mode": _computer_mode(member, slot)
                    if activity == "computer"
                    else None,
                    "coffee_stage": coffee_stage if activity == "coffee" else None,
                    "mirror_step": mirror_step if activity == "mirror" else None,
                    "wash_step": wash_step,
                    "shower_step": shower_step,
                    "toilet_step": toilet_step,
                    "pet_bed_step": pet_bed_step,
                    "calendar_step": calendar_step
                    if activity == LOOK_CALENDAR
                    else None,
                    "cat_tree_step": cat_tree_step,
                    "cat_prop_step": cat_prop_step,
                    "pet_care_step": care_step,
                    "exercise_step": leisure_step
                    if target_item and target_item.kind in EXERCISE_KINDS
                    else None,
                    "household_step": outing_step or leisure_step
                    if target_item
                    and target_item.kind
                    in (
                        *housework.OBJECTS,
                        "washer",
                        *HUMAN_LEISURE_SCHEDULE,
                        *STEP_PLACES.get(leisure_step, ()),
                    )
                    and target_item.kind not in EXERCISE_KINDS
                    else None,
                    # Whose cloth or dustbin it is, when used at another piece.
                    "household_source_id": leisure_source.id
                    if leisure_step and leisure_source not in (None, target_item)
                    else None,
                    "ball_step": ball_role[1] if ball_role else None,
                    "ball_partner_id": ball_role[2] if ball_role else None,
                    "comfort": comfort,
                    "coping": coping,
                    "adaptation": feelings.adaptation_summary(member),
                    "social_peer_id": None,
                    "tv_id": tv_id,
                    "player": self._player_snapshot(
                        member.player_last_at,
                        member.player_reaction,
                        member.player_reaction_until,
                        now,
                    ),
                    "daily_talk": daily_talk,
                    "daily_story": self._daily_story(member, now)
                    if daily_talk
                    else None,
                    "memory_recall": self._recall_memory(member)
                    if daily_talk
                    else None,
                    "needs": self._needs_view(member),
                }
            )
            if (
                activity == "create"
                and target_item is not None
                and target_item.kind in creativity.INSTRUMENTS
            ):
                result[-1]["music"] = {
                    "step": "recital" if recital else "practice",
                    "level": creativity.level(member),
                    **(
                        {key: recital[key] for key in ("kind", "topic", "seed")}
                        if recital
                        else {}
                    ),
                }
            if activity == "watch_cover" and human:
                source = seats.targets[member.id][0]
                result[-1]["shade_eyes"] = (
                    self.hass.states.get(source).state == "opening"
                    and self._exposure_context(now, self._weather_condition())["bright"]
                )
            if (
                not pinned
                and not reaction
                and not coping
                and activity not in WELCOME_ACTIONS
                and activity not in outings.ACTIVITIES
                and activity
                not in (
                    "sleep",
                    "nap",
                    "bathe",
                    "shower",
                    "toilet",
                    "warm_floor",
                    "create",
                )
                and furniture_kind != "dog_cushion"
                and pet_bed_step != "stretch"
                and cat_tree_step is None
                and cat_prop_step is None
                and care_step is None
                and leisure_step is None
                and ball_role is None
            ):
                awake.append((member, result[-1]))
                if (
                    leisure_pick
                    and member.kind.startswith("person_")
                    # A book or the computer waits for a friend: they are gone back to.
                    and activity in SHARED_LEAVES
                    and not (urgent_sleep or urgent_food or urgent_fun or climate_axis)
                ):
                    shared_candidates.append((member, result[-1]))
                # It starts from idle picks only; a book is put down for it.
                if reason == "shared_event" or (
                    event_start
                    and reason in ("leisure", "keep_choice")
                    and activity in EVENT_LEAVES
                ):
                    event_people.append((member, result[-1]))
                if urgent_sleep or urgent_food or urgent_fun:
                    urgent.add(member.id)
            if (
                leisure_pick
                and not (pinned or reaction or coping or climate_axis)
                and not (urgent_sleep or urgent_food or urgent_fun or leisure_step)
                and ball_role is None
                and pet_bed_step is None
                and opening_id is None
                and _pet_play_candidate(member, activity, furniture_kind, cat_phase)
            ):
                pet_candidates.append((member, result[-1]))
            if ball_role is not None:
                ball_views[member.id] = result[-1]
            elif (
                balls
                and leisure_pick
                and activity == "play"
                and leisure_step is None
                and member.kind.startswith("person_")
                and not (pinned or reaction or coping)
            ):
                ball_people[member.id] = (current_room_id, result[-1])
            if update_plan and not pinned:
                feelings.update_wellbeing(
                    member, now, (member.energy + member.hunger + member.fun) / 3
                )
        checkpoint(decisions, "individual_plan", result)
        _claim_ball_pets(ball_pets, ball_people, balls, ball_views)
        awake = [(who, view) for who, view in awake if view["ball_step"] is None]
        # A chase or fetch nobody claimed is the dog rolling the ball alone; a person's
        # step always has its dog (it was claimed from one).
        for pet_id, entry in ball_pets.items():
            if entry["step"] in ("chase", "fetch") and not entry["claimed"]:
                entry["step"], entry["person"] = "roll", None
                ball_views[pet_id]["ball_step"] = "roll"
                ball_views[pet_id]["ball_partner_id"] = None
            else:
                ball_views[pet_id]["ball_partner_id"] = entry["person"]
        if update_plan:
            # An interrupted meal waits for its resident a little while.
            for who, meal in previous_meals.items():
                if (
                    who not in cooking
                    and (member := self.apartment.residents.get(who))
                    and meal.last <= slot_base
                    and meals.under_way(meal, slot_base, member.hunger, False)
                ):
                    cooking[who] = meal
            self._cooking = cooking
            for who in [w for w in meal_turns if w not in self.apartment.residents]:
                del meal_turns[who]
            self._housework = runs
            self._shades = {
                key: stamp
                for key, stamp in shades.items()
                if key in self.apartment.furniture
            }
            self._lids = {
                key: lid for key, lid in lids.items() if key in self.apartment.furniture
            }
            self._toilet_slot = slot_base
            for who in list(toilet_log):
                record = toilet_log[who]
                clock = slot_base + WASH_SPREAD * sum(ord(ch) for ch in who)
                if (
                    who not in self.apartment.residents
                    or record["cycle"] < clock // TOILET_PERIOD - 1
                    or (
                        not record["done"]
                        and record["toilet"] not in self.apartment.furniture
                    )
                ):
                    del toilet_log[who]
            self._baths = {
                who: bath
                for who, bath in self._baths.items()
                if who in self.apartment.residents
                # One that began before midnight stays until it is over.
                and (bath[0] == local_day or 0 <= slot_base - bath[1] < BATH_TICKS)
            }
            self._shower_slot = slot_base
            for who in list(shower_log):
                entry = shower_log[who]
                if (
                    who not in self.apartment.residents
                    or (
                        entry["booth"] not in self.apartment.furniture
                        and not (entry["step"] == "dry" and entry["day"] == local_day)
                    )
                    or (
                        entry["slot"] < slot_base - 16
                        and (entry["step"] != "dry" or entry["day"] != local_day)
                    )
                ):
                    del shower_log[who]
            if washbasins:
                self._wash_slot = slot_base
                for who in [
                    key for key in wash_state if key not in self.apartment.residents
                ]:
                    del wash_state[who]
            else:
                self._wash_slot = None
            if balls and not ball_frozen:
                self._ball_log = {
                    "slot": slot_base,
                    "pairs": {
                        pet_id: {
                            "step": entry["step"],
                            "person": entry["person"],
                            "ball": entry["ball"],
                        }
                        for pet_id, entry in ball_pets.items()
                    },
                }
            elif not balls:
                self._ball_log = None
        checkpoint(decisions, "ball_pairing", result)

        def quiet(room_id, due) -> bool:
            """Whether nothing in the room would call away somebody who comes in."""
            items, _, _ = self._room_context(room_id, lit_rooms)
            who = self.apartment.residents[min(due)]
            # Asked with every seat free: this takes none of those already given out.
            return not (
                self._appliance_reaction(who, items, _Seats(), now)
                or self._notice_reaction(who, items, _Seats(), notices)
            )

        def welcoming(room_id, due, pair) -> bool:
            """Whether these can come to the room and stay: it is quiet, and neither too
            hot, cold, humid nor dry for any of them."""
            return (
                room_id in self.apartment.spaces
                # Nobody is called back to a room they got away from.
                and not any(left_rooms.get(who.id) == room_id for who, _ in pair)
                and quiet(room_id, due)
                and all(
                    pressure < feelings.ACTIVE_ON
                    for who, _ in pair
                    for felt, readings in (
                        (feelings.temperature_pressures, temp_readings),
                        (feelings.humidity_pressures, humidity_readings),
                    )
                    for pressure in felt(
                        readings.get(room_id), who.preferences, who.traits
                    ).values()
                )
            )

        if event_phase is not None and not event_missed:
            free = [(m, v) for m, v in event_people if not v["ball_step"]]
            party = None
            if event in birthday.PARTIES and not event_run:
                due = {who.id for who in self._birthdays_due(event, event_key)}
                last_chance = local_hour(now) == event.HOURS[-1]
                party = (
                    birthday.tables(self.apartment, free, due, last_chance),
                    lambda room, pair: welcoming(room, due, pair),
                )
            elif event is christmas.TRIM and not event_run:
                # Anybody may trim the tree: two before one, and those who are already
                # with it before those who have to come.
                everybody = {who.id for who, _ in free}
                last_chance = local_hour(now) == event.HOURS[-1]
                near = {
                    i.room_id
                    for i in self.apartment.indoor_furniture()
                    if i.kind == event.MAT
                }
                party = (
                    sorted(
                        birthday.tables(self.apartment, free, everybody, last_chance),
                        key=lambda pair: (
                            -len(pair),
                            len({view["current_room_id"] for _, view in pair}) > 1
                            or pair[0][1]["current_room_id"] not in near,
                        ),
                    ),
                    lambda room, pair: welcoming(
                        room, {who.id for who, _ in pair}, pair
                    ),
                )
            elif event in comforts.COMFORTS and event.ALONE and not event_run:
                # For those who are there anyway; nobody is called from another room.
                # Whoever looks at a photo has a memory to tell; the friend need not.
                hosts = (
                    set(self._pictured(now))
                    if event is comforts.FRAME
                    else {who.id for who, _ in free}
                )
                last_chance = local_hour(now) == event.HOURS[-1]
                party = (
                    sorted(
                        birthday.tables(self.apartment, free, hosts, last_chance),
                        key=lambda pair: -len(pair),
                    ),
                    lambda room, pair: False,
                )
            run = _shared_event(
                self.apartment,
                slot_base,
                event,
                event_run,
                free,
                result,
                update_plan,
                party,
                lambda room, pair: welcoming(room, {who.id for who, _ in pair}, pair),
            )
            if run and event is comforts.FRAME:
                # The same one to the end, though another may be made or lost meanwhile.
                teller = run["pair"][0]
                run["recall"] = (
                    event_run["recall"] if event_run else self._pictured(now)[teller]
                )
                for view in result:
                    if view["id"] == teller:
                        view["memory_recall"] = run["recall"]
            if update_plan:
                self._event_run = run
                if (
                    run
                    and run["phase"] == event.LAST
                    and not self._event_done(event, event_key)
                ):
                    pair = [self.apartment.residents[who] for who in run["pair"]]
                    if event is yutnori and yutnori.second_wins(slot_base):
                        # The journal is the winner's.
                        pair.reverse()
                    mat = run["mat"]
                    room_id = (
                        self.apartment.furniture.get(mat) or self.apartment.props[mat]
                    ).room_id
                    self._finish_event(
                        event, event_key, pair, room_id, now, run["trail"]
                    )
            checkpoint(decisions, "shared_event", result)
        if update_plan:
            self._event_seen = (slot_base, event, event_key)
        _shared_leisure(
            self.apartment,
            slot_base,
            [(m, v) for m, v in shared_candidates if not v["ball_step"]],
            result,
            update_plan,
        )
        if update_plan:
            self._shared_seat_input = (
                (slot_base, frozenset(present), seat_input)
                if cooking or any(v.get("shared_step") for v in result)
                else None
            )
        checkpoint(decisions, "shared_leisure", result)
        _pair_pet_play(self.apartment, pet_candidates, slot_base, update_plan)
        awake = [
            (m, v) for m, v in awake if not (v.get("shared_step") or v.get("pet_step"))
        ]
        checkpoint(decisions, "pet_play", result)
        _listen_to_recitals(awake, urgent, result)
        awake = [(m, v) for m, v in awake if not v.get("listening_to")]
        for index, (member, view) in enumerate(awake):
            if view["activity"] != "music" or not member.kind.startswith("person_"):
                continue
            for peer, other in awake[index + 1 :]:
                if (
                    other["activity"] == "music"
                    and peer.kind.startswith("person_")
                    and other["furniture_id"] == view["furniture_id"]
                    and connected(member, peer)
                ):
                    view.update(activity="dance_together", dance_peer_id=peer.id)
                    if update_plan:
                        member.planned_activity = peer.planned_activity = (
                            "dance_together"
                        )
                    other.update(activity="dance_together", dance_peer_id=member.id)
                    break
        if slot_base % 3 != 1:
            _pair_friends(
                [
                    (m, v)
                    for m, v in awake
                    if m.id not in seats.targets
                    or v["activity"] in ("tv", "watch_game")
                ]
            )
            checkpoint(decisions, "friends", result)
        if parcel_candidates is not None:
            site = plan_parcel(
                self.apartment, self._placed_lamp(), awake, urgent, result, now
            )
            if site:
                room, box = site
                parcel_candidates.append(Opportunity("parcel", room, room, box))
        for scene in self.events.active:
            if scene.kind == "ball" and scene.started + 5 <= now < scene.ends:
                plan_ball(
                    self.apartment,
                    self._placed_lamp(),
                    awake,
                    urgent,
                    result,
                    scene,
                    update_plan,
                    event_tick,
                )
            if (
                scene.kind == "paper"
                and scene.phase in ("active", "collecting", "returning")
                and scene.started + 5 <= now < scene.ends
            ):
                plan_paper(
                    self.apartment,
                    self._placed_lamp(),
                    awake,
                    urgent,
                    result,
                    scene,
                    event_tick,
                    now,
                )
            if (
                scene.kind == "parcel"
                and scene.phase != "arrival"
                and scene.started + 5 <= now < scene.ends
            ):
                plan_parcel(
                    self.apartment,
                    self._placed_lamp(),
                    awake,
                    urgent,
                    result,
                    now,
                    scene=scene,
                    commit=event_tick,
                )
            if (
                scene.kind == "bird"
                and scene.phase == "active"
                and scene.transition <= now < scene.ends
            ):
                self._watch_bird(scene, awake, urgent, result, event_tick)
            checkpoint(decisions, scene.kind + "_event", result)
        separate_targets(self.apartment, result, self._placed_lamp())
        self._share_growth(awake, urgent, result, now, update_plan)
        self._show_idle(picks, result)
        checkpoint(decisions, "idle_step", result)
        if update_plan:
            finished = chore_log.commit(
                [
                    view
                    for view in result
                    if view["activity"] not in chores.PACED or view["id"] in chored
                ],
                slot_base,
                local_day,
                self.apartment.residents,
                self.apartment.furniture,
            )
            # That something was done is worth saving. When somebody linked to a real
            # person did it is not told by a save either: it rides the next one.
            if finished - self.family_links.keys():
                self._world_dirty = True
            for bowl_id in bowl_meals.keys() | pours.keys():
                entry = logged(bowl_id)
                entry["eaters"] = entry["eaters"] | bowl_meals.get(bowl_id, set())
                entry["refiller"] = pours.get(bowl_id, entry["refiller"])
                bowl_log[bowl_id] = entry
            for bowl_id in [key for key in bowl_log if key not in bowl_items]:
                del bowl_log[bowl_id]
            for bowl_id, level in levels.items():
                before = self.apartment.bowl_level(bowl_id)
                if level != before:
                    self.apartment.set_bowl_level(bowl_id, level)
                    # A bite is not worth a write: the level rides the next save.
                    # A pour, an empty bowl and crossing the refill line are.
                    if (
                        bowl_id in pours
                        or level == 0
                        or (before > BOWL_LOW) != (level > BOWL_LOW)
                    ):
                        self._world_dirty = True
            # The first plan tick of a slot that records something freezes it.
            for pet_id, record in bed_updates.items():
                written = bed_log.get(pet_id)
                if record is not None and (
                    written is None or written["last"] != slot_base
                ):
                    bed_log[pet_id] = record
            for view in result:
                if view.get("pet_bed_step") in ("circle", "curl"):
                    bed_seen[view["id"]] = slot_base
                elif bed_seen.get(view["id"]) == slot_base:
                    del bed_seen[view["id"]]
            for pet_id in [p for p in bed_seen if p not in self.apartment.residents]:
                del bed_seen[pet_id]
            for pet_id in [
                key
                for key, entry in bed_log.items()
                if key not in self.apartment.residents
                or entry["bed"] not in pet_beds
                or entry["last"] < slot_base - BED_GAP
                or (entry["state"] == "stretch" and entry["last"] < slot_base)
            ]:
                del bed_log[pet_id]
            for cat_id in [
                key
                for key, entry in tree_log.items()
                if key not in self.apartment.residents
                or entry["tree"] not in trees
                or entry["slot"] < slot_base - 1
            ]:
                del tree_log[cat_id]
            for who in [
                key
                for key, entry in errand_log.items()
                if key not in self.apartment.residents or entry["slot"] < slot_base - 1
            ]:
                del errand_log[who]
            self._device_positions = {
                v["id"]: (v["current_room_id"], v["x"], v["y"]) for v in result
            }
            turn = int(now // 110)
            for view in result:
                if target := seats.targets.get(view["id"]):
                    entity, act = target
                    last = self._device_recent.get(entity, (-1, -1))[0]
                    if last != turn and view["activity"] in (act, "dance_together"):
                        self._device_recent[entity] = (turn, last)
            # Keep the brew through the sip slot so reads can replay it,
            # even after the cup moved to a seat. Replace same-slot replans.
            self._coffee_brews = {
                who: brew
                for who, brew in self._coffee_brews.items()
                if who in present and brew[0] == slot_base - 1
            }
            for view in result:
                if view["activity"] == "coffee" and view["coffee_stage"] == "brew":
                    self._coffee_brews[view["id"]] = (
                        slot_base,
                        view["furniture_id"],
                        view["current_room_id"],
                    )
            self._keep_choices(picks, result, now, (temp_readings, humidity_readings))
            self._ended_refuges = ended_refuges
            self._activity_before = activity_before
            self._activity_input = (now, turns, seat_input)
            self._activity_turns = pacing.commit(turns, result, now, decisions)
            # Remember the final seats for the next turn.
            self._seat_memory = {
                view["id"]: (view["furniture_id"], view["seat_index"])
                for view in result
                if view["seat_index"] is not None
            }
        self._urgent = urgent
        if conversation_turn is None and not update_plan:
            self.conversations.annotate(result, urgent, now)
        return result

    @staticmethod
    def _ball_offer(member, room_items, room_id, seats, frozen, record, clock, pets):
        """A pet's step at a free ball in its room, as (ball, step, person) or None.

        A record gives it when the slot has one; else the ball's clock does, with a fetch
        only after the chase of the slot before. The pick was a play (checked by the
        caller), so needs and habits are those of the play it replaces."""
        free = sorted(
            (
                item
                for item in room_items
                if item.kind == PET_BALL and not seats.full(item, member.id)
            ),
            key=lambda item: item.id,
        )
        held = record.get(member.id)
        if frozen:
            ball = next((i for i in free if held and i.id == held["ball"]), None)
            step = held["step"] if ball is not None else None
            person = held["person"] if ball is not None else None
        else:
            ball = next(
                (i for i in free if held and i.id == held["ball"]),
                free[0] if free else None,
            )
            step, person = "roll", None
            tick = clock(ball) if ball is not None else None
            if tick is not None and member.kind not in BALL_FETCHERS:
                if seats.decision:
                    seats.decision.record("fetchers_only", target_id=ball.id)
                # The ball is kept free for the dogs' round: cats and foxes roll it
                # (alone) on the other ticks only.
                return None
            if ball is not None and member.kind in BALL_FETCHERS:
                if (
                    tick == "back"
                    and held
                    and held["step"] == "chase"
                    and held["person"] is not None
                    and held["ball"] == ball.id
                ):
                    step, person = "fetch", held["person"]
                elif tick == "throw":
                    step = "chase"
        if ball is None or step is None:
            if frozen and seats.decision:
                seats.decision.record("no_frozen_ball_match")
            return None
        if seats.decision:
            reason = (
                "keep_ball_step"
                if frozen
                else "continue_fetch"
                if step == "fetch"
                else "ball_offer"
            )
            seats.decision.record(
                reason, target_id=ball.id, ball_step=step, partner_id=person
            )
        seats.take(ball, member.id)
        pets[member.id] = {
            "step": step,
            "person": person,
            "ball": ball.id,
            "room": room_id,
            "claimed": False,
        }
        return ball, step, person

    def _visit_rooms(self):
        """Schedule visits only to rooms with things to use or friends to visit."""
        destinations = {
            item.room_id
            for item in self.apartment.indoor_furniture()
            if item.kind in LEISURE_ACTIVITIES
            or item.kind in CHORES
            or item.kind in ("bed", "tv", "fridge", "pet_bowl", PET_BED)
        }
        destinations.update(res.room_id for res in self.apartment.residents.values())
        return [key for key in self.apartment.indoor_spaces() if key in destinations]

    def _kitchen_of(
        self, room_id: str, space_ids: list[str], *, cooks: bool, kimchi: bool
    ) -> str:
        """Where a meal begun in ``room_id`` is had: there, if it has food or a table.

        Otherwise the first room with an appliance (for people), else the first with a
        fridge or counter, else the first with a table.
        """
        kinds: dict[str, set[str]] = {}
        for item in self.apartment.indoor_furniture():
            kinds.setdefault(item.room_id, set()).add(item.kind)
        wanted = (
            (MEAL_KINDS if kimchi else COOKING_KINDS) if cooks else frozenset(),
            {"fridge", "kitchen_counter"},
            {"dining_table"},
        )
        here = kinds.get(room_id, set())
        if any(here & group for group in wanted):
            return room_id
        return next(
            (
                other
                for group in wanted
                for other in space_ids
                if kinds.get(other, set()) & group
            ),
            room_id,
        )

    def _room_context(self, room_id: str, lit_rooms: set[str]):
        """Furniture, windows and light of one room."""
        items = sorted(
            (i for i in self.apartment.indoor_furniture() if i.room_id == room_id),
            key=lambda item: item.id,
        )
        windows = [
            op
            for op in self.apartment.openings.values()
            if op.room_id == room_id and op.kind in ("window", "patio_door")
        ]
        return items, windows, room_id in lit_rooms

    def _choose_temperature_coping(
        self,
        member,
        axis,
        room_id,
        room_items,
        readings,
        now,
        weather=None,
        *,
        heat_phase=0,
    ) -> None:
        """Pick, once per episode, how this resident copes with being cold or hot."""
        entry = member.discomfort[axis]
        held = now - entry.get("coping_at", 0.0) < feelings.COPING_HOLD
        if entry.get("coping") and (held or entry.get("refuge")):
            return
        kinds = {item.kind for item in room_items}
        windows = self._room_context(room_id, set())[1]
        options: dict[str, str | None] = {}
        if axis == "cold":
            options["cold_rest"] = None
            if kinds & {"sofa", "chair", "armchair"}:
                options["blanket"] = None
            if kinds & DRINK_KINDS and member.kind not in PET_KINDS:
                options["warm_drink"] = None
            if "bed" in kinds:
                options["bed_rest"] = None
            if HEATER in kinds:
                options["heater"] = None
            if ELECTRIC_BLANKET in kinds and kinds & {"bed", "sofa"}:
                options["electric_blanket"] = None
            if THERMOMETER in kinds:
                options["check_thermometer"] = None
            if other := feelings.better_room(
                "cold", room_id, readings, member.preferences
            ):
                options["move_warmer"] = other
        elif axis == "hot":
            options["hot_rest"] = None
            if kinds & DRINK_KINDS:
                options["cool_drink"] = None
            if kinds.intersection(AC_KINDS):
                options["air_conditioner"] = None
            if kinds & set(FAN_KINDS):
                options["fan"] = None
            if THERMOMETER in kinds:
                options["check_thermometer"] = None
            if other := feelings.better_room(
                "hot", room_id, readings, member.preferences
            ):
                options["move_cooler"] = other
        elif axis == "humid":
            options["humid_rest"] = None
            if windows and weather not in feelings.WET_WEATHER:
                options["window_air"] = None
            if kinds.intersection(AC_KINDS):
                options["ac_dry"] = None
            if any(
                self._humidifier_role(item) == "dehumidifier"
                for item in room_items
                if item.kind == HUMIDIFIER
            ):
                options["dehumidifier"] = None
            if other := feelings.better_room(
                "humid", room_id, readings, member.preferences
            ):
                options["move_drier"] = other
        else:
            options["dry_rest"] = None
            if kinds & DRINK_KINDS:
                options["water_drink"] = None
            if any(
                self._humidifier_role(item) == "humidifier"
                for item in room_items
                if item.kind == HUMIDIFIER
            ):
                options["humidifier"] = None
            if other := feelings.better_room(
                "dry", room_id, readings, member.preferences
            ):
                options["move_moister"] = other
        avoid = entry.get("avoid")
        if avoid in options and len(options) > 1:
            del options[avoid]
        key = f"{member.id}:{axis}:{int(entry['since'])}:{int(now // feelings.COPING_HOLD)}"
        if entry.get("rerolls"):
            key += f":r{entry['rerolls']}"
        kind = feelings.choose_coping(
            entry["level"], member.traits, member.coping_value, options, key
        )
        start = now
        if kind == "hot_rest" and not entry["coping_at"] and not entry.get("rerolls"):
            start += heat_phase * feelings.HEAT_COPE_SECONDS
        entry.update(coping=kind, coping_at=start, refuge=options[kind])
        entry.pop("learned", None)
        entry.pop("ran", None)
        entry.pop("abandoned", None)
        if options[kind]:
            feelings.hold_refuge(member, options[kind], room_id, axis, now)
        else:
            member.refuge = None
        self._world_dirty = True

    def _note_coping_ran(self, member, axis: str, ran: bool) -> None:
        """Mark whether the chosen way of coping really ran, or the fallback did.

        An abandoned way of coping is neither learned from at the end nor told about;
        a humidity coping that ran can be learned from (``ran``).
        """
        entry = member.discomfort.get(axis)
        if not entry:
            return
        if ran:
            changed = entry.pop("abandoned", None) is not None
            if axis in feelings.HUMIDITY_AXES and not entry.get("ran"):
                entry["ran"] = True
                changed = True
        else:
            changed = not entry.get("abandoned")
            entry["abandoned"] = True
        if changed:
            self._world_dirty = True

    def _coping_abandoned(self, member, axis: str) -> None:
        """The chosen way of coping could not be done: remember that it did not work."""
        entry = member.discomfort.get(axis)
        if entry and feelings.learn_coping_once(
            member, entry, feelings.COPING_OUTCOME_ABANDONED
        ):
            self._world_dirty = True

    def _blanket_usable(self, item) -> bool:
        """Whether a pet may lie on an electric blanket: on, or not connected to anything.

        An entity that is unavailable, unknown or off is not "on"; only a real "on"
        counts (a blanket whose entity does not exist is treated as not connected).
        """
        entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
        state = self.hass.states.get(entity_id) if entity_id else None
        return state is None or state.state == STATE_ON

    def _humidifier_role(self, item) -> str:
        """ "dehumidifier" when the bound entity says so, else "humidifier"."""
        entity_id = self.apartment.bindings.get(f"furniture:{item.id}")
        state = self.hass.states.get(entity_id) if entity_id else None
        if state and state.attributes.get("device_class") == "dehumidifier":
            return "dehumidifier"
        return "humidifier"

    @staticmethod
    def _coping_target(
        kind: str, room_items, has_window: bool = False, roles: dict | None = None
    ):
        """Return (activity, furniture) for a coping option, or None if it cannot be done here.

        ``roles`` maps humidifier IDs to their role (see ``_humidifier_role``).
        """

        def first(*kinds):
            return next(
                (item for kind in kinds for item in room_items if item.kind == kind),
                None,
            )

        if kind in ("humid_rest", "dry_rest"):
            return "rest", None
        if kind in ("move_drier", "move_moister"):
            return "rest", None
        if kind == "window_air":
            return ("window", None) if has_window else None
        if kind == "ac_dry":
            unit = first(*AC_KINDS)
            return ("rest", unit) if unit else None
        if kind in ("humidifier", "dehumidifier"):
            unit = next(
                (
                    item
                    for item in room_items
                    if item.kind == HUMIDIFIER
                    and (roles or {}).get(item.id, "humidifier") == kind
                ),
                None,
            )
            return ("rest", unit) if unit else None
        if kind == "check_thermometer":
            gauge = first(THERMOMETER)
            return ("rest", gauge) if gauge else None
        if kind == "water_drink":
            counter = first(WATER_PURIFIER, "kitchen_counter")
            return (feelings.DRINK_ACTIVITY, counter) if counter else None
        if kind in ("blanket", "move_warmer", "move_cooler"):
            seat = first("armchair", "sofa", "chair")
            if seat or kind != "blanket":
                return ("sit", seat) if seat else ("rest", None)
            return None
        if kind in ("warm_drink", "cool_drink"):
            counter = first(WATER_PURIFIER, "kitchen_counter")
            return (feelings.DRINK_ACTIVITY, counter) if counter else None
        if kind == "bed_rest":
            bed = first("bed")
            return ("sleep", bed) if bed else None
        if kind == "air_conditioner":
            unit = first(*AC_KINDS)
            return ("hot_rest", unit) if unit else None
        if kind == "fan":
            unit = first(*FAN_KINDS)
            return ("hot_rest", unit) if unit else None
        if kind == "heater":
            unit = first(HEATER)
            return ("warm_hands", unit) if unit else None
        if kind == "electric_blanket":
            blanket = first(ELECTRIC_BLANKET)
            spots = [item for item in room_items if item.kind in ("bed", "sofa")]
            if not blanket or not spots:
                return None
            # Under the blanket: the bed or sofa it lies on (else the nearest one).
            spot = min(
                spots,
                key=lambda item: (
                    (item.x - blanket.x) ** 2 + (item.y - blanket.y) ** 2,
                    item.kind != "bed",
                    item.id,
                ),
            )
            return ("sleep", spot) if spot.kind == "bed" else ("nap", spot)
        if kind in ("cold_rest", "hot_rest"):
            return kind, None
        return None

    def _daylit(self, room_id: str, hour: int) -> bool:
        """A room with no lamp of its own has daytime light; a lamp there decides.

        The home's one main lamp counts only for the room it stands in: connecting
        it says nothing about how dark the other rooms are.
        """
        return (
            7 <= hour < 18
            and not (
                self.onboarding.light_id and room_id == (self.lamp_room_id or ROOM_ID)
            )
            and not any(
                light.room_id == room_id for light in self.apartment.lights.values()
            )
            and not self._furniture_light_sources(room_id)
        )

    def _cope_with_darkness(
        self,
        member,
        now,
        *,
        update_plan,
        lux=None,
        lit_rooms,
        room_id,
        room_items,
        room_lit,
        activity,
        target_item,
    ):
        """Track the discomfort of wanting to read in the dark and act on it.

        A real lux reading in an unlit room says how dark it really is; daylight
        enough to read by is no discomfort at all.
        """
        wants_light = activity == "read"
        if update_plan:
            pressure = feelings.dark_pressure(
                room_lit, wants_light, member.preferences, member.traits, lux
            )
            if feelings.apply_pressures(member, {"dark": pressure}, now):
                self._world_dirty = True
        entry = member.discomfort.get("dark")
        coping = None
        if entry and entry["active"] and wants_light and not room_lit:
            if update_plan and not entry.get("coping"):
                options = {"dark_switch": None}
                if refuge := self._lit_reading_room(room_id, lit_rooms):
                    options["move_lit"] = refuge
                avoid = entry.get("avoid")
                if avoid in options and len(options) > 1:
                    del options[avoid]
                key = f"{member.id}:dark:{int(entry['since'])}"
                if entry.get("rerolls"):
                    key += f":r{entry['rerolls']}"
                kind = feelings.choose_coping(
                    entry["level"], member.traits, member.coping_value, options, key
                )
                entry.update(coping=kind, coping_at=now, refuge=options[kind])
                entry.pop("learned", None)
                if options[kind]:
                    feelings.hold_refuge(member, options[kind], room_id, "dark", now)
                else:
                    member.refuge = None
                self._world_dirty = True
            if entry.get("coping") == "move_lit" and entry.get("refuge") in lit_rooms:
                room_id = entry["refuge"]
                room_items, _windows, room_lit = self._room_context(room_id, lit_rooms)
                target_item = next(
                    (
                        item
                        for kind in ("desk", "bookcase", "armchair", "chair", "sofa")
                        for item in room_items
                        if item.kind == kind
                    ),
                    None,
                )
                activity = "read" if target_item else "rest"
                coping = {"axis": "dark", "kind": "move_lit"}
            else:
                activity, target_item = "rest", None
                coping = {"axis": "dark", "kind": "dark_switch"}
        elif (
            entry
            and entry["active"]
            and entry.get("coping") == "move_lit"
            and wants_light
            and room_lit
        ):
            coping = {"axis": "dark", "kind": "move_lit"}
        return room_id, room_items, room_lit, activity, target_item, coping

    def _lit_reading_room(self, here: str, lit_rooms: set[str]) -> str | None:
        """A lit room with somewhere to read, preferring desks and bookcases."""
        best: tuple[int, str] | None = None
        for room_id in sorted(lit_rooms):
            if room_id == here or room_id not in self.apartment.spaces:
                continue
            kinds = {
                item.kind
                for item in self.apartment.indoor_furniture()
                if item.room_id == room_id
            }
            rank = (
                0
                if kinds & {"desk", "bookcase"}
                else 1
                if kinds & {"armchair", "chair", "sofa"}
                else None
            )
            if rank is not None and (best is None or rank < best[0]):
                best = (rank, room_id)
        return best[1] if best else None

    @callback
    def _apartment_snapshot(self, now: float) -> dict:
        data = self.apartment.dump()
        clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        for piece in data["furniture"]:
            if piece["kind"] in housework.SHADES:
                piece["shade_open"] = self._shade_shown_open(piece["id"], clock)
            elif piece["kind"] == jangdok.JARS:
                seen = getattr(self, "_lids_seen", None)
                piece["lid_open"] = jangdok.is_open(
                    getattr(self, "_lids", {}).get(piece["id"]),
                    seen[2]
                    if seen and seen[0] == int(now // MOVEMENT_SECONDS)
                    else clock.date().toordinal(),
                )
            elif piece["kind"] == memo.MEMO_BOARD:
                piece["memo_notes"] = self._memo_notes(
                    piece["id"], clock.date().toordinal()
                )
            elif piece["kind"] in energy.LINK_DOMAINS:
                piece["energy"] = self._energy_piece(piece["id"], piece["kind"], clock)
            elif piece["kind"] == christmas.TRIM.MAT:
                piece["trimmed"] = self._tree_trimmed(clock)
        data["room_sizes"] = ROOM_SIZES
        data["yard_only_furniture"] = sorted(YARD_ONLY)
        if self.apartment.yard is not None:
            data["yard_furniture"] = sorted(YARD_FURNITURE)
        data["furniture_sizes"] = {**FURNITURE_SIZES, **PROP_SIZES}
        data["opening_kinds"] = list(OPENING_KINDS)
        area_registry = (
            self._room_area_registry()
            if any(space.get("area_id") for space in data["spaces"])
            else None
        )
        lit_rooms = self._lit_rooms()
        for item in data["lights"]:
            fixture = self.apartment.lights[item["id"]]
            state = self._fixture_state(fixture)
            entity = (
                self.hass.states.get(fixture.entity_id) if fixture.entity_id else None
            )
            attributes = (
                entity.attributes if entity and entity.domain == LIGHT_DOMAIN else {}
            )
            brightness = attributes.get("brightness")
            rgb = attributes.get("rgb_color")
            if type(brightness) is not int or not 0 <= brightness <= 255:
                brightness = None
            if not (
                isinstance(rgb, (list, tuple))
                and len(rgb) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb)
            ):
                rgb = None
            item.update(self._object_controls(fixture.entity_id))
            item.update(
                state=state,
                name=entity.name if entity else fixture.entity_id,
                brightness=brightness,
                rgb_color=rgb,
            )
            _add_light_temperature(item, attributes.get("color_temp_kelvin"))
        for space in data["spaces"]:
            space["lit"] = space["id"] in lit_rooms
            space.pop("area_unlinked", None)
            if area_registry is not None and (area_id := space.get("area_id")):
                area = area_registry.async_get_area(area_id)
                space["area_name"] = area.name if area else None
        enriched_bindings: dict[str, dict[str, Any]] = {}
        for key, entity_id in self.apartment.bindings.items():
            entity = self.hass.states.get(entity_id)
            domain = entity.domain if entity else entity_id.partition(".")[0]
            # A manually linked motion sensor must not bypass area sensor privacy.
            if (
                entity
                and domain == "binary_sensor"
                and entity.attributes.get("device_class") in OCCUPANCY_CLASSES
            ):
                entity = None
            attributes = entity.attributes if entity else {}
            brightness = (
                attributes.get("brightness") if domain == LIGHT_DOMAIN else None
            )
            rgb = attributes.get("rgb_color") if domain == LIGHT_DOMAIN else None
            if type(brightness) is not int or not 0 <= brightness <= 255:
                brightness = None
            if not (
                isinstance(rgb, (list, tuple))
                and len(rgb) == 3
                and all(type(channel) is int and 0 <= channel <= 255 for channel in rgb)
            ):
                rgb = None
            enriched_bindings[key] = {
                "entity_id": entity_id,
                "domain": domain,
                "name": entity.name if entity else entity_id,
                "state": entity.state if entity else "unavailable",
                "unit": attributes.get(ATTR_UNIT_OF_MEASUREMENT),
                "device_class": attributes.get("device_class"),
                "brightness": brightness,
                "rgb_color": rgb,
                "current_temperature": attributes.get("current_temperature"),
                "temperature": attributes.get("temperature"),
            }
            if domain == "todo":
                # Only how many notes to hang: the exact count stays on the server.
                count = memo.open_items(entity)
                enriched_bindings[key].update(
                    state="ok"
                    if count is not None
                    else "unknown"
                    if entity and entity.state != "unavailable"
                    else "unavailable",
                    unit=None,
                    device_class=None,
                    current_temperature=None,
                    temperature=None,
                    memo_notes=memo.note_count(count),
                )
            item_id = key.removeprefix("furniture:")
            yard = self.apartment.yard
            if (pot := self.apartment.furniture.get(item_id)) and (
                pot.kind == PLANT
                or (pot.kind in SOIL_KINDS and yard and pot.room_id == yard.id)
            ):
                enriched_bindings[key].update(
                    soil_stage=self._soil_stage(item_id, now),
                    soil_threshold=self._soil_threshold(item_id),
                )
            if key in self._cycles:
                enriched_bindings[key]["appliance_phase"] = cycles.current(
                    self, key, now
                )
            roles = self._roles.get(key, {})
            extra = sorted(
                {
                    role
                    for role, signal in roles.items()
                    if signal.entity_id != entity_id
                }
            )
            if extra:
                enriched_bindings[key]["read_roles"] = extra
            if domain == LIGHT_DOMAIN:
                _add_light_temperature(
                    enriched_bindings[key], attributes.get("color_temp_kelvin")
                )
            if domain == "climate":
                enriched_bindings[key]["hvac_action"] = attributes.get("hvac_action")
            item = self.apartment.furniture.get(key.removeprefix("furniture:"))
            if domain == "lock":
                enriched_bindings[key]["code_required"] = (
                    attributes.get("code_format") is not None
                )
            if item and item.kind == "thermostat" and entity and domain == "climate":
                action, inferred = thermostat_action(entity)
                enriched_bindings[key].update(
                    hvac_action=action, heating_inferred=inferred
                )
            if item and item.kind == DOORBELL:
                enriched_bindings[key]["ringing"] = self._ringing(key, entity, now)
            if item and item.kind in ("fridge", WATER_PURIFIER):
                enriched_bindings[key]["door_open"] = self._contact(key) is not None
            if domain == "vacuum" and not (
                item and item.kind in pet_devices.LINK_DOMAINS
            ):
                # What the robot is doing, and how long ago that began (the scene places the
                # robot along its path by it, so a reload shows about the same spot).
                enriched_bindings[key]["vacuum_phase"] = (
                    vacuum_phase(domain, entity.state) if entity else None
                )
                # Whether it is mopping (a mop attached on its own device).
                enriched_bindings[key]["mopping"] = (
                    vacuum_mopping(self.hass, entity_id, roles) if entity else False
                )
                enriched_bindings[key]["actions"] = vacuum_actions(entity)
                # The rooms the robot cleans, from the areas mapped to its own map in HA. None
                # when that is not set up or matches no room: then it is any room it can reach.
                areas = vacuum_areas(self.hass, entity_id)
                enriched_bindings[key]["clean_rooms"] = [
                    space.id
                    for space in self.apartment.spaces.values()
                    if space.area_id in areas
                ] or None
                if entity:
                    changed = entity.last_changed.timestamp()
                    enriched_bindings[key]["last_changed"] = round(changed, 3)
                    enriched_bindings[key]["changed_age"] = round(
                        max(0.0, now - changed), 1
                    )
            if domain == water_heater.HEATER_DOMAIN:
                # Only what was understood: no temperature, mode or attribute.
                enriched_bindings[key].update(
                    self._heater_binding(item_id, now),
                    unit=None,
                    device_class=None,
                    brightness=None,
                    rgb_color=None,
                    current_temperature=None,
                    temperature=None,
                )
            if item and item.kind in SHOWN_ONLY:
                # Only what was understood: no raw state, unit or attribute.
                enriched_bindings[key].update(
                    self._energy_binding(item.id, now)
                    if item.kind in energy.LINK_DOMAINS
                    else self._pet_binding(item.id),
                    unit=None,
                    device_class=None,
                    brightness=None,
                    rgb_color=None,
                    current_temperature=None,
                    temperature=None,
                )
                enriched_bindings[key].pop("hvac_action", None)
            elif entity:
                enriched_bindings[key].update(self._object_controls(entity_id))
            furniture_id = key.removeprefix("furniture:")
            if (
                key.startswith("furniture:")
                and (item := self.apartment.furniture.get(furniture_id))
                and item.kind == THERMOMETER
            ):
                # What a thermometer shows: a real, understood and fresh reading in °C.
                reading = normalize_temperature(entity, now)
                enriched_bindings[key]["reading"] = {
                    "value": reading.value
                    if reading.valid and not reading.is_stale()
                    else None,
                    "stale": reading.valid and reading.is_stale(),
                }
        data["bindings"] = enriched_bindings
        if mower := self._mower_view_data(now):
            data["mower"] = mower
        data["residents"] = self._resident_members_snapshot(now, lit_rooms)
        # Read after the plans: the tick may just have laid one out or put one away.
        if self.apartment.props:
            data["event_props"] = [
                {k: getattr(item, k) for k in ("id", "kind", "room_id", "x", "y")}
                | ({"snow": self._snowman_view()} if item.id == snowman.PROP else {})
                for item in self.apartment.props.values()
            ]
        for item in data["residents"]:
            if dream := self._sleep_dream_view(item["id"], now):
                item["sleep_dream"] = dream
        data["throw"] = self._throw
        # The plan may have finished a work or changed a bowl on this tick.
        data["works"] = [
            {k: v for k, v in work.items() if k not in WORK_INTERNALS}
            for work in self.apartment.works.values()
        ]
        data["display_slots"] = creativity.display_slots(self.apartment)
        data.pop("pantry", None)
        data["bowls"] = dict(self.apartment.bowls)
        eligible = self._request_eligible()
        data["request_eligible"] = eligible
        return data
