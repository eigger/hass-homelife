"""Pet visits and proposals on a free turn."""

from ... import pet_care
from ...const import PET_KINDS
from ..const import CAT_TREE, RUG_KINDS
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
