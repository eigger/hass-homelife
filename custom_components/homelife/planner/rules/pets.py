"""Pet visits and proposals on a free turn."""

from ... import pet_care
from ...const import PET_KINDS
from ..const import CAT_TREE, PET_BALL, RUG_KINDS
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick

# A cat tree: a cat that is about to play climbs it, looks round from the top and comes
# down: three plan ticks, always in this order, as a leisure choice that replaces a
# floor play (the activity stays "play", so fun recovers exactly as before). Only
# cats use it (dogs and foxes keep playing on the floor), one cat at a time; a cat
# that finds it taken just plays as it did, without waiting.
CAT_TREE_STEPS = ("climb", "perch", "descend")
# A cat's turn at the tree comes round this often (in plan ticks), spread by this many
# ticks per unit of the cat's seed so housemates do not all want it together. Both are
# chosen so the three ticks keep the phase of the cat's own slot modulo 4 and never meet
# the room-visit tick (``slot % 4 == 1``), as the mirror's turn does.
CAT_TREE_PERIOD = 20
CAT_TREE_SPREAD = 41
# Picks a climb never replaces: the cat sleeps when it is sleepy.
CAT_TREE_KEEPS = frozenset({"sleep", "nap"})


def _cat_tree_step(slot: int) -> str | None:
    """The step of a turn at the cat tree this plan tick belongs to, or None.

    Derived from the cat's own slot alone; whether the turn really runs is decided
    by the caller (a free tree, an idle pick, and for perch and descend the step
    before it having really been taken)."""
    offset = slot % CAT_TREE_PERIOD - 2
    return CAT_TREE_STEPS[offset] if 0 <= offset < len(CAT_TREE_STEPS) else None


def tree_prior(tick, tree_log, res) -> dict | None:
    """The cat's last step on a tree as it stood before this slot."""
    entry = tree_log.get(res.id)
    if entry and entry["slot"] == tick.slot_base:
        entry = entry["prev"]
    if entry and entry["tree"] in tick.trees:
        return entry
    return None


def tree_due(tick, tree_log, res) -> str | None:
    """The step of a turn at the tree this cat is due, if it can take it."""
    if res.kind != "cat" or not tick.trees:
        return None
    step = _cat_tree_step(
        tick.slot_base + CAT_TREE_SPREAD * sum(ord(ch) for ch in res.id)
    )
    if step is None or step == CAT_TREE_STEPS[0]:
        return step
    before = tree_prior(tick, tree_log, res)
    if (
        before
        and before["slot"] == tick.slot_base - 1
        and before["step"] == CAT_TREE_STEPS[CAT_TREE_STEPS.index(step) - 1]
    ):
        return step
    return None


def prop_kind(cat_phase):
    return (
        "scratching_post"
        if cat_phase in (6, 7)
        else "cardboard_box"
        if cat_phase in (14, 15)
        else None
    )


def wanted_in(tick, member, rooms, items_of, look, tree_log, busy_litter_boxes):
    who, slot_base, feeding = member.id, tick.slot_base, tick.feeding
    if member.kind not in PET_KINDS:
        return None, False
    step = tree_due(tick, tree_log, member)
    wanted = []
    if step is not None:
        before = tree_prior(tick, tree_log, member)
        wanted.append(
            lambda item: (
                item.kind == CAT_TREE
                and (step == CAT_TREE_STEPS[0] or before["tree"] == item.id)
            )
        )
    phase = pet_care.phase_of(slot_base, who)
    if member.kind == "cat" and (prop := prop_kind(phase)):
        wanted.append(lambda item: item.kind == prop)
    if feeding:
        wanted.append(lambda item: item.kind == pet_care.PET_FEEDER)
    if solo := pet_care.solo_step(member.kind, phase):
        wanted.append(
            lambda item: (
                item.kind == solo[0]
                and item.id not in busy_litter_boxes(items_of[item.room_id])
            )
        )
    for fits in wanted:
        for room in rooms:
            if any(fits(i) and not look.full(i, who) for i in items_of[room]):
                return room, True
    return None, False


def tree(
    tick: Tick, who: Who, seats: SeatsView, tree_log, leisure_pick, activity
) -> Proposal | None:
    member, room_items = who.member, who.items
    # A cat's turn at a cat tree: a climb takes the place of a floor play, a
    # perch or a descent follows a climb (or a perch) taken on the tick before
    # in place of whatever idle choice was made. Nothing else is replaced, so
    # needs, reactions, climate, darkness and sleep keep their priority.
    tree_turn = tree_due(tick, tree_log, member) if leisure_pick else None
    if tree_turn is not None and (
        activity == "play"
        if tree_turn == CAT_TREE_STEPS[0]
        else activity not in CAT_TREE_KEEPS
    ):
        before = tree_prior(tick, tree_log, member)
        tree = next(
            (
                item
                for item in sorted(room_items, key=lambda item: item.id)
                if item.kind == CAT_TREE
                and (tree_turn == CAT_TREE_STEPS[0] or before["tree"] == item.id)
                and not seats.full(item, member.id)
            ),
            None,
        )
        if tree is not None:
            return Proposal("cat_play", "play", who.room_id, tree.id, step=tree_turn)
    return None


def prop(
    who: Who,
    seats: SeatsView,
    *,
    cat_phase,
    leisure_pick,
    activity,
    target_item,
    tree_turn,
    coping,
) -> Proposal | None:
    member, room_items = who.member, who.items
    cat_kind = prop_kind(cat_phase)
    if (
        member.kind == "cat"
        and leisure_pick
        and cat_kind
        and activity in ("play", "groom", "rest")
        and (target_item is None or target_item.kind in RUG_KINDS)
        and tree_turn is None
        and not (who.pinned or who.reaction or coping or who.climate_axis)
        and not (who.urgent_sleep or who.urgent_food or who.urgent_fun)
    ):
        prop = next(
            (
                item
                for item in room_items
                if item.kind == cat_kind and not seats.full(item, member.id)
            ),
            None,
        )
        if prop is not None:
            cat_prop_step = (
                ("scratch", "stretch")
                if cat_kind == "scratching_post"
                else ("hide", "peek")
            )[cat_phase % 2]

            return Proposal(
                "cat_play",
                activity,
                who.room_id,
                prop.id,
                step=cat_prop_step,
                record=cat_kind,
            )
    return None


# A toy ball. A pet that is about to play, in a room with a free ball, plays at it: alone it
# rolls it ("roll"). Now and then (the ball's own clock) a person who is about to play too
# throws it for a dog: the person "throw"s while the dog gives "chase"; on the next tick the
# dog brings it back ("fetch") while the person holds out a hand ("wait"). Only a pick of
# "play" is ever replaced, in either tick, and the activity stays "play" throughout, so
# needs and habits are exactly those of the play it replaces. Only dogs fetch; cats and foxes only roll
# the ball alone. The pair is a ball pair, not a conversation (``social_peer_id`` is left to
# the friends' pairing), so the partner is a separate field.
BALL_PERIOD = 12
BALL_SPREAD = 41
BALL_FETCHERS = ("dog", "dog_shiba", "dog_husky")
# A round of fetch is two ticks of the ball's clock (period offsets 2 and 3).
BALL_CLOCK = {2: "throw", 3: "back"}


def _ball_tick(slot: int) -> str | None:
    """Whether this tick of the ball's clock throws it, brings it back, or neither."""
    return BALL_CLOCK.get(slot % BALL_PERIOD)


def can_offer_ball(
    tick, who, *, leisure_pick, tree_turn, cat_prop_step, target_item, activity
):
    member, throw = who.member, tick.throw
    return (
        (tick.balls or tick.hidden_balls)
        and member.kind in PET_KINDS
        and (not throw or member.id != throw["pet"])
        and leisure_pick
        and tree_turn is None
        and cat_prop_step is None
        and not (target_item is not None and target_item.kind == CAT_TREE)
        and activity == "play"
    )


def ball_offer(tick: Tick, who: Who, seats: SeatsView, frozen, record):
    """Return a proposal or the reason a free play could not use a ball.

    Replans keep the frozen pairing. A fetch requires a chase in the previous slot.
    """
    member, room_id = who.member, who.room_id
    room_items = (item for item in who.items if item.id in tick.balls)
    free = sorted(
        (
            item
            for item in room_items
            if item.kind == PET_BALL and not seats.full(item, member.id)
        ),
        key=lambda item: item.id,
    )
    held = record.get(member.id)
    if frozen:
        ball = next((i for i in free if held and i.id == held["ball"]), None)
        step = held["step"] if ball is not None else None
        person = held["person"] if ball is not None else None
    else:
        ball = next(
            (i for i in free if held and i.id == held["ball"]),
            free[0] if free else None,
        )
        step, person = "roll", None
        phase = (
            _ball_tick(tick.slot_base + BALL_SPREAD * sum(ord(ch) for ch in ball.id))
            if ball is not None
            else None
        )
        if phase is not None and member.kind not in BALL_FETCHERS:
            # The ball is kept free for the dogs' round: cats and foxes roll it
            # (alone) on the other ticks only.
            return None, ("fetchers_only", {"target_id": ball.id})
        if ball is not None and member.kind in BALL_FETCHERS:
            if (
                phase == "back"
                and held
                and held["step"] == "chase"
                and held["person"] is not None
                and held["ball"] == ball.id
            ):
                step, person = "fetch", held["person"]
            elif phase == "throw":
                step = "chase"
    if ball is None or step is None:
        return None, ("no_frozen_ball_match", {}) if frozen else None
    reason = (
        "keep_ball_step"
        if frozen
        else "continue_fetch"
        if step == "fetch"
        else "ball_offer"
    )

    return Proposal(reason, "play", room_id, ball.id, step=step, record=person), None


IDLE_PET = ("play", "rest", "groom")


def care(
    tick: Tick,
    who: Who,
    seats: SeatsView,
    *,
    leisure_pick,
    activity,
    target_item,
    tree_turn,
    cat_prop_step,
    ball_role,
    coping,
    sleep_places,
    busy_litter_boxes,
    cat_phase,
) -> Proposal | None:
    member, room_items = who.member, who.items
    slot_base, feeding = tick.slot_base, tick.feeding
    # Pet supplies, for a pet with nothing else to do. Only what it does on the
    # floor or a rug is replaced, and the activity stays what it was.
    # The stretch after a sleep in a pet bed comes first.
    woke = sleep_places.sleeping_run(member) if member.kind in PET_KINDS else None
    if (
        member.kind in PET_KINDS
        and not (woke and woke["last"] == slot_base - 1)
        and leisure_pick
        and activity in IDLE_PET
        and (target_item is None or target_item.kind in RUG_KINDS)
        and tree_turn is None
        and cat_prop_step is None
        and ball_role is None
        and not (who.pinned or who.reaction or coping or who.climate_axis)
        and not (who.urgent_sleep or who.urgent_food or who.urgent_fun)
    ):
        busy_boxes = busy_litter_boxes(room_items)
        offers = [pet_care.solo_step(member.kind, cat_phase)]
        if feeding:
            offers.insert(0, (pet_care.PET_FEEDER, feeding))
        for kind, step in filter(None, offers):
            supply = next(
                (
                    item
                    for item in room_items
                    if item.kind == kind
                    and item.id not in busy_boxes
                    and not seats.full(item, member.id)
                ),
                None,
            )
            if supply is not None:
                return Proposal("pet_care", activity, who.room_id, supply.id, step=step)
    return None


def cushion(
    tick: Tick, who: Who, seats: SeatsView, *, activity, target_item, seat_index, coping
) -> Proposal | None:
    member, room_items, slot_base = who.member, who.items, tick.slot_base
    # An idle dog can curl up on a free cushion without changing its activity.
    if (
        member.kind in BALL_FETCHERS
        and activity in ("rest", "play", "groom")
        and (slot_base + sum(ord(ch) for ch in member.id)) % 5 == 0
        and target_item is None
        and seat_index is None
        and not (who.pinned or who.reaction or coping or who.climate_axis)
        and not (who.urgent_sleep or who.urgent_food or who.urgent_fun)
    ):
        cushion = next(
            (
                item
                for item in room_items
                if item.kind == "dog_cushion" and not seats.full(item, member.id)
            ),
            None,
        )
        if cushion is not None:
            return Proposal("cushion", activity, who.room_id, cushion.id)
    return None
