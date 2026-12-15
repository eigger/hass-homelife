"""The pure lights-out rule (feelings.py)."""

import pytest

from custom_components.homelife.feelings import lights_out_reaction


@pytest.mark.parametrize(
    ("energy", "has_seat", "expected"),
    [
        (39.9, True, ("sleep", "desk", "tired")),
        (10, False, ("sleep", "desk", "tired")),
        (40, True, ("read", "chair", "rested")),
        (95, False, ("rest", "desk", "noChair")),
    ],
)
def test_lights_out_reaction(energy, has_seat, expected):
    """Low energy sleeps, otherwise a seat means reading on, else rest."""
    assert lights_out_reaction(energy, has_seat) == expected
