"""What residents do while they are out in the yard (YARD-02).

A visit (``yard.py``) may carry one task: the pyeongsang, the hammock, the azaleas, the
jars, a plant or a planter. It uses the indoor rules for season, hours, steps and once
a day, and it is only shown: no indoor plan knows of it. What is held once a day is
left to the indoor piece whenever the home still has one of that kind indoors, so the
two never add up. Nothing of that is saved.

A gardening project (``creativity.py``) is the exception: in a home whose only planters
stand in the yard, it is worked on there, visit by visit, and its progress is saved with
the goal as always. A plant or planter with a real sensor is looked at by somebody who
is out there already (HA-07); it never calls anybody out.

A stray visit (STRAY-01) comes over to the yard while somebody is out there.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from homeassistant.util import dt as dt_util

from . import comforts, creativity, feelings, jangdok, pyeongsang
from .const import MOVEMENT_SECONDS, PET_KINDS, SNOW_TASK
from .plants import CHECK, CHEER
from .routine import connected

# Held once a day, the first that can be held. Each is (event, whether one may alone).
YARD_EVENTS = (
    (pyeongsang, False),
    (comforts.HAMMOCK, True),
    (comforts.AZALEA, True),
)
PLANT_STEPS = {"plant": ("water_plant",), "planter_box": ("sow", "water", "harvest")}
RESTING = pyeongsang.RESTFUL | comforts.RESTFUL | {jangdok.CHECK, jangdok.COVER}
WATCH_STRAY = "watch_stray"
# Sweeping the yard (MOT-13): only shown, like the rest, and put down for anything else.
SWEEP = "sweep"
SWEEP_SLOTS = 3
# Places to sweep from, in percent of the yard, tried in an order of the resident's own.
SWEEP_SPOTS = tuple((x, y) for y in (60, 40, 75, 25) for x in (50, 30, 70, 20, 80))
# Room units kept between a sweeper and whoever else is out.
SWEEP_APART = 0.9
# Plan ticks a visit for a gardening project lasts, unless something ends it before.
GARDEN_SLOTS = 12
# When somebody may take up a garden project that has to wait for the yard: early
# enough that the first visit can still be made the same day.
GARDEN_HOURS = range(9, 15)
# How far from the cat somebody sits, in room units, by how familiar it is.
CAT_DISTANCE = (1.2, 0.9, 0.6)


class YardLifeMixin:
    """Give yard visits something to do."""

    def _reset_yard_life(self) -> None:
        self._yard_tended: dict[str, int] = {}
        self._yard_cover_slot: int | None = None
        self._stray_yard: dict[str, Any] | None = None

    def _yard_local(self, now: float) -> datetime:
        return dt_util.as_local(datetime.fromtimestamp(now, UTC))

    def _yard_pieces(self, yard_id: str, kind: str) -> list:
        return sorted(
            (
                item
                for item in self.apartment.furniture.values()
                if item.room_id == yard_id and item.kind == kind
            ),
            key=lambda item: item.id,
        )

    def _yard_taken(self) -> set[str]:
        """Pieces somebody out there sits at or works at."""
        return {
            piece
            for visit in self._yard_visits.values()
            for piece in (visit.get("seat"), (visit.get("task") or {}).get("item"))
            if piece
        }

    def _yard_covering(self, visit: dict[str, Any]) -> bool:
        """Whether this visit goes on in the rain: somebody putting a lid on."""
        task = visit.get("task")
        return bool(
            task
            and task["steps"] == (jangdok.COVER,)
            and not self.notice_state.get("hazards")
        )

    def _start_yard_task(self, member, yard, now, slot, room, busy) -> None:
        """Choose what a resident who has just set out does there."""
        if member.kind in PET_KINDS:
            return
        visit = self._yard_visits[member.id]
        if not (
            self._start_yard_event(member, visit, yard, now, slot, room, busy)
            or self._start_yard_garden(member, visit, yard, now, slot)
            or self._start_yard_jars(member, visit, yard, now, slot)
        ):
            self._start_yard_tending(member, visit, yard, now, slot)

    def _yard_time_for(self, steps: int, hours: range, now: float) -> bool:
        """Whether the last step still falls within the hours of today."""
        start, end = (
            self._yard_local(at) for at in (now, now + (steps - 1) * MOVEMENT_SECONDS)
        )
        return start.date() == end.date() and {start.hour, end.hour} <= set(hours)

    def _start_yard_event(self, member, visit, yard, now, slot, room, busy) -> bool:
        taken = self._yard_taken() - {visit["seat"]}
        for event, alone in YARD_EVENTS:
            if any(
                item.kind == event.MAT for item in self.apartment.indoor_furniture()
            ):
                continue
            key = self._event_key(event, now)
            if key is None or self._event_done(event, key):
                continue
            if any(
                (other.get("task") or {}).get("name") == _name(event)
                for other in self._yard_visits.values()
            ):
                continue
            mat = next(
                (i for i in self._yard_pieces(yard.id, event.MAT) if i.id not in taken),
                None,
            )
            if mat is None:
                continue
            friend = None
            if len(self._yard_visits) < room:
                friend = next(
                    (
                        other
                        for who, other in sorted(self.apartment.residents.items())
                        if who not in self._yard_visits
                        and other.kind not in PET_KINDS
                        and now >= self._yard_rest.get(who, 0)
                        and self._yard_free_to_go(other, now, busy)
                        and connected(member, other)
                    ),
                    None,
                )
            if friend is None and not alone:
                continue
            steps = event.STEPS if friend else tuple((one,) for one in event.ALONE)
            if not self._yard_time_for(len(steps), event.HOURS, now):
                continue
            pair = (member, friend) if friend else (member,)
            for role, one in enumerate(pair):
                until = slot + len(steps)
                if one is friend:
                    self._yard_visits[one.id] = {
                        "yard": yard.id,
                        "until": until,
                        "seat": None,
                    }
                    one.planned_activity = "rest"
                out = self._yard_visits[one.id]
                out["seat"] = None
                out["until"] = max(out["until"], until)
                out["task"] = {
                    "name": _name(event),
                    "event": event,
                    "key": key,
                    "item": mat.id,
                    "start": slot,
                    "steps": tuple(step[role] for step in steps),
                    "role": role,
                    "pair": tuple(who.id for who in pair),
                }
            return True
        return False

    def _growing_in(self, apart_from: str | None = None) -> set[str | None]:
        """Where the unfinished projects of the residents stand."""
        return {
            other.creative.goal.desk
            for who, other in self.apartment.residents.items()
            if other.creative.goal and who != apart_from
        }

    def _yard_garden_open(self, member, now: float) -> bool:
        """Whether this resident could take up a project in the yard's garden today."""
        return bool(
            self._yard_settled(now)
            and self._yard_local(now).hour in GARDEN_HOURS
            and not member.outing
            and creativity.outdoors(self.apartment, "sprouts")
        )

    def _start_yard_garden(self, member, visit, yard, now, slot) -> bool:
        """Go on with a gardening project that has no place indoors."""
        goal = member.creative.goal
        if (
            not goal
            or goal.field != "gardening"
            or not creativity.outdoors(self.apartment, goal.kind)
        ):
            return False
        taken = self._yard_taken() - {visit["seat"]}
        free = [
            item.id
            for item in self._yard_pieces(yard.id, "planter_box")
            if item.id not in taken
            and not self.apartment.bindings.get(f"furniture:{item.id}")
        ]
        if not free:
            return False
        # One's own crop, else a planter nobody else's crop is growing in.
        growing = self._growing_in(member.id)
        planter = (
            goal.desk
            if goal.desk in free
            else next((one for one in free if one not in growing), free[0])
        )
        self._give_yard_chore(member, visit, planter, slot, ())
        visit["task"]["goal"] = goal.id
        visit["until"] = slot + GARDEN_SLOTS
        creativity.shade(member, now, False)
        self._work_yard_garden(member.id, now)
        self._world_dirty = True
        return True

    def _work_yard_garden(self, who: str, now: float, stop: bool = False) -> None:
        """Settle the time spent on a project out here, and go on unless told to stop."""
        task = self._yard_visits[who]["task"]
        member = self.apartment.residents.get(who)
        goal = member.creative.goal if member else None
        if not goal or goal.id != task["goal"]:
            self._yard_visits[who]["task"] = None
            return
        yard = self.apartment.yard
        item = self.apartment.furniture.get(task["item"])
        here = bool(yard and item and item.room_id == yard.id)
        old_skill = member.creative.skill[goal.field]
        creativity.commit(
            self.apartment,
            member,
            now,
            goal.id if here and not stop else None,
            task["item"],
            reason="yard",
        )
        if goal.since_us is not None and member.creative.goal is goal:
            return
        self._yard_visits[who]["task"] = None
        self._world_dirty = True
        if row := self.apartment.pantry.get(goal.id):
            self._record_produce(row, self._yard_visits[who]["yard"], old_skill, now)

    def _stop_yard_garden(self, who: str, now: float) -> None:
        """Put a project down, keeping what was done of it."""
        if "goal" in (self._yard_visits[who].get("task") or {}):
            self._work_yard_garden(who, now, stop=True)

    def _start_yard_looks(self, yard, now: float, slot: int) -> None:
        """Let somebody already out look at a real plant that has something to say."""
        for item_id in self._plant_sensors:
            item = self.apartment.furniture.get(item_id)
            if (
                not item
                or item.room_id != yard.id
                or item_id in self._yard_taken()
                or not (activity := self._soil_due(item_id, now))
            ):
                continue
            watching = (self._stray_yard or {}).get("who", {})
            who = next(
                (
                    who
                    for who, visit in sorted(self._yard_visits.items())
                    if self.apartment.residents[who].kind.startswith("person_")
                    and who not in watching
                    and _idle(visit, slot)
                ),
                None,
            )
            if who is None:
                return
            self._use_soil_due(item_id, activity, now)
            visit = self._yard_visits[who]
            seat = visit["seat"]
            self._give_yard_chore(
                self.apartment.residents[who], visit, item_id, slot, (activity,)
            )
            # Back to the same seat afterwards. A sensor may report at any moment, so
            # this is timed by the clock and not by the tick it began in.
            visit["seat"] = seat
            visit["task"]["ends"] = now + MOVEMENT_SECONDS
            visit["until"] = max(visit["until"], slot + 2)
            self._wake_by(now + MOVEMENT_SECONDS)

    def _start_yard_jars(self, member, visit, yard, now, slot) -> bool:
        local = self._yard_local(now)
        day = local.date().toordinal()
        if local.hour not in jangdok.HOURS or any(
            item.kind == jangdok.JARS for item in self.apartment.indoor_furniture()
        ):
            return False
        lids = getattr(self, "_lids", {})
        taken = self._yard_taken() - {visit["seat"]}
        jar = next(
            (
                item
                for item in self._yard_pieces(yard.id, jangdok.JARS)
                if item.id not in taken and not jangdok.is_open(lids.get(item.id), day)
            ),
            None,
        )
        if jar is None:
            return False
        self._lift_lid(jar.id, slot, day, member.id, jangdok.CHECK)
        self._give_yard_chore(member, visit, jar.id, slot, (jangdok.CHECK,))
        return True

    def _start_yard_tending(self, member, visit, yard, now, slot) -> None:
        day = self._yard_local(now).date().toordinal()
        taken = self._yard_taken() - {visit["seat"]}
        growing = self._growing_in()
        for kind, steps in PLANT_STEPS.items():
            for item in self._yard_pieces(yard.id, kind):
                if (
                    item.id in taken
                    # Somebody's crop is growing in it.
                    or item.id in growing
                    or self._yard_tended.get(item.id) == day
                    # A linked pot is a real plant: nobody pretends to water it.
                    or self.apartment.bindings.get(f"furniture:{item.id}")
                    or not self._yard_time_for(len(steps), range(9, 18), now)
                ):
                    continue
                self._give_yard_chore(member, visit, item.id, slot, steps)
                visit["until"] = max(visit["until"], slot + len(steps))
                return

    def _start_yard_sweep(self, member, yard, now, slot) -> None:
        """Sweep a free piece of the yard floor for a few ticks, if there is one."""
        visit = self._yard_visits[member.id]
        others = [view for view in self._yard_views(now) if view["id"] != member.id]
        first = (slot + sum(map(ord, member.id))) % len(SWEEP_SPOTS)
        for x, y in SWEEP_SPOTS[first:] + SWEEP_SPOTS[:first]:
            # A chair's footprint is about the room a sweeper takes.
            if (
                self.apartment._furniture_position_error(
                    yard, "chair", x, y, 0, None, None
                )
                or self._snow_keeps_off(x, y, yard)
            ) or any(
                abs(view["x"] - x) * yard.width < SWEEP_APART * 100
                and abs(view["y"] - y) * yard.height < SWEEP_APART * 100
                for view in others
            ):
                continue
            visit["task"] = {
                "name": SWEEP,
                "event": None,
                "at": (x, y),
                "start": slot,
                "steps": (SWEEP,) * SWEEP_SLOTS,
            }
            return

    def _give_yard_chore(self, member, visit, item_id, slot, steps) -> None:
        visit["seat"] = None
        visit["task"] = {
            "name": None,
            "event": None,
            "item": item_id,
            "start": slot,
            "steps": steps,
            "role": 0,
            "pair": (member.id,),
        }

    def _lift_lid(self, item_id, slot, day, who, step) -> None:
        lids = getattr(self, "_lids", {})
        self._lids = {
            **lids,
            item_id: jangdok.after(lids.get(item_id), slot, day, who, step),
        }

    def _cover_yard_jars(self, yard, now: float, slot: int) -> None:
        """Put the lids on for rain or evening, once a tick, one jar at a time."""
        if slot == self._yard_cover_slot:
            return
        self._yard_cover_slot = slot
        local = self._yard_local(now)
        day = local.date().toordinal()
        wet = self._weather_condition() in feelings.WET_WEATHER
        if jangdok.airing(local.hour, wet) or self.notice_state.get("hazards"):
            return
        lids = getattr(self, "_lids", {})
        jar = next(
            (
                item
                for item in self._yard_pieces(yard.id, jangdok.JARS)
                if jangdok.is_open(lids.get(item.id), day)
            ),
            None,
        )
        if jar is None:
            return
        busy = self._outing_busy()
        # Whoever is out already goes first; else somebody steps out for it.
        out = [
            member
            for who, member in sorted(self.apartment.residents.items())
            if who in self._yard_visits
            and member.kind not in PET_KINDS
            and self._yard_may_stay(member, now)
        ]
        member = next(iter(out), None) or next(
            (
                member
                for _, member in sorted(self.apartment.residents.items())
                if member.kind not in PET_KINDS
                and self._yard_free_to_go(member, now, busy)
            ),
            None,
        )
        if member is None:
            return
        visit = self._yard_visits.setdefault(member.id, {"yard": yard.id})
        self._stop_yard_garden(member.id, now)
        # A builder of a snowman may be the one: what they were at is counted first.
        self._settle_snow(member.id)
        visit.pop("weather", None)
        visit["until"] = slot + 1
        self._lift_lid(jar.id, slot, day, member.id, jangdok.COVER)
        self._give_yard_chore(member, visit, jar.id, slot, (jangdok.COVER,))
        member.planned_activity = "rest"

    def _advance_yard_tasks(self, yard, now: float, slot: int) -> None:
        """Drop what cannot go on and note what has reached its last step."""
        for who, visit in self._yard_visits.items():
            task = visit.get("task")
            # The snowman has its own rules (snowman.py).
            if not task or task["name"] == SNOW_TASK:
                continue
            if "goal" in task:
                self._work_yard_garden(who, now)
                if not visit["task"]:
                    # Done, or its planter is gone: not much longer out here.
                    visit["until"] = min(visit["until"], slot + 2)
                continue
            if "ends" in task:
                if now >= task["ends"]:
                    visit["task"] = None
                continue
            if task["name"] == SWEEP:
                if slot >= task["start"] + len(task["steps"]):
                    visit["task"] = None
                continue
            item = self.apartment.furniture.get(task["item"])
            if (
                not item
                or item.room_id != yard.id
                or self._pretend_on_a_real_plant(task, item)
                # It takes both, to the end.
                or any(
                    (self._yard_visits.get(one, {}).get("task") or {}).get("item")
                    != task["item"]
                    for one in task["pair"]
                )
            ):
                visit["task"] = None
                continue
            if slot < task["start"] + len(task["steps"]) - 1 or task.get("done"):
                continue
            task["done"] = True
            if event := task["event"]:
                if task["role"] == 0 and not self._event_done(event, task["key"]):
                    pair = tuple(self.apartment.residents[one] for one in task["pair"])
                    self._finish_event(
                        event,
                        task["key"],
                        pair,
                        yard.id,
                        now,
                        self._yard_trail(task, item),
                    )
            elif item.kind in PLANT_STEPS:
                self._yard_tended[item.id] = self._yard_local(now).date().toordinal()

    def _pretend_on_a_real_plant(self, task, item) -> bool:
        """Whether this is tending that was begun before the pot was linked."""
        return task.get("steps") == PLANT_STEPS.get(item.kind) and bool(
            self.apartment.bindings.get(f"furniture:{item.id}")
        )

    def _yard_trail(self, task, item) -> list[dict]:
        """What the ticks of an event in the yard showed, from both of their tasks."""
        steps = [self._yard_visits[who]["task"]["steps"] for who in task["pair"]]
        return [
            {
                "cast": [
                    {
                        "id": who,
                        "step": own[index],
                        "activity": "rest" if own[index] in RESTING else "play",
                        "furniture_id": item.id,
                        "seat_index": role,
                        "x": item.x,
                        "y": item.y,
                    }
                    for role, (who, own) in enumerate(
                        zip(task["pair"], steps, strict=True)
                    )
                ]
            }
            for index in range(len(steps[0]))
        ]

    def _yard_doing(self, who: str, visit, now: float) -> dict[str, Any]:
        """What the view of a visitor shows in place of just sitting or standing."""
        stray = self._stray_yard
        if stray and who in stray["who"]:
            x, y = stray["who"][who]
            return {
                "activity": WATCH_STRAY,
                "x": x,
                "y": y,
                "furniture_id": None,
                "furniture_kind": None,
                "stray_at": list(stray["cat"]),
            }
        task = visit.get("task")
        if not task:
            return {}
        if task["name"] == SNOW_TASK:
            return self._snow_doing(visit, now)
        index = int(now // MOVEMENT_SECONDS) - task["start"]
        if "ends" in task:
            index = 0 if now < task["ends"] else 1
        if task["name"] == SWEEP:
            if not 0 <= index < len(task["steps"]):
                return {}
            x, y = task["at"]
            return {
                "activity": SWEEP,
                "x": x,
                "y": y,
                "furniture_id": None,
                "furniture_kind": None,
            }
        item = self.apartment.furniture.get(task["item"])
        if "goal" in task:
            goal = self.apartment.residents[who].creative.goal
            if (
                not item
                or item.room_id != visit["yard"]
                or not goal
                or goal.id != task["goal"]
                or goal.since_us is None
            ):
                return {}
            return {
                "activity": "create",
                "x": item.x,
                "y": item.y,
                "furniture_id": item.id,
                "furniture_kind": item.kind,
            }
        if (
            not 0 <= index < len(task["steps"])
            or not item
            or item.room_id != visit["yard"]
            or self._pretend_on_a_real_plant(task, item)
        ):
            return {}
        step = task["steps"][index]
        shown = {
            "activity": "rest" if step in RESTING else "play",
            "x": item.x,
            "y": item.y,
            "furniture_id": item.id,
            "furniture_kind": item.kind,
        }
        if task["event"]:
            peers = [one for one in task["pair"] if one != who]
            shown.update(
                shared_step=step,
                shared_id=item.id,
                shared_peer_id=peers[0] if peers else None,
                seat_index=task["role"],
            )
        elif step in ("water_plant", CHECK, CHEER):
            shown.update(activity=step, y=min(84, item.y + 14))
        else:
            shown.update(household_step=step)
        return shown

    def _yard_visitor(self, scene, now: float) -> bool:
        """Bring a stray visit over to whoever is free in the yard."""
        yard = self.apartment.yard
        stray = self._stray_yard
        guests = self._yard_guests(now) if yard else set()
        if stray and (not scene or stray["id"] != scene.id):
            stray = self._stray_yard = None
        if stray:
            stray["who"] = {
                who: at for who, at in stray["who"].items() if who in guests
            }
            if not stray["who"]:
                stray = self._stray_yard = None
        if (
            not scene
            or not guests
            or scene.phase != "active"
            or not scene.started + 5 <= now < scene.ends - 5
            or not self._stray_may_come()
        ):
            return stray is not None
        free = sorted(
            (
                who
                for who in guests
                # Whoever only sweeps leaves off for the cat.
                if not self._yard_visits[who].get("weather")
                and (self._yard_visits[who].get("task") or {}).get("name", SWEEP)
                == SWEEP
                and not (stray and who in stray["who"])
            ),
            key=lambda who: (self.apartment.residents[who].kind in PET_KINDS, who),
        )
        views = {view["id"]: view for view in self._yard_views(now)}
        for who in free:
            x, y = views[who]["x"], views[who]["y"]
            if stray is None:
                cat = self._cat_spot(yard, x, y, scene.level)
                if cat is None:
                    return False
                stray = self._stray_yard = {"id": scene.id, "cat": cat, "who": {}}
            stray["who"][who] = (x, y)
            self._see_visitor(scene, who, now)
        return stray is not None

    def _cat_spot(self, yard, x: int, y: int, level: int):
        """A clear spot beside a visitor, nearer the more familiar the cat is."""
        far = CAT_DISTANCE[min(level, len(CAT_DISTANCE) - 1)]
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, 1)):
            cat = (
                round(x + dx * far * 100 / yard.width),
                round(y + dy * far * 100 / yard.height),
            )
            if not self.apartment._furniture_position_error(
                yard, "plant", *cat, 0, None, None
            ) and not self._snow_keeps_off(*cat, yard):
                return cat
        return None

    def _mark_yard_visitor(self, events: dict[str, Any], now: float) -> None:
        """Tell screens where in the yard the cat is, while somebody still watches."""
        stray = self._stray_yard
        if not stray or not stray["who"].keys() & self._yard_guests(now):
            return
        for scene in events["active"]:
            if scene["id"] == stray["id"]:
                x, y = stray["cat"]
                scene["yard"] = {"room_id": self.apartment.yard.id, "x": x, "y": y}


def _idle(visit, slot: int) -> bool:
    """Whether a visitor has nothing to do, or has done it."""
    task = visit.get("task")
    # A broom is put down at once.
    return (
        not task
        or task["name"] == SWEEP
        or (
            not task.keys() & {"goal", "ends"}
            and slot >= task["start"] + len(task["steps"])
        )
    )


def _name(event) -> str:
    return getattr(event, "name", "pyeongsang")
