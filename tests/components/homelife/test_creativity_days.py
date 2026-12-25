"""PLAY-01: over several days everyone who can make something finishes something."""

import pytest

from .day_sim import LIVING, run_day

CREATORS = {"anna", "ben", "mori"}
PLANTER = (("planter", "planter_box", "bed_desk", 80, 7),)


def evening_lamp(hour):
    """The living room lamp is on in the evening; no other room has one."""
    return {LIVING} if 17 <= hour < 23 else set()


@pytest.mark.parametrize(
    ("seed", "start_hour", "lit", "main_lamp"),
    [
        # Every room lit: a sketch begun away from the desk used to wait for a visit.
        (3, 0, None, False),
        (5, 12, None, False),
        # One connected main lamp: the desk room was never light enough to work in.
        (1, 0, evening_lamp, True),
        (3, 0, evening_lamp, True),
    ],
)
async def test_first_work_within_three_days(
    monkeypatch, seed, start_hour, lit, main_lamp
):
    works = []
    await run_day(
        monkeypatch,
        seed=seed,
        start_hour=start_hour,
        days=3,
        lit=lit,
        main_lamp=main_lamp,
        works=works,
        extra=PLANTER,
    )
    assert {work["author"] for work in works} >= CREATORS
