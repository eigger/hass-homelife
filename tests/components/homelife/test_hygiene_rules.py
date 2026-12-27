"""Bathroom rules queried without a runtime or writable seat ledger."""

from types import SimpleNamespace as Obj

import pytest

from custom_components.homelife.planner.proposal import Proposal, Who
from custom_components.homelife.planner.rules import hygiene


class Seats:
    def __init__(self, *taken):
        self.taken = taken

    def full(self, item, who=None):
        return item.id in self.taken


def resident(items, **kwargs):
    return Who(
        member=Obj(
            id="a",
            kind="person_cozy",
            planned_activity="shower",
            creative=Obj(goal=None),
        ),
        room_id="bath",
        items=items,
        pinned=False,
        reaction=None,
        outing=None,
        urgent_sleep=False,
        urgent_food=False,
        urgent_fun=False,
        slot=42,
        **kwargs,
    )


@pytest.mark.parametrize(
    ("rule", "target"),
    [(hygiene.toilet, "other"), (hygiene.wash, "held"), (hygiene.mirror, "glass")],
)
def test_targets_at_a_shared_basin(rule, target):
    items = [
        Obj(id="busy", kind="washbasin"),
        Obj(id="other", kind="washbasin"),
        Obj(id="held", kind="washbasin"),
        Obj(id="glass", kind="full_length_mirror"),
    ]
    seats = Seats("busy")
    targets = hygiene.targets(
        Obj(id="a"),
        seats,
        items,
        (1, "held", (1, "morning")),
        {"step": "hands"},
        wants_wash=rule is hygiene.wash,
        wants_mirror=rule is hygiene.mirror,
        wants_toilet=rule is hygiene.toilet,
    )
    result = rule(None, resident(items, hygiene=targets), seats)
    assert result == Proposal(rule.__name__, rule.__name__, "bath", target)


@pytest.mark.parametrize(
    ("step", "slot", "frozen", "taken", "activity", "target", "next_step"),
    [
        ("shower", 41, False, (), "shower", "booth", "dry"),
        ("dry", 42, True, (), "shower", "booth", "dry"),
        ("dry", 41, False, (), "rest", None, None),
        ("shower", 41, False, ("booth",), "bathe", "tub", None),
    ],
)
def test_booth_candidate(step, slot, frozen, taken, activity, target, next_step):
    record = {"booth": "booth", "slot": slot, "step": step, "day": 1}
    turns = hygiene.Turns(
        Obj(now=0, slot_base=42, local_day=1),
        {},
        False,
        {},
        False,
        {"a": record.copy()},
        frozen,
        {},
    )
    booth = Obj(id="booth", kind="shower_booth")
    who = resident([booth, Obj(id="tub", kind="bathtub")])
    result = hygiene.bath(
        turns,
        who,
        Seats(*taken),
        activity="bathe",
        target_item=booth,
        leisure_pick=True,
        reason="leisure",
        hour=8,
        leisure_step=None,
        care_step=None,
        event_start=False,
        coping=None,
        ready_bath=None,
    )
    assert result == Proposal(
        "leisure", activity, "bath", target, step=next_step, leisure=True
    )
    assert turns.shower_log == {"a": record}
