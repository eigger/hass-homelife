"""A pet that naps or rests on the bare floor lies down where the sun falls (SUN-01).

Only where the pet is shown changes: its plan, needs, memory and history never know.
The patch of light is the one the screen draws (``scene/entry-lighting.js``), so the
two agree. Where a pet lies is kept for one run of nap or rest, in memory only.

``window_patches`` is for indoor windows; a space without walls or a ceiling needs its
own.
"""

from itertools import product
from math import atan2, ceil, cos, dist, isfinite, radians, sin
from typing import Any

from homeassistant.core import callback

from .const import PET_KINDS
from .event_sites import _crosses, door_points
from .requests_rules import GOOD_WEATHER
from .room_perception import SUN_ENTITY_ID, normalize_weather, parse_number

NAPPING = ("nap", "rest")
ROOMS = ("bedroom", "living")
HEADINGS = {"north": 0, "east": 90, "south": 180, "west": 270}
MIN_ALTITUDE = 8.0
AZIMUTH_STEP = 15
ALTITUDE_STEP = 10
GLASS_HEIGHT = 0.925  # middle of a bedroom or living room window (room.js)
BODY = 0.36  # the "bask" footprint of resident-floor-spot.js
WALL_CLEAR = 0.07 + BODY + 0.01
DOOR_CLEAR = 0.22 + BODY + 0.02
WALKER = 0.25  # the widest walking pet
REACH = 0.15  # how far past the light's edge a body still lies in it
GRID = 0.1
STEP = 0.25  # the grid of the screen's routes
INSET = 0.33
MOVES = 3
MOVE_GAP = 600.0
_INWARD = {"north": (0, 1), "south": (0, -1), "east": (-1, 0), "west": (1, 0)}
_BUSY = (
    "social_peer_id",
    "shared_step",
    "shared_id",
    "event_id",
    "ball_step",
    "pet_partner_id",
    "pet_care_step",
    "pet_bed_step",
    "cat_tree_step",
    "cat_prop_step",
    "household_step",
    "exercise_step",
    "coping",
)


def sun_direction(altitude: float, azimuth: float, heading: str) -> tuple:
    """The unit vector to the sun as the screen lights the home: x, up, y of the plan."""
    elevation = radians(39 + min(90.0, max(0.0, altitude)) / 90 * 32)
    turned = radians(azimuth - HEADINGS.get(heading, 180))
    return (
        cos(elevation) * sin(turned),
        sin(elevation),
        -cos(elevation) * cos(turned),
    )


def window_patches(space, windows, light) -> list[tuple]:
    """Where each window throws light: (x, y, radius, window side), brightest first."""
    found = []
    for window in windows:
        nx, ny = _INWARD[window.side]
        incidence = -(nx * light[0] + ny * light[2]) / light[1]
        if incidence <= 0.18:
            continue
        along = window.offset + 0.5
        wx, wy = {
            "north": (along, 0),
            "south": (along, space.height),
            "east": (space.width, along),
            "west": (0, along),
        }[window.side]
        dx, dy = -light[0] / light[1], -light[2] / light[1]
        inset = 0.105 / incidence
        x, y = wx + GLASS_HEIGHT * dx, wy + GLASS_HEIGHT * dy
        clearance = min(x, space.width - x, y, space.height - y)
        radius = min(0.55, clearance - 0.09)
        if radius < 0.13 or GLASS_HEIGHT - inset < 0.15:
            continue
        start = wy + dy * inset if nx else wx + dx * inset
        span = space.height if nx else space.width
        if min(0.62, radius * 2, (min(start, span - start) - 0.09) * 2) < 0.2:
            continue
        found.append((incidence, window.id, (x, y, radius, window.side)))
    return [patch for _, _, patch in sorted(found, key=lambda f: (-f[0], f[1]))]


def _blocks(home, space, lamp) -> list[tuple]:
    """Standing furniture as (x, y, half width, half depth) in room units."""
    blocks = []
    for item in (*home.furniture.values(), lamp):
        if (
            not item
            or item.room_id != space.id
            or home._placement_layer(item.kind) != "floor"
        ):
            continue
        width, depth = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        blocks.append(
            (
                item.x * space.width / 100,
                item.y * space.height / 100,
                width / 2,
                depth / 2,
            )
        )
    return blocks


def _blocked(point, radius, blocks) -> bool:
    return any(
        abs(point[0] - x) < half_width + radius
        and abs(point[1] - y) < half_depth + radius
        for x, y, half_width, half_depth in blocks
    )


def _nodes(low: float, high: float) -> list[float]:
    count = max(1, ceil((high - low) / STEP))
    return [low + (high - low) * i / count for i in range(count + 1)]


def _near(point, cell, blocks) -> bool:
    """Whether a walk can step straight from a node of the floor to the point."""
    return dist(point, cell) <= 2 * STEP and not any(
        _crosses(cell, point, block) for block in blocks
    )


def _walkable(space, blocks, doors, body=None) -> list[set]:
    """The floor a pet can walk from each door, around a lying body.

    The same grid and clearances as the screen's routes (resident-routing.js).
    """
    xs = _nodes(INSET, space.width - INSET)
    ys = _nodes(INSET, space.height - INSET)
    open_cells = {
        (i, j): (x, y)
        for i, x in enumerate(xs)
        for j, y in enumerate(ys)
        if not any(abs(x - bx) < w and abs(y - by) < h for bx, by, w, h in blocks)
        and not (body and dist((x, y), body) < BODY + WALKER)
    }
    reached: list[set] = []
    for door in doors:
        inside = (
            min(space.width - 0.33, max(0.33, door[0])),
            min(space.height - 0.33, max(0.33, door[1])),
        )
        near = [c for c, at in open_cells.items() if _near(inside, at, blocks)]
        seen, queue = set(near), list(near)
        while queue:
            column, row = queue.pop()
            for step in (
                (column + 1, row),
                (column - 1, row),
                (column, row + 1),
                (column, row - 1),
            ):
                if (
                    step in open_cells
                    and step not in seen
                    and not any(
                        _crosses(open_cells[column, row], open_cells[step], block)
                        for block in blocks
                    )
                ):
                    seen.add(step)
                    queue.append(step)
        reached.append({open_cells[c] for c in seen})
    return reached


class SunbatheMixin:
    """Move where a napping or resting pet is shown into the sun."""

    def _reset_sun_naps(self) -> None:
        self._sun_naps: dict[str, dict[str, Any]] = {}

    def _sun_light(self, now: float) -> tuple | None:
        """The direction of the sun when it shines, else None. Nothing is kept."""
        state = self.hass.states.get(SUN_ENTITY_ID)
        if state is None or state.state != "above_horizon":
            return None
        altitude = parse_number(state.attributes.get("elevation"))
        azimuth = parse_number(state.attributes.get("azimuth"))
        if altitude is None or azimuth is None:
            return None
        if not (isfinite(altitude) and isfinite(azimuth)):
            return None
        if not MIN_ALTITUDE <= altitude <= 90:
            return None
        if (weather := self._weather_state()) is not None:
            reading = normalize_weather(weather, now)
            if not reading.valid or reading.value not in GOOD_WEATHER:
                return None
        # Read in coarse steps: the spot holds still and is the same after a restart.
        return sun_direction(
            (altitude // ALTITUDE_STEP + 0.5) * ALTITUDE_STEP,
            (azimuth % 360 // AZIMUTH_STEP + 0.5) * AZIMUTH_STEP,
            self.request_settings.get("sky_heading") or "south",
        )

    def _sun_patches(self, space, light, now: float) -> list[tuple]:
        if not light or space.kind not in ROOMS:
            return []
        outside = [
            window
            for window in self._watch_windows(space.id, now)
            if not self._shared_wall(space, window)
        ]
        return window_patches(space, outside, light)

    def _shared_wall(self, space, window) -> bool:
        """A window between two rooms lets no sun in (the screen draws none either)."""
        along = window.offset + 0.5
        x, y = {
            "north": (space.x + along, space.y - 0.5),
            "south": (space.x + along, space.y + space.height + 0.5),
            "east": (space.x + space.width + 0.5, space.y + along),
            "west": (space.x - 0.5, space.y + along),
        }[window.side]
        return any(
            other.x < x < other.x + other.width and other.y < y < other.y + other.height
            for other in self.apartment.spaces.values()
        )

    def _sun_spot(self, plan, plans, space, patch) -> tuple | None:
        """The clear point for the whole body nearest to the middle of the light."""
        px, py, radius, _side = patch
        reach = radius + REACH
        steps = range(-int(reach / GRID), int(reach / GRID) + 1)
        points = sorted(
            (
                (round(px + i * GRID, 3), round(py + j * GRID, 3))
                for i, j in product(steps, steps)
            ),
            key=lambda p: (round(dist(p, (px, py)), 3), p),
        )
        fits = self._fits(plan, plans, space)
        return next((p for p in points if dist(p, (px, py)) <= reach and fits(p)), None)

    def _fits(self, plan, plans, space):
        """Whether the whole body may lie at a point of the room and be walked to."""
        blocks = _blocks(self.apartment, space, self._placed_lamp())
        doors = door_points(self.apartment, space)
        around = [
            (x, y, width + WALKER + 0.025, depth + WALKER + 0.025)
            for x, y, width, depth in blocks
        ]
        before = None

        def fits(point) -> bool:
            nonlocal before
            if not self._lies_clear(plan, plans, space, point, blocks, doors):
                return False
            if not doors:
                return True
            if before is None:
                before = _walkable(space, around, doors)
            return self._leaves_the_way(space, point, before, around, doors)

        return fits

    @staticmethod
    def _leaves_the_way(space, point, before, around, doors) -> bool:
        """Walked to from the doors, and no two of them are cut off from each other."""
        if not all(
            any(_near(point, cell, around) for cell in cells)
            for cells in before
            if cells
        ):
            return False
        after = _walkable(space, around, doors, point)
        return all(
            bool(after[a] & after[b]) or not before[a] & before[b]
            for a in range(len(before))
            for b in range(a + 1, len(before))
        )

    def _lies_clear(self, plan, plans, space, point, blocks, doors) -> bool:
        x, y = point
        if not (
            WALL_CLEAR <= x <= space.width - WALL_CLEAR
            and WALL_CLEAR <= y <= space.height - WALL_CLEAR
        ):
            return False
        if _blocked(point, BODY + 0.01, blocks) or any(
            dist(point, door) < DOOR_CLEAR for door in doors
        ):
            return False
        for other in plans:
            if other["id"] == plan["id"] or other["current_room_id"] != space.id:
                continue
            # Someone lying on the floor without a bed reaches much further.
            lying = (
                other["kind"] not in PET_KINDS
                and other["activity"] in ("sleep", "nap", "tired_rest")
                and not other.get("furniture_id")
            )
            size = 0.7 if lying else 0.25
            there = (
                other["x"] * space.width / 100,
                other["y"] * space.height / 100,
            )
            if dist(point, there) < BODY + size + 0.1:
                return False
        return True

    def _may_sunbathe(self, plan, now: float) -> bool:
        return bool(
            plan["kind"] in PET_KINDS
            and plan["activity"] in NAPPING
            and not plan.get("furniture_id")
            and plan.get("seat_index") is None
            and not plan.get("opening_id")
            and plan.get("comfort") != "hot"
            and not any(plan.get(key) for key in _BUSY)
            and not plan["player"]["reaction"]
            and not (
                self._throw
                and now < self._throw["ends"]
                and self._throw["pet"] == plan["id"]
            )
        )

    @callback
    def _show_sun_naps(self, plans: list[dict[str, Any]], now: float) -> None:
        """Lay the pets that nap or rest into the sun, in the views about to be shown."""
        kept: dict[str, dict[str, Any]] = {}
        napping = sorted(
            (i for i, plan in enumerate(plans) if self._may_sunbathe(plan, now)),
            key=lambda i: plans[i]["id"],
        )
        if napping:
            light = self._sun_light(now)
            busy_rooms = {scene.room for scene in self.events.active}
        for index in napping:
            plan = plans[index]
            space = self.apartment.spaces.get(plan["current_room_id"])
            if not space:
                continue
            nap = self._sun_naps.get(plan["id"])
            if nap and nap["room"] != space.id:
                nap = None
            patches = self._sun_patches(space, light, now)
            lit = (
                nap
                and nap["at"]
                and next(
                    (p for p in patches if dist(nap["at"], p[:2]) <= p[2] + REACH), None
                )
            )
            if nap and nap["at"] and not self._fits(plan, plans, space)(nap["at"]):
                # Something or someone is there now.
                nap, lit = {**nap, "at": None}, None
            if (
                not lit
                and space.id not in busy_rooms
                and (
                    not nap
                    or nap["moves"] < MOVES
                    and (not nap["at"] or now - nap["moved_at"] >= MOVE_GAP)
                )
            ):
                for patch in patches:
                    if point := self._sun_spot(plan, plans, space, patch):
                        lit = patch
                        nap = {
                            "room": space.id,
                            "at": point,
                            "yaw": round(atan2(*_INWARD[patch[3]]), 4),
                            "moves": nap["moves"] + 1 if nap else 0,
                            "moved_at": now,
                        }
                        break
            if not nap:
                continue
            # Also without a spot, so that the moves of this run stay counted.
            kept[plan["id"]] = nap
            if not nap["at"]:
                continue
            spot: dict[str, Any] = {"yaw": nap["yaw"], "lit": bool(lit)}
            if lit:
                spot["light"] = [round(value, 3) for value in lit[:3]]
            shown = {
                **plan,
                "x": nap["at"][0] * 100 / space.width,
                "y": nap["at"][1] * 100 / space.height,
                "sun_spot": spot,
            }
            if lit and plan["activity"] == "rest":
                shown["activity"] = "pet_bask"
            plans[index] = shown
        self._sun_naps = kept
