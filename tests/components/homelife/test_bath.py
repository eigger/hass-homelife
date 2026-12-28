"""An ordinary bath happens once a day for each person."""

from datetime import timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import water_heater
from custom_components.homelife.apartment import Furniture
from custom_components.homelife.planner.rules import chores as chore_rule

from .test_shower_booth import TICK, home, plan

DAY = int(timedelta(days=1).total_seconds())


def washes(runtime, start, ticks):
    """Who started which kind of wash, in order, by tick."""
    before, found = {}, []
    for tick in range(ticks):
        for who, view in plan(runtime, start + tick * TICK).items():
            now = view["activity"]
            if now in ("bathe", "shower") and before.get(who) != now:
                found.append((who, now, tick))
            before[who] = now
    return found


def first_bath(runtime, start):
    for tick in range(100):
        now = start + tick * TICK
        if plan(runtime, now)["a"]["activity"] == "bathe":
            return now
    raise AssertionError("no bath")


@pytest.mark.parametrize("others", [(), ("bookcase", "plant")])
def test_one_bath_a_day_for_each_person(hass, others):
    runtime, start = home(hass, ("bathtub", *others), ("a", "b"))
    # Noon to eleven at night, then the same hours of the next day.
    ticks = 11 * 3600 // TICK
    for day in (0, DAY):
        found = washes(runtime, start + day, ticks)
        assert sorted(who for who, _, _ in found) == ["a", "b"], found


def test_a_tub_and_a_booth_make_one_wash_together(hass):
    people = ("a", "b", "c")
    runtime, start = home(hass, ("shower_booth", "bathtub"), people)
    found = washes(runtime, start, 11 * 3600 // TICK)
    assert sorted(who for who, _, _ in found) == list(people), found


def test_the_bath_lasts_its_turn_and_reads_change_nothing(hass):
    runtime, start = home(hass, ("bathtub",))
    # From the first tick of a turn: a bath begun in the middle ends with the turn.
    now = first_bath(runtime, start + TICK)
    for tick, bathes in ((0, True), (1, True), (2, False)):
        at = now + tick * TICK
        kept = dict(runtime._baths)
        read = plan(runtime, at, False)["a"]
        assert runtime._baths == kept
        for view in (read, plan(runtime, at)["a"], plan(runtime, at, False)["a"]):
            assert (view["activity"] == "bathe") is bathes, tick


def test_a_booth_that_comes_free_does_not_end_a_bath(hass, monkeypatch):
    runtime, start = home(hass, ("bathtub",))
    now = first_bath(runtime, start)
    booth = Furniture("booth", "bath", "shower_booth", 60, 40)
    runtime.apartment.furniture[booth.id] = booth
    monkeypatch.setattr(
        chore_rule,
        "_chore_options",
        lambda *args, **kwargs: (("bathe", booth), [], []),
    )
    view = plan(runtime, now + TICK)["a"]
    assert (view["activity"], view["furniture_kind"]) == ("bathe", "bathtub")


@pytest.mark.parametrize(
    ("kinds", "activity"),
    [(("bathtub",), "bathe"), (("shower_booth", "bathtub"), "shower")],
)
def test_a_warm_extra_bath_leaves_the_ordinary_one(hass, monkeypatch, kinds, activity):
    runtime, start = home(hass, kinds)
    warm = f"{kinds[0]}0"
    start += 7 * 3600 // TICK * TICK
    monkeypatch.setattr(
        water_heater.WaterHeaterMixin,
        "_heater_status",
        lambda self, item_id, now: "ready" if item_id == warm else None,
    )
    monkeypatch.setattr(water_heater, "bath_roll", lambda *args: True)
    real = chore_rule._chore_options
    monkeypatch.setattr(
        chore_rule, "_chore_options", lambda *args, **kwargs: (None, [], [])
    )
    view = plan(runtime, start)["a"]
    assert (view["activity"], view["furniture_id"]) == (activity, warm)
    assert runtime._warm_baths and not runtime._baths
    plan(runtime, start + TICK)
    monkeypatch.setattr(chore_rule, "_chore_options", real)
    found = washes(runtime, start + 2 * TICK, 200)
    assert [kind for _, kind, _ in found] == ["bathe"]


def test_the_record_goes_with_the_person(hass):
    runtime, start = home(hass, ("bathtub",), ("a", "b"))
    now = first_bath(runtime, start)
    assert "a" in runtime._baths
    del runtime.apartment.residents["a"]
    plan(runtime, now + TICK)
    assert "a" not in runtime._baths


def test_a_bath_over_midnight_leaves_the_next_day_its_own(hass, monkeypatch):
    runtime, start = home(hass, ("bathtub",))
    tub = runtime.apartment.furniture["bathtub0"]
    # The last tick of the day (it began at noon, give or take a tick).
    midnight = start + 12 * 3600
    last = start + (midnight - start - 1) // TICK * TICK
    while dt_util.as_local(dt_util.utc_from_timestamp(last)).hour != 23:
        last -= TICK
    real = chore_rule._chore_options
    monkeypatch.setattr(
        chore_rule,
        "_chore_options",
        lambda *args, **kwargs: (("bathe", tub), [], []),
    )
    for now in (last, last + TICK, last + TICK, last + TICK):
        assert plan(runtime, now)["a"]["activity"] == "bathe"
    assert dt_util.as_local(dt_util.utc_from_timestamp(last + TICK)).hour == 0
    monkeypatch.setattr(chore_rule, "_chore_options", real)
    found = washes(runtime, last + 2 * TICK, 11 * 3600 // TICK)
    assert [kind for _, kind, _ in found] == ["bathe"]
