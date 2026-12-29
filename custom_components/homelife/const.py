"""Constants for HomeLife."""

from enum import StrEnum

DOMAIN = "homelife"
TITLE = "HomeLife"
MOVEMENT_SECONDS = 55
# The name of the yard task of building the snowman (snowman.py).
SNOW_TASK = "snowman"
SNOW_SECONDS = 1800  # Continuous snowfall before snow play.
# How dry a potted plant's soil may get, in percent (HA-07).
SOIL_THRESHOLD_RANGE = (1, 95)
SIGNAL_ROOM = f"{DOMAIN}_room"
CONF_INTERACTIONS = "interactions"
CONF_DIAGNOSTICS = "diagnostics"
CONF_WORLD_PRESET = "world_preset"


class WorldPreset(StrEnum):
    """Layouts available for a new HomeLife world."""

    TUTORIAL = "tutorial"
    MINIMAL = "minimal"


LIGHT_CONTROL_DOMAINS = ("light", "switch")
ENTITY_LINK_DOMAINS = (
    "light",
    "switch",
    "sensor",
    "binary_sensor",
    "climate",
    "fan",
    "media_player",
    "cover",
    "lock",
    "humidifier",
    "vacuum",
    # Notice objects (O-11d) read these and never control them.
    "event",
    "calendar",
    "weather",
    # A memo board reads only how many items are open (HA-11).
    "todo",
    # Only a bathtub or shower booth, and never controlled (HA-14).
    "water_heater",
)
TOGGLEABLE_ENTITY_DOMAINS = (
    "light",
    "switch",
    "fan",
    "humidifier",
    "media_player",
    "cover",
    "lock",
)
RESIDENT_KINDS = (
    "person_casual",
    "person_cozy",
    "person_glasses",
    "person_formal",
    "person_active",
    "person_classic",
    "person_relaxed",
    "person_maker",
    "cat",
    "dog",
    "dog_shiba",
    "dog_husky",
    "fox",
    "robot",
    "mori",
)
PET_KINDS = ("cat", "dog", "dog_shiba", "dog_husky", "fox")
MAX_RESIDENTS = 8
VALID_ROTATIONS = (0, 90, 180, 270)
REQUEST_KINDS = (
    "light_up",
    "light_down",
    "heat",
    "cool",
    "sunlight",
    "music",
    "ventilate",
)

# The starter room and the first resident every world begins with.
ROOM_ID = "home"
RESIDENT_ID = "mori"
# Furniture a resident can keep reading in after the desk goes dark.
SEAT_KINDS = ("chair", "sofa")
# Furniture the resident is reading at when the lights go out.
READING_KINDS = ("desk", "bookcase")
