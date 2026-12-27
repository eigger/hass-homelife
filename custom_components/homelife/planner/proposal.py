"""What a rule is asked and what it answers (see planner/decide.py)."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Protocol


@dataclass(frozen=True, slots=True)
class Who:
    """One resident as the rules see them this tick. Rules read it only."""

    member: Any
    # Where they are once coping has moved them, and the furniture there.
    room_id: str
    items: Sequence[Any]
    pinned: bool
    reaction: Mapping[str, Any] | None
    outing: str | None
    urgent_sleep: bool
    urgent_food: bool
    urgent_fun: bool
    slot: int


@dataclass(frozen=True, slots=True)
class Proposal:
    """What one rule says a resident does this tick.

    Later plans add what their rules need (a seat, a record to commit).
    """

    rule: str  # also the reason explain_behavior shows
    activity: str
    room_id: str
    target_id: str | None = None
    opening_id: str | None = None  # the door they are shown at
    step: str | None = None
    leisure: bool = False  # a free pick that a later pastime may still replace


class SeatsView(Protocol):
    """What a rule may ask of the seat ledger."""

    def full(self, item, who: str | None = None) -> bool: ...
