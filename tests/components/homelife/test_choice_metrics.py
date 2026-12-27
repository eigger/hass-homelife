"""What the residents do may not grow more lopsided (CHOICE-00).

The yardsticks are in ``choice_metrics``, the bounds in ``choice_limits``.
"""

import pytest

from custom_components.homelife import choice

from . import choice_limits, choice_metrics
from .day_sim import RESIDENTS, Step, run_day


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
    runs = await choice_metrics.played(monkeypatch, scene)
    assert _wrong(scene, runs) == []


async def test_each_home_is_the_home_it_is_meant_to_be(monkeypatch):
    """A yardstick is worth nothing if the damp or the lamps are never applied."""
    seen = {}
    for scene in choice_metrics.SCENES:
        runs = await choice_metrics.played(monkeypatch, scene)
        steps = [s for run in runs for s in run["anna"]]
        seen[scene] = (
            sum(s.room_id == "home" for s in steps),
            sum(s.activity == "read" for s in steps if 9 <= s.hour < 18),
        )
    # The dry living room is avoided; only unlit days stop the reading.
    assert seen["dry"][0] < seen["comfort"][0] / 2
    assert seen["evening"][1] == 0 < seen["comfort"][1]


async def test_a_lost_furniture_hands_no_more_to_one_activity(monkeypatch):
    whole = await choice_metrics.played(monkeypatch, "comfort")
    problems = []
    for kinds in choice_metrics.DROPS:
        without = await choice_metrics.played(monkeypatch, "comfort", without=kinds)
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


async def test_no_habit_grows_on_itself(monkeypatch):
    """Doing something makes it likelier, but not ever more so: 14 days (CHOICE-04)."""
    lines = await run_day(
        monkeypatch, start="2027-01-11", days=14, friends=tuple(RESIDENTS)
    )
    for who, line in lines.items():
        half = len(line) // 2
        first, second = (
            choice_metrics.shares([part]) for part in (line[:half], line[half:])
        )
        grown = {k: v - first.get(k, 0) for k, v in second.items()}
        assert max(grown.values()) <= 6, (who, max(grown, key=grown.get), grown)
        limit = 50 if who == "cat" else 40
        assert max(second.values()) <= limit, (who, second)


async def test_more_sweeping_is_caught(monkeypatch):
    # The selector takes up the broom as readily as the best thing there is.
    monkeypatch.setitem(choice.BASE, "sweep", 20.0)
    monkeypatch.setattr(choice, "SWEEP_GAP", 0)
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
    assert choice_limits.check("comfort", "top_activity", "cat", 49) is None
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


def test_triples_ignore_repeated_ticks_and_do_not_cross_sleep_or_run_boundaries():
    def line(actions):
        return [
            Step(i * 55.0, 12, action, "home" if i < 3 else "bed", None, None, 80, 80)
            for i, action in enumerate(actions)
        ]

    abc = ["sit", "read", "play"]
    found = choice_metrics.leisure_patterns([line(["sit", *abc, *abc])])
    assert found["abcabc_percent"] == 100
    assert found["room_moves_per_hour"] == pytest.approx(3600 / (7 * 55))
    assert found["median_stay_minutes"] == pytest.approx(3.5 * 55 / 60)
    for lines in ([line(abc), line(abc)], [line([*abc, "nap", *abc])]):
        assert choice_metrics.leisure_patterns(lines)["abcabc_percent"] is None
    alternating = line(["sit", "read"] * 3)
    assert choice_metrics.leisure_patterns([alternating])["abcabc_percent"] == 0
