"""What a rule is asked and what it answers (see planner/decide.py)."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Protocol


@dataclass(frozen=True, slots=True)
class HygieneTargets:
    toilet: Any
    basin: Any
    mirror: Any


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
    climate_axis: str | None = None
    nap_held: bool = False
    dark_bedtime: bool = False
    dark_sleep_below: float = 0
    washing: bool = False
    hygiene: HygieneTargets | None = None
    device_turn: Any = None
    help_robot: Any = None
    routine: str | None = None
    machine: Any = None
    has_pick: bool = False
    leisure_turn: Any = None


@dataclass(frozen=True, slots=True)
class Proposal:
    """What one rule says a resident does this tick.

    A climate choice also reports whether it needed its fallback.
    """

    rule: str  # also the reason explain_behavior shows
    activity: str
    room_id: str
    target_id: str | None = None
    opening_id: str | None = None  # the door they are shown at
    step: str | None = None
    coping_kind: str | None = None
    climate_coped: bool | None = None
    record: Any = None
    leisure: bool = False  # a free pick that a later pastime may still replace


class SeatsView(Protocol):
    """What a rule may ask of the seat ledger."""

    reactions: Mapping[str, int]

    def full(self, item, who: str | None = None) -> bool: ...
    def empty(self, item, who: str | None = None) -> bool: ...
    def lent_away(self, item, who: str | None = None) -> bool: ...
