"""Short-lived debug state projected exclusively from detached JSON."""

import asyncio
import json
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime, timedelta
from time import monotonic
from typing import TYPE_CHECKING
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError

from .diagnostic_planner import replay_plans
from .diagnostic_simulation import DAY_STEPS, replay
from .world_events import RULES

if TYPE_CHECKING:
    from .diagnostic_world import Observation

TTL = timedelta(minutes=5)
MAX_CLONES = 8
MAX_SECONDS = 1.0


@dataclass(slots=True)
class Clone:
    """Frozen source time, with independently editable needs and active events."""

    id: str
    expires_at: datetime
    revision: str
    observed_at: str
    rooms: set[str]
    needs: dict[str, dict[str, int]]
    events: list[dict]
    routines: dict[str, dict]
    layout: dict

    def apply(self, name: str, args: dict) -> dict:
        """Return only detached values, never a reference into this copy."""
        if args.get("revision", self.revision) != self.revision:
            raise HomeAssistantError("revision_changed")
        data = {"clone_id": self.id, "expires_at": self.expires_at.isoformat()}
        if who := args.get("resident_id"):
            if who not in self.needs:
                raise HomeAssistantError("not_found")
            if name == "simulate":
                return data
            if name == "set_needs":
                self.needs[who].update(args["needs"])
            data.update(resident_id=who, needs=self.needs[who].copy())
        if name == "trigger_event":
            room, kind = args["room_id"], args["kind"]
            if room not in self.rooms:
                raise HomeAssistantError("not_found")
            # As in the world clock, allow one background and one foreground scene.
            if any(
                (e["kind"] == "rainbow") == (kind == "rainbow") for e in self.events
            ):
                raise HomeAssistantError("event_conflict")
            end = datetime.fromisoformat(self.observed_at) + timedelta(
                seconds=RULES[kind][0]
            )
            self.events.append(
                {
                    "id": uuid4().hex[:16],
                    "kind": kind,
                    "room_id": room,
                    "target_id": room,
                    "phase": "arrival",
                    "expires_at": end.isoformat(),
                }
            )
        data["events"] = deepcopy(self.events)
        return data


class DebugClones:
    """One copy per administrator within one loaded world, bounded across users."""

    def __init__(self):
        self._running = False
        self._copies: dict[str, Clone] = {}

    def clear(self):
        self._copies.clear()

    def prune(self, now: datetime):
        for owner, clone in list(self._copies.items()):
            if now >= clone.expires_at:
                del self._copies[owner]

    def create(self, owner: str, sample: Observation, now: datetime) -> Clone:
        self.prune(now)
        if owner not in self._copies and len(self._copies) >= MAX_CLONES:
            raise HomeAssistantError("clone_limit")
        views = json.loads(sample.payload)
        clone = Clone(
            uuid4().hex,
            now + TTL,
            sample.revision,
            sample.observed_at,
            {r["id"] for r in views["get_world"] if r["type"] == "room"},
            {who: r["needs"] for who, r in views["get_resident"].items()},
            [e for e in views["get_events"] if e["phase"] != "cooldown"],
            views["routines"],
            views["layout"],
        )
        self._copies[owner] = clone
        return clone

    def get(self, owner: str, clone_id: str, now: datetime) -> Clone:
        self.prune(now)
        clone = self._copies.get(owner)
        if clone is None or clone.id != clone_id:
            raise HomeAssistantError("clone_unavailable")
        return clone

    async def simulate(self, owner: str, clone: Clone, args: dict) -> dict:
        """Admit one run per world. Never discard a replacement on late cleanup."""
        who = args["resident_id"]
        completed = False
        admitted = False
        try:
            if self._running or args["steps"] > DAY_STEPS:
                raise HomeAssistantError("simulation_limit")
            self._running = admitted = True
            full = args["mode"] == "full"
            limit = 5.0 if full else MAX_SECONDS
            deadline = monotonic() + limit
            async with asyncio.timeout(limit):
                if full:
                    result = await replay_plans(clone, args)
                else:
                    result = await replay(
                        clone.observed_at, clone.needs[who], clone.routines[who], args
                    )
            if monotonic() >= deadline:
                raise HomeAssistantError("simulation_limit")
            completed = True
            return result
        except TimeoutError:
            raise HomeAssistantError("simulation_limit") from None
        finally:
            if admitted:
                self._running = False
            if not completed and self._copies.get(owner) is clone:
                del self._copies[owner]
