"""The robot lawn mower outside and a pet that watches it (HA-14). Read only.

The house names one ``lawn_mower`` entity in its settings: there is nothing indoors to
link it to. Only its state is read, never an attribute (no position, map or battery), and
nothing is ever controlled. Screens get one understood word and, for a mower that is not
working its way round, how long ago it took up that word.

While it mows, a pet in a room with an uncovered window now and then looks out at it. That
is a screen-only look (see ``looks``): no plan, need, memory or history knows of it.

Activities are those of ``LawnMowerActivity`` in Home Assistant 2026.9.3 (error, paused,
mowing, docked, returning) and 2026.10.4 (which adds idle).
"""

from datetime import UTC, datetime
from typing import Any

from homeassistant.core import callback
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util

SETTING = "lawn_mower_entity"
MOWER_DOMAIN = "lawn_mower"
WATCH = "window"
MOWING = "mowing"
STATUSES = (MOWING, "returning", "docked", "paused", "idle", "error")
# Where the mower is drawn from how long ago it took up its word.
_AGED = ("returning", "paused", "idle", "error")

WATCH_SECONDS = 30.0
WATCH_GAP = 900.0  # between two looks, whichever pet takes them
WATCH_PER_DAY = 4


class MowerMixin:
    """Follow the house's mower and show a pet watching it."""

    def _reset_mower(self) -> None:
        self._mower_looks: dict[str, dict[str, Any]] = {}
        self._mower_next = 0.0
        self._mower_count: tuple[int, int] = (0, 0)  # local day, looks given
        self._mower_private: set[str] = set()

    def _mower_entity(self) -> str | None:
        return self.request_settings.get(SETTING)

    @callback
    def _index_mower(self) -> None:
        """Keep the mower's own sensors (map, position, battery) off the sensor lists."""
        registry = er.async_get(self.hass)
        private: set[str] = set()
        if entity_id := self._mower_entity():
            private.add(entity_id)
            entry = registry.async_get(entity_id)
            if entry and entry.device_id:
                private.update(
                    other.entity_id
                    for other in er.async_entries_for_device(registry, entry.device_id)
                )
        self._mower_private = private

    def _mower_status(self) -> str | None:
        """The understood word, or None: no mower, disconnected or a word unknown."""
        entity_id = self._mower_entity()
        state = self.hass.states.get(entity_id) if entity_id else None
        return state.state if state and state.state in STATUSES else None

    def _mower_working(self) -> bool:
        """Whether it is moving about the lawn."""
        return self._mower_status() in (MOWING, "returning")

    def _mower_view_data(self, now: float) -> dict[str, Any] | None:
        """What the yard is drawn from."""
        if not (status := self._mower_status()):
            return None
        data: dict[str, Any] = {"status": status}
        if status in _AGED:
            state = self.hass.states.get(self._mower_entity())
            data["changed_age"] = round(
                max(0.0, now - state.last_changed.timestamp()), 1
            )
        return data

    def _watch_windows(self, room_id: str, now: float) -> list:
        """The windows of a room that can be looked out of now.

        Not one behind a closed cover: a window's own, or a curtain or blind of the room,
        real or drawn.
        """
        if self._room_cover_open(room_id) is False:
            return []
        clock = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        for item in self.apartment.furniture.values():
            if item.room_id != room_id or not self._virtual_shade(item):
                continue
            if not self._shade_shown_open(item.id, clock):
                return []
        return sorted(
            (
                opening
                for opening in self.apartment.openings.values()
                if opening.room_id == room_id and opening.kind == "window"
            ),
            key=lambda opening: opening.id,
        )

    def _mower_spot(
        self, plan: dict[str, Any], plans: list[dict[str, Any]], now: float
    ) -> tuple[str, float, float] | None:
        """A clear spot at a window of the pet's own room, nobody else standing there."""
        room_id = plan["current_room_id"]
        if not (space := self.apartment.spaces.get(room_id)):
            return None
        # Something at this window already has its own watchers.
        if any(
            scene.kind == "bird" and scene.room == room_id
            for scene in self.events.active
        ):
            return None
        for window in self._watch_windows(room_id, now):
            for x, y in self._window_spots(space, window):
                if self._spot_clear(plan["id"], room_id, x, y, plans):
                    return window.id, x, y
        return None

    def _spot_clear(self, who: str, room_id: str, x, y, plans) -> bool:
        space = self.apartment.spaces[room_id]
        return all(
            other["id"] == who
            or other["current_room_id"] != room_id
            or ((other["x"] - x) * space.width) ** 2
            + ((other["y"] - y) * space.height) ** 2
            >= 2500  # half a unit, in percent times units
            for other in plans
        )

    @callback
    def _start_mower_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Now and then call one pet to a window while the mower works."""
        mowing = self._mower_status() == MOWING
        self._mower_looks = {
            who: look
            for who, look in self._mower_looks.items()
            if mowing and now < look["until"]
        }
        if (
            not mowing
            or self._mower_looks
            or now < self._mower_next
            or self._welcome.active(now)
        ):
            return
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).toordinal()
        given = self._mower_count[1] if self._mower_count[0] == day else 0
        if given >= WATCH_PER_DAY:
            return
        for plan in sorted(plans, key=lambda p: p["id"]):
            if not self._available_for_pet_look(plan, now):
                continue
            if not (spot := self._mower_spot(plan, plans, now)):
                continue
            opening_id, x, y = spot
            until = now + WATCH_SECONDS
            self._mower_looks[plan["id"]] = {
                "current_room_id": plan["current_room_id"],
                "opening_id": opening_id,
                "x": x,
                "y": y,
                "until": until,
            }
            self._mower_next = now + WATCH_GAP
            self._mower_count = (day, given + 1)
            self._wake_by(until)
            return

    def _mower_look_view(
        self, plan: dict[str, Any], now: float
    ) -> dict[str, Any] | None:
        """What a pet at the window is shown doing instead, on screen only."""
        look = self._mower_looks.get(plan["id"])
        if (
            not look
            or now >= look["until"]
            or self._mower_status() != MOWING
            or plan["current_room_id"] != look["current_room_id"]
            or not self._free_for_pet_look(plan, now)
            or look["opening_id"]
            not in {w.id for w in self._watch_windows(look["current_room_id"], now)}
        ):
            return None
        return self._shown_look(
            plan,
            {},
            activity=WATCH,
            furniture_id=None,
            furniture_kind=None,
            **{k: look[k] for k in ("current_room_id", "opening_id", "x", "y")},
        )

    def _mower_deadlines(self, now: float):
        yield from (look["until"] for look in self._mower_looks.values())
