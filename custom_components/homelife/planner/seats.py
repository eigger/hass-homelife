"""The seat ledger of one plan: who holds which place. It chooses no activity."""

from .. import (
    birthday,
    christmas,
    comforts,
    holidays,
    kimjang,
    pet_care,
    pyeongsang,
    yutnori,
)
from ..diagnostic_behavior import Decision

# Furniture kinds with more than one seat. Every other kind has a single place.
SEAT_COUNTS = {
    "sofa": 2,
    "dining_table": 2,
    "tea_table": 2,
    "board_game": 2,
    "photo_booth": 2,
    "dartboard": 2,
    "karaoke": 2,
    "puzzle_table": 2,
    "floor_table": 2,
    kimjang.MAT: 2,
    pyeongsang.MAT: 2,
    holidays.MAT: 2,
    yutnori.MAT: 2,
    birthday.MAT: 2,
    christmas.TRIM.MAT: 2,
    christmas.GIFTS.MAT: 2,
    **{one.MAT: 2 for one in comforts.COMFORTS},
    pet_care.PET_FEEDER: 3,
}


class _Seats:
    """Seat reservations of one plan evaluation, keyed by furniture ID.

    A furniture piece is free while at least one seat is left. Lying down on a
    sofa takes every seat, and is only possible while the sofa is empty.
    ``memory`` maps resident ID to the (furniture ID, seat) of the previous
    plan: a resident keeps that seat while it is free, and seats of residents
    not yet evaluated are held back from others, so sitters are not shuffled
    when someone gets up or a newcomer with a lower ID arrives.
    """

    def __init__(self, memory: dict[str, tuple[str, int]] | None = None) -> None:
        self.reactions = {}
        self.targets = {}
        self._used: dict[str, set[int]] = {}
        self._memory = dict(memory or {})
        self._lent: dict[str, str] = {}
        self.decision: Decision | None = None

    @staticmethod
    def count(item) -> int:
        return SEAT_COUNTS.get(item.kind, 1)

    def _held(self, item, who: str | None) -> set[int]:
        used = self._used.get(item.id, set())
        return {
            seat
            for rid, (fid, seat) in self._memory.items()
            if fid == item.id and rid != who and seat not in used
        }

    def done(self, who: str) -> None:
        """The resident is planned: their remembered seat is no longer held."""
        self._memory.pop(who, None)
        self._lent = {item: rid for item, rid in self._lent.items() if rid != who}

    def hold(self, item_id: str, who: str) -> None:
        """Keep the place somebody sleeps at until they are planned: lying down has no
        seat of its own to remember."""
        if all(kept != item_id for kept, _ in self._memory.values()):
            self._memory.setdefault(who, (item_id, 0))

    def lend(self, item_id: str, who: str) -> None:
        """Keep an object for whoever has its cloth or dustbin, until they are planned."""
        self._lent[item_id] = who

    def lent_away(self, item, who: str | None) -> bool:
        return self._lent.get(item.id, who) != who

    def full(self, item, who: str | None = None) -> bool:
        taken = self._used.get(item.id, set()) | self._held(item, who)
        full = len(taken) >= self.count(item) or (self._lent.get(item.id, who) != who)
        if full and self.decision:
            self.decision.record("seats_full", target_id=item.id)
        return full

    def empty(self, item, who: str | None = None) -> bool:
        empty = not self._used.get(item.id) and not self._held(item, who)
        if not empty and self.decision:
            self.decision.record("not_empty", target_id=item.id)
        return empty

    def take(self, item, who: str | None = None, *, whole: bool = False) -> int | None:
        """Reserve one seat (its index is returned) or, with whole, every seat."""
        used = self._used.setdefault(item.id, set())
        if whole:
            used.update(range(self.count(item)))
            return None
        remembered = self._memory.get(who)
        held = self._held(item, who)
        if remembered and remembered[0] == item.id and remembered[1] not in used:
            seat = remembered[1]
        else:
            seat = next(
                (
                    index
                    for index in range(self.count(item))
                    if index not in used and index not in held
                ),
                None,
            )
        if seat is None:
            return None
        used.add(seat)
        return seat if self.count(item) > 1 else None


class _Look:
    """Seats as they are, for asking what a rule would do without anybody sitting down."""

    def __init__(self, seats: _Seats) -> None:
        self._seats = seats

    def full(self, item, who=None) -> bool:
        decision, self._seats.decision = self._seats.decision, None
        full = self._seats.full(item, who)
        self._seats.decision = decision
        return full

    def take(self, item, who=None, *, whole=False) -> None:
        return None
