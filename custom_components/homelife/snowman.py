"""The snowman (PLAY-03): after a long snow one or two people build one in the yard.

It is the one thing that takes somebody out in the cold: the yard stays closed to every
other visit (``yard.py``), and only the builders go out, for at most eight ticks. The
snowman is a temporary prop in the yard (``Apartment.props``), so the scene of the memory
book can show it. What is saved is the figure and how often a winter has had one; who is
out building lives in memory only, like every yard visit, and an unfinished snowman
keeps what was rolled so far.

It melts with the temperature, worked out on each tick from the time gone by. When it is
gone its hat, scarf and nose lie on the ground for a day.
"""

from __future__ import annotations

import zlib
from datetime import UTC, datetime
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_conversion import TemperatureConverter

from .apartment import Furniture
from .const import MOVEMENT_SECONDS, SNOW_TASK
from .event_sites import door_points
from .memory_book import build_scene
from .routine import connected

KIND = "snowman"
PROP = "event_prop_snowman"
# The name of the event in the journal.
EVENT = "resident_snowman"

# How long it has to have snowed, and how long after that a snowman may still be made.
SNOW_SECONDS = 1800
READY_SECONDS = 18 * 3600
# Snowing, or stopped under a calm sky. Rain, sleet, hail, wind and fog keep them in.
SKIES = frozenset({"snowy", "sunny", "partlycloudy", "cloudy"})
MIN_CELSIUS = -10.0
MAX_CELSIUS = 3.0
HOURS = range(9, 16)
MIN_ELEVATION = 5.0
PER_WINTER = 3
GAP_DAYS = 3

# At 5 degrees a snowman is gone in two days, and without a temperature in three.
MELT_AT_5C = 2 * 86400
MELT_UNKNOWN = 3 * 86400
# Longer than this without a tick and the temperature of the gap is not known.
MELT_GAP = 3600
PROPS_LEFT = 86400
# How long before a builder who has come in is sent out again, as for any visit.
REST_SECONDS = 1800

# Ticks of rolling, of lifting or shaping the head, and of decorating.
BUILD = 6
# What each of the two does tick by tick, and the same for one alone.
PAIR_STEPS = (
    ("snow_warm", "snow_warm"),
    *(("snow_base_a", "snow_base_b"),) * 2,
    ("snow_head_a", "snow_head_b"),
    ("snow_lift_a", "snow_lift_b"),
    *(("snow_trim_a", "snow_trim_b"),) * 2,
    ("snow_admire", "snow_admire"),
)
SOLO_STEPS = (
    "snow_warm",
    "snow_base_a",
    "snow_base_a",
    "snow_base_a",
    "snow_head_a",
    "snow_head_a",
    "snow_trim_a",
    "snow_admire",
)

# The footprint is 1.0 by 1.0, and this much floor stays free around it.
SIZE = 1.0
GAP = 0.3
DOOR_CLEARANCE = 0.55
STEP = 0.2

HATS = ("beanie", "bucket", "straw")
SCARVES = ("red", "blue", "green")
NOSES = ("carrot", "pinecone", "button")
PARTS = {"hat": HATS, "scarf": SCARVES, "nose": NOSES}


def empty() -> dict[str, Any]:
    return {"winter": None, "count": 0, "last_day": None, "ready": 0.0, "figure": None}


def steps_for(solo: bool, done: int) -> tuple:
    """The ticks of a visit that goes on from ``done`` ticks of building."""
    steps = SOLO_STEPS if solo else PAIR_STEPS
    return (steps[0], *steps[1 + done :])


def pick(part: str, seed: str) -> str:
    """What the builders choose when nobody else does; the same however often asked."""
    choices = PARTS[part]
    return choices[zlib.crc32(f"{part}:{seed}".encode()) % len(choices)]


def look_of(figure: dict) -> dict[str, str]:
    # Only what never changes: who goes on with it on another day does not restyle it.
    seed = str(int(figure["started"]))
    return {part: figure.get(part) or pick(part, seed) for part in PARTS}


def melt_rate(celsius: float | None) -> float:
    """The share of a whole snowman that melts in a second."""
    if celsius is None:
        return 1 / MELT_UNKNOWN
    return max(0.0, celsius) / 5 / MELT_AT_5C


def melted(figure: dict, now: float, celsius: float | None) -> None:
    """Melt for the time gone by; at the end the snow is gone and only props stay."""
    passed = now - figure["melt_at"]
    figure["melt_at"] = now
    if passed <= 0 or figure["gone"] is not None:
        return
    rate = melt_rate(celsius if passed <= MELT_GAP else None)
    figure["melt"] = min(1.0, figure["melt"] + passed * rate)
    if figure["melt"] >= 1.0:
        figure["gone"] = now


def is_clear(home, lamp, space, x, y, *, bodies=()) -> bool:
    """Whether the snowman may stand here, with ``bodies`` in room units."""
    center = (x * space.width / 100, y * space.height / 100)
    if any(
        min(at, side - at) < SIZE / 2
        for at, side in zip(center, (space.width, space.height), strict=True)
    ):
        return False
    for item in (*home.furniture.values(), *((lamp,) if lamp else ())):
        if item.room_id != space.id:
            continue
        other = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        if all(
            abs(c - at * side / 100) < (SIZE + o) / 2 + GAP
            for c, at, side, o in zip(
                center,
                (item.x, item.y),
                (space.width, space.height),
                other,
                strict=True,
            )
        ):
            return False
    for clearance, spots in (
        (DOOR_CLEARANCE, door_points(home, space)),
        (SIZE / 4, bodies),
    ):
        for spot in spots:
            if all(
                abs(p - c) < SIZE / 2 + clearance
                for p, c in zip(spot, center, strict=True)
            ):
                return False
    return True


def find_spot(home, lamp, space, *, bodies=()) -> tuple[int, int] | None:
    """The free spot nearest the middle of the yard, or None."""

    def along(length):
        steps = int(length / 2 / STEP)
        return [round(50 + n * STEP * 100 / length) for n in range(-steps, steps + 1)]

    spots = sorted(
        ((x, y) for x in along(space.width) for y in along(space.height)),
        key=lambda spot: (
            ((spot[0] - 50) * space.width) ** 2 + ((spot[1] - 50) * space.height) ** 2,
            spot,
        ),
    )
    return next(
        (spot for spot in spots if is_clear(home, lamp, space, *spot, bodies=bodies)),
        None,
    )


def restore(raw) -> dict[str, Any]:
    """Read what was saved; whatever cannot be read starts over, alone."""
    state = empty()
    if not isinstance(raw, dict):
        return state
    winter, count, last_day = (raw.get(k) for k in ("winter", "count", "last_day"))
    if isinstance(winter, str) and len(winter) < 20 and type(count) is int:
        state["winter"], state["count"] = winter, max(0, min(count, PER_WINTER))
    if type(last_day) is int and 0 < last_day < 4_000_000:
        state["last_day"] = last_day
    ready = raw.get("ready")
    if _is_time(ready):
        state["ready"] = float(ready)
    state["figure"] = _restore_figure(raw.get("figure"))
    return state


def _is_time(value) -> bool:
    return type(value) in (int, float) and 0 < value < 4e9


def _restore_figure(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    room, x, y, who = (raw.get(k) for k in ("room", "x", "y", "who"))
    built, melt = raw.get("built"), raw.get("melt")
    if (
        not isinstance(room, str)
        or not all(type(n) is int and 0 <= n <= 100 for n in (x, y))
        or not isinstance(who, list)
        or not 1 <= len(who) <= 2
        or not all(isinstance(one, str) and len(one) <= 64 for one in who)
        or type(built) is not int
        or not 0 <= built <= BUILD
        or type(melt) not in (int, float)
        or not 0 <= melt <= 1
        or not _is_time(raw.get("started"))
        or not _is_time(raw.get("melt_at"))
    ):
        return None
    gone, done = raw.get("gone"), raw.get("done")
    return {
        "room": room,
        "x": x,
        "y": y,
        "who": list(who),
        "solo": len(who) == 1,
        "built": built,
        "melt": float(melt),
        "melt_at": float(raw["melt_at"]),
        "started": float(raw["started"]),
        "done": float(done) if _is_time(done) else None,
        "gone": float(gone) if _is_time(gone) else None,
        **{
            part: raw.get(part) if raw.get(part) in choices else None
            for part, choices in PARTS.items()
        },
    }


class SnowmanMixin:
    """Build, melt and clear away the snowman of the yard."""

    def _reset_snowman(self) -> None:
        self._snow = empty()
        # The steps each tick of the present session showed, for the memory scene.
        self._snow_trail: list[dict] = []

    def _restore_snowman(self, raw) -> None:
        self._snow = restore(raw)
        self._snow_trail = []
        figure = self._snow["figure"]
        if figure is None:
            return
        yard = self.apartment.yard
        if yard is None or figure["room"] != yard.id:
            self._snow["figure"] = None
            return
        self.apartment.props[PROP] = Furniture(
            PROP, yard.id, KIND, figure["x"], figure["y"]
        )

    def _snowman_data(self) -> dict[str, Any] | None:
        """What is saved, or nothing in a home that has never had snow to build with."""
        if self._snow == empty():
            return None
        figure = self._snow["figure"]
        return {**self._snow, "figure": dict(figure) if figure else None}

    def _snow_weather(self) -> tuple[str | None, float | None, float]:
        """The sky, the temperature in °C and since when the sky has been so."""
        source = self._weather_source()
        state = self.hass.states.get(source) if source else None
        if state is None or state.state in (STATE_UNKNOWN, STATE_UNAVAILABLE, ""):
            return None, None, 0.0
        value = state.attributes.get("temperature")
        if type(value) not in (int, float):
            value = None
        else:
            unit = state.attributes.get("temperature_unit")
            if unit in TemperatureConverter.VALID_UNITS:
                value = TemperatureConverter.convert(value, unit, "°C")
        return state.state, value, state.last_changed.timestamp()

    def _snow_may_be_out(self, now: float) -> bool:
        """Whether the builders may be outside at this moment."""
        sky, celsius, _ = self._snow_weather()
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        if (
            sky not in SKIES
            or celsius is None
            or not MIN_CELSIUS <= celsius <= MAX_CELSIUS
            or local.hour not in HOURS
            or self.notice_state.get("hazards")
        ):
            return False
        sun = self.hass.states.get("sun.sun")
        if sun is None:
            return True
        elevation = sun.attributes.get("elevation")
        return type(elevation) not in (int, float) or elevation >= MIN_ELEVATION

    def _snow_session(self) -> list[str]:
        return [
            who
            for who, visit in self._yard_visits.items()
            if (visit.get("task") or {}).get("name") == SNOW_TASK
        ]

    def _snow_keeps(self, visit: dict, now: float) -> bool:
        """Whether this visit goes on although the yard is closed."""
        return bool(
            (visit.get("task") or {}).get("name") == SNOW_TASK
            and self._snow_may_be_out(now)
        )

    def _advance_snowman(self, yard, now: float, slot: int) -> None:
        """Melt, clear away and go on with the snowman; plan ticks only."""
        snow = self._snow
        sky, celsius, since = self._snow_weather()
        if yard is not None and sky == "snowy" and now - since >= SNOW_SECONDS:
            ready = now + READY_SECONDS
            # Saved now and then, not on every tick of a long snowfall.
            if ready - snow["ready"] > 600:
                self._world_dirty = True
            snow["ready"] = ready
        figure = snow["figure"]
        if figure is not None:
            before = int(figure["melt"] * 100)
            melted(figure, now, celsius)
            if int(figure["melt"] * 100) != before:
                self._world_dirty = True
            if (
                yard is None
                or figure["room"] != yard.id
                or not is_clear(
                    self.apartment,
                    self._placed_lamp(),
                    yard,
                    figure["x"],
                    figure["y"],
                )
                # Nothing is left of an unfinished one; a finished one leaves its things.
                or (figure["gone"] is not None and figure["done"] is None)
                or (figure["gone"] is not None and now - figure["gone"] >= PROPS_LEFT)
            ):
                self._drop_snowman(now)
                figure = None
        if yard is None:
            return
        if self._snow_session():
            self._go_on_with_snowman(yard, now, slot)
        elif figure is None:
            self._start_snowman(yard, now, slot)
        elif figure["done"] is None and figure["gone"] is None:
            self._resume_snowman(yard, figure, now, slot)

    def _drop_snowman(self, now: float) -> None:
        for who in self._snow_session():
            self._end_snow_visit(who, now)
        self._snow["figure"] = None
        self.apartment.props.pop(PROP, None)
        self._world_dirty = True

    def _settle_snow(self, who: str) -> None:
        """Count what a builder's visit has shown, before it is taken away.

        A tick that was being acted out is counted as done, so that nothing the screen
        showed of it goes back.
        """
        task = (self._yard_visits.get(who) or {}).get("task") or {}
        figure = self._snow["figure"]
        if task.get("name") != SNOW_TASK or not figure or figure["done"] is not None:
            return
        # The first tick shown is warming the hands.
        built = min(BUILD, task["from"] + len(self._snow_trail) - 1)
        if built > figure["built"]:
            figure["built"] = built
            self._world_dirty = True

    def _end_snow_visit(self, who: str, now: float) -> None:
        self._settle_snow(who)
        self._yard_visits.pop(who, None)
        self._yard_rest[who] = now + REST_SECONDS

    def _snow_builders(self, now: float, count: int) -> list | None:
        """That many free people, friends if two, in an order of the day's own."""
        busy = self._outing_busy()
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().toordinal()
        free = sorted(
            (
                member
                for who, member in self.apartment.residents.items()
                if member.kind.startswith("person_")
                and who not in self._yard_visits
                and now >= self._yard_rest.get(who, 0)
                and self._yard_free_to_go(member, now, busy)
            ),
            key=lambda member: zlib.crc32(f"{day}:{member.id}".encode()),
        )
        if count == 1:
            return free[:1] or None
        return next(
            (
                [first, other]
                for n, first in enumerate(free)
                for other in free[n + 1 :]
                if connected(first, other)
            ),
            None,
        )

    def _snow_time_for(self, steps: int, now: float) -> bool:
        """Whether the last step still falls within today's hours."""
        start, end = (
            dt_util.as_local(datetime.fromtimestamp(at, UTC))
            for at in (now, now + (steps - 1) * MOVEMENT_SECONDS)
        )
        return start.date() == end.date() and end.hour in HOURS

    def _start_snowman(self, yard, now: float, slot: int) -> None:
        snow = self._snow
        season, winter = self._season(now)
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().toordinal()
        if (
            season != "winter"
            or (snow["winter"] == winter and snow["count"] >= PER_WINTER)
            # A clock set back a long way does not stop snowmen for good.
            or (snow["last_day"] is not None and abs(day - snow["last_day"]) < GAP_DAYS)
            # A time far ahead is left by a clock that has since been set back.
            or not now < snow["ready"] <= now + READY_SECONDS
            or not self._snow_may_be_out(now)
            or not self._snow_time_for(len(PAIR_STEPS), now)
        ):
            return
        builders = self._snow_builders(now, 2) or self._snow_builders(now, 1)
        if not builders:
            return
        spot = find_spot(
            self.apartment,
            self._placed_lamp(),
            yard,
            bodies=self._yard_bodies(yard, now),
        )
        if spot is None:
            return
        snow["figure"] = {
            "room": yard.id,
            "x": spot[0],
            "y": spot[1],
            "who": [member.id for member in builders],
            "solo": len(builders) == 1,
            "built": 0,
            "melt": 0.0,
            "melt_at": now,
            "started": now,
            "done": None,
            "gone": None,
            "hat": None,
            "scarf": None,
            "nose": None,
        }
        if snow["winter"] != winter:
            snow["winter"], snow["count"] = winter, 0
        snow["count"] += 1
        snow["last_day"] = day
        self.apartment.props[PROP] = Furniture(PROP, yard.id, KIND, *spot)
        self._send_builders(yard, builders, snow["figure"], slot)

    def _resume_snowman(self, yard, figure, now: float, slot: int) -> None:
        steps = steps_for(figure["solo"], figure["built"])
        if not self._snow_may_be_out(now) or not self._snow_time_for(len(steps), now):
            return
        builders = self._snow_builders(now, 1 if figure["solo"] else 2)
        if builders:
            figure["who"] = [member.id for member in builders]
            self._send_builders(yard, builders, figure, slot)

    def _yard_bodies(self, yard, now: float) -> list[tuple[float, float]]:
        return [
            (view["x"] * yard.width / 100, view["y"] * yard.height / 100)
            for view in self._yard_views(now)
        ]

    def _send_builders(self, yard, builders, figure, slot: int) -> None:
        steps = steps_for(figure["solo"], figure["built"])
        for role, member in enumerate(builders):
            self._yard_visits[member.id] = {
                "yard": yard.id,
                "until": slot + len(steps),
                "seat": None,
                "task": {
                    "name": SNOW_TASK,
                    "event": None,
                    "item": PROP,
                    "start": slot,
                    "from": figure["built"],
                    "steps": steps if figure["solo"] else tuple(s[role] for s in steps),
                    "role": role,
                    "pair": tuple(one.id for one in builders),
                },
            }
            member.planned_activity = "play"
        self._snow_trail = []
        self._note_snow_tick(figure, self._yard_visits[builders[0].id]["task"], 0)
        self._world_dirty = True

    def _go_on_with_snowman(self, yard, now: float, slot: int) -> None:
        """Count the ticks built; whoever cannot go on brings both in."""
        session = self._snow_session()
        task = self._yard_visits[session[0]]["task"]
        figure = self._snow["figure"]
        # The ticks of building that are over: the first tick is warming the hands.
        over = slot - task["start"] - 1
        if figure is not None and figure["done"] is None:
            built = min(BUILD, task["from"] + max(0, over))
            if built > figure["built"]:
                figure["built"] = built
                self._world_dirty = True
        if (
            figure is None
            # A clock set back would leave them out until it has caught up.
            or slot < task["start"]
            or not self._snow_may_be_out(now)
            or set(session) != set(task["pair"])
            or slot >= task["start"] + len(task["steps"])
            or not all(
                (member := self.apartment.residents.get(who))
                and self._yard_may_stay(member, now)
                for who in task["pair"]
            )
        ):
            for who in session:
                self._end_snow_visit(who, now)
            return
        index = slot - task["start"]
        self._note_snow_tick(figure, task, index)
        if (
            index == len(task["steps"]) - 1
            and figure["done"] is None
            and figure["built"] == BUILD
        ):
            self._finish_snowman(yard, figure, task, now)

    def _note_snow_tick(self, figure, task, index: int) -> None:
        if len(self._snow_trail) > index:
            return
        steps = [self._yard_visits[who]["task"]["steps"][index] for who in task["pair"]]
        self._snow_trail.append(
            {
                "cast": [
                    {
                        "id": who,
                        "step": step,
                        "activity": "play",
                        "furniture_id": PROP,
                        "seat_index": role,
                        "x": figure["x"],
                        "y": figure["y"],
                    }
                    for role, (who, step) in enumerate(
                        zip(task["pair"], steps, strict=True)
                    )
                ]
            }
        )

    def _finish_snowman(self, yard, figure, task, now: float) -> None:
        """Write it down once, when the last look at it has been planned."""
        figure["done"] = now
        people = [self.apartment.residents[who] for who in task["pair"]]
        first, friend = (*people, None)[:2]
        self._log_journal(
            now,
            resident_id=first.id,
            resident_name=first.name,
            room_id=yard.id,
            event=EVENT + ("" if friend else "_alone"),
            peer_id=friend.id if friend else None,
            peer_name=friend.name if friend else None,
        )
        self.memory_book.set_scene(
            self.journal[-1]["event"],
            build_scene(
                self.apartment,
                self.journal[-1]["event"],
                self._snow_trail,
                yard.id,
                self.journal[-1]["at"],
                date=dt_util.as_local(datetime.fromtimestamp(now, UTC))
                .date()
                .isoformat(),
                season="winter",
                step_seconds=MOVEMENT_SECONDS,
                extra={
                    "snow": "|".join(
                        (*look_of(figure).values(), "solo" if figure["solo"] else "")
                    )
                },
            ),
        )
        self._world_dirty = True

    def _snow_doing(self, visit: dict, now: float) -> dict[str, Any]:
        """What the view of a builder shows."""
        task = visit["task"]
        item = self.apartment.props.get(PROP)
        index = int(now // MOVEMENT_SECONDS) - task["start"]
        if not item or not 0 <= index < len(task["steps"]):
            return {}
        peers = [one for one in task["pair"] if one != self._snow_who(visit)]
        return {
            "activity": "play",
            "x": item.x,
            "y": item.y,
            "furniture_id": PROP,
            "furniture_kind": KIND,
            "shared_step": task["steps"][index],
            "shared_id": PROP,
            "shared_peer_id": peers[0] if peers else None,
            "seat_index": task["role"],
        }

    def _snow_who(self, visit: dict) -> str:
        task = visit["task"]
        return task["pair"][task["role"]]

    def _snow_keeps_off(self, x: float, y: float, yard) -> bool:
        """Whether this spot of the yard, in percent, is too close to the snowman."""
        item = self.apartment.props.get(PROP)
        return bool(
            item
            and item.room_id == yard.id
            and abs(x - item.x) * yard.width / 100 < SIZE / 2 + 0.3
            and abs(y - item.y) * yard.height / 100 < SIZE / 2 + 0.3
        )

    def _snowman_view(self) -> dict[str, Any] | None:
        """What a screen is told of the figure; reading changes nothing."""
        figure = self._snow["figure"]
        if figure is None:
            return None
        return {
            "built": figure["built"],
            "solo": figure["solo"],
            "done": figure["done"] is not None,
            "melt": round(figure["melt"], 2),
            "gone": figure["gone"] is not None,
            "chosen": {part: figure[part] for part in PARTS},
            **look_of(figure),
        }

    @callback
    def async_decorate_snowman(self, look: dict[str, str]) -> dict[str, Any]:
        """Choose the hat, scarf and nose of the snowman that stands."""
        figure = self._snow["figure"]
        if figure is None or figure["gone"] is not None:
            raise HomeAssistantError("no_snowman")
        for part, value in look.items():
            if part not in PARTS or value not in PARTS[part]:
                raise HomeAssistantError("invalid_snowman")
        figure.update(look)
        self._world_dirty = True
        self.store.async_delay_save(self._storage_data, 1)
        self._schedule_and_publish(dt_util.utcnow().timestamp())
        return self._snowman_view()
