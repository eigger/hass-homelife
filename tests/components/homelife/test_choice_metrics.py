"""What the residents do may not grow more lopsided (CHOICE-00).

The yardsticks are in ``choice_metrics``, the bounds in ``choice_limits``.
"""

import pytest

from custom_components.homelife import room_snapshot

from . import choice_limits, choice_metrics
from .day_sim import Step


def _wrong(scene, runs):
    """Every yardstick of one home that is past its bound."""
    values = [
        (name, group, value)
        for name, groups in choice_metrics.measure(runs).items()
        for group, value in groups.items()
    ]
    between, days = choice_metrics.differences(runs)
    values += [
        ("naps_while_rested", None, choice_metrics.naps_while_rested(runs)),
        ("apart_between_people", None, between),
        ("apart_between_days", None, days),
    ]
    return [
        problem
        for name, group, value in values
        if (problem := choice_limits.check(scene, name, group, value))
    ]


@pytest.mark.parametrize("scene", choice_metrics.SCENES)
async def test_a_home_grows_no_more_lopsided(monkeypatch, scene):
    runs = await choice_metrics.simulate(monkeypatch, scene)
    assert _wrong(scene, runs) == []


async def test_a_lost_furniture_hands_no_more_to_one_activity(monkeypatch):
    whole = await choice_metrics.simulate(monkeypatch, "comfort")
    problems = []
    for kinds in choice_metrics.DROPS:
        without = await choice_metrics.simulate(monkeypatch, "comfort", without=kinds)
        share = choice_metrics.taken_by_one(whole, without)
        # Too little time moved: nothing was handed to anybody.
        if share is not None and (
            problem := choice_limits.check("dropped", "taken_by_one", kinds[0], share)
        ):
            problems.append(problem)
    assert problems == []


async def test_more_sweeping_is_caught(monkeypatch):
    chosen = room_snapshot._leisure_target

    def sweeping(items, seats, member, slot, **kwargs):
        """One turn in ten goes to the broom."""
        if member.kind not in room_snapshot.PET_KINDS and slot // 2 % 10 == 0:
            return "sweep", None
        return chosen(items, seats, member, slot, **kwargs)

    monkeypatch.setattr(room_snapshot, "_leisure_target", sweeping)
    problems = _wrong("comfort", await choice_metrics.simulate(monkeypatch, "comfort"))
    assert any("sweep (people)" in p for p in problems), problems
    assert any("filler (people)" in p for p in problems), problems


def test_a_limit_is_kept_only_while_the_target_is_missed():
    for groups_by_name in choice_limits.LIMITS.values():
        for name, groups in groups_by_name.items():
            way, target = choice_limits.TARGETS[name]
            for bound in groups.values():
                assert bound > target if way == "max" else bound < target, name


def test_the_yardsticks_on_a_line_made_by_hand():
    def step(tick, activity, furniture="x", hour=12, energy=90.0):
        return Step(tick * 55.0, hour, activity, "home", furniture, None, energy, 50.0)

    line = [
        step(0, "sit"),
        step(1, "sit"),
        step(2, "play", None),
        step(3, "sit"),
        step(4, "play", None),
        step(5, "nap"),
    ]
    assert choice_metrics.shares([line]) == {"sit": 60.0, "play(-)": 40.0}
    assert [what for what, _, _ in choice_metrics.spells(line)] == [
        "sit",
        "play(-)",
        "sit",
        "play(-)",
        "nap",
    ]
    assert choice_metrics.spells(line)[0][2] == pytest.approx(110 / 60)
    run = dict.fromkeys(("anna", "ben", "mori", "robot", "cat"), line)
    found = choice_metrics.measure([run])
    assert found["top_activity"]["mori"] == 60.0
    assert found["filler"]["mori"] == 40.0
    assert found["back_and_forth"]["mori"] == pytest.approx(20.0)
    assert choice_metrics.naps_while_rested([run]) == pytest.approx(
        1 / choice_metrics.DAYS
    )
