"""Persistent rooms, shared-wall doors and room-local ceiling lights."""

from dataclasses import asdict, dataclass, field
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
class Apartment:
    """The connected floor plan, independent of the bedroom's simulation."""

    spaces: dict[str, Space]
    doors: list[Door]
    lights: dict[str, CeilingLight] = field(default_factory=dict)
    theme: str = DEFAULT_THEME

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
        )

    def dump(self) -> dict:
        """Get a stable representation for storage and the panel."""
        return {
            "theme": self.theme,
            "spaces": [asdict(space) for space in self.spaces.values()],
            "doors": [asdict(door) for door in self.doors],
            "lights": [asdict(light) for light in self.lights.values()],
        }

    def add_space(self, anchor_id: str, kind: str, side: str) -> str:
        """Attach a room to an outside wall and cut a single shared doorway."""
        try:
            anchor = self.spaces[anchor_id]
            width, height = ROOM_SIZES[kind]
        except KeyError as exc:
            raise HomeAssistantError("invalid_space") from exc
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
        space = Space(uuid4().hex, kind, x, y, width, height)
        if any(space.overlaps(existing) for existing in self.spaces.values()):
            raise HomeAssistantError("room_overlap")

        if side in ("east", "west"):
            door_x = max(anchor.x, space.x)
            door_y = anchor.y + min(anchor.height, height) / 2
            axis = "vertical"
        else:
            door_x = anchor.x + min(anchor.width, width) / 2
            door_y = max(anchor.y, space.y)
            axis = "horizontal"
        self.spaces[space.id] = space
        self.doors.append(Door((anchor_id, space.id), door_x, door_y, axis))
        return space.id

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

    def add_light(self, room_id: str, x: int, y: int) -> CeilingLight:
        """Add a virtual ceiling light to a valid position in the room."""
        if room_id not in self.spaces:
            raise HomeAssistantError("invalid_space")
        light = CeilingLight(uuid4().hex, room_id, x, y)
        self.lights[light.id] = light
        return light
