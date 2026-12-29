"""Persistent rooms, shared-wall doors and room-local ceiling lights."""

import logging
import re
from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass, field, replace
from hashlib import sha256
from itertools import chain, count
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError

from . import creativity, feelings, memory_rules, outings, safety, shade, sleep_dreams
from .connections import OPEN_WALL, connections
from .const import (
    DOMAIN,
    MAX_RESIDENTS,
    RESIDENT_ID,
    RESIDENT_KINDS,
    ROOM_ID,
    SOIL_THRESHOLD_RANGE,
    VALID_ROTATIONS,
)
from .keep_place import Piece, keep_place, rect_of
from .room_kinds import ROOM_KINDS
from .room_move import plan_move
from .room_split import plan_split
from .routine import MAX_OFFLINE
from .wall_move import plan_wall_move, shifted_openings
from .yard import YARD, indoors_allows, yard_allows

_LOGGER = logging.getLogger(__name__)
_DOOR_IDS = count()
_MALFORMED = (KeyError, TypeError, ValueError, AttributeError)


def _restore_items[T](
    items: Iterable, build: Callable[[dict], T], what: str
) -> list[T]:
    """Build each saved item, skipping (and logging) the ones that are malformed."""
    restored = []
    for item in items:
        try:
            restored.append(build(item))
        except _MALFORMED as err:
            _LOGGER.warning("Skipping malformed saved %s %r: %r", what, item, err)
    return restored


ROOM_SIZES = {kind: row.size for kind, row in ROOM_KINDS.items()}
MIN_ROOM_SIZE = 1
# Furniture stands on whole percents of a room, so a longer side would leave steps
# too coarse to set pieces next to each other (20 cells: a fifth of a cell).
MAX_ROOM_SIZE = 20
SIDES = ("north", "east", "south", "west")
DEFAULT_THEME = "korean-apartment"
FURNITURE_SIZES = {
    "chair": (22, 22),
    "bed": (28, 42),
    "sofa": (42, 24),
    "armchair": (26, 24),
    "desk": (30, 18),
    "computer": (30, 18),
    "coffee_machine": (16, 14),
    "full_length_mirror": (12, 6),
    "washbasin": (16, 12),
    "toilet": (24, 24),
    "pet_bowl": (10, 8),
    "dog_chew": (10, 8),
    "pet_feeder": (14, 14),
    "pet_brush": (8, 8),
    "litter_box": (18, 14),
    "leash_stand": (10, 10),
    "pet_bed": (14, 14),
    "dog_cushion": (14, 14),
    "cat_wand": (12, 12),
    "scratching_post": (12, 12),
    "cardboard_box": (14, 14),
    "dumbbells": (12, 12),
    "treadmill": (14, 20),
    "exercise_mat": (18, 12),
    "vacuum_stand": (10, 8),
    "laundry_basket": (10, 10),
    "drying_rack": (18, 10),
    "wardrobe": (18, 12),
    "shoe_cabinet": (14, 8),
    "trash_bin": (8, 8),
    "piano": (20, 10),
    "guitar": (10, 10),
    "easel": (14, 10),
    "aquarium": (18, 10),
    "planter_box": (18, 12),
    "turntable": (12, 10),
    "comic_shelf": (16, 10),
    "telescope": (12, 12),
    "sewing_machine": (18, 12),
    "camera": (16, 18),
    "photo_booth": (32, 24),
    "home_theater": (32, 12),
    "dartboard": (24, 26),
    "puzzle_table": (34, 26),
    "karaoke": (30, 24),
    "headphone_stand": (10, 10),
    "ice_cream_freezer": (20, 14),
    "blender": (14, 12),
    "food_waste_bin": (8, 8),
    "ironing_board": (22, 10),
    "cleaning_cabinet": (16, 12),
    "storage_box": (16, 12),
    "cat_tree": (12, 12),
    "pet_ball": (6, 6),
    "table": (31, 26),
    "dining_table": (34, 26),
    "tea_table": (34, 26),
    "board_game": (34, 26),
    "kimjang_mat": (34, 26),
    "pyeongsang": (40, 30),
    "holiday_table": (42, 34),
    "yut_mat": (40, 30),
    "tiger_plush": (10, 10),
    "teddy_bear": (10, 10),
    "dol_table": (40, 34),
    "christmas_tree": (34, 30),
    "gift_boxes": (40, 30),
    "ondol_nook": (40, 30),
    "fireplace": (40, 32),
    "azalea_pot": (34, 28),
    "hammock": (46, 28),
    "play_tent": (40, 34),
    "photo_frame": (28, 26),
    "floor_table": (40, 30),
    "jangdokdae": (30, 20),
    "game_console": (12, 8),
    "bookcase": (30, 15),
    "dresser": (25, 19),
    "console": (28, 24),
    "side_table": (16, 16),
    "rug": (40, 33),
    "runner_rug": (54, 46),
    "fridge": (24, 18),
    "kimchi_fridge": (20, 18),
    "kitchen_counter": (56, 18),
    "tv": (38, 16),
    "air_conditioner": (22, 16),
    "wall_air_conditioner": (32, 9),
    "air_purifier": (16, 16),
    "thermometer": (6, 6),
    "humidifier": (12, 12),
    "fan": (14, 14),
    "circulator": (12, 12),
    "heater": (14, 12),
    "thermostat": (12, 4),
    "electric_blanket": (26, 30),
    "charging_station": (12, 12),
    "robot_vacuum": (14, 14),
    "washer": (22, 22),
    "dryer": (22, 22),
    "dishwasher": (20, 20),
    "induction": (18, 14),
    "rice_cooker": (12, 12),
    "oven": (18, 16),
    "toaster": (12, 10),
    "microwave": (16, 12),
    "fruit_basket": (12, 12),
    "water_purifier": (10, 10),
    "doorbell": (8, 8),
    "mailbox": (10, 10),
    "wall_calendar": (16, 6),
    "memo_board": (16, 6),
    "energy_meter": (12, 6),
    "solar_panel": (30, 20),
    "ev_charger": (12, 10),
    "alarm_clock": (8, 8),
    "umbrella_stand": (10, 10),
    "battery_box": (12, 10),
    "smart_panel": (14, 6),
    "bathtub": (42, 26),
    "shower_booth": (24, 24),
    "plant": (16, 16),
    "floor_lamp": (14, 14),
}
# Only ever laid out for an event, never placed by hand (snowman.py): 1.0 by 1.0 in a
# yard 3 or wider.
PROP_SIZES = {"snowman": (34, 34)}
# A pet bowl holds 0-100 portions of food; one that was never touched is full.
BOWL_FULL = 100
WALKABLE_FURNITURE = {"rug", "runner_rug"}
# An electric blanket lies on a bed or a sofa, so it may overlap them (and rugs); only
# other blankets are in its way. Rugs likewise only meet rugs; everything else is a floor piece.
BLANKET_KIND = "electric_blanket"
FURNITURE_WALL_CLEARANCE = 0.10
# What can be put on a wall by hand. OPENING_KINDS also has the cells without a
# wall, which only set_wall_open makes and unmakes.
PLACED_OPENING_KINDS = ("window", "patio_door", "entry_door", "door")
OPENING_KINDS = (*PLACED_OPENING_KINDS, OPEN_WALL)
WALL_FINISHES = ("default", "cream", "sage", "blue", "blush", "lavender", "gold")
FLOOR_FINISHES = ("default", "oak", "tile", "dark")
FURNITURE_COLORS = ("default", "cream", "sage", "navy", "clay")
FURNITURE_MATERIALS = ("default", "matte", "satin")
OPENING_COLORS = ("default", "white", "charcoal", "oak", "walnut", "sage", "navy")


@dataclass
class Space:
    """A room rectangle in plan units."""

    id: str
    kind: str
    x: int
    y: int
    width: int
    height: int
    name: str = ""
    wallpaper: str = "default"
    floor: str = "default"
    area_id: str | None = None
    # Set when the user unlinked the HA area, so it is not matched again by name.
    area_unlinked: bool = False

    def overlaps(self, other: Space) -> bool:
        """Treat shared edges as adjacent, not overlapping."""
        return (
            self.x < other.x + other.width
            and other.x < self.x + self.width
            and self.y < other.y + other.height
            and other.y < self.y + self.height
        )


@dataclass
class Door:
    """An opening shared by two rooms at a fixed plan coordinate."""

    rooms: tuple[str, str]
    x: float
    y: float
    axis: str
    color: str = "default"

    def __post_init__(self) -> None:
        # Which door this is, while HA runs. Not a field: it is neither saved nor
        # compared, and a door moves by taking it along (see moved_from).
        self.uid = next(_DOOR_IDS)

    def moved_from(self, door: Door) -> Door:
        """Say that this door is that one, standing somewhere else."""
        self.uid = door.uid
        return self


@dataclass
class CeilingLight:
    """One movable fixture with room-local coordinates and optional HA binding."""

    id: str
    room_id: str
    x: int = 50
    y: int = 50
    entity_id: str | None = None
    on: bool = False


@dataclass
class Furniture:
    """One furniture item in room-local percentage coordinates."""

    id: str
    room_id: str
    kind: str
    x: int
    y: int
    color: str = "default"
    material: str = "default"


@dataclass
class Opening:
    """One window or door opening placed on a 1-unit wall cell of a room."""

    id: str
    room_id: str
    side: str
    offset: int
    kind: str
    color: str = "default"


@dataclass
class ResizePlan:
    """What a resize would leave: the home, what is in the way and what is lost."""

    home: Apartment
    blocked: tuple[str, ...]
    lost_openings: tuple[str, ...]
    lamp: tuple[int, int] | None


@dataclass
class WallPlan:
    """What opening or closing wall cells would leave, and what it takes along."""

    home: Apartment
    changed: bool
    removed_doors: tuple[Door, ...]
    removed_openings: tuple[str, ...]
    added_doors: tuple[Door, ...]
    blocked: tuple[str, ...]


@dataclass
class ResidentMember:
    """An additional person, pet or companion character living in the home."""

    id: str
    name: str
    kind: str
    room_id: str
    color: str = "#6c92b8"
    energy: float = 80.0
    hunger: float = 80.0
    fun: float = 80.0
    needs_updated_at: float | None = None
    planned_activity: str | None = None
    habit_progress: dict[str, float] = field(default_factory=dict)
    personality: str = ""
    habits: dict[str, int] = field(default_factory=dict)
    affinity: dict[str, int] = field(default_factory=dict)
    social_updated_at: float | None = None
    joined_at: float | None = None
    memory_marks: list[str] = field(default_factory=list)
    relationship: dict = field(default_factory=dict)
    player_last_at: float | None = None
    player_reaction: str | None = None
    player_reaction_until: float | None = None
    # A short lights-out override: {"activity", "furniture_id", "room_id", "until"}.
    reaction: dict | None = None
    # What this resident is like and what they like; derived (see feelings.py) when absent.
    traits: dict = field(default_factory=dict)
    preferences: dict = field(default_factory=dict)
    growth: dict = field(default_factory=dict)
    # Comfort is a need like energy; discomfort is per axis: {"cold": {"level", "since", ...}}.
    comfort: float = 80.0
    discomfort: dict = field(default_factory=dict)
    mood: dict = field(default_factory=dict)
    # Learned expectation of each coping option (it starts neutral; learning comes later).
    coping_value: dict = field(default_factory=dict)
    # How likely a request of each kind is to be granted, as this resident expects.
    expected_accept: dict = field(default_factory=dict)
    # A room moved to for relief: {"room_id", "origin", "axis", "at"}, held until the origin is fine.
    refuge: dict | None = None
    # When each wish that is not a discomfort (softer light, sunlight, music) began.
    desire_since: dict = field(default_factory=dict)
    creative: creativity.Creative | None = None
    # The dream of the last sleep (see sleep_dreams.py); not a growth ambition.
    sleep_dream: dict = field(default_factory=dict)
    # The trip to the library and its book (see outings.py).
    outing: dict = field(default_factory=dict)
    # What a linked person is doing (see family.py), set on linked residents only.
    # Unannotated, so not a field: never dumped, sent in a snapshot or saved.
    family = None

    def __post_init__(self) -> None:
        """Give old and new residents a stable personality and feelings."""
        if self.personality not in ("calm", "playful", "social"):
            self.personality = ("calm", "playful", "social")[
                sha256(self.id.encode()).digest()[0] % 3
            ]
        self.derive_profile()
        from .growth import clean_growth

        self.growth = clean_growth(self.growth, self.preferences)
        if not isinstance(self.creative, creativity.Creative):
            self.creative = creativity.restore(self, self.creative)
        self.comfort = feelings.clean_number(self.comfort, 80.0, 0.0, 100.0)
        self.discomfort = feelings.clean_discomfort(self.discomfort)
        self.mood = feelings.clean_mood(self.mood)
        self.coping_value = feelings.clean_coping_value(self.coping_value)
        self.expected_accept = feelings.clean_expected_accept(self.expected_accept)
        from .room_relationship import clean_relationship

        self.relationship = clean_relationship(self.relationship)
        self.refuge = feelings.clean_refuge(self.refuge)
        self.desire_since = feelings.clean_desire_since(self.desire_since)
        self.sleep_dream = sleep_dreams.clean(self.sleep_dream)
        self.outing = outings.clean(self.outing)

    def derive_profile(self, *, reset: bool = False) -> None:
        """Fill traits and preferences from personality, kind and id (all, if reset)."""
        self.traits = feelings.complete_traits(
            {} if reset else self.traits, self.id, self.personality, self.kind
        )
        self.preferences = feelings.complete_preferences(
            {} if reset else self.preferences, self.id, self.kind, self.traits
        )


def _clean_counts(raw, kind: type, most: int = 10000) -> dict:
    """What was saved of each activity's practice, without what is no such number.

    ``kind`` is ``int`` for whole counts; ``float`` takes any number. Nothing over
    ``most`` is kept either.
    """
    kinds = (int,) if kind is int else (int, float)
    return {
        activity: value
        for activity, value in (raw.items() if isinstance(raw, dict) else ())
        if type(value) in kinds and 0 <= value <= most
    }


_HEX_COLOR_RE = re.compile(r"#[0-9a-fA-F]{6}")


@dataclass
class Apartment:
    """The connected floor plan and everyone who lives in it."""

    spaces: dict[str, Space]
    doors: list[Door]
    lights: dict[str, CeilingLight] = field(default_factory=dict)
    theme: str = DEFAULT_THEME
    furniture: dict[str, Furniture] = field(default_factory=dict)
    openings: dict[str, Opening] = field(default_factory=dict)
    bindings: dict[str, str] = field(default_factory=dict)
    rotations: dict[str, int] = field(default_factory=dict)
    labels: dict[str, str] = field(default_factory=dict)
    residents: dict[str, ResidentMember] = field(default_factory=dict)
    # Objects residents may ask about: {"furniture:<id>" | "opening:<id>" | "light:<id>": [kinds]}.
    requestable: dict[str, list[str]] = field(default_factory=dict)
    # Food left in each pet bowl (furniture ID -> 0..BOWL_FULL); a bowl without an
    # entry is full, so old saves and new bowls need no migration.
    bowls: dict[str, int] = field(default_factory=dict)
    auto_display: bool = True
    works: dict[str, dict] = field(default_factory=dict)
    # Harvests and dishes waiting to be used (see creativity.py).
    pantry: dict[str, dict] = field(default_factory=dict)
    # Props laid out for an event for the time being (see event_props.py). They are not
    # furniture: not saved with the layout, not edited and not counted.
    props: dict[str, Furniture] = field(default_factory=dict)
    # {window opening ID: shade type}; see shade.py.
    shades: dict[str, str] = field(default_factory=dict)

    def floor_items(self) -> tuple[Furniture, ...]:
        """Everything that stands in the rooms right now, temporary props included."""
        return (*self.indoor_furniture(), *self.props.values())

    @property
    def yard(self) -> Space | None:
        """The open-air space, if the home has one (see yard.py)."""
        return next((s for s in self.spaces.values() if s.kind == YARD), None)

    def indoor_spaces(self) -> dict[str, Space]:
        """The rooms under the roof: what the indoor routine knows of."""
        return {key: s for key, s in self.spaces.items() if s.kind != YARD}

    def indoor_furniture(self) -> list[Furniture]:
        """Furniture the indoor routine may use; nothing standing in the yard."""
        if (yard := self.yard) is None:
            return list(self.furniture.values())
        return [item for item in self.furniture.values() if item.room_id != yard.id]

    # How dry each pot may get before it shows it (HA-07); no entry means the default.
    soil_thresholds: dict[str, int] = field(default_factory=dict)

    @classmethod
    def _default_openings_for(cls, spaces: dict[str, Space]) -> dict[str, Opening]:
        candidates = (
            Opening("starter_win_bed_n", ROOM_ID, "north", 1, "window"),
            Opening("starter_win_bed_w1", ROOM_ID, "west", 0, "window"),
            Opening("starter_win_bed_w2", ROOM_ID, "west", 2, "window"),
            Opening("starter_patio_hall", "hall", "north", 0, "patio_door"),
            Opening("starter_entry_hall", "hall", "south", 0, "entry_door"),
            Opening("starter_win_kit", "kitchen", "north", 1, "window"),
        )
        return {op.id: op for op in candidates if op.room_id in spaces}

    @classmethod
    def starter(cls, *, minimal: bool = False) -> Apartment:
        """Create the original bedroom, center hall and kitchen with starter objects."""
        home = Space(ROOM_ID, "bedroom", 0, 0, 3, 3)
        mori = ResidentMember(
            RESIDENT_ID, "Mori", "mori", ROOM_ID, "#98bd5e", personality="calm"
        )
        residents = {mori.id: mori}
        if minimal:
            return cls(spaces={ROOM_ID: home}, doors=[], residents=residents)
        spaces = {
            ROOM_ID: home,
            "hall": Space("hall", "hallway", 3, 0, 1, 3),
            "kitchen": Space("kitchen", "kitchen", 4, 0, 2, 3),
        }
        starter_furniture = [
            Furniture("starter_chair", ROOM_ID, "chair", 42, 51),
            Furniture("starter_rug", ROOM_ID, "rug", 48, 58),
            Furniture("starter_bed", ROOM_ID, "bed", 81, 42),
            Furniture("starter_desk", ROOM_ID, "desk", 24, 20),
            Furniture("starter_runner", "hall", "runner_rug", 52, 48),
            Furniture("starter_console", "hall", "console", 24, 36),
            Furniture("starter_counter", "kitchen", "kitchen_counter", 38, 13),
            Furniture("starter_fridge", "kitchen", "fridge", 82, 14),
            Furniture("starter_dining", "kitchen", "dining_table", 56, 64),
        ]
        return cls(
            spaces=spaces,
            residents=residents,
            doors=[
                Door((ROOM_ID, "hall"), 3, 2.62, "vertical"),
                Door(("hall", "kitchen"), 4, 1.62, "vertical"),
            ],
            furniture={item.id: item for item in starter_furniture},
            openings=cls._default_openings_for(spaces),
        )

    @classmethod
    def restore(cls, data: dict) -> Apartment:
        """Restore the geometry and fixture bindings."""
        spaces, lost = cls._restore_spaces(data["spaces"])
        if ROOM_ID not in spaces:
            raise KeyError(ROOM_ID)
        if lost:
            # A yard that could not be read takes only what stood in it.
            data = {
                **data,
                **{
                    key: [
                        item
                        for item in data.get(key, [])
                        if not (isinstance(item, dict) and item.get("room_id") in lost)
                    ]
                    for key in ("lights", "furniture")
                },
                "doors": [
                    door
                    for door in data["doors"]
                    if not (
                        isinstance(door, dict) and lost & set(door.get("rooms", ()))
                    )
                ],
            }
        doors = _restore_items(
            data["doors"],
            lambda item: Door(
                tuple(item["rooms"]),
                item["x"],
                item["y"],
                item["axis"],
                item.get("color", "default"),
            ),
            "door",
        )
        lights = {
            light.id: light
            for light in _restore_items(
                data["lights"], lambda item: CeilingLight(**item), "light"
            )
        }
        furniture = {
            piece.id: piece
            for piece in _restore_items(
                data.get("furniture", []),
                lambda item: cls._restore_furniture(item),
                "furniture",
            )
        }
        openings = (
            {
                opening.id: opening
                for opening in _restore_items(
                    data["openings"], lambda item: Opening(**item), "opening"
                )
            }
            if "openings" in data
            else cls._default_openings_for(spaces)
        )
        bindings = dict(data.get("bindings", {}))
        rotations = {
            str(k): int(v)
            for k, v in data.get("rotations", {}).items()
            if v in VALID_ROTATIONS and v != 0
        }
        labels = {str(k): str(v) for k, v in data.get("labels", {}).items() if v}
        low, high = SOIL_THRESHOLD_RANGE
        saved = data.get("soil_thresholds")
        soil_thresholds = {
            str(k): v
            for k, v in (saved.items() if isinstance(saved, dict) else ())
            if type(v) is int and low <= v <= high
        }
        residents = {
            member.id: member
            for member in _restore_items(
                data.get("residents", []),
                lambda item: cls._restore_resident(item, spaces),
                "resident",
            )
        }
        for member in residents.values():
            member.affinity = {
                key: value
                for key, value in member.affinity.items()
                if key in residents and key != member.id
            }
        apartment = cls(
            spaces,
            doors,
            lights,
            data.get("theme", DEFAULT_THEME),
            furniture,
            openings,
            bindings,
            rotations,
            labels,
            residents,
            safety.clean_requestable(data.get("requestable")),
            cls._restore_bowls(data.get("bowls")),
            soil_thresholds=soil_thresholds,
        )
        saved_shades = data.get("shades")
        if isinstance(saved_shades, dict):
            apartment.shades = {
                str(k): v for k, v in saved_shades.items() if v in shade.TYPES
            }
        apartment._prune_invalid_openings()
        apartment._prune_invalid_bindings()
        apartment.auto_display = data.get("auto_display") is not False
        creativity.restore_works(apartment, data.get("works"), data.get("pantry"))
        return apartment

    @staticmethod
    def _restore_bowls(raw) -> dict[str, int]:
        """Keep only sane saved bowl levels; anything else means a full bowl."""
        if not isinstance(raw, dict):
            return {}
        return {
            str(key): max(0, min(BOWL_FULL, value))
            for key, value in raw.items()
            if type(value) is int and value != BOWL_FULL
        }

    def bowl_level(self, item_id: str) -> int:
        """Food in one pet bowl; a bowl nobody has eaten from is full."""
        return self.bowls.get(item_id, BOWL_FULL)

    def set_bowl_level(self, item_id: str, level: int) -> None:
        """Remember the food left in a bowl (a full bowl needs no entry)."""
        level = max(0, min(BOWL_FULL, int(level)))
        if level == BOWL_FULL:
            self.bowls.pop(item_id, None)
        else:
            self.bowls[item_id] = level

    @classmethod
    def _restore_spaces(cls, items: list) -> tuple[dict[str, Space], set[str]]:
        """Saved rooms, and the IDs of any yard that had to be left out.

        A broken room still fails the whole restore. A broken yard does not: it
        is the one space the rest of the home never depends on.
        """
        spaces: dict[str, Space] = {}
        lost: set[str] = set()
        for item in items:
            yard = isinstance(item, dict) and item.get("kind") == YARD
            if not yard:
                space = cls._restore_space(item)
                spaces[space.id] = space
                continue
            try:
                space = cls._restore_space(item)
                if space.id == ROOM_ID:
                    space.kind = "bedroom"
                elif not all(
                    type(value) is int
                    for value in (space.x, space.y, space.width, space.height)
                ) or not (
                    MIN_ROOM_SIZE <= space.width <= MAX_ROOM_SIZE
                    and MIN_ROOM_SIZE <= space.height <= MAX_ROOM_SIZE
                ):
                    raise ValueError("yard geometry")
                # The yard is never linked to an area.
                space.area_id = None
            except _MALFORMED as err:
                _LOGGER.warning("Skipping malformed saved yard %r: %r", item, err)
                if isinstance(item.get("id"), str):
                    lost.add(item["id"])
                continue
            spaces[space.id] = space
        return spaces, lost

    @staticmethod
    def _restore_space(item: dict) -> Space:
        """Build a saved room, keeping the unlink flag only when it is a real bool."""
        space = Space(**item)
        space.area_unlinked = space.area_unlinked is True
        return space

    @staticmethod
    def _restore_furniture(item: dict) -> Furniture:
        """Build a saved furniture item of a known kind."""
        piece = Furniture(**item)
        if piece.kind not in FURNITURE_SIZES:
            raise ValueError(piece.kind)
        return piece

    @staticmethod
    def _restore_reaction(raw) -> dict | None:
        """Keep a saved lights-out reaction only if it can still be acted on."""
        if (
            isinstance(raw, dict)
            and isinstance(raw.get("activity"), str)
            and isinstance(raw.get("until"), (int, float))
            and not isinstance(raw.get("until"), bool)
        ):
            return raw
        return None

    @staticmethod
    def _restore_resident(item: dict, spaces: dict) -> ResidentMember:
        return ResidentMember(
            id=item["id"],
            name=item["name"],
            kind=item["kind"] if item["kind"] in RESIDENT_KINDS else "mori",
            room_id=item["room_id"]
            if item["room_id"] in spaces and spaces[item["room_id"]].kind != YARD
            else ROOM_ID,
            color=item.get("color", "#6c92b8"),
            energy=feelings.clean_number(item.get("energy"), 80.0, 0.0, 100.0),
            hunger=feelings.clean_number(item.get("hunger"), 80.0, 0.0, 100.0),
            fun=feelings.clean_number(item.get("fun"), 80.0, 0.0, 100.0),
            needs_updated_at=item.get("needs_updated_at"),
            planned_activity=item.get("planned_activity"),
            habit_progress=_clean_counts(item.get("habit_progress"), float),
            personality=item.get("personality", ""),
            habits=_clean_counts(item.get("habits"), int),
            affinity=_clean_counts(item.get("affinity"), float, MAX_OFFLINE),
            social_updated_at=item.get("social_updated_at"),
            joined_at=item.get("joined_at"),
            memory_marks=[
                mark
                for mark in item.get("memory_marks", [])
                if memory_rules.live_mark(mark)
            ],
            relationship=item.get("relationship"),
            player_last_at=item.get("player_last_at"),
            player_reaction=item.get("player_reaction"),
            player_reaction_until=item.get("player_reaction_until"),
            reaction=Apartment._restore_reaction(item.get("reaction")),
            traits=item.get("traits"),
            preferences=item.get("preferences"),
            growth=item.get("growth"),
            creative=item.get("creative"),
            comfort=item.get("comfort", 80.0),
            discomfort=item.get("discomfort"),
            mood=item.get("mood"),
            coping_value=item.get("coping_value"),
            expected_accept=item.get("expected_accept"),
            refuge=item.get("refuge"),
            desire_since=item.get("desire_since"),
            sleep_dream=item.get("sleep_dream"),
            outing=item.get("outing"),
        )

    def dump(self) -> dict:
        """Get a stable representation for storage and the panel."""
        return {
            "theme": self.theme,
            "spaces": [
                {
                    key: value
                    for key, value in asdict(space).items()
                    if (key not in ("wallpaper", "floor") or value != "default")
                    and (key != "area_id" or value is not None)
                    and (key != "area_unlinked" or value)
                }
                for space in self.spaces.values()
            ],
            "doors": [
                {
                    key: value
                    for key, value in asdict(door).items()
                    if key != "color" or value != "default"
                }
                for door in self.doors
            ],
            "lights": [asdict(light) for light in self.lights.values()],
            "furniture": [
                {
                    key: value
                    for key, value in asdict(item).items()
                    if key not in ("color", "material") or value != "default"
                }
                for item in self.furniture.values()
            ],
            "openings": [
                {
                    key: value
                    for key, value in asdict(op).items()
                    if key != "color" or value != "default"
                }
                for op in self.openings.values()
            ],
            "bindings": dict(self.bindings),
            "shades": dict(self.shades),
            "rotations": dict(self.rotations),
            "soil_thresholds": dict(self.soil_thresholds),
            "bowls": dict(self.bowls),
            "auto_display": self.auto_display,
            "works": {key: dict(work) for key, work in self.works.items()},
            "pantry": {key: dict(row) for key, row in self.pantry.items()},
            "labels": dict(self.labels),
            "residents": [asdict(member) for member in self.residents.values()],
            "requestable": {
                key: list(kinds) for key, kinds in self.requestable.items()
            },
        }

    def add_space(
        self,
        anchor_id: str,
        kind: str,
        side: str,
        width: int | None = None,
        height: int | None = None,
        offset: int = 0,
    ) -> str:
        """Attach a room to an outside wall and cut a single shared doorway."""
        try:
            anchor = self.spaces[anchor_id]
            default_w, default_h = ROOM_SIZES[kind]
        except KeyError as exc:
            raise HomeAssistantError("invalid_space") from exc
        if anchor.kind == YARD:
            # Nothing hangs off the yard: every room is reached through the house.
            raise HomeAssistantError("invalid_space")
        if kind == YARD and self.yard is not None:
            raise HomeAssistantError("yard_exists")
        w = default_w if width is None else width
        h = default_h if height is None else height
        if not (
            MIN_ROOM_SIZE <= w <= MAX_ROOM_SIZE and MIN_ROOM_SIZE <= h <= MAX_ROOM_SIZE
        ):
            raise HomeAssistantError("invalid_room_size")
        space = Space(uuid4().hex, kind, 0, 0, w, h)
        space, door = self._placement(space, anchor, side, offset)
        if kind == YARD:
            door = self._yard_door(space, anchor, door)
        self._validate_space_change(
            {**self.spaces, space.id: space}, [*self.doors, door]
        )
        if (
            kind == YARD
            and not replace(
                self, spaces={**self.spaces, space.id: space}
            )._yard_outside()
        ):
            raise HomeAssistantError("yard_enclosed")
        self.spaces[space.id] = space
        self.doors.append(door)
        self._prune_invalid_openings()
        return space.id

    def resize_space(
        self,
        room_id: str,
        width: int,
        height: int,
        *,
        sides: Iterable[str] | None = None,
        placed_lamp: Furniture | None = None,
    ) -> None:
        """Resize a room, leaving what is in it on the same spot of the plan.

        The walls named by sides move; without them the room grows or shrinks
        wherever there is space. The lamp passed in is moved in place.
        """
        plan = self.plan_resize(
            room_id, width, height, sides=sides, placed_lamp=placed_lamp
        )
        if plan is not None:
            self._apply_reshape(plan, placed_lamp)

    def move_wall(
        self,
        room_id: str,
        side: str,
        delta: int,
        expected: dict[str, tuple[int, int, int, int]],
        *,
        placed_lamp: Furniture | None = None,
    ) -> None:
        """Push a wall, with every room that has to end where it does."""
        plan = plan_wall_move(
            self, room_id, side, delta, expected, placed_lamp=placed_lamp
        )
        if plan is not None:
            self._apply_reshape(plan, placed_lamp)

    def _apply_reshape(self, plan: ResizePlan, placed_lamp: Furniture | None) -> None:
        """Take over a planned change of room shapes, or say what is in the way."""
        if plan.blocked:
            raise HomeAssistantError(
                "furniture_blocks_resize",
                translation_domain=DOMAIN,
                translation_key="furniture_blocks_resize",
                translation_placeholders={"items": ",".join(plan.blocked)},
            )
        preview = plan.home
        self.spaces.update(preview.spaces)
        self.doors = preview.doors
        self.openings = preview.openings
        self.rotations = preview.rotations
        for key, moved in preview.furniture.items():
            self.furniture[key].x, self.furniture[key].y = moved.x, moved.y
        for key, moved in preview.lights.items():
            self.lights[key].x, self.lights[key].y = moved.x, moved.y
        for key, moved in preview.props.items():
            self.props[key].x, self.props[key].y = moved.x, moved.y
        if placed_lamp and plan.lamp:
            placed_lamp.x, placed_lamp.y = plan.lamp
        self._prune_invalid_bindings()

    def plan_resize(
        self,
        room_id: str,
        width: int,
        height: int,
        *,
        sides: Iterable[str] | None = None,
        placed_lamp: Furniture | None = None,
    ) -> ResizePlan | None:
        """Work a resize out on a copy, changing nothing here.

        Returns None when the size already is that.
        """
        if (space := self.spaces.get(room_id)) is None:
            raise HomeAssistantError("invalid_space")
        if not (
            MIN_ROOM_SIZE <= width <= MAX_ROOM_SIZE
            and MIN_ROOM_SIZE <= height <= MAX_ROOM_SIZE
        ):
            raise HomeAssistantError("invalid_room_size")
        if (space.width, space.height) == (width, height):
            return None
        cut_off = None
        for cand in self._resize_candidates(space, width, height, sides):
            if any(
                cand.overlaps(other)
                for other in self.spaces.values()
                if other.id != room_id
            ):
                continue
            if (next_doors := self._doors_after_resize(cand)) is None:
                if sides is not None:
                    raise HomeAssistantError("door_disconnects")
                continue
            try:
                return self._reshaped({room_id: cand}, next_doors, placed_lamp)
            except HomeAssistantError as err:
                # Another place may keep the open wall this one would cut.
                if (
                    sides is None
                    and str(err) == "door_disconnects"
                    and any(op.kind == OPEN_WALL for op in self.openings.values())
                ):
                    cut_off = err
                    continue
                raise
        if cut_off is not None:
            raise cut_off
        raise HomeAssistantError("room_overlap")

    @staticmethod
    def _resize_candidates(
        space: Space, width: int, height: int, sides: Iterable[str] | None
    ) -> list[Space]:
        """Where the new rectangle may stand: one place when the walls are named."""
        columns = (space.x, space.x + space.width - width)
        rows = (space.y, space.y + space.height - height)
        if sides is not None:
            chosen = set(sides)
            for changed, pair in (
                (width != space.width, ("east", "west")),
                (height != space.height, ("south", "north")),
            ):
                if changed and len(chosen.intersection(pair)) != 1:
                    raise HomeAssistantError("invalid_resize_sides")
            columns = (columns["west" in chosen and width != space.width],)
            rows = (rows["north" in chosen and height != space.height],)
        return [
            replace(space, x=x, y=y, width=width, height=height)
            for y in rows
            for x in columns
        ]

    def _doors_after_resize(self, cand: Space) -> list[Door] | None:
        """The doors with this room's new walls, or None when one loses its wall."""
        next_doors = list(self.doors)
        for idx, door in enumerate(self.doors):
            if cand.id not in door.rooms:
                continue
            other_id = door.rooms[1] if door.rooms[0] == cand.id else door.rooms[0]
            if (other := self.spaces.get(other_id)) is None:
                return None
            if (moved := self._door_between(door, cand, other)) is None:
                return None
            next_doors[idx] = moved
        return next_doors

    @staticmethod
    def _door_between(door: Door, cand: Space, other: Space) -> Door | None:
        """This door on the wall the two rooms now share, or None without one.

        It stays on its spot where that is still on the wall, else in the middle.
        """
        if (cand.x + cand.width == other.x or other.x + other.width == cand.x) and (
            min(cand.y + cand.height, other.y + other.height) - max(cand.y, other.y)
            >= 1
        ):
            wall_x = max(cand.x, other.x)
            start = max(cand.y, other.y)
            end = min(cand.y + cand.height, other.y + other.height)
            door_y = (
                door.y
                if door.axis == "vertical" and start + 0.01 < door.y < end - 0.01
                else (start + end) / 2
            )
            return Door(door.rooms, wall_x, door_y, "vertical", door.color).moved_from(
                door
            )
        if (cand.y + cand.height == other.y or other.y + other.height == cand.y) and (
            min(cand.x + cand.width, other.x + other.width) - max(cand.x, other.x) >= 1
        ):
            wall_y = max(cand.y, other.y)
            start = max(cand.x, other.x)
            end = min(cand.x + cand.width, other.x + other.width)
            door_x = (
                door.x
                if door.axis == "horizontal" and start + 0.01 < door.x < end - 0.01
                else (start + end) / 2
            )
            return Door(
                door.rooms, door_x, wall_y, "horizontal", door.color
            ).moved_from(door)
        return None

    def _reshaped(
        self,
        moved: dict[str, Space],
        next_doors: list[Door],
        placed_lamp: Furniture | None,
        openings: dict[str, Opening] | None = None,
    ) -> ResizePlan:
        """The home as it would be with these rooms in their new shapes."""
        # Remount on a copy before checking bounds. Shrinking a room
        # changes the percentage inset needed at its new wall.
        from .wall_mount import WALL_FIXTURES, remount_fixtures

        preview = replace(
            self,
            spaces={**self.spaces, **moved},
            doors=next_doors,
            openings=shifted_openings(
                self, moved, self.openings if openings is None else openings
            ),
            furniture={key: replace(value) for key, value in self.furniture.items()},
            lights={key: replace(value) for key, value in self.lights.items()},
            props={key: replace(value) for key, value in self.props.items()},
            rotations=dict(self.rotations),
        )
        preview._prune_invalid_openings()
        lamp = None
        if placed_lamp and placed_lamp.room_id in moved:
            lamp = replace(placed_lamp)
        blocked: list[str] = []
        for room_id, cand in moved.items():
            old, new = rect_of(self.spaces[room_id]), rect_of(cand)
            pieces = [
                Piece(
                    item.id,
                    item.x,
                    item.y,
                    item.kind,
                    self.rotations.get(item.id, 0),
                    None,
                    pull=True,
                )
                if item.kind in WALL_FIXTURES
                else Piece(
                    item.id,
                    item.x,
                    item.y,
                    item.kind,
                    self.rotations.get(item.id, 0),
                    self._placement_layer(item.kind),
                )
                for item in self.furniture.values()
                if item.room_id == room_id
            ]
            if lamp and lamp.room_id == room_id:
                pieces.append(
                    Piece(
                        lamp.id,
                        lamp.x,
                        lamp.y,
                        lamp.kind,
                        0,
                        "floor",
                        10,
                        90,
                        pull=True,
                    )
                )
            pieces.extend(
                Piece(f"light:{light.id}", light.x, light.y, low=10, high=90, pull=True)
                for light in self.lights.values()
                if light.room_id == room_id
            )
            # Props have a layer of their own and never stand in the way of a resize.
            pieces.extend(
                Piece(f"prop:{key}", prop.x, prop.y, prop.kind, 0, "prop", pull=True)
                for key, prop in self.props.items()
                if prop.room_id == room_id
            )
            placement = keep_place(
                old,
                new,
                pieces,
                lambda room, piece: (
                    self._furniture_footprint(room, piece.kind, piece.rotation)
                    if piece.kind
                    else (0.0, 0.0)
                ),
                clearance=FURNITURE_WALL_CLEARANCE,
            )
            for key, (x, y) in placement.positions.items():
                if lamp and key == lamp.id:
                    lamp.x, lamp.y = x, y
                elif key.startswith("light:"):
                    light = preview.lights[key.removeprefix("light:")]
                    light.x, light.y = x, y
                elif key.startswith("prop:"):
                    prop = preview.props[key.removeprefix("prop:")]
                    prop.x, prop.y = x, y
                else:
                    preview.furniture[key].x, preview.furniture[key].y = x, y
            blocked.extend(
                key for key in placement.blocked if not key.startswith("prop:")
            )
        remount_fixtures(preview, lamp or placed_lamp)

        for item in self.furniture.values():
            if item.room_id not in moved or item.kind not in WALL_FIXTURES:
                continue
            space, cand = self.spaces[item.room_id], moved[item.room_id]
            fixture = preview.furniture[item.id]
            error = preview._furniture_position_error(
                cand,
                fixture.kind,
                fixture.x,
                fixture.y,
                preview.rotations.get(item.id, 0),
                item.id,
                lamp,
            )
            if error and error != self._furniture_position_error(
                space,
                item.kind,
                item.x,
                item.y,
                self.rotations.get(item.id, 0),
                item.id,
                placed_lamp,
            ):
                blocked.append(item.id)
        self._validate_space_change(preview.spaces, next_doors, preview.openings)
        return ResizePlan(
            preview,
            tuple(blocked),
            tuple(key for key in self.openings if key not in preview.openings),
            (lamp.x, lamp.y) if lamp else None,
        )

    def split_space(
        self,
        room_id: str,
        axis: str,
        at: int,
        new_side: str,
        kind: str,
        opened: bool = True,
        *,
        placed_lamp: Furniture | None = None,
    ) -> str:
        """Cut a room in two and return the new one; the lamp is moved in place."""
        plan = plan_split(
            self,
            room_id,
            axis,
            at,
            new_side,
            kind,
            opened,
            placed_lamp=placed_lamp,
        )
        if plan.blocked:
            raise HomeAssistantError(
                "furniture_blocks_split",
                translation_domain=DOMAIN,
                translation_key="furniture_blocks_split",
                translation_placeholders={"items": ",".join(plan.blocked)},
            )
        self.apply_partition(plan.home, placed_lamp, plan.lamp)
        return plan.room_id

    def apply_partition(self, preview, placed_lamp, lamp) -> None:
        """Commit a validated split or merge while keeping live object references."""
        self.spaces = preview.spaces
        self.doors = preview.doors
        self.openings = preview.openings
        self.rotations = preview.rotations
        for current, moved in (
            (self.furniture, preview.furniture),
            (self.lights, preview.lights),
            (self.props, preview.props),
        ):
            for key, item in moved.items():
                current[key].room_id = item.room_id
                current[key].x, current[key].y = item.x, item.y
        if placed_lamp and lamp:
            placed_lamp.room_id = lamp.room_id
            placed_lamp.x, placed_lamp.y = lamp.x, lamp.y
        self._prune_invalid_bindings()

    def move_space(
        self,
        room_id: str,
        anchor_id: str,
        side: str,
        offset: int,
        expected: tuple[int, int],
        destination: tuple[int, int],
    ) -> None:
        """Reattach a room without changing its identity or its fixtures."""
        plan = plan_move(self, room_id, anchor_id, side, offset, expected, destination)
        if plan.cut_off:
            raise HomeAssistantError(
                "room_move_cuts_off",
                translation_domain=DOMAIN,
                translation_key="room_move_cuts_off",
                translation_placeholders={"rooms": ",".join(plan.cut_off)},
            )
        self.spaces = plan.spaces
        self.doors = plan.doors
        self.openings = plan.openings
        self._prune_invalid_bindings()

    def _placement(
        self, space: Space, anchor: Space, side: str, offset: int
    ) -> tuple[Space, Door]:
        """Calculate a collision-free placement and center the door on its shared wall."""
        width, height = space.width, space.height
        vertical = side in ("east", "west")
        extent = anchor.height if vertical else anchor.width
        size = height if vertical else width
        if not 1 - size <= offset <= extent - 1:
            raise HomeAssistantError("invalid_room_offset")
        x, y = anchor.x, anchor.y
        match side:
            case "north":
                y -= height
            case "east":
                x += anchor.width
            case "south":
                y += anchor.height
            case "west":
                x -= width
            case _:
                raise HomeAssistantError("invalid_space")
        x += 0 if vertical else offset
        y += offset if vertical else 0
        placed = replace(space, x=x, y=y)
        if any(
            placed.overlaps(existing)
            for existing in self.spaces.values()
            if existing.id != space.id
        ):
            raise HomeAssistantError("room_overlap")

        if vertical:
            door_x = max(anchor.x, x)
            door_y = (max(anchor.y, y) + min(anchor.y + anchor.height, y + height)) / 2
            axis = "vertical"
        else:
            door_x = (max(anchor.x, x) + min(anchor.x + anchor.width, x + width)) / 2
            door_y = max(anchor.y, y)
            axis = "horizontal"
        return placed, Door((anchor.id, space.id), door_x, door_y, axis)

    def set_space_kind(self, room_id: str, kind: str, bedroom_name: str) -> None:
        """Make an indoor room another kind of indoor room.

        The first room of a home is called the living room while it is saved as a
        bedroom, so choosing bedroom for it gives it that name to tell the two
        apart, and choosing another kind afterwards takes that name back.
        """
        space = self.indoor_spaces().get(room_id)
        if space is None or kind == YARD or kind not in ROOM_KINDS:
            raise HomeAssistantError("invalid_space")
        if room_id == ROOM_ID:
            if kind == "bedroom" and not space.name:
                self.rename_space(room_id, bedroom_name)
            elif (
                kind != "bedroom"
                and space.kind == "bedroom"
                and space.name in ROOM_KINDS["bedroom"].names
            ):
                space.name = ""
        space.kind = kind

    def rename_space(self, room_id: str, name: str) -> None:
        """Persist a short, non-empty room name."""
        if room_id not in self.spaces:
            raise HomeAssistantError("invalid_space")
        name = name.strip()
        if not name or len(name) > 60:
            raise HomeAssistantError("invalid_room_name")
        self.spaces[room_id].name = name

    def get_light(self, light_id: str) -> CeilingLight:
        """Resolve a fixture identifier from a client request."""
        if (light := self.lights.get(light_id)) is None:
            raise HomeAssistantError("invalid_fixture")
        return light

    def set_room_finishes(self, room_id: str, wallpaper: str, floor: str) -> None:
        """Set validated room finishes, including the default reset."""
        if (space := self.indoor_spaces().get(room_id)) is None:
            raise HomeAssistantError("invalid_space")
        if wallpaper not in WALL_FINISHES or floor not in FLOOR_FINISHES:
            raise HomeAssistantError("invalid_finish")
        space.wallpaper, space.floor = wallpaper, floor

    def set_furniture_finish(self, item_id: str, color: str, material: str) -> None:
        """Set validated appearance without changing linked device state."""
        item = self.get_furniture(item_id)
        if color not in FURNITURE_COLORS or material not in FURNITURE_MATERIALS:
            raise HomeAssistantError("invalid_finish")
        item.color, item.material = color, material

    def set_opening_finish(self, opening_id: str, color: str) -> None:
        """Set validated frame or door color on a placed opening."""
        opening = self._placed_opening(opening_id)
        if color not in OPENING_COLORS:
            raise HomeAssistantError("invalid_finish")
        opening.color = color

    def _placed_opening(self, opening_id: str) -> Opening:
        """A window or door; an open cell has no color, device, name or place."""
        opening = self.openings.get(opening_id)
        if opening is None or opening.kind == OPEN_WALL:
            raise HomeAssistantError("invalid_opening")
        return opening

    def _door_index(self, x: float, y: float, axis: str) -> int:
        for index, door in enumerate(self.doors):
            if door.axis == axis and abs(door.x - x) < 0.05 and abs(door.y - y) < 0.05:
                return index
        raise HomeAssistantError("invalid_opening")

    def set_door_finish(self, x: float, y: float, axis: str, color: str) -> None:
        """Set validated frame and leaf color on a shared-wall door."""
        if color not in OPENING_COLORS:
            raise HomeAssistantError("invalid_finish")
        self.doors[self._door_index(x, y, axis)].color = color

    def remove_space(self, room_id: str) -> None:
        """Remove a room at the end of a branch and its fixtures."""
        if room_id not in self.spaces or room_id == ROOM_ID:
            raise HomeAssistantError("invalid_space")
        space = self.spaces[room_id]
        # The yard may always go: nothing is reached through it.
        if space.kind != YARD and (
            len(self._own_doors(space)) > 1 or len(self._joined_rooms(space)) > 1
        ):
            raise HomeAssistantError("room_connects_spaces")
        remaining_spaces = {
            key: value for key, value in self.spaces.items() if key != room_id
        }
        remaining_doors = [door for door in self.doors if room_id not in door.rooms]
        self._validate_space_change(remaining_spaces, remaining_doors)
        del self.spaces[room_id]
        self.doors = [door for door in self.doors if room_id not in door.rooms]
        self.lights = {
            light_id: light
            for light_id, light in self.lights.items()
            if light.room_id != room_id
        }
        self.furniture = {
            item_id: item
            for item_id, item in self.furniture.items()
            if item.room_id != room_id
        }
        self.leave_room(room_id)
        self._prune_invalid_openings()
        self._prune_invalid_bindings()

    def leave_room(self, room_id: str) -> None:
        """What outlasts a room that is gone: its people move home, its props go."""
        self.props = {k: v for k, v in self.props.items() if v.room_id != room_id}
        for member in self.residents.values():
            if member.room_id == room_id:
                member.room_id = ROOM_ID
            self._forget_refuge(member, room_id)

    def _own_doors(self, space: Space) -> list[Door]:
        """The plan's own doors of this room; a door to the yard holds nothing up.

        Only these move or go with the room, so door openings are not counted.
        """
        return [
            link.door
            for link in connections(self, space.id)
            if link.door is not None and (space.kind == YARD or link.to != "yard")
        ]

    def _yard_door(self, yard: Space, anchor: Space, centered: Door) -> Door:
        """A doorway on the shared wall, clear of what stands on it.

        A front door on this wall becomes the way out and stays as it is. Else
        the new door takes a free cell, so the windows and patio door that look
        onto the yard are kept, and a wall with no free cell gives up a patio
        door or window with nothing linked to it.
        """
        horizontal = centered.axis == "horizontal"
        fixed = int(centered.y if horizontal else centered.x)
        low = max(anchor.x, yard.x) if horizontal else max(anchor.y, yard.y)
        high = (
            min(anchor.x + anchor.width, yard.x + yard.width)
            if horizontal
            else min(anchor.y + anchor.height, yard.y + yard.height)
        )
        taken = {
            self._wall_cell(space, op.side, op.offset): op
            for op in self.openings.values()
            if (space := self.spaces.get(op.room_id)) is not None
        }
        middle = centered.x if horizontal else centered.y
        cells = sorted(
            range(low, high), key=lambda cell: (abs(cell + 0.5 - middle), cell)
        )

        def spare(op: Opening) -> bool:
            return (
                op.kind in ("window", "patio_door")
                and f"opening:{op.id}" not in self.bindings
                and not any(k.startswith(f"shade:{op.id}:") for k in self.bindings)
            )

        for fits in (
            lambda op: op is not None and op.kind == "entry_door",
            lambda op: op is None,
            lambda op: op is None or (op.kind == "patio_door" and spare(op)),
            lambda op: op is None or spare(op),
        ):
            for along in cells:
                if fits(taken.get((centered.axis, fixed, along))):
                    x, y = (along + 0.5, fixed) if horizontal else (fixed, along + 0.5)
                    return Door(centered.rooms, x, y, centered.axis)
        raise HomeAssistantError("opening_occupied")

    def _joined_rooms(self, space: Space) -> set[str]:
        """The rooms this one hangs on: by the plan's own doors or an open wall.

        A room that hangs on more than one is not removed.
        """
        yard = self.yard
        return {
            other
            for link in connections(self, space.id)
            if (link.door is not None or link.via == OPEN_WALL)
            and (space.kind == YARD or yard is None or yard.id not in link.rooms)
            for other in link.rooms
            if other != space.id
        }

    def _open_pair(self, op: Opening) -> frozenset[str]:
        """The two rooms an open cell joins; empty when it joins none."""
        if (space := self.spaces.get(op.room_id)) is None:
            return frozenset()
        try:
            cell = self._wall_cell(space, op.side, op.offset)
        except HomeAssistantError:
            return frozenset()
        return frozenset(self._shared_rooms_for_cell(*cell) or ())

    def open_cells(self, room_id: str) -> list[tuple[Opening, str, int]]:
        """This room's cells without a wall, told from its own side."""
        if (space := self.spaces.get(room_id)) is None:
            return []
        sides = {
            self._wall_cell(space, side, offset): (side, offset)
            for side in SIDES
            for offset in range(
                space.height if side in ("east", "west") else space.width
            )
        }
        return [
            (op, *sides[cell])
            for op in self.openings.values()
            if op.kind == OPEN_WALL
            and (owner := self.spaces.get(op.room_id)) is not None
            and (cell := self._wall_cell(owner, op.side, op.offset)) in sides
        ]

    def set_wall_open(
        self,
        room_id: str,
        side: str,
        offsets: Iterable[int],
        opened: bool,
        *,
        placed_lamp: Furniture | None = None,
    ) -> bool:
        """Take wall cells away between two rooms, or stand them up again.

        Returns whether anything changed.
        """
        plan = self.plan_wall_open(
            room_id, side, offsets, opened, placed_lamp=placed_lamp
        )
        if plan.blocked:
            raise HomeAssistantError(
                "fixtures_block_wall",
                translation_domain=DOMAIN,
                translation_key="fixtures_block_wall",
                translation_placeholders={"items": ",".join(plan.blocked)},
            )
        if not plan.changed:
            return False
        self.doors = plan.home.doors
        self.openings = plan.home.openings
        self.rotations = plan.home.rotations
        for key, moved in plan.home.furniture.items():
            self.furniture[key].x, self.furniture[key].y = moved.x, moved.y
        self._prune_invalid_bindings()
        return True

    def plan_wall_open(
        self,
        room_id: str,
        side: str,
        offsets: Iterable[int],
        opened: bool,
        *,
        placed_lamp: Furniture | None = None,
    ) -> WallPlan:
        """Work set_wall_open out on a copy, changing nothing here."""
        if (space := self.spaces.get(room_id)) is None or space.kind == YARD:
            raise HomeAssistantError("invalid_space")
        chosen = sorted(set(offsets))
        cells = {self._wall_cell(space, side, offset): offset for offset in chosen}
        if not cells:
            raise HomeAssistantError("invalid_wall_open")
        already = {
            self._wall_cell(self.spaces[op.room_id], op.side, op.offset): key
            for key, op in self.openings.items()
            if op.kind == OPEN_WALL and op.room_id in self.spaces
        }
        doors = list(self.doors)
        openings = dict(self.openings)
        added: list[Door] = []
        if opened:
            if not all(self._is_shared_cell(*cell, indoor=True) for cell in cells):
                raise HomeAssistantError("invalid_wall_open")
            fresh = {c: o for c, o in cells.items() if c not in already}
            doors = [
                door
                for door in doors
                if not any(self._door_covers(door, cell) for cell in fresh)
            ]
            openings = {
                key: op
                for key, op in openings.items()
                if op.kind != "door"
                or op.room_id not in self.spaces
                or self._wall_cell(self.spaces[op.room_id], op.side, op.offset)
                not in fresh
            }
            for offset in fresh.values():
                opening = Opening(uuid4().hex, room_id, side, offset, OPEN_WALL)
                openings[opening.id] = opening
            changed = bool(fresh)
        else:
            closed = sorted(already.keys() & cells.keys())
            for cell in closed:
                del openings[already[cell]]
            changed = bool(closed)

        preview = replace(
            self,
            doors=doors,
            openings=openings,
            furniture={key: replace(value) for key, value in self.furniture.items()},
            rotations=dict(self.rotations),
        )
        preview._prune_invalid_openings()
        if (
            not opened
            and changed
            and self._doors_connected(self.doors)
            and not preview._doors_connected(preview.doors)
        ):
            added = preview._doors_for_closed(closed)
        self._validate_space_change(preview.spaces, preview.doors, preview.openings)

        from .wall_mount import remount_fixtures

        blocked: tuple[str, ...] = ()
        if changed:
            untouched = replace(
                self,
                furniture={key: replace(v) for key, v in self.furniture.items()},
                rotations=dict(self.rotations),
            )
            # One that had no place before is not what stands in the way now.
            before = set(remount_fixtures(untouched, placed_lamp))
            blocked = tuple(
                key
                for key in remount_fixtures(preview, placed_lamp)
                if key not in before
            )
        return WallPlan(
            preview,
            changed,
            tuple(door for door in self.doors if door not in preview.doors),
            tuple(
                key
                for key, op in self.openings.items()
                if op.kind != OPEN_WALL and key not in preview.openings
            ),
            tuple(added),
            blocked,
        )

    def _doors_for_closed(self, closed: list[tuple[str, int, int]]) -> list[Door]:
        """Put in the fewest doors that join what the closed cells cut apart.

        One stands in the middle cell of what was closed between two rooms.
        """
        walls: dict[tuple[str, str], list[tuple[str, int, int]]] = {}
        for cell in closed:
            if (pair := self._shared_rooms_for_cell(*cell)) is not None:
                walls.setdefault(pair, []).append(cell)
        made = []
        for pair, cells in sorted(walls.items()):
            axis, fixed, along = cells[(len(cells) - 1) // 2]
            x, y = (
                (along + 0.5, float(fixed))
                if axis == "horizontal"
                else (float(fixed), along + 0.5)
            )
            made.append(Door(pair, x, y, axis))
        self.doors = [*self.doors, *made]
        for door in reversed(list(made)):
            rest = [other for other in self.doors if other is not door]
            if self._doors_connected(rest):
                self.doors = rest
                made.remove(door)
        return made

    @staticmethod
    def _door_covers(door: Door, cell: tuple[str, int, int]) -> bool:
        """Whether one of the plan's own doors stands on this wall cell."""
        axis, fixed, along = cell
        horizontal = axis == "horizontal"
        return (
            door.axis == axis
            and abs((door.y if horizontal else door.x) - fixed) < 0.05
            and along - 0.01 < (door.x if horizontal else door.y) < along + 1.01
        )

    @staticmethod
    def _forget_refuge(member: ResidentMember, room_id: str) -> None:
        """Drop a held refuge and a chosen coping that point at a removed room."""
        for entry in member.discomfort.values():
            if isinstance(entry, dict) and entry.get("refuge") == room_id:
                entry.update(refuge=None, coping=None, coping_at=0.0)
        if member.refuge and room_id in (
            member.refuge["room_id"],
            member.refuge["origin"],
        ):
            # End the hold as the planner does, or refuge_room keeps sending the
            # resident to the refuge for as long as the discomfort lasts.
            held = member.discomfort.get(member.refuge["axis"])
            if isinstance(held, dict):
                held["refuge"] = None
            member.refuge = None

    @staticmethod
    def _wall_cell(space: Space, side: str, offset: int) -> tuple[str, int, int]:
        if side not in SIDES:
            raise HomeAssistantError("invalid_opening")
        vertical = side in ("east", "west")
        limit = space.height if vertical else space.width
        if not 0 <= offset < limit:
            raise HomeAssistantError("invalid_opening")
        if side == "north":
            return ("horizontal", space.y, space.x + offset)
        if side == "south":
            return ("horizontal", space.y + space.height, space.x + offset)
        if side == "west":
            return ("vertical", space.x, space.y + offset)
        return ("vertical", space.x + space.width, space.y + offset)

    def _is_shared_cell(
        self, axis: str, fixed: int, along: int, *, indoor: bool = False
    ) -> bool:
        """Whether two spaces meet here; with ``indoor``, whether two rooms do."""
        spaces = (self.indoor_spaces() if indoor else self.spaces).values()
        if axis == "horizontal":
            above = any(
                s.y + s.height == fixed and s.x <= along < s.x + s.width for s in spaces
            )
            below = any(s.y == fixed and s.x <= along < s.x + s.width for s in spaces)
            return above and below
        left = any(
            s.x + s.width == fixed and s.y <= along < s.y + s.height for s in spaces
        )
        right = any(s.x == fixed and s.y <= along < s.y + s.height for s in spaces)
        return left and right

    def _opening_fits(self, space: Space, kind: str, cell: tuple) -> bool:
        """A door joins two spaces; a window or outer door faces no other room.

        A house wall along the yard is still an outer wall, and the yard itself
        has no walls to put anything in.
        """
        if space.kind == YARD:
            return False
        if kind == OPEN_WALL:
            return self._is_shared_cell(*cell, indoor=True)
        if kind == "door":
            return self._is_shared_cell(*cell)
        return not self._is_shared_cell(*cell, indoor=True)

    def _shared_rooms_for_cell(
        self, axis: str, fixed: int, along: int
    ) -> tuple[str, str] | None:
        if axis == "horizontal":
            first = next(
                (
                    s.id
                    for s in self.spaces.values()
                    if s.y + s.height == fixed and s.x <= along < s.x + s.width
                ),
                None,
            )
            second = next(
                (
                    s.id
                    for s in self.spaces.values()
                    if s.y == fixed and s.x <= along < s.x + s.width
                ),
                None,
            )
        else:
            first = next(
                (
                    s.id
                    for s in self.spaces.values()
                    if s.x + s.width == fixed and s.y <= along < s.y + s.height
                ),
                None,
            )
            second = next(
                (
                    s.id
                    for s in self.spaces.values()
                    if s.x == fixed and s.y <= along < s.y + s.height
                ),
                None,
            )
        if first and second:
            return (first, second)
        return None

    def _door_on_cell(
        self, axis: str, fixed: int, along: int, kind: str | None = None
    ) -> bool:
        """Whether a doorway already takes this wall cell from an opening of a kind.

        The front door may be the way into the yard, so the two share a cell.
        """
        yard = self.yard if kind == "entry_door" else None
        return any(
            self._door_covers(door, (axis, fixed, along))
            for door in self.doors
            if yard is None or yard.id not in door.rooms
        )

    def _prune_invalid_openings(self) -> None:
        kept: dict[str, Opening] = {}
        seen_cells: set[tuple[str, int, int]] = set()
        for op_id, op in self.openings.items():
            space = self.spaces.get(op.room_id)
            if space is None or op.kind not in OPENING_KINDS:
                continue
            try:
                cell = self._wall_cell(space, op.side, op.offset)
            except HomeAssistantError:
                continue
            if not self._opening_fits(space, op.kind, cell):
                continue
            if self._door_on_cell(*cell, op.kind) or cell in seen_cells:
                continue
            seen_cells.add(cell)
            kept[op_id] = op
        self.openings = kept
        self._prune_invalid_bindings()

    def requestable_target(self, key: str) -> tuple[str, str, str] | None:
        """Resolve a requestable key to (room id, object kind, entity id) if it is bound."""
        target_type, _, target_id = key.partition(":")
        if target_type == "furniture" and target_id in self.furniture:
            item = self.furniture[target_id]
            # A feeder or litter box is never asked for anything (HA-13).
            if item.kind in ("pet_feeder", "litter_box"):
                return None
            entity_id = self.bindings.get(key)
            return (item.room_id, item.kind, entity_id) if entity_id else None
        if target_type == "opening" and target_id in self.openings:
            opening = self.openings[target_id]
            entity_id = self.bindings.get(key)
            return (opening.room_id, opening.kind, entity_id) if entity_id else None
        if target_type == "shade":
            opening = self.openings.get(shade.split_target(target_id)[0])
            entity_id = self.bindings.get(key)
            return (
                (opening.room_id, "window", entity_id)
                if opening and entity_id
                else None
            )
        if target_type == "light" and target_id in self.lights:
            light = self.lights[target_id]
            return (
                (light.room_id, "ceiling_light", light.entity_id)
                if light.entity_id
                else None
            )
        return None

    def shade_layers(self, opening_id: str) -> tuple[str, ...]:
        """The layers a window has, sheer first."""
        return shade.LAYERS.get(self.shades.get(opening_id, ""), ())

    def set_shade(self, opening_id: str, kind: str | None) -> None:
        """Choose a window's treatment; None goes back to the plain drapes.

        Links of layers the new type lacks are removed with it.
        """
        opening = self.openings.get(opening_id)
        if opening is None or opening.kind != "window":
            raise HomeAssistantError("invalid_opening")
        if kind is None:
            self.shades.pop(opening_id, None)
        elif kind in shade.TYPES:
            self.shades[opening_id] = kind
        else:
            raise HomeAssistantError("invalid_value")
        self._prune_invalid_bindings()

    def _prune_invalid_bindings(self) -> None:
        self.shades = {
            opening_id: kind
            for opening_id, kind in self.shades.items()
            if (opening := self.openings.get(opening_id)) is not None
            and opening.kind == "window"
        }
        layer_keys = {
            shade.key(opening_id, layer)
            for opening_id in self.shades
            for layer in self.shade_layers(opening_id)
        }
        self.requestable = (
            {
                key: kinds
                for key, kinds in self.requestable.items()
                if self.requestable_target(key) is not None
            }
            if self.requestable
            else {}
        )
        self.bindings = {
            key: entity_id
            for key, entity_id in self.bindings.items()
            if (
                key.startswith("furniture:") and key.partition(":")[2] in self.furniture
            )
            or (key.startswith("opening:") and key.partition(":")[2] in self.openings)
            or key in layer_keys
        }
        self.rotations = {
            item_id: rot
            for item_id, rot in self.rotations.items()
            if item_id in self.furniture and rot in VALID_ROTATIONS and rot != 0
        }
        self.soil_thresholds = {
            item_id: value
            for item_id, value in self.soil_thresholds.items()
            if (item := self.furniture.get(item_id)) is not None
            and item.kind in ("plant", "planter_box")
        }
        self.bowls = {
            item_id: level
            for item_id, level in self.bowls.items()
            if (item := self.furniture.get(item_id)) is not None
            and item.kind == "pet_bowl"
            and 0 <= level < BOWL_FULL
        }
        self.labels = {
            key: label
            for key, label in self.labels.items()
            if label
            and (
                (
                    key.startswith("furniture:")
                    and key.partition(":")[2] in self.furniture
                )
                or (
                    key.startswith("opening:")
                    and key.partition(":")[2] in self.openings
                )
                or (key.startswith("fixture:") and key.partition(":")[2] in self.lights)
            )
        }

    def set_binding(
        self, target_type: str, target_id: str, entity_id: str | None
    ) -> None:
        """Bind or unbind a Home Assistant entity on a furniture or opening object."""
        if target_type == "furniture":
            self.get_furniture(target_id)
        elif target_type == "opening":
            self._placed_opening(target_id)
        elif target_type == "shade":
            opening_id, layer = shade.split_target(target_id)
            if layer not in self.shade_layers(opening_id):
                raise HomeAssistantError("invalid_opening")
        else:
            raise HomeAssistantError("invalid_entity")
        key = f"{target_type}:{target_id}"
        if self.bindings.get(key) != entity_id:
            # Consent was given for one device; another one needs a new yes.
            self.requestable.pop(key, None)
        if entity_id is None:
            self.bindings.pop(key, None)
        else:
            self.bindings[key] = entity_id

    def rotate_furniture(
        self,
        item_id: str,
        rotation: int | None = None,
        *,
        placed_lamp: Furniture | None = None,
    ) -> int:
        """Rotate a furniture item by 90 degrees or set an explicit rotation."""
        item = self.get_furniture(item_id)
        if rotation is None:
            next_rot = (self.rotations.get(item_id, 0) + 90) % 360
        else:
            if rotation not in VALID_ROTATIONS:
                raise HomeAssistantError("invalid_rotation")
            next_rot = rotation
        if (next_rot - self.rotations.get(item_id, 0)) % 180:
            self._check_furniture_position(
                item.room_id,
                item.kind,
                item.x,
                item.y,
                next_rot,
                item_id,
                placed_lamp=placed_lamp,
            )
        if next_rot == 0:
            self.rotations.pop(item_id, None)
        else:
            self.rotations[item_id] = next_rot
        return next_rot

    def rename_object(self, target_type: str, target_id: str, name: str) -> None:
        """Set or clear a custom display label for a placed object."""
        if target_type == "furniture":
            self.get_furniture(target_id)
        elif target_type == "opening":
            self._placed_opening(target_id)
        elif target_type == "fixture":
            self.get_light(target_id)
        else:
            raise HomeAssistantError("invalid_object_name")
        cleaned = name.strip()
        if len(cleaned) > 40:
            raise HomeAssistantError("invalid_object_name")
        key = f"{target_type}:{target_id}"
        if not cleaned:
            self.labels.pop(key, None)
        else:
            self.labels[key] = cleaned

    @staticmethod
    def _clean_resident_name(name: str) -> str:
        cleaned = name.strip()
        if not cleaned or len(cleaned) > 30:
            raise HomeAssistantError("invalid_resident_name")
        return cleaned

    @staticmethod
    def _clean_resident_color(color: str | None) -> str:
        if color and _HEX_COLOR_RE.fullmatch(color):
            return color
        return "#6c92b8"

    def add_resident(
        self, name: str, kind: str, room_id: str, color: str = "#6c92b8"
    ) -> ResidentMember:
        """Add a new person, pet or companion character to the apartment."""
        if len(self.residents) >= MAX_RESIDENTS:
            raise HomeAssistantError("too_many_residents")
        if kind not in RESIDENT_KINDS:
            raise HomeAssistantError("invalid_resident")
        if room_id not in self.indoor_spaces():
            raise HomeAssistantError("invalid_space")
        cleaned_name = self._clean_resident_name(name)
        cleaned_color = self._clean_resident_color(color)
        member = ResidentMember(uuid4().hex, cleaned_name, kind, room_id, cleaned_color)
        self.residents[member.id] = member
        return member

    def update_resident(
        self,
        resident_id: str,
        *,
        name: str | None = None,
        kind: str | None = None,
        room_id: str | None = None,
        color: str | None = None,
    ) -> ResidentMember:
        """Update an existing additional resident."""
        if (member := self.residents.get(resident_id)) is None:
            raise HomeAssistantError("invalid_resident")
        if name is not None:
            member.name = self._clean_resident_name(name)
        if kind is not None:
            if kind not in RESIDENT_KINDS:
                raise HomeAssistantError("invalid_resident")
            if kind != member.kind:
                member.kind = kind
                member.derive_profile(reset=True)
                from .growth import clean_growth

                member.growth = clean_growth(None, member.preferences)
        if room_id is not None:
            if room_id not in self.indoor_spaces():
                raise HomeAssistantError("invalid_space")
            member.room_id = room_id
        if color is not None:
            member.color = self._clean_resident_color(color)
        return member

    def remove_resident(self, resident_id: str) -> ResidentMember:
        """Remove an additional resident from the apartment."""
        if (member := self.residents.pop(resident_id, None)) is None:
            raise HomeAssistantError("invalid_resident")
        for other in self.residents.values():
            other.affinity.pop(resident_id, None)
            other.memory_marks = [
                mark for mark in other.memory_marks if mark != f"friend:{resident_id}"
            ]
        return member

    def add_opening(self, room_id: str, side: str, offset: int, kind: str) -> Opening:
        """Add a window or door opening to a valid wall cell."""
        if (space := self.spaces.get(room_id)) is None:
            raise HomeAssistantError("invalid_space")
        if kind not in PLACED_OPENING_KINDS:
            raise HomeAssistantError("invalid_opening")
        cell = self._wall_cell(space, side, offset)
        if not self._opening_fits(space, kind, cell):
            raise HomeAssistantError("invalid_opening")
        if self._door_on_cell(*cell, kind) or any(
            (s := self.spaces.get(op.room_id)) is not None
            and self._wall_cell(s, op.side, op.offset) == cell
            for op in self.openings.values()
        ):
            raise HomeAssistantError("opening_occupied")
        opening = Opening(uuid4().hex, room_id, side, offset, kind)
        self.openings[opening.id] = opening
        return opening

    def remove_opening(self, opening_id: str) -> None:
        """Remove a stored wall opening."""
        opening = self._placed_opening(opening_id)
        if opening.kind == "door" and not self._doors_connected(
            self.doors, (op for op in self.openings.values() if op.id != opening_id)
        ):
            raise HomeAssistantError("door_disconnects")
        del self.openings[opening_id]
        self._prune_invalid_bindings()

    def move_opening(
        self, opening_id: str, room_id: str, side: str, offset: int
    ) -> Opening:
        """Move an existing window or door opening to another valid wall cell."""
        opening = self._placed_opening(opening_id)
        if (space := self.spaces.get(room_id)) is None:
            raise HomeAssistantError("invalid_space")
        cell = self._wall_cell(space, side, offset)
        if not self._opening_fits(space, opening.kind, cell):
            raise HomeAssistantError("invalid_opening")
        if self._door_on_cell(*cell, opening.kind) or any(
            op.id != opening_id
            and (s := self.spaces.get(op.room_id)) is not None
            and self._wall_cell(s, op.side, op.offset) == cell
            for op in self.openings.values()
        ):
            raise HomeAssistantError("opening_occupied")
        if opening.kind == "door":
            moved = replace(opening, room_id=room_id, side=side, offset=offset)
            candidates = (
                moved if op.id == opening_id else op for op in self.openings.values()
            )
            if not self._doors_connected(self.doors, candidates):
                raise HomeAssistantError("door_disconnects")
        opening.room_id = room_id
        opening.side = side
        opening.offset = offset
        return opening

    def _validate_space_change(
        self,
        spaces: dict[str, Space],
        doors: list[Door],
        openings: dict[str, Opening] | None = None,
    ) -> None:
        """Check the graph after invalid openings would be pruned."""
        candidate = replace(
            self,
            spaces=spaces,
            doors=doors,
            openings=dict(self.openings if openings is None else openings),
        )
        candidate._prune_invalid_openings()
        if self._doors_connected(self.doors) and not candidate._doors_connected(doors):
            raise HomeAssistantError("door_disconnects")
        if self._yard_outside() and not candidate._yard_outside():
            raise HomeAssistantError("yard_enclosed")

    def _yard_outside(self) -> bool:
        """Whether some edge of the yard is still open to the outside (true without one)."""
        if (yard := self.yard) is None:
            return True
        return any(
            not self._is_shared_cell(*self._wall_cell(yard, side, offset))
            for side in SIDES
            for offset in range(yard.height if side in ("east", "west") else yard.width)
        )

    def _doors_connected(
        self, doors: Iterable[Door], openings: Iterable[Opening] | None = None
    ) -> bool:
        """Whether every room can be reached from the home through these doors."""
        return self._reached(ROOM_ID, doors=doors, openings=openings) >= set(
            self.spaces
        )

    def _reached(
        self,
        start: str,
        *,
        doors: Iterable[Door] | None = None,
        openings: Iterable[Opening] | None = None,
        without: str | None = None,
    ) -> set[str]:
        """The rooms walked to from one, as if the room ``without`` were gone."""
        neighbours: dict[str, set[str]] = {room_id: set() for room_id in self.spaces}
        for link in connections(self, doors=doors, openings=openings):
            # The front door is no way to a room as far as the plan is checked.
            if (
                link.via == "entry_door"
                or len(link.rooms) != 2
                or without in link.rooms
            ):
                continue
            first, second = link.rooms
            if first in neighbours and second in neighbours:
                neighbours[first].add(second)
                neighbours[second].add(first)
        reached = {start}
        pending = [start]
        outdoors = {key for key, space in self.spaces.items() if space.kind == YARD}
        while pending:
            here = pending.pop()
            # The yard is a place to reach, never a way through to somewhere else.
            if here in outdoors:
                continue
            for other in neighbours.get(here, ()):
                if other not in reached:
                    reached.add(other)
                    pending.append(other)
        return reached

    def remove_door(self, x: float, y: float, axis: str) -> None:
        """Remove a structural shared-wall door unless it would cut a room off."""
        index = self._door_index(x, y, axis)
        remaining = [door for i, door in enumerate(self.doors) if i != index]
        if not self._doors_connected(remaining):
            raise HomeAssistantError("door_disconnects")
        self.doors = remaining

    def move_door(
        self, x: float, y: float, axis: str, room_id: str, side: str, offset: int
    ) -> Door:
        """Move a structural shared-wall door to another shared wall cell."""
        match_idx = self._door_index(x, y, axis)
        if (space := self.spaces.get(room_id)) is None:
            raise HomeAssistantError("invalid_space")
        cell = self._wall_cell(space, side, offset)
        shared_rooms = self._shared_rooms_for_cell(*cell)
        if shared_rooms is None:
            raise HomeAssistantError("invalid_opening")
        target_door = self.doors[match_idx]
        cell_axis, cell_fixed, cell_along = cell
        door_occupied = any(
            other is not target_door
            and other.axis == cell_axis
            and abs((other.y if cell_axis == "horizontal" else other.x) - cell_fixed)
            < 0.05
            and cell_along - 0.01
            < (other.x if cell_axis == "horizontal" else other.y)
            < cell_along + 1.01
            for other in self.doors
        )
        if door_occupied or any(
            (s := self.spaces.get(op.room_id)) is not None
            and self._wall_cell(s, op.side, op.offset) == cell
            for op in self.openings.values()
        ):
            raise HomeAssistantError("opening_occupied")
        door_x = cell_along + 0.5 if cell_axis == "horizontal" else float(cell_fixed)
        door_y = float(cell_fixed) if cell_axis == "horizontal" else cell_along + 0.5
        moved = Door(
            shared_rooms, door_x, door_y, cell_axis, target_door.color
        ).moved_from(target_door)
        candidate = list(self.doors)
        candidate[match_idx] = moved
        if not self._doors_connected(candidate):
            raise HomeAssistantError("door_disconnects")
        self.doors = candidate
        return moved

    def add_furniture(
        self,
        room_id: str,
        kind: str,
        x: int,
        y: int,
        rotation: int = 0,
        *,
        placed_lamp: Furniture | None = None,
    ) -> Furniture:
        """Put an item in a room."""
        if room_id not in self.spaces:
            raise HomeAssistantError("invalid_space")
        if rotation not in VALID_ROTATIONS:
            raise HomeAssistantError("invalid_rotation")
        self._check_room_takes(room_id, kind)
        self._check_furniture_position(
            room_id, kind, x, y, rotation, placed_lamp=placed_lamp
        )
        item_id = uuid4().hex
        item = self.furniture[item_id] = Furniture(item_id, room_id, kind, x, y)
        if rotation:
            self.rotations[item_id] = rotation
        return item

    def move_furniture(
        self,
        item_id: str,
        x: int,
        y: int,
        expected: tuple[int, int],
        room_id: str | None = None,
        expected_room_id: str | None = None,
        *,
        placed_lamp: Furniture | None = None,
    ) -> None:
        """Move an item within or across rooms after checking its previous position."""
        item = self.get_furniture(item_id)
        if (item.x, item.y) != expected or (
            expected_room_id is not None and item.room_id != expected_room_id
        ):
            raise HomeAssistantError("furniture_moved")
        target_room = item.room_id if room_id is None else room_id
        if target_room not in self.spaces:
            raise HomeAssistantError("invalid_space")
        if target_room != item.room_id:
            self._check_room_takes(target_room, item.kind)
        if (target_room, x, y) != (item.room_id, item.x, item.y):
            self._check_furniture_position(
                target_room,
                item.kind,
                x,
                y,
                self.rotations.get(item_id, 0),
                item_id,
                placed_lamp=placed_lamp,
            )
        item.room_id = target_room
        item.x, item.y = x, y

    def _check_room_takes(self, room_id: str, kind: str) -> None:
        """A yard piece enters no room; undo and restore put one back as it was."""
        if self.spaces[room_id].kind != YARD and not indoors_allows(kind):
            raise HomeAssistantError("furniture_yard_only")

    def get_furniture(self, item_id: str) -> Furniture:
        """Resolve a stored furniture ID."""
        if (item := self.furniture.get(item_id)) is None:
            raise HomeAssistantError("invalid_furniture")
        return item

    @staticmethod
    def _furniture_footprint(
        space: Space, kind: str, rotation: int
    ) -> tuple[float, float]:
        if kind == "lamp":
            return 0.21, 0.21
        catalog_width, catalog_depth = PROP_SIZES.get(kind) or FURNITURE_SIZES[kind]
        width = catalog_width * min(space.width, 3) / 100
        depth = catalog_depth * min(space.height, 3) / 100
        return (depth, width) if rotation % 180 == 90 else (width, depth)

    @staticmethod
    def _placement_layer(kind: str) -> str:
        """Pieces only collide with pieces of their own layer."""
        if kind == BLANKET_KIND:
            return "blanket"
        return "rug" if kind in WALKABLE_FURNITURE else "floor"

    def _check_furniture_position(
        self,
        room_id: str,
        kind: str,
        x: int,
        y: int,
        rotation: int = 0,
        ignore_id: str | None = None,
        *,
        placed_lamp: Furniture | None = None,
    ) -> None:
        error = self._furniture_position_error(
            self.spaces[room_id], kind, x, y, rotation, ignore_id, placed_lamp
        )
        if error:
            raise HomeAssistantError(error)

    def _furniture_position_error(
        self,
        space: Space,
        kind: str,
        x: int,
        y: int,
        rotation: int,
        ignore_id: str | None,
        placed_lamp: Furniture | None,
    ) -> str | None:
        if space.kind == YARD and not yard_allows(kind):
            return "furniture_not_outdoor"
        width, depth = self._furniture_footprint(space, kind, rotation)
        center_x, center_y = x * space.width / 100, y * space.height / 100
        if (
            min(center_x, space.width - center_x) + 1e-9
            < width / 2 + FURNITURE_WALL_CLEARANCE
            or min(center_y, space.height - center_y) + 1e-9
            < depth / 2 + FURNITURE_WALL_CLEARANCE
        ):
            return "furniture_outside_room"
        for item in chain(
            self.furniture.values(), (placed_lamp,) if placed_lamp else ()
        ):
            if item.room_id != space.id or item.id == ignore_id:
                continue
            if self._placement_layer(item.kind) != self._placement_layer(kind):
                continue
            other_width, other_depth = self._furniture_footprint(
                space, item.kind, self.rotations.get(item.id, 0)
            )
            if (
                abs(center_x - item.x * space.width / 100) + 1e-9
                < (width + other_width) / 2
                and abs(center_y - item.y * space.height / 100) + 1e-9
                < (depth + other_depth) / 2
            ):
                return "furniture_overlaps"
        return None

    def add_light(self, room_id: str, x: int, y: int) -> CeilingLight:
        """Add a virtual ceiling light to a valid position in the room."""
        if room_id not in self.indoor_spaces():
            raise HomeAssistantError("invalid_space")
        light = CeilingLight(uuid4().hex, room_id, x, y)
        self.lights[light.id] = light
        return light
