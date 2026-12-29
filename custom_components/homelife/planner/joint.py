"""Participants and ordered changes to individual plans for shared activities."""

from dataclasses import dataclass, field

from .. import (
    birthday,
    chores,
    christmas,
    comforts,
    feelings,
    outings,
    pet_care,
    together,
)
from ..diagnostic_behavior import checkpoint
from ..event_sites import clear_sites, occupied_site
from ..routine import connected
from ..welcome import ACTIONS as WELCOME_ACTIONS
from . import joint_events, shared
from .const import EVENT_LEAVES, RUG_KINDS
from .rules import devices as device_rule
from .rules import pets as pet_rule
from .seats import _Seats

# What is left for something with a friend, or for one of the things to enjoy alone.
SHARED_LEAVES = EVENT_LEAVES - chores.PACED - {"listen"}


@dataclass(slots=True)
class Participants:
    """Keep the order of individual decisions. Eligibility differs by activity."""

    awake: list = field(default_factory=list)
    shared: list = field(default_factory=list)
    events: list = field(default_factory=list)
    pets: list = field(default_factory=list)
    urgent: set = field(default_factory=set)
    game_candidates: set = field(default_factory=set)
    ball_people: dict = field(default_factory=dict)
    ball_views: dict = field(default_factory=dict)


def open_to_joint(
    group,
    who,
    view,
    *,
    activity,
    furniture_kind,
    current_room_id,
    coping,
    pet_bed_step,
    cat_tree_step,
    cat_prop_step,
    care_step,
    leisure_step,
    ball_role,
    leisure_pick,
    reason,
    event_start,
    opening_id,
    cat_phase,
    balls,
):
    """Register only the ways in which this resident can still take part."""
    member = who.member
    pinned, reaction, climate_axis = who.pinned, who.reaction, who.climate_axis
    urgent_sleep, urgent_food, urgent_fun = (
        who.urgent_sleep,
        who.urgent_food,
        who.urgent_fun,
    )
    if (
        not pinned
        and not reaction
        and not coping
        and activity not in WELCOME_ACTIONS
        and activity not in outings.ACTIVITIES
        and activity
        not in (
            "sleep",
            "nap",
            "bathe",
            "shower",
            "toilet",
            "warm_floor",
            "create",
        )
        and furniture_kind != "dog_cushion"
        and pet_bed_step != "stretch"
        and cat_tree_step is None
        and cat_prop_step is None
        and care_step is None
        and leisure_step is None
        and ball_role is None
    ):
        if view.get("computer_mode") == "launch":
            return
        group.awake.append((member, view))
        if (
            leisure_pick
            and (member.kind == "mori" or member.kind.startswith("person_"))
            and not (
                urgent_sleep or urgent_food or urgent_fun or climate_axis or opening_id
            )
            and activity in ("rest", "play", "computer")
        ):
            group.game_candidates.add(member.id)
        if (
            leisure_pick
            and member.kind.startswith("person_")
            # A book or the computer waits for a friend: they are gone back to.
            and activity in SHARED_LEAVES
            and not (urgent_sleep or urgent_food or urgent_fun or climate_axis)
        ):
            group.shared.append((member, view))
        # It starts from idle picks only; a book is put down for it.
        if reason == "shared_event" or (
            event_start
            and reason in ("leisure", "keep_choice")
            and activity in EVENT_LEAVES
        ):
            group.events.append((member, view))
        if urgent_sleep or urgent_food or urgent_fun:
            group.urgent.add(member.id)
    if (
        leisure_pick
        and not (pinned or reaction or coping or climate_axis)
        and not (urgent_sleep or urgent_food or urgent_fun or leisure_step)
        and ball_role is None
        and pet_bed_step is None
        and opening_id is None
        and _pet_play_candidate(member, activity, furniture_kind, cat_phase)
    ):
        group.pets.append((member, view))
    if ball_role is not None:
        group.ball_views[member.id] = view
    elif (
        balls
        and leisure_pick
        and activity == "play"
        and leisure_step is None
        and member.kind.startswith("person_")
        and not (pinned or reaction or coping)
    ):
        group.ball_people[member.id] = (current_room_id, view)


def pair_balls(group, ball_pets, balls):
    ball_people, ball_views = group.ball_people, group.ball_views
    awake = group.awake
    _claim_ball_pets(ball_pets, ball_people, balls, ball_views)
    group.awake = [(who, view) for who, view in awake if view["ball_step"] is None]
    # A chase or fetch nobody claimed is the dog rolling the ball alone; a person's
    # step always has its dog (it was claimed from one).
    for pet_id, entry in ball_pets.items():
        if entry["step"] in ("chase", "fetch") and not entry["claimed"]:
            entry["step"], entry["person"] = "roll", None
            ball_views[pet_id]["ball_step"] = "roll"
            ball_views[pet_id]["ball_partner_id"] = None
        else:
            ball_views[pet_id]["ball_partner_id"] = entry["person"]


def _pet_play_candidate(member, activity, furniture_kind, cat_phase) -> bool:
    """Only interrupt unoccupied floor time, rug play or a dog's cushion rest."""
    if member.kind in pet_rule.BALL_FETCHERS and furniture_kind == "dog_cushion":
        return True
    if furniture_kind is not None and furniture_kind not in RUG_KINDS:
        return False
    if pet_care.pair_step(member.kind, cat_phase) and activity in pet_rule.IDLE_PET:
        return True
    if member.kind == "cat":
        return cat_phase in (2, 3, 10, 18) and activity in pet_rule.IDLE_PET
    return member.kind.startswith("person_") and activity in ("play", "rest", "sweep")


def _pair_pet_play(
    apartment,
    candidates,
    slot,
) -> None:
    """Match an idle person to one idle pet, after shared activities.

    A dog on its cushion is stroked. Otherwise a brush or leash whose tick it is comes
    first, and a cat without one plays with a wand.
    """
    if len(candidates) < 2:
        return
    people = {}
    toys = {}
    for item in sorted(apartment.furniture.values(), key=lambda item: item.id):
        if item.kind in ("cat_wand", "pet_brush", "leash_stand"):
            toys.setdefault((item.room_id, item.kind), []).append(item)
    pets = []
    for member, view in sorted(candidates, key=lambda pair: pair[0].id):
        if view["ball_step"] or view.get("shared_step"):
            continue
        if member.kind.startswith("person_"):
            people.setdefault(view["current_room_id"], []).append(view)
        else:
            pets.append(view)
    for pet in pets:
        room = pet["current_room_id"]
        if not people.get(room):
            continue
        care = pet_care.pair_step(pet["kind"], pet_care.phase_of(slot, pet["id"]))
        if pet["furniture_kind"] == "dog_cushion":
            item = apartment.furniture[pet["furniture_id"]]
            person_step, pet_step = "stroke", "nuzzle"
        elif care and toys.get((room, care[0])):
            item = toys[room, care[0]].pop(0)
            _, person_step, pet_step = care
        elif pet["kind"] == "cat" and toys.get((room, "cat_wand")):
            item = toys[room, "cat_wand"].pop(0)
            person_step, pet_step = "wave", "pounce"
        else:
            continue
        person = people[room].pop(0)
        for view, partner, step in (
            (person, pet, person_step),
            (pet, person, pet_step),
        ):
            view.update(
                furniture_id=item.id,
                furniture_kind=item.kind,
                x=item.x,
                y=item.y,
                seat_index=0 if view is pet else None,
                pet_step=step,
                activity="play",
                pet_partner_id=partner["id"],
            )
            # Count voluntary play without starting urgent fun recovery.
            apartment.residents[view["id"]].planned_activity = "shared_game"


def _claim_ball_pets(pets, people, balls, views) -> None:
    """Persons who were playing in a pet's room claim its chase or fetch.

    A chase is claimed by the first person (by ID) in the room, a fetch only by the
    person it was thrown by; the person's view then shows the ball step and the ball.
    Persons are patched here, after everyone is evaluated, so the order in which
    residents pick their places is the same with or without a ball."""
    for person_id, (room_id, view) in sorted(people.items()):
        for pet_id, entry in sorted(pets.items()):
            if (
                entry["claimed"]
                or entry["room"] != room_id
                or entry["step"] not in ("chase", "fetch")
                or entry["person"] not in (None, person_id)
                or (entry["person"] is None and entry["step"] != "chase")
            ):
                continue
            ball = balls[entry["ball"]]
            entry["claimed"], entry["person"] = True, person_id
            view.update(
                furniture_id=ball.id,
                furniture_kind=ball.kind,
                x=ball.x,
                y=ball.y,
                seat_index=None,
                ball_step="throw" if entry["step"] == "chase" else "wait",
                ball_partner_id=pet_id,
            )
            break


def _pair_friends(awake):
    """Pair only residents who ended up in the same room, keeping both poses."""
    for index, (member, view) in enumerate(awake):
        if view["social_peer_id"] is not None:
            continue
        for peer, other in awake[index + 1 :]:
            if (
                other["social_peer_id"] is None
                and view["current_room_id"] == other["current_room_id"]
                and connected(member, peer)
            ):
                view["social_peer_id"] = peer.id
                other["social_peer_id"] = member.id
                break


def _listen_to_recitals(awake, urgent, views):
    """Residents with nothing else going on listen to a song played in their room.

    Only the outgoing view says so: their activity, seat and needs stay as planned.
    """
    for performer in views:
        if performer.get("music", {}).get("step") != "recital":
            continue
        for member, view in awake:
            if (
                together.eligible(member)
                and member.id not in urgent
                and view["current_room_id"] == performer["current_room_id"]
                and view["activity"] in ("rest", "sit", "window", "play")
                and not view.get("player", {}).get("reaction")
                and not view.get("event_id")
            ):
                view["listening_to"] = performer["id"]


def gathering(runtime, tick, group, result, event, event_run, event_key, left_rooms):
    now, slot_base = tick.now, tick.slot_base
    notices = tick.notices
    temp_readings, humidity_readings = tick.temp_readings, tick.humidity_readings
    event_people = group.events

    def quiet(room_id, due) -> bool:
        """Whether nothing in the room would call away somebody who comes in."""
        items, _, _ = runtime._room_context(room_id, tick.lit_rooms)
        who = runtime.apartment.residents[min(due)]
        # Asked with every seat free: this takes none of those already given out.
        return not (
            device_rule._appliance_reaction(tick, who, items, _Seats())
            or device_rule._notice_reaction(who, items, _Seats(), notices)
        )

    def welcoming(room_id, due, pair) -> bool:
        """Whether these can come to the room and stay: it is quiet, and neither too
        hot, cold, humid nor dry for any of them."""
        return (
            room_id in runtime.apartment.spaces
            # Nobody is called back to a room they got away from.
            and not any(left_rooms.get(who.id) == room_id for who, _ in pair)
            and quiet(room_id, due)
            and all(
                pressure < feelings.ACTIVE_ON
                for who, _ in pair
                for felt, readings in (
                    (feelings.temperature_pressures, temp_readings),
                    (feelings.humidity_pressures, humidity_readings),
                )
                for pressure in felt(
                    readings.get(room_id), who.preferences, who.traits
                ).values()
            )
        )

    free = [(m, v) for m, v in event_people if not v["ball_step"]]
    party = None
    if event in birthday.PARTIES and not event_run:
        due = {who.id for who in runtime._birthdays_due(event, event_key)}
        last_chance = tick.local_clock.hour == event.HOURS[-1]
        party = (
            birthday.tables(runtime.apartment, free, due, last_chance),
            lambda room, pair: welcoming(room, due, pair),
        )
    elif event is christmas.TRIM and not event_run:
        # Anybody may trim the tree: two before one, and those who are already
        # with it before those who have to come.
        everybody = {who.id for who, _ in free}
        last_chance = tick.local_clock.hour == event.HOURS[-1]
        near = {
            i.room_id
            for i in runtime.apartment.indoor_furniture()
            if i.kind == event.MAT
        }
        party = (
            sorted(
                birthday.tables(runtime.apartment, free, everybody, last_chance),
                key=lambda pair: (
                    -len(pair),
                    len({view["current_room_id"] for _, view in pair}) > 1
                    or pair[0][1]["current_room_id"] not in near,
                ),
            ),
            lambda room, pair: welcoming(room, {who.id for who, _ in pair}, pair),
        )
    elif event in comforts.COMFORTS and event.ALONE and not event_run:
        # For those who are there anyway; nobody is called from another room.
        # Whoever looks at a photo has a memory to tell; the friend need not.
        hosts = (
            set(runtime._pictured(now))
            if event is comforts.FRAME
            else {who.id for who, _ in free}
        )
        last_chance = tick.local_clock.hour == event.HOURS[-1]
        party = (
            sorted(
                birthday.tables(runtime.apartment, free, hosts, last_chance),
                key=lambda pair: -len(pair),
            ),
            lambda room, pair: False,
        )
    run = shared.event_pair(
        runtime.apartment,
        slot_base,
        event,
        event_run,
        free,
        result,
        party,
        lambda room, pair: welcoming(room, {who.id for who, _ in pair}, pair),
    )
    if run and event is comforts.FRAME:
        # The same one to the end, though another may be made or lost meanwhile.
        teller = run["pair"][0]
        run["recall"] = (
            event_run["recall"] if event_run else runtime._pictured(now)[teller]
        )
        for view in result:
            if view["id"] == teller:
                view["memory_recall"] = run["recall"]

    return run


def _try_game(runtime, tick, awake, plans, candidates):
    """Use a seat already won for leisure and an unoccupied spot beside it."""
    home = runtime.apartment
    if not tick.event_tick or not home.works:
        return set()
    free = {
        m.id: v
        for m, v in awake
        if m.id in candidates
        and not any(
            v.get(key)
            for key in ("event_id", "ball_step", "social_peer_id", "listening_to")
        )
    }
    for work in home.works.values():
        if (
            work["kind"] != "mini_game"
            or work.get("tested")
            or not 0 <= tick.now - work["created_at"] < 86400
        ):
            continue
        author = free.get(work["author"])
        if (
            not author
            or author["activity"] not in ("rest", "play")
            or author["furniture_id"]
        ):
            continue
        for who, player in free.items():
            if (
                player["activity"] != "computer"
                or player["current_room_id"] != author["current_room_id"]
            ):
                continue
            desk = home.furniture.get(player["furniture_id"])
            if not desk or desk.kind != "computer":
                continue
            space = home.spaces[desk.room_id]
            w, h = space.width, space.height
            x, y = desk.x * w / 100, desk.y * h / 100
            dx, dy = home._furniture_footprint(
                space, desk.kind, home.rotations.get(desk.id, 0)
            )
            # Stand beside the stool, in front of the screen even when rotated.
            fx, fy = {0: (0, 1), 90: (-1, 0), 180: (0, -1), 270: (1, 0)}[
                home.rotations.get(desk.id, 0) % 360
            ]
            side = max(dx, dy) / 2 + 0.45
            front = min(dx, dy) / 2 + 0.08
            sites = [
                (p, p)
                for p in (
                    (x + fx * front + fy * offset, y + fy * front - fx * offset)
                    for offset in (side, -side)
                )
                if min(*p, w - p[0], h - p[1]) >= 0.27
                and not occupied_site(space, plans, author, p)
            ]
            for _, spot in clear_sites(
                home, space, runtime._placed_lamp(), sites, desk=desk
            ):
                author.update(
                    x=spot[0] * 100 / w, y=spot[1] * 100 / h, game_screen=desk.id
                )
                player.update(computer_mode="trial")
                work["tested"] = True
                runtime._world_dirty = True
                return {who, work["author"]}
    return set()


def social(
    runtime, tick, group, result, decisions, seats, *, cooking, present, seat_input
):
    slot_base = tick.slot_base
    awake, urgent = group.awake, group.urgent
    shared_candidates, pet_candidates = group.shared, group.pets
    shared.leisure(
        runtime.apartment,
        slot_base,
        [(m, v) for m, v in shared_candidates if not v["ball_step"]],
        result,
    )
    runtime._shared_seat_input = (
        (slot_base, frozenset(present), seat_input)
        if cooking or any(v.get("shared_step") for v in result)
        else None
    )
    checkpoint(decisions, "shared_leisure", result)
    _pair_pet_play(runtime.apartment, pet_candidates, slot_base)
    awake = [
        (m, v) for m, v in awake if not (v.get("shared_step") or v.get("pet_step"))
    ]
    checkpoint(decisions, "pet_play", result)
    _listen_to_recitals(awake, urgent, result)
    awake = [(m, v) for m, v in awake if not v.get("listening_to")]
    playing = _try_game(runtime, tick, awake, result, group.game_candidates)
    awake = [(m, v) for m, v in awake if m.id not in playing]
    for index, (member, view) in enumerate(awake):
        if view["activity"] != "music" or not member.kind.startswith("person_"):
            continue
        for peer, other in awake[index + 1 :]:
            if (
                other["activity"] == "music"
                and peer.kind.startswith("person_")
                and other["furniture_id"] == view["furniture_id"]
                and connected(member, peer)
            ):
                view.update(activity="dance_together", dance_peer_id=peer.id)
                member.planned_activity = peer.planned_activity = "dance_together"
                other.update(activity="dance_together", dance_peer_id=member.id)
                break
    if slot_base % 3 != 1:
        _pair_friends(
            [
                (m, v)
                for m, v in awake
                if m.id not in seats.targets or v["activity"] in ("tv", "watch_game")
            ]
        )
        checkpoint(decisions, "friends", result)

    joint_events.world_events(runtime, tick, awake, urgent, result, decisions)
    return awake
