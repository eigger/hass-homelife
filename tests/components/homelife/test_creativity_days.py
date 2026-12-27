"""PLAY-01: over several days everyone who can make something finishes something."""

import pytest

from .day_sim import LIVING, run_day

CREATORS = {"anna", "ben", "mori"}
PLANTER = (("planter", "planter_box", "bed_desk", 80, 7),)


def evening_lamp(hour):
    """The living room lamp is on in the evening; no other room has one."""
    return {LIVING} if 17 <= hour < 23 else set()


def everyone_finished(works):
    return {work["author"] for work in works} >= CREATORS


async def authors(monkeypatch, seed, start_hour, days, **home):
    """Who finished something within ``days``; stops once every creator has."""
    works = []
    await run_day(
        monkeypatch,
        seed=seed,
        start_hour=start_hour,
        days=days,
        works=works,
        until=everyone_finished,
        extra=PLANTER,
        **home,
    )
    return {work["author"] for work in works}


@pytest.mark.parametrize("seed", range(1, 9))
@pytest.mark.parametrize("start_hour", [0, 12])
async def test_first_work_within_three_days(monkeypatch, seed, start_hour):
    assert await authors(monkeypatch, seed, start_hour, 3) >= CREATORS


@pytest.mark.parametrize("seed", range(1, 5))
async def test_restarts_leave_the_first_work_within_three_days(monkeypatch, seed):
    done = await authors(monkeypatch, seed, 0, 3, restart_hours=6, off_minutes=5)
    assert done >= CREATORS


# A lamp that is off leaves its room dark by day, so a first dish cooked there can
# take a fourth day. The seeds from 14 on are those that did among 1 to 56.
@pytest.mark.parametrize("seed", [*range(1, 9), 14, 16, 20, 22, 32, 36, 40, 44])
@pytest.mark.parametrize("start_hour", [0, 12])
async def test_first_work_with_one_evening_lamp(monkeypatch, seed, start_hour):
    done = await authors(
        monkeypatch, seed, start_hour, 5, lit=evening_lamp, main_lamp=True
    )
    assert done >= CREATORS


async def test_stopping_early_changes_nothing_before_it():
    """A replay ended by ``until`` is the start of the whole one; unmet, it is whole."""

    async def replay(until):
        with pytest.MonkeyPatch.context() as patch:
            return await run_day(patch, start_hour=12, until=until)

    whole = await replay(None)
    assert await replay(lambda works: False) == whole
    begun = await replay(bool)
    for who, steps in begun.items():
        assert 0 < len(steps) < len(whole[who])
        assert steps == whole[who][: len(steps)]
