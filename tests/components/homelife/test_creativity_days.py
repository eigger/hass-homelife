"""PLAY-01: over several days everyone who can make something finishes something."""

import pytest

from .day_sim import LIVING, run_day

CREATORS = {"anna", "ben", "mori"}
PLANTER = (("planter", "planter_box", "bed_desk", 80, 7),)


def evening_lamp(hour):
    """The living room lamp is on in the evening; no other room has one."""
    return {LIVING} if 17 <= hour < 23 else set()


async def authors(monkeypatch, seed, start_hour, days, **home):
    works = []
    await run_day(
        monkeypatch,
        seed=seed,
        start_hour=start_hour,
        days=days,
        works=works,
        extra=PLANTER,
        **home,
    )
    return {work["author"] for work in works}


@pytest.mark.parametrize("seed", range(1, 9))
@pytest.mark.parametrize("start_hour", [0, 12])
async def test_first_work_within_three_days(monkeypatch, seed, start_hour):
    assert await authors(monkeypatch, seed, start_hour, 3) >= CREATORS


# A lamp that is off leaves its room dark by day, so a first dish cooked there can
# take a fourth day. The seeds from 14 on are those that did among 1 to 56.
@pytest.mark.parametrize("seed", [*range(1, 9), 14, 16, 20, 22, 32, 36, 40, 44])
@pytest.mark.parametrize("start_hour", [0, 12])
async def test_first_work_with_one_evening_lamp(monkeypatch, seed, start_hour):
    done = await authors(
        monkeypatch, seed, start_hour, 5, lit=evening_lamp, main_lamp=True
    )
    assert done >= CREATORS
