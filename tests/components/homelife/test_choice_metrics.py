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
        (name, who, value)
        for name, residents in choice_metrics.measure(runs).items()
        for who, value in residents.items()
    ]
    values.append(
        ("apart_between_people", None, choice_metrics.apart_between_people(runs))
    )
    return [
        problem
        for name, who, value in values
        if (problem := choice_limits.check(scene, name, who, value))
    ]


@pytest.mark.parametrize("scene", choice_metrics.SCENES)
async def test_a_home_grows_no_more_lopsided(monkeypatch, scene):
    runs = await choice_metrics.simulate(monkeypatch, scene)
    assert _wrong(scene, runs) == []


async def test_each_home_is_the_home_it_is_meant_to_be(monkeypatch):
    """A yardstick is worth nothing if the damp or the lamps are never applied."""
    seen = {}
    for scene in choice_metrics.SCENES:
        runs = await choice_metrics.simulate(monkeypatch, scene)
        steps = [s for run in runs for s in run["anna"]]
        seen[scene] = (
            sum(s.room_id == "home" for s in steps),
            choice_metrics.measure(runs)["naps_while_rested"],
        )
    # The dry living room is avoided; only unlit days put somebody to bed at once.
    assert seen["dry"][0] < seen["comfort"][0] / 2
    assert max(seen["evening"][1].values()) > 10
    assert max(seen["comfort"][1].values()) == 0


async def test_a_lost_furniture_hands_no_more_to_one_activity(monkeypatch):
    whole = await choice_metrics.simulate(monkeypatch, "comfort")
    problems = []
    for kinds in choice_metrics.DROPS:
        without = await choice_metrics.simulate(monkeypatch, "comfort", without=kinds)
        # The furniture was there to be used, and now it is not.
        assert choice_metrics.uses(whole, kinds)
        assert not choice_metrics.uses(without, kinds)
        shares = {
            who: choice_metrics.taken_by_one(whole, without, who)
            for who in choice_metrics.PEOPLE_AND_MORI
        }
        assert any(share is not None for share in shares.values()), kinds
        for who, share in shares.items():
            # Too little of their time moved: nothing was handed to anybody.
            if share is not None and (
                problem := choice_limits.check(
                    "dropped", "taken_by_one", f"{kinds[0]}:{who}", share
                )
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
    over = [p for p in problems if " over " in p]
    for who in ("anna", "ben"):
        assert any(f"sweep ({who})" in p for p in over), problems
        assert any(f"filler ({who})" in p for p in over), problems


def test_one_persons_habit_is_not_hidden_by_another():
    """Each leaning its own way is two lopsided people, not a balanced pair."""
    run = {
        who: [Step(i * 55.0, 12, what, "home", "x", None, 90, 50) for i in range(9)]
        for who, what in zip(
            choice_metrics.RESIDENTS,
            ("sit", "read", "tv", "window", "listen"),
            strict=True,
        )
    }
    found = choice_metrics.measure([run])["top_activity"]
    assert found["anna"] == found["ben"] == 100.0


def test_a_limit_on_a_met_target_is_refused():
    assert "delete its limit" in choice_limits.check(
        "comfort", "top_activity", "cat", 30
    )
    assert choice_limits.check("comfort", "top_activity", "cat", 52) is None
    assert " over " in choice_limits.check("comfort", "top_activity", "cat", 90)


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
    assert found["naps_while_rested"]["mori"] == pytest.approx(1 / choice_metrics.DAYS)
