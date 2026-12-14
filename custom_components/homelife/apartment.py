"""Persistent rooms, shared-wall doors and room-local ceiling lights."""

from dataclasses import asdict, dataclass, field, replace
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError

from .simulation import ROOM_ID

ROOM_SIZES = {
    "bedroom": (3, 3),
    "hallway": (1, 3),
    "kitchen": (2, 3),
    "living": (3, 3),
    "bathroom": (2, 2),
}
SIDES = ("north", "east", "south", "west")
DEFAULT_THEME = "korean-apartment"
READING_CHAIR_ID = "chair"
READING_CHAIR_SPOTS = {"rug": (42, 51), "window": (52, 34), "corner": (64, 76)}
FURNITURE_SIZES = {
    "chair": (22, 22),
    "bed": (28, 42),
    "table": (31, 26),
    "sofa": (42, 24),
    "bookcase": (30, 15),
    "plant": (16, 16),
    "dresser": (25, 19),
    "rug": (40, 33),
    "side_table": (16, 16),
}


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


@dataclass
class Apartment:
    """The connected floor plan, independent of the bedroom's simulation."""

    spaces: dict[str, Space]
    doors: list[Door]
    lights: dict[str, CeilingLight] = field(default_factory=dict)
    theme: str = DEFAULT_THEME
    furniture: dict[str, Furniture] = field(default_factory=dict)

    @classmethod
    def starter(cls) -> Apartment:
        """Create the original bedroom, center hall and kitchen."""
        return cls(
            spaces={
                ROOM_ID: Space(ROOM_ID, "bedroom", 0, 0, 3, 3),
                "hall": Space("hall", "hallway", 3, 0, 1, 3),
                "kitchen": Space("kitchen", "kitchen", 4, 0, 2, 3),
            },
            doors=[
                Door((ROOM_ID, "hall"), 3, 2.62, "vertical"),
                Door(("hall", "kitchen"), 4, 1.62, "vertical"),
            ],
            furniture={
                READING_CHAIR_ID: Furniture(
                    READING_CHAIR_ID, ROOM_ID, "chair", *READING_CHAIR_SPOTS["rug"]
                )
            },
        )

    @classmethod
    def restore(cls, data: dict) -> Apartment:
        """Restore the geometry and fixture bindings."""
        return cls(
            {item["id"]: Space(**item) for item in data["spaces"]},
            [
                Door(tuple(item["rooms"]), item["x"], item["y"], item["axis"])
                for item in data["doors"]
            ],
            {item["id"]: CeilingLight(**item) for item in data["lights"]},
            data.get("theme", DEFAULT_THEME),
            {item["id"]: Furniture(**item) for item in data.get("furniture", [])},
        )

    def dump(self) -> dict:
        """Get a stable representation for storage and the panel."""
        return {
            "theme": self.theme,
            "spaces": [asdict(space) for space in self.spaces.values()],
            "doors": [asdict(door) for door in self.doors],
            "lights": [asdict(light) for light in self.lights.values()],
            "furniture": [asdict(item) for item in self.furniture.values()],
        }

    def add_space(self, anchor_id: str, kind: str, side: str) -> str:
        """Attach a room to an outside wall and cut a single shared doorway."""
        try:
            anchor = self.spaces[anchor_id]
            width, height = ROOM_SIZES[kind]
        except KeyError as exc:
            raise HomeAssistantError("invalid_space") from exc
        space = Space(uuid4().hex, kind, 0, 0, width, height)
        space, door = self._placement(space, anchor, side, 0)
        self.spaces[space.id] = space
        self.doors.append(door)
        return space.id

    def move_space(
        self,
        room_id: str,
        anchor_id: str,
        side: str,
        offset: int,
        expected: tuple[int, int],
        destination: tuple[int, int],
    ) -> None:
        """Reattach an end room without changing its identity or its fixtures."""
        space = self.spaces.get(room_id)
        anchor = self.spaces.get(anchor_id)
        if space is None or anchor is None or room_id in (ROOM_ID, anchor_id):
            raise HomeAssistantError("invalid_space")
        if (space.x, space.y) != expected:
            raise HomeAssistantError("room_moved")
        connections = [door for door in self.doors if room_id in door.rooms]
        if len(connections) != 1:
            raise HomeAssistantError("room_connects_spaces")
        placed, door = self._placement(space, anchor, side, offset)
        if (placed.x, placed.y) != destination:
            raise HomeAssistantError("room_moved")
        self.spaces[room_id] = placed
        self.doors[self.doors.index(connections[0])] = door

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

    def remove_space(self, room_id: str) -> None:
        """Remove a room at the end of a branch and its fixtures."""
        if room_id not in self.spaces or room_id == ROOM_ID:
            raise HomeAssistantError("invalid_space")
        connections = [door for door in self.doors if room_id in door.rooms]
        if len(connections) > 1:
            raise HomeAssistantError("room_connects_spaces")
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

    def add_furniture(self, room_id: str, kind: str, x: int, y: int) -> Furniture:
        """Put an item in a room and designate its first bedroom chair for reading."""
        if room_id not in self.spaces:
            raise HomeAssistantError("invalid_space")
        self._check_furniture_position(kind, x, y)
        item_id = (
            READING_CHAIR_ID
            if kind == "chair"
            and room_id == ROOM_ID
            and READING_CHAIR_ID not in self.furniture
            else uuid4().hex
        )
        item = self.furniture[item_id] = Furniture(item_id, room_id, kind, x, y)
        return item

    def move_furniture(
        self, item_id: str, x: int, y: int, expected: tuple[int, int]
    ) -> None:
        """Move an item after checking that its previous position still matches."""
        item = self.get_furniture(item_id)
        if (item.x, item.y) != expected:
            raise HomeAssistantError("furniture_moved")
        self._check_furniture_position(item.kind, x, y)
        item.x, item.y = x, y

    def get_furniture(self, item_id: str) -> Furniture:
        """Resolve a stored furniture ID."""
        if (item := self.furniture.get(item_id)) is None:
            raise HomeAssistantError("invalid_furniture")
        return item

    @staticmethod
    def _check_furniture_position(kind: str, x: int, y: int) -> None:
        width, height = FURNITURE_SIZES[kind]
        if not (width <= 2 * x <= 200 - width and height <= 2 * y <= 200 - height):
            raise HomeAssistantError("furniture_outside_room")

    def add_light(self, room_id: str, x: int, y: int) -> CeilingLight:
        """Add a virtual ceiling light to a valid position in the room."""
        if room_id not in self.spaces:
            raise HomeAssistantError("invalid_space")
        light = CeilingLight(uuid4().hex, room_id, x, y)
        self.lights[light.id] = light
        return light
