"""What is not the resident's to choose: the first evening, a reaction, a trip."""

from ... import outings
from ...const import READING_KINDS
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick


def onboarding(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Sitting with a book until the home is set up."""
    if not who.pinned:
        return None
    book = next((i for i in who.items if i.kind in READING_KINDS), None)
    return Proposal(
        rule="onboarding",
        activity="read" if book else "rest",
        room_id=who.room_id,
        target_id=book.id if book else None,
    )


def reaction(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Answering what somebody just did."""
    if not who.reaction:
        return None
    wanted = who.reaction.get("furniture_id")
    return Proposal(
        rule="reaction",
        activity=who.reaction["activity"],
        room_id=who.room_id,
        target_id=next((i.id for i in who.items if i.id == wanted), None),
    )


def outing(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Going out or coming in by the front door; a home without one has no trips."""
    door = tick.entry_door
    if not (who.outing and door):
        return None
    leaving = who.outing == "prepare"
    if outings.real_stage(who.member, tick.now):
        activity = outings.FAMILY_LEAVE if leaving else outings.FAMILY_RETURN
    else:
        activity = outings.PREPARE if leaving else outings.RETURN
    cabinet = None
    if leaving:
        cabinet = next(
            (
                i
                for i in tick.entry_items
                if i.kind == "shoe_cabinet" and not seats.full(i, who.member.id)
            ),
            None,
        )
    # Shoes on at the cabinet by the door (the motion of ACT-36).
    return Proposal(
        rule="outing",
        activity=activity,
        room_id=door.room_id,
        target_id=cabinet.id if cabinet else None,
        opening_id=None if cabinet else door.id,
        step="shoes" if cabinet else None,
    )
