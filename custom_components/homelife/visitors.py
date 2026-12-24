"""Animals that come back to the yard: their history, and who watches them (STRAY-01).

A visit is one of the world event clock's scenes, with its caps. What is remembered of a
visitor is a small record under its own key in that clock, so that another kind of visitor
(a nest, say) can keep its history the same way. A visitor is never a resident: it has no
needs, place or relationship, and it never comes indoors.

Watching it is a screen-only look (see ``looks``). The server clock alone chooses who
watches and records that they saw it; reading a snapshot changes nothing.
"""

from typing import Any

from homeassistant.core import callback

from .const import PET_KINDS

STRAY = "stray"
# The chance of one visit at each daytime half hour, on top of the clock's own caps.
STRAY_CHANCE = 0.05
STRAY_MINIMUM_GAP = 2 * 86400
MAX_VISITORS = 8
MAX_COUNT = 999
# Visits somebody saw before it sits, and before it lies close.
FAMILIAR_AFTER = (2, 6)
WATCH = "window"
WATCH_SECONDS = 60.0
_SPOT_GAP = 2500  # half a unit, in percent times units


def familiarity(met: int) -> int:
    """How close a visitor comes: 0 wary, 1 at ease, 2 a friend."""
    return sum(met >= threshold for threshold in FAMILIAR_AFTER)


def clean_visitors(raw: Any, now: float) -> dict[str, dict[str, float]]:
    """Restore the histories, dropping only what cannot be understood."""
    cleaned: dict[str, dict[str, float]] = {}
    for key, row in raw.items() if isinstance(raw, dict) else ():
        if len(cleaned) >= MAX_VISITORS:
            break
        if not (isinstance(key, str) and 0 < len(key) <= 32 and isinstance(row, dict)):
            continue
        visits, met = (
            min(value, MAX_COUNT) if type(value) is int and value > 0 else 0
            for value in (row.get("visits"), row.get("met"))
        )
        if not visits:
            continue
        last = row.get("last")
        cleaned[key] = {
            "visits": visits,
            "met": min(met, visits),
            "last": last if type(last) in (int, float) and 0 <= last <= now else 0,
        }
    return cleaned


def yard_windows(home) -> list:
    """The windows the front yard can be seen from, the best ones first.

    The front yard lies south of the house. A south window faces it; failing that, a side
    window of a room in the southernmost row looks out at its front corner.
    """
    windows = sorted(
        (
            opening
            for opening in home.openings.values()
            if opening.kind == "window"
            and opening.room_id in home.spaces
            and not _faces_yard(home, opening)
        ),
        key=lambda opening: opening.id,
    )
    if south := [opening for opening in windows if opening.side == "south"]:
        return south
    front = max(
        (space.y + space.height for space in home.indoor_spaces().values()), default=0
    )
    return [
        opening
        for opening in windows
        if opening.side in ("east", "west")
        and home.spaces[opening.room_id].y + home.spaces[opening.room_id].height
        == front
    ]


def _faces_yard(home, opening) -> bool:
    """Whether this window looks onto the yard: nobody drops by in there."""
    axis, fixed, along = home._wall_cell(
        home.spaces[opening.room_id], opening.side, opening.offset
    )
    return home._is_shared_cell(axis, fixed, along)


class VisitorsMixin:
    """Call residents to the window while a visitor is in the yard."""

    def _reset_visitors(self) -> None:
        self._visitor_looks: dict[str, dict[str, Any]] = {}

    def _is_pet(self, who: str) -> bool:
        return self.apartment.residents[who].kind in PET_KINDS

    def _stray_may_come(self) -> bool:
        return not self._mower_working()

    def _stray_windows(self, plans: list[dict[str, Any]]) -> list:
        """Where a visit may be watched from, rooms with somebody in them first."""
        windows = yard_windows(self.apartment)
        occupied = {plan["current_room_id"] for plan in plans}
        return [w for w in windows if w.room_id in occupied] or windows

    def _visit(self):
        return next(
            (scene for scene in self.events.active if scene.kind == STRAY), None
        )

    @callback
    def _dismiss_visit_if_mowing(self, now: float) -> None:
        """A working mower sends the cat off; what was seen stays."""
        if (scene := self._visit()) and not self._stray_may_come():
            scene.ends = now
            self._advance_events(now)
            self.store.async_delay_save(self._storage_data, 1)

    def _spot_free(
        self, who: str, room_id: str, x: float, y: float, plans, now: float
    ) -> bool:
        """Nobody planned, lying in the sun or called by a look stands here."""
        if not self._spot_clear(who, room_id, x, y, plans):
            return False
        space = self.apartment.spaces[room_id]
        taken = [
            nap["at"]
            for other, nap in self._sun_naps.items()
            if other != who and nap["room"] == room_id and nap["at"]
        ]
        taken += [
            (look["x"], look["y"])
            for looks in (
                self._looks,
                self._plant_looks,
                self._air_looks,
                self._memo_looks,
                self._meter_looks,
                self._pet_looks,
                self._visitor_looks,
                self._nest_looks,
            )
            for other, look in looks.items()
            if other != who
            and now < look["until"]
            and look.get("current_room_id") == room_id
            and "x" in look
        ]
        return all(
            ((ox - x) * space.width) ** 2 + ((oy - y) * space.height) ** 2 >= _SPOT_GAP
            for ox, oy in taken
        )

    def _window_watcher_spot(
        self, plan, window, plans, now: float, earlier
    ) -> tuple[float, float] | None:
        """A free spot at the window for one of its room, or None if they cannot look.

        ``earlier`` are the views shown before the caller's, which would hide it.
        """
        who = plan["id"]
        room_id = window.room_id
        if (
            plan["current_room_id"] != room_id
            or window.id not in {w.id for w in self._watch_windows(room_id, now)}
            or self._sun_naps.get(who, {}).get("at")  # lying in the sun
            or self._onboarding_pinned(self.apartment.residents[who])
            or not (
                self._available_for_pet_look(plan, now)
                if self._is_pet(who)
                else self._available_for_look(plan, now)
            )
            or any(view(plan, now) for view in earlier)
        ):
            return None
        return next(
            (
                (x, y)
                for x, y in self._window_spots(self.apartment.spaces[room_id], window)
                if self._spot_free(who, room_id, x, y, plans, now)
            ),
            None,
        )

    def _window_look_view(self, plan, look, now: float) -> dict[str, Any] | None:
        """A watcher at the window on screen, while their plan still lets them."""
        if (
            plan["current_room_id"] != look["current_room_id"]
            or not (
                self._free_for_pet_look(plan, now)
                if self._is_pet(plan["id"])
                else self._free_for_look(plan, now)
            )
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

    @callback
    def _watch_visitor(self, plans: list[dict[str, Any]], now: float) -> None:
        """On the server clock: one person and one pet of the window's room look out."""
        scene = self._visit()
        # With somebody out in the yard the cat comes over there instead (YARD-02).
        if self._yard_visitor(scene, now):
            self._visitor_looks = {}
            return
        # One whose spot somebody's new plan has taken steps away.
        self._visitor_looks = {
            who: look
            for who, look in self._visitor_looks.items()
            if scene
            and look["scene_id"] == scene.id
            and now < look["until"]
            and self._spot_clear(
                who, look["current_room_id"], look["x"], look["y"], plans
            )
        }
        if (
            not scene
            or scene.phase != "active"
            or not scene.started + 5 <= now < scene.ends - 5
            or not self._stray_may_come()
            or self._welcome.active(now)
        ):
            return
        window = self.apartment.openings[scene.target]
        if scene.target not in {w.id for w in self._watch_windows(scene.room, now)}:
            return
        # Who has watched this visit, and which kind of watcher that leaves open.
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
            spot = self._window_watcher_spot(
                plan, window, plans, now, self._earlier_views()
            )
            if spot is None:
                continue
            until = min(now + WATCH_SECONDS, scene.ends)
            self._visitor_looks[who] = {
                "scene_id": scene.id,
                "current_room_id": scene.room,
                "opening_id": window.id,
                "x": spot[0],
                "y": spot[1],
                "until": until,
            }
            seen.add(pet)
            self._wake_by(until)
            self._see_visitor(scene, who, now)

    def _see_visitor(self, scene, who: str, now: float) -> None:
        self.events.witness(scene, who, now)
        member = self.apartment.residents[who]
        # Only the first time somebody sees it as a friend; most visits leave no memory.
        if (
            scene.level == len(FAMILIAR_AFTER)
            and not self._is_pet(who)
            and not any(
                row.get("kind") == "stray_friend" and row.get("resident_id") == who
                for row in self.memories
            )
        ):
            self._remember(member, "stray_friend", now, scene.room, detail=scene.id)

    def _visitor_view(self, plan: dict[str, Any], now: float) -> dict[str, Any] | None:
        """What a watcher is shown doing instead, on screen only."""
        look = self._visitor_looks.get(plan["id"])
        scene = self._visit()
        if (
            not look
            or not scene
            or scene.id != look["scene_id"]
            or not now < min(look["until"], scene.ends)
            or not self._stray_may_come()
        ):
            return None
        return self._window_look_view(plan, look, now)

    def _visitor_deadlines(self, now: float):
        yield from (look["until"] for look in self._visitor_looks.values())
