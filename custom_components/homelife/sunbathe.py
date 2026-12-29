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
from .room_kinds import ROOM_KINDS
from .room_perception import SUN_ENTITY_ID, normalize_weather, parse_number

NAPPING = ("nap", "rest")
ROOMS = tuple(kind for kind, row in ROOM_KINDS.items() if row.sunbathe)
HEADINGS = {"north": 0, "east": 90, "south": 180, "west": 270}
MIN_ALTITUDE = 8.0
AZIMUTH_STEP = 15
ALTITUDE_STEP = 10
GLASS_HEIGHT = 0.925  # middle of a bedroom or living room window (room.js)
BODY = 0.36  # the "bask" footprint of resident-floor-spot.js
WALL_CLEAR = 0.07 + BODY + 0.01
DOOR_CLEAR = 0.22 + BODY + 0.02
WALKER = 0.25  # the widest walking pet
# One already asleep only gives way to a body that is really on it.
HOLD_GAP = BODY + 0.09
LYING_GAP = BODY + 0.35  # to someone lying on the floor without a bed
# Two pets lying: the screen's two bodies and RESIDENT_GAP between them.
PAIR_GAP = 2 * BODY + 0.06 + 0.01
REACH = 0.15  # how far past the light's edge a body still lies in it
GRID = 0.1
STEP = 0.25  # the grid of the screen's routes
INSET = 0.33
MOVES = 3
MOVE_GAP = 600.0
_SEATS = ("chair", "armchair", "sofa", "dining_table", "tea_table")
_SITTING = (
    "sit",
    "read",
    "tv",
    "watch_game",
    "pet_watch_tv",
    "snack",
    "drink",
    "coffee",
    "hot_rest",
    "tired_rest",
)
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
    for item in (*home.floor_items(), lamp):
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


def _on_the_furniture(view) -> bool:
    """Whether the screen draws this one on a seat or bed (characters.js)."""
    kind, activity = view.get("furniture_kind"), view["activity"]
    return bool(view.get("furniture_id")) and (
        kind in _SEATS
        and activity in _SITTING
        or kind in ("bed", "sofa")
        and activity in ("sleep", "nap")
    )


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
            for other in self.apartment.indoor_spaces().values()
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

    def _fits(self, plan, plans, space, *, held: bool = False):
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
            if not self._lies_clear(plan, plans, space, point, blocks, doors, held):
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

    def _lies_clear(self, plan, plans, space, point, blocks, doors, held) -> bool:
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
            # One on a seat is drawn on the furniture, which is kept clear of anyway.
            if _on_the_furniture(other):
                continue
            # Someone lying on the floor without a bed reaches much further.
            lying = (
                other["kind"] not in PET_KINDS
                and other["activity"] in ("sleep", "nap", "tired_rest")
                and not other.get("furniture_id")
            )
            there = (
                other["x"] * space.width / 100,
                other["y"] * space.height / 100,
            )
            if held:
                apart = LYING_GAP if lying else HOLD_GAP
            elif other.get("sun_spot") or (
                other["kind"] in PET_KINDS
                and other["activity"] in ("pet_bask", "warm_floor")
                and not other.get("furniture_id")
            ):
                apart = PAIR_GAP
            else:
                apart = BODY + (0.7 if lying else 0.25) + 0.1
            if dist(point, there) < apart:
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
        """Lay the pets that nap or rest into the sun, in the views about to be shown.

        Those already lying keep their places first, so that nobody who starts a nap
        is given a sleeper's spot; only then are new spots chosen.
        """
        taken = self._taken_for_look(now)
        napping = sorted(
            (
                i
                for i, plan in enumerate(plans)
                if plan["id"] not in taken and self._may_sunbathe(plan, now)
            ),
            key=lambda i: plans[i]["id"],
        )
        naps: dict[int, dict[str, Any]] = {}
        for index in napping:
            plan = plans[index]
            nap = self._sun_naps.get(plan["id"])
            if (
                nap
                and nap["room"] == plan["current_room_id"]
                and nap["room"] in self.apartment.spaces
            ):
                naps[index] = nap
        # Where everybody is shown: the sleepers at their places, the others as planned.
        seen = list(plans)
        holding = [index for index, nap in naps.items() if nap["at"]]
        for index in holding:
            seen[index] = self._sleeper(plans[index], naps[index]["at"])
        moving = set(napping) - set(holding)
        for index in holding:
            space = self.apartment.spaces[naps[index]["room"]]
            # Those still to be given a place are not in anybody's way yet.
            others = [plan for i, plan in enumerate(seen) if i not in moving]
            fits = self._fits(plans[index], others, space, held=True)
            if not fits(naps[index]["at"]):
                naps[index] = {**naps[index], "at": None}
                seen[index] = plans[index]
        if napping:
            light = self._sun_light(now)
            busy_rooms = {scene.room for scene in self.events.active}
        lights: dict[int, tuple] = {}
        for index in napping:
            plan = plans[index]
            space = self.apartment.spaces.get(plan["current_room_id"])
            if not space:
                continue
            nap = naps.get(index)
            patches = self._sun_patches(space, light, now)
            if nap and nap["at"]:
                lit = next(
                    (p for p in patches if dist(nap["at"], p[:2]) <= p[2] + REACH), None
                )
                if lit:
                    lights[index] = lit
                    continue
            # A move, also one out of somebody's way, waits out the gap: until then
            # one who had to get up is shown where the plan has them.
            if space.id in busy_rooms or (
                nap and (nap["moves"] >= MOVES or now - nap["moved_at"] < MOVE_GAP)
            ):
                continue
            for patch in patches:
                if point := self._sun_spot(plan, seen, space, patch):
                    lights[index] = patch
                    naps[index] = {
                        "room": space.id,
                        "at": point,
                        "yaw": round(atan2(*_INWARD[patch[3]]), 4),
                        "moves": nap["moves"] + 1 if nap else 0,
                        "moved_at": now,
                    }
                    seen[index] = self._sleeper(plan, point)
                    break
        # One who got no place and is planned right on a sleeper goes beside them.
        for index in napping:
            plan = plans[index]
            space = self.apartment.spaces.get(plan["current_room_id"])
            if naps.get(index, {}).get("at") or not space:
                continue
            if any(
                nap["at"]
                and nap["room"] == space.id
                and dist(nap["at"], self._where(seen[index], space)) < HOLD_GAP
                for nap in naps.values()
            ) and (point := self._aside(seen[index], seen, space)):
                plans[index] = seen[index] = self._lain_at(plan, point)
        # With no room beside them, or somebody else standing on one, a sleeper gets up.
        for index, nap in naps.items():
            if not nap["at"]:
                continue
            space = self.apartment.spaces[nap["room"]]
            others = [seen[i] for i in range(len(plans)) if i != index]
            if not self._fits(plans[index], others, space, held=True)(nap["at"]):
                naps[index] = {**nap, "at": None}
                lights.pop(index, None)
        # Also those without a place, so that the moves of this run stay counted.
        self._sun_naps = {plans[index]["id"]: nap for index, nap in naps.items()}
        for index, nap in naps.items():
            if not nap["at"]:
                continue
            plan, lit = plans[index], lights.get(index)
            spot: dict[str, Any] = {"yaw": nap["yaw"], "lit": bool(lit)}
            if lit:
                spot["light"] = [round(value, 3) for value in lit[:3]]
            shown = {**self._lain_at(plan, nap["at"]), "sun_spot": spot}
            if lit and plan["activity"] == "rest":
                shown["activity"] = "pet_bask"
            plans[index] = shown

    @staticmethod
    def _where(plan, space) -> tuple[float, float]:
        return plan["x"] * space.width / 100, plan["y"] * space.height / 100

    def _aside(self, plan, plans, space) -> tuple | None:
        """The clear floor nearest to where a pet was planned."""
        px, py = self._where(plan, space)
        fits = self._fits(plan, plans, space)
        steps = range(-15, 16)
        points = (
            (round(px + i * GRID, 3), round(py + j * GRID, 3))
            for i, j in sorted(
                product(steps, steps), key=lambda s: (s[0] ** 2 + s[1] ** 2, s)
            )
        )
        return next((p for p in points if fits(p)), None)

    def _sleeper(self, plan, point) -> dict[str, Any]:
        """A pet in its place in the sun, as the others are given theirs around it."""
        return {**self._lain_at(plan, point), "sun_spot": True}

    def _lain_at(self, plan, point) -> dict[str, Any]:
        space = self.apartment.spaces[plan["current_room_id"]]
        return {
            **plan,
            "x": point[0] * 100 / space.width,
            "y": point[1] * 100 / space.height,
        }
