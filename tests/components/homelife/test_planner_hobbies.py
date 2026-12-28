"""A free turn is only a candidate until the hobby can actually start."""

from types import SimpleNamespace as NS

import pytest

from custom_components.homelife.planner.rules import hobbies


@pytest.mark.parametrize(
    ("activity", "target", "expected"),
    [
        ("play", None, True),
        ("play", "rug", False),
        ("read", "desk", True),
        ("sleep", None, False),
    ],
)
def test_creative_turn(activity, target, expected):
    who = NS(urgent_fun=False)
    assert hobbies.creative_turn(who, activity, target, True, False, None) is expected
    assert not hobbies.creative_turn(who, activity, target, False, False, None)
    assert not hobbies.creative_turn(who, activity, target, True, False, "wipe")
    assert not hobbies.creative_turn(who, activity, target, True, True, None)


def test_loan_needs_the_previous_step_and_keeps_the_source():
    member = NS(id="a")
    cabinet = NS(kind="cleaning_cabinet", id="c")
    table = NS(kind="table", id="t")
    seats = NS(full=lambda *_: False)
    args = (
        [cabinet, table],
        seats,
        member,
        29 + 106 - ord("a"),
        hobbies.HUMAN_LEISURE_SCHEDULE,
    )
    assert hobbies._occasional_leisure(*args) == (None, None, None)
    assert hobbies._occasional_leisure(
        *args, errand={"source": "c", "step": "take_cloth"}
    ) == (table, "wipe", cabinet)
