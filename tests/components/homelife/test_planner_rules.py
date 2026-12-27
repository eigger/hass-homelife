"""The planner rules on their own, and the order they are asked in."""

from dataclasses import replace
from types import SimpleNamespace

import pytest

from custom_components.homelife import outings
from custom_components.homelife.planner import decide
from custom_components.homelife.planner.proposal import Proposal, Who
from custom_components.homelife.planner.rules import fixed, urgent

NOBODY_SITS = SimpleNamespace(full=lambda item, who=None: False)
ALL_TAKEN = SimpleNamespace(full=lambda item, who=None: True)


def _item(item_id, kind):
    return SimpleNamespace(id=item_id, kind=kind)


def _who(items=(), **given):
    who = Who(
        member=SimpleNamespace(
            id="anna", kind="person_casual", personality="", family=None
        ),
        room_id="home",
        items=list(items),
        pinned=False,
        reaction=None,
        outing=None,
        urgent_sleep=False,
        urgent_food=False,
        urgent_fun=False,
        slot=0,
    )
    return replace(who, **given)


def _tick(items=(), door=True):
    return SimpleNamespace(
        now=0.0,
        entry_door=SimpleNamespace(id="front", room_id="hall") if door else None,
        entry_items=list(items),
    )


def test_somebody_with_nothing_pressing_is_left_to_the_rest():
    assert decide.first(_tick(), _who(), NOBODY_SITS) is None


def test_the_first_rule_with_an_answer_wins():
    who = _who(
        pinned=True,
        reaction={"activity": "greet"},
        urgent_sleep=True,
        urgent_food=True,
    )
    order = []
    for field in ("pinned", "reaction", "urgent_sleep", "urgent_food"):
        order.append(decide.first(_tick(), who, NOBODY_SITS).rule)
        who = replace(who, **{field: None})
    assert order == ["onboarding", "reaction", "urgent_sleep", "urgent_food"]


@pytest.mark.parametrize(
    ("items", "expected"),
    [([_item("b", "bookcase")], ("read", "b")), ([], ("rest", None))],
)
def test_onboarding_reads_where_there_is_a_book(items, expected):
    found = fixed.onboarding(_tick(), _who(items, pinned=True), NOBODY_SITS)
    assert (found.activity, found.target_id) == expected


def test_a_reaction_points_only_at_furniture_of_the_room():
    reaction = {"activity": "play", "furniture_id": "r"}
    here = _who([_item("r", "rug")], reaction=reaction)
    assert fixed.reaction(_tick(), here, NOBODY_SITS).target_id == "r"
    assert fixed.reaction(_tick(), _who(reaction=reaction), NOBODY_SITS).target_id is (
        None
    )


def test_leaving_stops_at_a_free_shoe_cabinet():
    who = _who(outing="prepare")
    tick = _tick([_item("c", "shoe_cabinet")])
    assert fixed.outing(tick, who, NOBODY_SITS) == Proposal(
        rule="outing",
        activity=outings.PREPARE,
        room_id="hall",
        target_id="c",
        step="shoes",
    )
    assert fixed.outing(tick, who, ALL_TAKEN).opening_id == "front"
    back = fixed.outing(tick, _who(outing="return"), NOBODY_SITS)
    assert (back.activity, back.opening_id) == (outings.RETURN, "front")


def test_a_home_without_a_front_door_has_no_trips():
    who = _who(outing="prepare")
    assert fixed.outing(_tick(door=False), who, NOBODY_SITS) is None


def test_bored_at_once_takes_what_is_free():
    who = _who([_item("r", "rug")], urgent_fun=True)
    found = urgent.fun(_tick(), who, NOBODY_SITS)
    assert (found.target_id, found.leisure) == ("r", True)
    idle = urgent.fun(_tick(), who, ALL_TAKEN)
    assert (idle.activity, idle.target_id) == ("play", None)
