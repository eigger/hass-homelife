"""Props that are only used at an event, laid out on the day (PROP-01).

The yut mat, the holiday and birthday tables, the presents and the kimjang mat come out
on a free piece of floor when their event is due, and are put away when it is over or can
no longer be held. They live in ``Apartment.props``, never among the saved furniture:
editing, undo and exported layouts do not see them. One that was placed by hand is used
instead, and then none of its kind comes out. Only the spot and the day are saved, so a
restart puts it back where it was. Positions are those of furniture, percent of a room.
"""

from math import hypot

from . import birthday, christmas, holidays, kimjang, yutnori
from .apartment import Furniture
from .event_sites import door_points
from .room_kinds import ROOM_KINDS

# The order decides who gets the floor first when several are due.
KINDS = (kimjang.MAT, holidays.MAT, birthday.MAT, christmas.GIFTS.MAT, yutnori.MAT)

# The events that bring a prop out, each with the name of it as ``MAT``.
EVENTS = (
    kimjang,
    *holidays.HOLIDAYS,
    *birthday.PARTIES,
    christmas.GIFTS,
    yutnori,
)
# Nobody has a party or a kimjang in the bathroom.
BARRED_ROOMS = frozenset(
    kind for kind, row in ROOM_KINDS.items() if not row.event_props
)
# Free floor kept around the prop, in plan units.
FURNITURE_GAP = 0.12
# More where something comes out of a piece or drives off it.
ROOMY_GAPS = {"kimchi_fridge": 0.35, "robot_vacuum": 0.45, "charging_station": 0.45}
DOOR_CLEARANCE = 0.55
WINDOW_CLEARANCE = 0.4
# From what lies on the floor for a while: a parcel, a note or a ball.
SCENE_CLEARANCE = 0.35
BODY_CLEARANCE = 0.2
STEP = 0.2
# Spots are tried from here outwards, in percent of the room. It is toward the back of the
# middle, so that a second prop of the day still fits in front of the first.
AIM = (50, 35)


def prop_id(kind):
    """The ID a prop of this kind has; stored furniture has hexadecimal ones."""
    return f"event_prop_{kind}"


def window_points(home, space):
    for op in home.openings.values():
        if op.room_id != space.id or op.kind != "window":
            continue
        along = op.offset + 0.5
        yield {
            "north": (along, 0),
            "south": (along, space.height),
            "east": (space.width, along),
            "west": (0, along),
        }[op.side]


def _distance(point, center, size):
    """From a point to a rectangle, zero inside it."""
    return hypot(
        *(
            max(abs(p - c) - s / 2, 0)
            for p, c, s in zip(point, center, size, strict=True)
        )
    )


def is_clear(home, lamp, space, kind, x, y, *, points=(), bodies=()):
    """Whether a prop of this kind may lie here.

    ``points`` are things lying on the floor and ``bodies`` residents and pets, in
    room units. They only matter when a spot is chosen: whoever comes later sees the
    prop and goes around it.
    """
    size = home._furniture_footprint(space, kind, 0)
    center = (x * space.width / 100, y * space.height / 100)
    if home._furniture_position_error(space, kind, x, y, 0, None, lamp):
        return False
    pieces = (*home.floor_items(), *((lamp,) if lamp else ()))
    for item in pieces:
        if item.room_id != space.id or item.id == prop_id(kind):
            continue
        other = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        gap = ROOMY_GAPS.get(item.kind, FURNITURE_GAP)
        if all(
            abs(c - at * side / 100) < (s + o) / 2 + gap
            for c, at, side, s, o in zip(
                center,
                (item.x, item.y),
                (space.width, space.height),
                size,
                other,
                strict=True,
            )
        ):
            return False
    for clearance, spots in (
        (DOOR_CLEARANCE, door_points(home, space)),
        (WINDOW_CLEARANCE, window_points(home, space)),
        (SCENE_CLEARANCE, points),
        (BODY_CLEARANCE, bodies),
    ):
        if any(_distance(spot, center, size) < clearance for spot in spots):
            return False
    return True


def _percents(length):
    """Positions along one side, from the middle outwards."""
    steps = int(length / 2 / STEP)
    for n in range(-steps, steps + 1):
        yield round(50 + n * STEP * 100 / length)


def find_spot(home, lamp, kind, rooms, *, points=None, bodies=None):
    """The first free spot as (room ID, x, y), or None; ``rooms`` are best first.

    ``points`` and ``bodies`` map a room ID to what is on its floor, in room units.
    """
    for room_id in rooms:
        space = home.spaces.get(room_id)
        if space is None or space.kind in BARRED_ROOMS:
            continue
        spots = sorted(
            ((x, y) for x in _percents(space.width) for y in _percents(space.height)),
            key=lambda spot: (
                hypot(
                    (spot[0] - AIM[0]) * space.width / 100,
                    (spot[1] - AIM[1]) * space.height / 100,
                ),
                spot,
            ),
        )
        for x, y in spots:
            if is_clear(
                home,
                lamp,
                space,
                kind,
                x,
                y,
                points=(points or {}).get(room_id, ()),
                bodies=(bodies or {}).get(room_id, ()),
            ):
                return room_id, x, y
    return None


def dump(home, days):
    """What is saved of the props that are out."""
    return {
        item.kind: {"room": item.room_id, "x": item.x, "y": item.y, "day": days[key]}
        for key, item in home.props.items()
        if key in days
    }


def restore(home, raw):
    """Put the saved props back and return their days; a bad entry is dropped alone."""
    days = {}
    for kind, row in raw.items() if isinstance(raw, dict) else ():
        if kind not in KINDS or not isinstance(row, dict):
            continue
        room, x, y, day = (row.get(k) for k in ("room", "x", "y", "day"))
        if (
            not isinstance(room, str)
            or room not in home.spaces
            or not all(type(n) is int and 0 <= n <= 100 for n in (x, y))
            or not isinstance(day, str)
            or len(day) > 10
        ):
            continue
        key = prop_id(kind)
        home.props[key] = Furniture(key, room, kind, x, y)
        days[key] = day
    return days
