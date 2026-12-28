"""Inspect committed targets and reservations without replaying the planner."""

from datetime import UTC, datetime

from .const import SNOW_TASK
from .planner.const import WAKE_ALARM
from .planner.seats import SEAT_COUNTS


def occupancy_inputs(room, plans, now):
    """Copy only additional fields needed to interpret resident and event IDs."""
    throw = room._throw
    return {
        "now": now,
        "openings": list(room.apartment.openings),
        "steps": {
            p["id"]: {
                key: p.get(key)
                for key in ("seat_index", "ball_step", "pet_step", "pet_partner_id")
            }
            for p in plans
        },
        "reservations": list(_reservations(room.events.active, throw)),
    }


def _reservations(scenes, throw):
    for scene in scenes:
        if scene.kind == "ball":
            yield {
                "source": "sofa_event",
                "event_id": scene.id,
                "room_id": scene.room,
                "furniture_id": scene.target,
                "resident_id": scene.ball["pet"],
                "sofa_id": scene.ball["sofa"],
                "roles": scene.roles,
                "started": scene.started,
                "ends": scene.ends,
            }
    if throw:
        yield {
            "source": "direct_throw",
            "room_id": throw["room"],
            "furniture_id": throw["target"],
            "resident_id": throw["pet"],
            "started": throw["started"],
            "ends": throw["ends"],
        }


def _shared_pair(claims, kind):
    """Require complementary roles and reciprocal IDs on this exact seat."""
    if len(claims) != 2:
        return False
    a, b = claims
    if (
        a.get("partner_id") != b["resident_id"]
        or b.get("partner_id") != a["resident_id"]
    ):
        return False
    steps = {a.get("step"), b.get("step")}
    if kind == "pet_ball":
        return steps in ({"chase", "throw"}, {"fetch", "wait"})
    return steps in {
        "cat_wand": ({"wave", "pounce"},),
        "dog_cushion": ({"stroke", "nuzzle"},),
        "pet_brush": ({"brush", "brushed"},),
        "leash_stand": ({"show_leash", "leash_wag"}, {"clip_leash", "leash_sit"}),
    }.get(kind, ())


def inspect_occupancy(views):
    """Build both views from one detached observation, including empty seats."""
    inputs = views["occupancy"]
    residents = views["get_resident"]
    world = views["get_world"]
    rooms = {r["id"] for r in world if r["type"] == "room"}
    furniture = {r["id"]: r for r in world if r["type"] == "furniture"}
    events = {e["id"]: e for e in views["get_events"] if e["phase"] != "cooldown"}
    seats = {}
    issues = []

    def report(code, room_id, **evidence):
        issues.append(
            {
                "id": f"{code}:{len(issues):04}",
                "code": code,
                "room_id": room_id,
                **evidence,
            }
        )

    def check(room_id, field, target, collection, **owner):
        if target is not None and target not in collection:
            report("invalid_reference", room_id, field=field, target_id=target, **owner)

    for fid, item in furniture.items():
        room_id = item["room_id"]
        check(room_id, "room_id", room_id, rooms, furniture_id=fid)
        seats[fid] = [
            {
                "id": f"{fid}:{index}",
                "room_id": room_id,
                "furniture_id": fid,
                "seat_index": index,
                "occupants": [],
                "reservations": [],
            }
            for index in range(
                2 if item["kind"] == SNOW_TASK else SEAT_COUNTS.get(item["kind"], 1)
            )
        ]

    targets = {
        "bird": inputs["openings"],
        "stray": inputs["openings"],
        "fledge": inputs["openings"],
        "rainbow": rooms,
        "parcel": rooms,
    }
    for event_id, event in events.items():
        room_id = event["room_id"]
        check(room_id, "room_id", room_id, rooms, event_id=event_id)
        check(
            room_id,
            "target_id",
            event["target_id"],
            targets.get(event["kind"], furniture),
            event_id=event_id,
        )

    for who, resident in residents.items():
        if who not in inputs["steps"]:
            continue  # Out of the house: no plan, so nothing is occupied.
        room_id = resident["current_room_id"]
        step = inputs["steps"][who]
        for field, collection in (
            ("assigned_room_id", rooms),
            ("current_room_id", rooms),
            ("opening_id", inputs["openings"]),
            ("event_id", events),
            ("social_peer_id", residents),
            ("ball_partner_id", residents),
            ("furniture_id", furniture),
        ):
            check(room_id, field, resident[field], collection, resident_id=who)
        check(
            room_id,
            "pet_partner_id",
            step["pet_partner_id"],
            residents,
            resident_id=who,
        )
        fid = resident["furniture_id"]
        if fid not in seats:
            continue
        # A ringing clock is a shared signal, not a destination.
        if (
            resident["activity"] == WAKE_ALARM
            and furniture[fid]["kind"] == "alarm_clock"
        ):
            continue
        places = seats[fid]
        index = step["seat_index"]
        if index is not None:
            if type(index) is not int or not 0 <= index < len(places):
                report(
                    "invalid_seat",
                    room_id,
                    resident_id=who,
                    furniture_id=fid,
                    seat_index=index,
                )
                continue
            places = [places[index]]
        # No index on a multi-seat target denotes a whole-piece claim.
        claim = {"resident_id": who, "source": "plan", "activity": resident["activity"]}
        if step["ball_step"]:
            claim.update(
                source="ball_play",
                step=step["ball_step"],
                partner_id=resident["ball_partner_id"],
            )
        elif step["pet_step"]:
            claim.update(
                source="pet_play",
                step=step["pet_step"],
                partner_id=step["pet_partner_id"],
            )
        for place in places:
            place["occupants"].append(claim)

    for reservation in inputs["reservations"]:
        start, end = reservation["started"], reservation["ends"]
        room_id = reservation["room_id"]
        fid = reservation["furniture_id"]
        evidence = {
            k: v
            for k, v in reservation.items()
            if k not in ("started", "ends", "room_id")
        }
        evidence["expires_at"] = datetime.fromtimestamp(end, UTC).isoformat()
        check(
            room_id,
            "resident_id",
            reservation["resident_id"],
            residents,
            furniture_id=fid,
            source=reservation["source"],
        )
        if "sofa_id" in reservation:
            for role, actor in reservation["roles"].items():
                check(room_id, role, actor, residents, event_id=reservation["event_id"])
            check(
                room_id,
                "sofa_id",
                reservation["sofa_id"],
                furniture,
                event_id=reservation["event_id"],
            )
        else:
            check(
                room_id,
                "furniture_id",
                fid,
                furniture,
                resident_id=reservation["resident_id"],
            )
            check(room_id, "room_id", room_id, rooms, furniture_id=fid)
        if end <= inputs["now"]:
            report("expired_reservation", room_id, **evidence)
        elif start <= inputs["now"] and fid in seats:
            seats[fid][0]["reservations"].append(evidence)

    rows = []
    for fid, places in seats.items():
        for place in places:
            rows.append(place)
            claims = place["occupants"]
            reservations = place["reservations"]
            if len(claims) + len(reservations) > 1 and (
                reservations or not _shared_pair(claims, furniture[fid]["kind"])
            ):
                report(
                    "duplicate_occupancy",
                    place["room_id"],
                    furniture_id=fid,
                    seat_index=place["seat_index"],
                    occupants=claims,
                    reservations=reservations,
                )
    return {"get_occupancy": rows, "validate_world": issues}
