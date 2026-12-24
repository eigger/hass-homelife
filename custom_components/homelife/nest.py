"""A bird's nest outside a window, and the chick's first flight (NEST-01).

The birds that keep coming to the window (WE-01) build one nest a spring. The nest is slow
background: its stage follows from when it was begun, and it takes no place in the event
clock. Only the first flight is one of the clock's scenes. Birds are never residents, and
nothing here harms them.
"""

from datetime import UTC, datetime
from hashlib import sha256
from typing import Any

from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from .const import PET_KINDS

FLEDGE = "fledge"
DAY = 86400
# Visits of the window bird before it settles.
MIN_VISITS = 2
# How long after it is begun each stage starts.
STAGES = (("eggs", 1.5 * DAY), ("chicks", 3.5 * DAY), ("ready", 6 * DAY))
# A nest is only begun with this much of the spring left.
SPRING_LEFT = 10 * DAY
# A ready chick waits this long for fair weather and somebody at home in the room.
PATIENCE = 2 * DAY
# The stretch before the flight ends in which residents are called to watch it.
FLIGHT_WATCH = 90
# Now and then somebody looks at the nest.
GLIMPSE_CHANCE = 0.25
GLIMPSES_PER_DAY = 2
GLIMPSE_SECONDS = 40.0


def _draw(*parts) -> int:
    return int(sha256(repr(parts).encode()).hexdigest()[:8], 16)


def clean_nest(raw: Any, now: float) -> dict[str, Any]:
    """Restore the nest, or nothing where it cannot be understood."""
    if not isinstance(raw, dict):
        return {}
    season, window = raw.get("season"), raw.get("window")
    since, flown = raw.get("since"), raw.get("flown")
    if not (
        isinstance(season, str)
        and season.endswith(":spring")
        and len(season) <= 16
        and isinstance(window, str)
        and len(window) <= 64
        and type(since) in (int, float)
        and 0 < since <= now
    ):
        return {}
    if not (type(flown) in (int, float) and since <= flown <= now):
        flown = 0
    return {"season": season, "window": window, "since": since, "flown": flown}


def stage(nest: dict[str, Any], now: float) -> str:
    if nest["flown"]:
        return "empty"
    current = "building"
    for name, after in STAGES:
        if now >= nest["since"] + after:
            current = name
    return current


def nest_window(home, nest: dict[str, Any]):
    """The window the nest is at: its own, or another once that one is gone."""
    windows = {
        opening.id: opening
        for opening in home.openings.values()
        if opening.kind == "window" and opening.room_id in home.spaces
    }
    return windows.get(nest["window"]) or (windows[min(windows)] if windows else None)


class NestMixin:
    """Tend the nest on the server clock and call residents to look at it."""

    def _reset_nest(self) -> None:
        self._nest_looks: dict[str, dict[str, Any]] = {}
        self._nest_glimpse_slot = 0
        self._nest_glimpses = (0, 0)

    def _nest(self, now: float) -> dict[str, Any] | None:
        """This spring's nest, or None."""
        nest = self.events.nest
        return nest if nest and nest["season"] == self._season(now)[1] else None

    def _fledging(self):
        return next(
            (scene for scene in self.events.active if scene.kind == FLEDGE), None
        )

    @callback
    def _tend_nest(self, now: float) -> None:
        """Clear a past spring's nest, move a homeless one, and begin a new one."""
        season, marker = self._season(now)
        nest = self.events.nest
        if nest and nest["season"] != marker:
            nest = self.events.nest = {}
        if nest:
            if window := nest_window(self.apartment, nest):
                nest["window"] = window.id
            return
        bird = next((s for s in self.events.active if s.kind == "bird"), None)
        record = self.events.visitors.get("bird")
        if (
            bird
            and record
            and record["visits"] >= MIN_VISITS
            and season == "spring"
            and self._season(now + SPRING_LEFT)[1] == marker
        ):
            self.events.nest = {
                "season": marker,
                "window": bird.target,
                "since": now,
                "flown": 0,
            }

    def _nest_sites(self, plans: list[dict[str, Any]], now: float) -> list:
        """The window to fly from, once the chick is ready."""
        from .world_events import Opportunity

        nest = self._nest(now)
        if not nest or stage(nest, now) != "ready":
            return []
        if not (window := nest_window(self.apartment, nest)):
            return []
        if now < nest["since"] + STAGES[-1][1] + PATIENCE and (
            self._bad_weather()
            or all(plan["current_room_id"] != window.room_id for plan in plans)
        ):
            return []
        return [Opportunity(FLEDGE, window.room_id, window.id)]

    def _nest_view(self, now: float) -> dict[str, Any] | None:
        """What screens draw; reading it changes nothing."""
        nest = self._nest(now)
        if not nest or not (window := nest_window(self.apartment, nest)):
            return None
        return {
            "target": window.id,
            "room": window.room_id,
            "stage": stage(nest, now),
            "seed": _draw(self.world_id, nest["season"]),
        }

    @callback
    def _watch_nest(self, plans: list[dict[str, Any]], now: float) -> None:
        """On the server clock: residents look out at the flight, or now and then."""
        scene = self._fledging()
        nest = self._nest(now)
        self._nest_looks = {
            who: look
            for who, look in self._nest_looks.items()
            if now < look["until"]
            # A glimpse gives way to the flight.
            and look["scene_id"] == (scene.id if scene else None)
            and self._spot_clear(
                who, look["current_room_id"], look["x"], look["y"], plans
            )
        }
        if self._welcome.active(now):
            return
        if scene:
            if scene.phase == "active" and scene.ends - FLIGHT_WATCH <= now:
                self._watch_flight(scene, plans, now)
        elif nest and stage(nest, now) in ("eggs", "chicks", "ready"):
            self._glimpse_nest(nest, plans, now)

    def _watch_flight(self, scene, plans, now: float) -> None:
        if now >= scene.ends - 5:
            return
        window = self.apartment.openings[scene.target]
        seen = {
            self._is_pet(who)
            for who in scene.witnesses
            if who in self.apartment.residents
        }
        # People first, so that the journal names one when it can.
        for plan in sorted(plans, key=lambda p: (self._is_pet(p["id"]), p["id"])):
            who = plan["id"]
            pet = self._is_pet(who)
            if pet in seen or who in scene.witnesses:
                continue
            if not self._call_to_nest(plan, window, scene.id, plans, now, scene.ends):
                continue
            seen.add(pet)
            self.events.witness(scene, who, now)
            member = self.apartment.residents[who]
            if member.kind not in PET_KINDS:
                self._remember(member, "first_flight", now, scene.room, detail=scene.id)

    def _glimpse_nest(self, nest, plans, now: float) -> None:
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        slot = int(now // 1800)
        if not 8 <= local.hour < 20 or slot == self._nest_glimpse_slot:
            return
        self._nest_glimpse_slot = slot
        day = local.toordinal()
        given = self._nest_glimpses[1] if self._nest_glimpses[0] == day else 0
        if (
            given >= GLIMPSES_PER_DAY
            or _draw(self.world_id, slot, "nest") >= GLIMPSE_CHANCE * 2**32
            or not (window := nest_window(self.apartment, nest))
        ):
            return
        # A different one gets to look each time.
        for plan in sorted(plans, key=lambda p: _draw(slot, p["id"])):
            until = now + GLIMPSE_SECONDS
            if self._call_to_nest(plan, window, None, plans, now, until):
                self._nest_glimpses = (day, given + 1)
                return

    def _call_to_nest(self, plan, window, scene_id, plans, now, until) -> bool:
        who = plan["id"]
        if not (
            spot := self._window_watcher_spot(
                plan,
                window,
                plans,
                now,
                (*self._earlier_views(), self._visitor_view),
            )
        ):
            return False
        self._nest_looks[who] = {
            "scene_id": scene_id,
            "current_room_id": window.room_id,
            "opening_id": window.id,
            "x": spot[0],
            "y": spot[1],
            "until": until,
        }
        self._wake_by(until)
        return True

    def _nest_look_view(
        self, plan: dict[str, Any], now: float
    ) -> dict[str, Any] | None:
        look = self._nest_looks.get(plan["id"])
        if not look or not now < look["until"]:
            return None
        scene = self._fledging()
        if look["scene_id"] != (scene.id if scene else None):
            return None
        return self._window_look_view(plan, look, now)

    def _nest_deadlines(self, now: float):
        yield from (look["until"] for look in self._nest_looks.values())
        if (nest := self._nest(now)) and not nest["flown"]:
            yield from (nest["since"] + after for _, after in STAGES)
        if scene := self._fledging():
            yield scene.ends - FLIGHT_WATCH
