"""Household scenes that can use the participants left after conversations."""

from ..diagnostic_behavior import checkpoint
from ..paper import plan_paper
from ..parcel import plan_parcel
from ..resident_spacing import separate_targets
from ..sofa_ball import plan_ball

WINDOW_STAND_BACK = 0.55
# Allow the widest resident (fox) to turn and watch without overlapping a peer.
WATCH_RADIUS = 0.25
CAT_NOTICE_DISTANCE = 1.6


def bird_spots(home, space, win, lamp):
    """Find clear floor on the room side, in the same units as resident routes."""
    horizontal = win.side in ("north", "south")
    depth = space.height if horizontal else space.width
    back = (
        WINDOW_STAND_BACK
        if win.side in ("north", "west")
        else depth - WINDOW_STAND_BACK
    )
    center = win.offset + 0.5
    blockers = []
    for item in (*home.floor_items(), lamp):
        if (
            not item
            or item.room_id != space.id
            or home._placement_layer(item.kind) != "floor"
        ):
            continue
        width, height = home._furniture_footprint(
            space, item.kind, home.rotations.get(item.id, 0)
        )
        blockers.append(
            (
                item.x * space.width / 100,
                item.y * space.height / 100,
                width / 2 + WATCH_RADIUS,
                height / 2 + WATCH_RADIUS,
            )
        )

    spots = []
    for along in (center, center - 0.5, center + 0.5):
        x, y = (along, back) if horizontal else (back, along)
        if min(x, y, space.width - x, space.height - y) < WATCH_RADIUS:
            continue
        if any(abs(x - bx) < dx and abs(y - by) < dy for bx, by, dx, dy in blockers):
            continue
        spots.append((100 * x / space.width, 100 * y / space.height))

    return spots


def watch_bird(home, lamp, scene, awake, urgent, plans, confirms):
    """Offer two free spots after ordinary claims. Only a tick takes on a new watcher."""
    win = home.openings.get(scene.target)
    if not win or win.room_id != scene.room or win.kind != "window":
        return
    space = home.spaces[scene.room]
    spots = bird_spots(home, space, win, lamp)

    def distance(plan, spot):
        return (
            ((plan["x"] - spot[0]) * space.width / 100) ** 2
            + ((plan["y"] - spot[1]) * space.height / 100) ** 2
        ) ** 0.5

    roles = {who: role for role, who in scene.roles.items()}
    available = ["lead", "companion"]
    for member, plan in sorted(
        awake,
        key=lambda pair: (
            pair[0].id not in roles,
            pair[0].kind != "cat",
            pair[0].id,
        ),
    ):
        if not available or not spots:
            break
        if (
            plan["current_room_id"] != scene.room
            or member.id in urgent
            or plan["social_peer_id"]
            or plan["player"]["reaction"]
            or plan["furniture_id"]
            or plan["activity"] not in ("rest", "window", "play", "groom")
            or (not confirms and member.id not in roles)
            or (member.kind == "cat" and distance(plan, spots[0]) > CAT_NOTICE_DISTANCE)
        ):
            continue
        for spot in spots:
            if any(
                other is not plan
                and other["current_room_id"] == scene.room
                and distance(other, spot) < 2 * WATCH_RADIUS - 1e-9
                for other in plans
            ):
                continue
            role = roles.get(member.id, available[0])
            available.remove(role)
            plan.update(
                activity="window",
                opening_id=win.id,
                x=spot[0],
                y=spot[1],
                event_id=scene.id,
                event_role=role,
            )
            break


def world_events(runtime, tick, awake, urgent, result, decisions):
    now, event_tick = tick.now, tick.event_tick
    runtime._parcel = plan_parcel(
        runtime.apartment, runtime._placed_lamp(), awake, urgent, result, now
    )
    for scene in runtime.events.active:
        if scene.kind == "ball" and scene.started + 5 <= now < scene.ends:
            plan_ball(
                runtime.apartment,
                runtime._placed_lamp(),
                awake,
                urgent,
                result,
                scene,
                True,
                event_tick,
            )
        if (
            scene.kind == "paper"
            and scene.phase in ("active", "collecting", "returning")
            and scene.started + 5 <= now < scene.ends
        ):
            plan_paper(
                runtime.apartment,
                runtime._placed_lamp(),
                awake,
                urgent,
                result,
                scene,
                event_tick,
                now,
            )
        if (
            scene.kind == "parcel"
            and scene.phase != "arrival"
            and scene.started + 5 <= now < scene.ends
        ):
            plan_parcel(
                runtime.apartment,
                runtime._placed_lamp(),
                awake,
                urgent,
                result,
                now,
                scene=scene,
                commit=event_tick,
            )
        if (
            scene.kind == "bird"
            and scene.phase == "active"
            and scene.transition <= now < scene.ends
        ):
            watch_bird(
                runtime.apartment,
                runtime._placed_lamp(),
                scene,
                awake,
                urgent,
                result,
                event_tick,
            )
        checkpoint(decisions, scene.kind + "_event", result)
    separate_targets(runtime.apartment, result, runtime._placed_lamp())
