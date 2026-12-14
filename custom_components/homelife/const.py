"""Constants for HomeLife."""

DOMAIN = "homelife"
TITLE = "HomeLife"
SIGNAL_ROOM = f"{DOMAIN}_room"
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
RESIDENT_KINDS = ("person_casual", "person_cozy", "cat", "dog", "robot", "mori")
MAX_RESIDENTS = 8
VALID_ROTATIONS = (0, 90, 180, 270)
