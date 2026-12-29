"""Detached, allow-listed observations from the normal server tick."""

import json
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import TYPE_CHECKING, Any
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError

from . import outings, shade
from .const import ROOM_ID
from .diagnostic_behavior import MAX_DECISIONS
from .diagnostic_occupancy import inspect_occupancy, occupancy_inputs
from .media import stored
from .room_perception import normalize_temperature

if TYPE_CHECKING:
    from .room import RoomRuntime


def _utc(at: float) -> str:
    return datetime.fromtimestamp(at, UTC).isoformat()


def _history(room):
    for index, visit in enumerate(room.yard_history):
        yield {
            "id": f"yard:{index:03d}",
            "source": "yard",
            "kind": "yard_visit",
            "at": _utc(visit["at"]),
            "resident_ids": [visit["resident_id"]],
            "room_id": visit["room_id"],
            "activities": visit["activities"],
        }
    for source, rows in (("journal", room.journal), ("memory", room.memories)):
        for index, row in enumerate(rows):
            at = row.get("last_at", row.get("at"))
            if type(at) not in (int, float) or not 0 <= at < 253402300800:
                continue
            people = row.get("resident_ids") or [
                row.get("resident_id"),
                row.get("peer_id"),
            ]
            kind = row.get("kind") or row.get("event")
            if not isinstance(kind, str) or not isinstance(people, list):
                continue
            yield {
                "id": f"{source}:{row.get('id', index)}",
                "source": source,
                "kind": kind,
                "at": _utc(at),
                "resident_ids": [who for who in people if isinstance(who, str) and who],
                "room_id": row.get("room_id"),
            }


def _events(room):
    home = room.apartment
    for scene in room.events.active:
        yield {
            "id": scene.id,
            "kind": scene.kind,
            "room_id": scene.room,
            "target_id": scene.target,
            "phase": scene.phase,
            "expires_at": _utc(scene.ends),
        }
    for key, until in room.events.cooldowns.items():
        kind, _, target = key.partition(":")
        item = (
            home.openings.get(target) if kind == "bird" else home.furniture.get(target)
        )
        yield {
            "id": f"cooldown:{kind}:{target}",
            "kind": kind,
            "room_id": target if kind == "paper" else item.room_id if item else None,
            "target_id": target or None,
            "phase": "cooldown",
            "expires_at": _utc(until),
        }


def _bound_objects(room):
    home = room.apartment
    if room.onboarding.light_id:
        yield (
            "furniture",
            "lamp",
            room.lamp_room_id or ROOM_ID,
            room.onboarding.light_id,
        )
    for fixture in home.lights.values():
        if fixture.entity_id:
            yield "fixture", fixture.id, fixture.room_id, fixture.entity_id
    for key, entity_id in home.bindings.items():
        category, _, target = key.partition(":")
        objects = home.furniture if category == "furniture" else home.openings
        if category == "shade":
            target = shade.split_target(target)[0]
        if obj := objects.get(target):
            yield category, obj.id, obj.room_id, entity_id


def _bindings(room, now):
    for category, object_id, room_id, entity_id in _bound_objects(room):
        state = room.hass.states.get(entity_id)
        stale = None
        if (
            category == "furniture"
            and (obj := room.apartment.furniture.get(object_id))
            and obj.kind == "thermometer"
        ):
            reading = normalize_temperature(state, now)
            stale = reading.valid and reading.is_stale()
        yield {
            "id": object_id,
            "type": category,
            "room_id": room_id,
            "domain": entity_id.partition(".")[0],
            "available": state is not None
            and state.state not in ("unknown", "unavailable", ""),
            "stale": stale,
        }


@dataclass(frozen=True, slots=True)
class Observation:
    """JSON detaches every nested value and gives each reader its own copy."""

    revision: str
    observed_at: str
    payload: str


def _shelter(room, member):
    """The room somebody got away from, why and since when, while they stay away.

    For somebody linked to a real person the time is left out: it would say when that
    person came home (see family.py).
    """
    dated = member.id not in room.family_links
    if hold := member.refuge:
        return {
            "room_left": hold.get("origin"),
            "cause": hold.get("axis"),
            "since": _utc(hold["at"]) if dated and hold.get("at") else None,
        }
    if hold := room._air_holds.get(member.id):
        return {
            "room_left": hold["origin"],
            "cause": "stuffy",
            "since": _utc(hold["at"]) if dated else None,
        }
    return None


def observe(room: RoomRuntime, now: float, plans: list[dict], decisions) -> Observation:
    """Project the committed plan without evaluating residents or advancing time."""
    home = room.apartment
    world = [
        {
            "type": "room",
            "id": s.id,
            "room_id": s.id,
            "name": s.name or s.kind,
            "kind": s.kind,
            "x": s.x,
            "y": s.y,
        }
        for s in home.spaces.values()
    ]
    if not room.lamp_hidden:
        x, y = room.lamp_position or (None, None)
        world.append(
            {
                "type": "furniture",
                "id": "lamp",
                "kind": "lamp",
                "name": "lamp",
                "room_id": room.lamp_room_id or ROOM_ID,
                "x": x,
                "y": y,
            }
        )
    world.extend(
        {
            "type": "furniture",
            "id": f.id,
            "room_id": f.room_id,
            "name": home.labels.get(f"furniture:{f.id}", f.kind),
            "kind": f.kind,
            "x": f.x,
            "y": f.y,
            # Laid out for an event (event_props.py); not part of the saved layout.
            **({"temporary": True} if f.id in home.props else {}),
        }
        for f in (*home.furniture.values(), *home.props.values())
    )
    window_rooms = {
        op.room_id
        for op in home.openings.values()
        if op.kind in ("window", "patio_door")
    }
    routines = {}
    residents = {}
    relationships = {}
    history = sorted(_history(room), key=lambda row: row["at"])
    latest = {}
    for row in history:
        if len(row["resident_ids"]) == 2:
            latest[frozenset(row["resident_ids"])] = {
                "at": row["at"],
                "kind": row["kind"],
            }
    for plan in plans:
        member = home.residents[plan["id"]]
        world.append(
            {
                "type": "resident",
                "id": member.id,
                "name": member.name,
                "kind": member.kind,
                "room_id": plan["current_room_id"],
                "x": plan["x"],
                "y": plan["y"],
            }
        )
        routines[member.id] = {
            "kind": member.kind,
            "personality": member.personality,
            "habits": {k: member.habits.get(k, 0) for k in ("play", "cook")},
            "window": plan["current_room_id"] in window_rooms,
        }
        residents[member.id] = {
            "resident_id": member.id,
            "assigned_room_id": member.room_id,
            "current_room_id": plan["current_room_id"],
            "activity": stored(plan["activity"]),
            "idle_step": plan.get("idle_step"),
            **({"yard_step": plan["yard_step"]} if plan.get("yard_step") else {}),
            "furniture_id": plan.get("furniture_id"),
            "opening_id": plan.get("opening_id"),
            "event_id": plan.get("event_id"),
            "social_peer_id": plan.get("social_peer_id"),
            "ball_partner_id": plan.get("ball_partner_id"),
            "needs": plan["needs"],
            "reaction": plan["player"]["reaction"],
            "shelter": _shelter(room, member),
        }
        relationships[member.id] = [
            {
                "id": peer,
                "affinity_seconds": member.affinity.get(peer),
                "last_interaction": latest.get(frozenset((member.id, peer))),
            }
            for peer in home.residents
            if peer != member.id
            and (peer in member.affinity or frozenset((member.id, peer)) in latest)
        ]
    # Whoever is out has no plan and no place; they are still a resident.
    for member in home.residents.values():
        if outings.at_home(member, now):
            continue
        world.append(
            {
                "type": "resident",
                "id": member.id,
                "name": member.name,
                "kind": member.kind,
                "room_id": None,
                "x": None,
                "y": None,
            }
        )
        routines[member.id] = {
            "kind": member.kind,
            "personality": member.personality,
            "habits": {k: member.habits.get(k, 0) for k in ("play", "cook")},
            "window": False,
        }
        residents[member.id] = {
            "resident_id": member.id,
            "assigned_room_id": member.room_id,
            "current_room_id": None,
            "activity": outings.FAMILY_AWAY
            if outings.real_stage(member, now)
            else outings.AWAY,
            "idle_step": None,
            "furniture_id": None,
            "opening_id": None,
            "event_id": None,
            "social_peer_id": None,
            "ball_partner_id": None,
            "needs": {
                key: round(getattr(member, key))
                for key in ("energy", "hunger", "fun", "comfort")
            },
            "reaction": None,
            "shelter": None,
        }
        relationships[member.id] = []
    revision = uuid4().hex
    at = _utc(now)
    # A dated decision of somebody linked to a real person would say when that
    # person went out and came home, so none is kept for them (see family.py).
    linked = room.family_links
    history_by_resident = {
        who: room.decision_history[who]
        for who in residents
        if who not in linked and who not in decisions and who in room.decision_history
    }
    for who, decision in decisions.items():
        if who in linked:
            continue
        previous = room.decision_history.get(who, [])
        history_by_resident[who] = [
            decision.export(who, revision, at),
            *previous[: MAX_DECISIONS - 1],
        ]
    sample = Observation(
        revision,
        at,
        json.dumps(
            {
                "get_world": world,
                "play_plans": [
                    {
                        **{
                            k: p[k]
                            for k in (
                                "id",
                                "kind",
                                "current_room_id",
                                "x",
                                "y",
                                "activity",
                                "furniture_id",
                            )
                        },
                        "activity": stored(p["activity"]),
                        "player": {"reaction": p["player"]["reaction"]},
                        **{
                            k: bool(p.get(k))
                            for k in (
                                "ball_step",
                                "event_id",
                                "social_peer_id",
                                "coping",
                                "reaction",
                                "pet_step",
                                "shared_step",
                            )
                        },
                    }
                    for p in plans
                ],
                "occupancy": occupancy_inputs(room, plans, now),
                "get_resident": residents,
                "routines": routines,
                "layout": {
                    "spaces": [
                        dict(
                            id=s.id,
                            kind=s.kind,
                            x=s.x,
                            y=s.y,
                            width=s.width,
                            height=s.height,
                        )
                        for s in home.spaces.values()
                    ],
                    "furniture": [
                        dict(id=f.id, kind=f.kind, room_id=f.room_id, x=f.x, y=f.y)
                        for f in home.furniture.values()
                    ],
                    "openings": [
                        dict(
                            id=o.id,
                            kind=o.kind,
                            room_id=o.room_id,
                            side=o.side,
                            offset=o.offset,
                        )
                        for o in home.openings.values()
                    ],
                    "bowls": home.bowls,
                    "rotations": home.rotations,
                    "profiles": {
                        m.id: dict(
                            kind=m.kind,
                            room_id=m.room_id,
                            personality=m.personality,
                            traits=m.traits,
                            preferences=m.preferences,
                            habits=m.habits,
                        )
                        for m in home.residents.values()
                    },
                },
                "explain_behavior": history_by_resident,
                "get_relationships": relationships,
                "get_events": list(_events(room)),
                "get_memories": history,
                "get_bindings": list(_bindings(room, now)),
            },
            allow_nan=False,
        ),
    )
    room.decision_history = history_by_resident
    return sample


def _page(rows, revision, name, args):
    rows.sort(key=lambda row: (row["id"], row.get("type", "")))
    limit = args.get("limit", 10)
    filters = {
        k: v for k, v in args.items() if k not in ("revision", "cursor", "limit")
    }
    digest = sha256(json.dumps([name, filters], sort_keys=True).encode()).hexdigest()[
        :20
    ]
    start = 0
    if cursor := args.get("cursor"):
        token, _, rest = cursor.partition(".")
        if token != revision:
            raise HomeAssistantError("revision_changed")
        signature, _, offset = rest.partition(".")
        if (
            signature != digest
            or not offset.isdecimal()
            or not 0 < int(offset) < len(rows)
        ):
            raise HomeAssistantError("invalid_arguments")
        start = int(offset)
    end = start + limit
    return {
        "items": rows[start:end],
        "next_cursor": f"{revision}.{digest}.{end}" if end < len(rows) else None,
    }


def query(sample: Observation, name: str, args: dict) -> dict[str, Any]:
    """Resolve IDs and page only within one observation."""
    if args.get("revision", sample.revision) != sample.revision:
        raise HomeAssistantError("revision_changed")
    views = json.loads(sample.payload)
    who = args.get("resident_id")
    if who and who not in views["get_resident"]:
        raise HomeAssistantError("not_found")
    if name == "get_daily_summary":
        since = (
            datetime.fromisoformat(sample.observed_at) - timedelta(days=1)
        ).isoformat()
        history = [
            r for r in views["get_memories"] if not who or who in r["resident_ids"]
        ]
        # Journal timestamps are stored rounded to tenths, including this tick.
        end = max(
            sample.observed_at,
            _utc(round(datetime.fromisoformat(sample.observed_at).timestamp(), 1)),
        )
        recent = [r for r in history if since <= r["at"] <= end]
        visits = [r for r in recent if r["source"] == "yard"]
        return {
            "since": since,
            "activities": dict(
                Counter(
                    r["activity"]
                    for r in views["get_resident"].values()
                    if not who or who == r["resident_id"]
                )
            ),
            "yard_visits": len(visits),
            "yard_activities": dict(
                Counter(a for v in visits for a in v["activities"])
            ),
            "retained": {
                source: dict(
                    Counter(r["kind"] for r in recent if r["source"] == source)
                )
                for source in ("journal", "memory")
            },
            "start": recent[0]["at"] if recent else None,
            "end": recent[-1]["at"] if recent else None,
            "truncated": any(
                not any(r["source"] == source and r["at"] <= since for r in history)
                for source in ("journal", "memory", "yard")
                if source != "yard" or any(row["source"] == "yard" for row in history)
            ),
        }
    if name in ("get_occupancy", "validate_world"):
        rows = inspect_occupancy(views)[name]
        if fid := args.get("furniture_id"):
            rows = [r for r in rows if r["furniture_id"] == fid]
            if not rows:
                raise HomeAssistantError("not_found")
    else:
        rows = views[name]
    if name == "explain_behavior":
        for record in rows.get(who, []):
            if (
                "decision_id" not in args
                or args["decision_id"] == record["decision_id"]
            ):
                return record
        raise HomeAssistantError("trace_unavailable")
    if name == "get_resident":
        return rows[who]
    if name == "get_relationships":
        rows = rows[who]
    if room_id := args.get("room_id"):
        if not any(
            r["type"] == "room" and r["id"] == room_id for r in views["get_world"]
        ):
            raise HomeAssistantError("not_found")
        rows = [r for r in rows if r["room_id"] == room_id]
    if kind := args.get("kind"):
        rows = [r for r in rows if r["kind"] == kind]
    if term := args.get("query"):
        rows = [
            r
            for r in rows
            if any(term.casefold() in r[k].casefold() for k in ("id", "kind", "name"))
        ]
    if name != "get_memories":
        return _page(rows, sample.revision, name, args)
    if who:
        rows = [r for r in rows if who in r["resident_ids"]]
    if source := args.get("source"):
        rows = [r for r in rows if r["source"] == source]
    first = rows[0]["at"] if rows else None
    since = args.get("since")
    if since:
        try:
            stamp = datetime.fromisoformat(since)
            if stamp.tzinfo is None:
                raise ValueError
            since = stamp.astimezone(UTC).isoformat()
        except ValueError, OverflowError:
            raise HomeAssistantError("invalid_arguments") from None
        rows = [r for r in rows if r["at"] >= since]
    # Read the two ends in time first: paging sorts these rows by ID in place.
    start = rows[0]["at"] if rows else None
    end = rows[-1]["at"] if rows else None
    return {
        **_page(rows, sample.revision, name, args),
        "start": start,
        "end": end,
        "truncated": first is None or bool(since and since < first),
    }
