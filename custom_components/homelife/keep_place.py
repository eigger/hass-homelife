"""Keep things where they stand when a room's walls move.

Positions are percentages of their room, so a wall that moves would drag everything
with it. These functions turn them into cells of the plan and back. They know nothing
of Home Assistant, so any edit that reshapes a room can use them.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from math import ceil, floor

# A piece this close to a wall that moves goes with the wall.
FOLLOW_GAP = 0.25
_EPSILON = 1e-9


@dataclass(frozen=True)
class Rect:
    """A room rectangle in plan cells."""

    x: int
    y: int
    width: int
    height: int


@dataclass(frozen=True)
class Piece:
    """Something placed in a room by percentages."""

    id: str
    x: int
    y: int
    kind: str = ""
    rotation: int = 0
    # Pieces collide only within a layer; a piece without one never collides.
    layer: str | None = None
    # The percentages the editor can reach.
    low: int = 0
    high: int = 100
    # Lights are pulled back into range; anything else is refused where it cannot stand.
    pull: bool = False


# The width and depth a piece takes, in cells, in a room of this size.
Footprint = Callable[[Rect, Piece], tuple[float, float]]


@dataclass(frozen=True)
class Placement:
    """New percentages by piece ID, and the pieces that no longer fit."""

    positions: dict[str, tuple[int, int]]
    blocked: tuple[str, ...]


def moved_walls(old: Rect, new: Rect) -> frozenset[str]:
    """Name the walls that stand somewhere else now."""
    walls = {
        "west": old.x != new.x,
        "east": old.x + old.width != new.x + new.width,
        "north": old.y != new.y,
        "south": old.y + old.height != new.y + new.height,
    }
    return frozenset(side for side, moved in walls.items() if moved)


def _target(
    old_start: int,
    old_length: int,
    new_start: int,
    new_length: int,
    percent: int,
    half_old: float,
    half_new: float,
    walls: tuple[bool, bool],
) -> float:
    """One axis: the exact percentage that keeps the place, or the gap to a wall."""
    center = old_start + percent * old_length / 100
    low_gap = center - half_old - old_start
    high_gap = old_start + old_length - center - half_old
    low_moved, high_moved = walls
    if low_moved and low_gap <= FOLLOW_GAP + _EPSILON:
        center = new_start + low_gap + half_new
    elif high_moved and high_gap <= FOLLOW_GAP + _EPSILON:
        center = new_start + new_length - high_gap - half_new
    return (center - new_start) * 100 / new_length


def _limits(low: int, high: int, length: int, half: float) -> tuple[int, int]:
    """The percentages that keep a footprint inside its room, clearance included."""
    inset = half * 100 / length
    return max(low, ceil(inset - _EPSILON)), min(high, floor(100 - inset + _EPSILON))


def keep_place(
    old: Rect,
    new: Rect,
    pieces: Iterable[Piece],
    footprint: Footprint,
    *,
    moved: frozenset[str] | None = None,
    clearance: float = 0.0,
    origins: dict[str, Rect] | None = None,
) -> Placement:
    """Where each piece goes so that it stays on the same spot of the plan.

    Only trouble the edit would add blocks it: a piece that already overlapped or
    stood too close to a wall may stay so, as long as it gets no worse.
    """
    pieces = tuple(pieces)
    if moved is None:
        moved = moved_walls(old, new)
    exact: dict[str, tuple[float, float]] = {}
    positions: dict[str, tuple[int, int]] = {}
    # In a merge each piece starts in one of two separate rectangles.
    source = (
        origins if origins is not None else dict.fromkeys((p.id for p in pieces), old)
    )
    size_old = {piece.id: footprint(source[piece.id], piece) for piece in pieces}
    size_new = {piece.id: footprint(new, piece) for piece in pieces}

    def intrusion(room: Rect, piece: Piece, size, x: float, y: float) -> float:
        """How far past its allowed distance from the walls a piece reaches."""
        if piece.layer is None:
            return 0.0
        worst = 0.0
        for percent, length, extent in (
            (x, room.width, size[0]),
            (y, room.height, size[1]),
        ):
            center = percent * length / 100
            worst = max(worst, extent / 2 + clearance - min(center, length - center))
        return worst

    def overlap(room: Rect, sizes, first: Piece, at, second: Piece, to) -> bool:
        if first.layer is None or first.layer != second.layer:
            return False
        return all(
            abs(at[axis] - to[axis]) * length / 100 + _EPSILON
            < (sizes[first.id][axis] + sizes[second.id][axis]) / 2
            for axis, length in enumerate((room.width, room.height))
        )

    overlapped = {
        frozenset((first.id, second.id))
        for index, first in enumerate(pieces)
        for second in pieces[index + 1 :]
        if source[first.id] == source[second.id]
        and overlap(
            source[first.id],
            size_old,
            first,
            (first.x, first.y),
            second,
            (second.x, second.y),
        )
    }
    # How far each piece already reached past the walls.
    allowed = {
        piece.id: intrusion(
            source[piece.id], piece, size_old[piece.id], piece.x, piece.y
        )
        for piece in pieces
    }

    def outside(piece: Piece, x: int, y: int) -> bool:
        if not (piece.low <= x <= piece.high and piece.low <= y <= piece.high):
            return True
        return (
            intrusion(new, piece, size_new[piece.id], x, y)
            > max(allowed[piece.id], 0.0) + _EPSILON
        )

    def clashes(piece: Piece, spot: tuple[int, int]) -> list[str]:
        return [
            other.id
            for other in pieces
            if other.id != piece.id
            and frozenset((piece.id, other.id)) not in overlapped
            and overlap(new, size_new, piece, spot, other, positions[other.id])
        ]

    for piece in pieces:
        origin = source[piece.id]
        axes = []
        for axis, (percent, old_start, old_length, new_start, new_length) in enumerate(
            (
                (piece.x, origin.x, origin.width, new.x, new.width),
                (piece.y, origin.y, origin.height, new.y, new.height),
            )
        ):
            walls = ("west", "east") if axis == 0 else ("north", "south")
            value = _target(
                old_start,
                old_length,
                new_start,
                new_length,
                percent,
                size_old[piece.id][axis] / 2,
                size_new[piece.id][axis] / 2,
                (walls[0] in moved, walls[1] in moved),
            )
            if piece.pull:
                extent = size_new[piece.id][axis]
                low, high = _limits(
                    piece.low,
                    piece.high,
                    new_length,
                    extent / 2 + clearance if piece.layer else 0.0,
                )
                value = min(max(value, low), high) if low <= high else 50.0
            axes.append(value)
        exact[piece.id] = (axes[0], axes[1])
        positions[piece.id] = (round(axes[0]), round(axes[1]))

    def near(piece: Piece) -> list[tuple[int, int]]:
        """Whole percentages within one of the exact spot, nearest first."""
        x, y = exact[piece.id]
        spots = [
            (column, row)
            for column in range(ceil(x - 1 - _EPSILON), floor(x + 1 + _EPSILON) + 1)
            for row in range(ceil(y - 1 - _EPSILON), floor(y + 1 + _EPSILON) + 1)
        ]
        return sorted(
            spots,
            key=lambda spot: (
                ((spot[0] - x) * new.width) ** 2 + ((spot[1] - y) * new.height) ** 2
            ),
        )

    # Walls first: a piece pushed off a wall may then make its neighbour move too.
    for piece in pieces:
        if outside(piece, *positions[piece.id]):
            inside = [spot for spot in near(piece) if not outside(piece, *spot)]
            if inside:
                positions[piece.id] = next(
                    (spot for spot in inside if not clashes(piece, spot)), inside[0]
                )

    changed = True
    while changed:
        changed = False
        for piece in pieces:
            spot = positions[piece.id]
            if not outside(piece, *spot) and not clashes(piece, spot):
                continue
            for candidate in near(piece):
                if not outside(piece, *candidate) and not clashes(piece, candidate):
                    positions[piece.id] = candidate
                    changed = True
                    break

    blocked = tuple(
        piece.id
        for piece in pieces
        if outside(piece, *positions[piece.id]) or clashes(piece, positions[piece.id])
    )
    return Placement(positions, blocked)


def shift_offset(old: Rect, new: Rect, side: str, offset: int) -> int:
    """A wall cell's offset that keeps its place along a wall that changed length."""
    if side in ("north", "south"):
        return offset + old.x - new.x
    return offset + old.y - new.y


def rect_of(room) -> Rect:
    """The rectangle of anything with a position and a size."""
    return Rect(room.x, room.y, room.width, room.height)


def relocate(
    before: dict[str, Rect], after: dict[str, Rect], room_id: str, x: int, y: int
) -> tuple[str, int, int] | None:
    """The room and percentages that keep a spot when rooms change shape.

    It stays in its room while that still holds the spot, and else goes to the room
    that does. None when no room is there any more.
    """
    if (old := before.get(room_id)) is None:
        return None
    across = old.x + x * old.width / 100
    down = old.y + y * old.height / 100
    for key in (room_id, *after):
        room = after.get(key)
        if (
            room
            and room.x <= across <= room.x + room.width
            and room.y <= down <= room.y + room.height
        ):
            return (
                key,
                round((across - room.x) * 100 / room.width),
                round((down - room.y) * 100 / room.height),
            )
    return None
