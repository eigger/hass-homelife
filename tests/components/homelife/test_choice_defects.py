"""Two faults of how a resident's time was taken up (CHOICE-01)."""

from itertools import pairwise

import pytest

from custom_components.homelife.apartment import ResidentMember

from . import day_sim
from .test_pet_bed import TICK, _at, _evaluate, _home

# -- A dark room puts nobody who is rested to bed by day -------------------------------


def _dark_home(hass, resident, hour):
    """The needs are as given at the hour looked at: none have run down since."""
    return _home(hass, [resident], {"home": ("bed",)}, _at(hour))


def _sleeper_to_be(kind, energy):
    return ResidentMember(
        "a", "a", kind, "home", personality="calm", energy=energy, hunger=95, fun=90
    )


@pytest.mark.parametrize(
    ("kind", "hour", "energy", "sleeps"),
    [
        ("cat", 14, 80, False),
        ("cat", 14, 76, False),
        ("cat", 14, 60, True),
        ("robot", 14, 80, False),
        ("mori", 14, 80, False),
        ("mori", 14, 60, True),
        ("cat", 23, 80, True),
        ("mori", 6, 80, True),
        ("person_casual", 14, 80, False),
        ("person_casual", 23, 80, True),
    ],
)
def test_who_goes_to_bed_in_a_dark_room(hass, kind, hour, energy, sleeps):
    runtime = _dark_home(hass, _sleeper_to_be(kind, energy), hour)
    view = _evaluate(runtime, _at(hour), lit=(), update_plan=True)["a"]
    assert (view["activity"] in ("sleep", "nap", "charge")) is sleeps, view


@pytest.mark.parametrize("kind", ["cat", "robot", "mori"])
def test_a_sleep_begun_in_the_dark_is_slept_out(hass, kind):
    """Not one tick at a time: once down they stay until rested, as before."""
    runtime = _dark_home(hass, _sleeper_to_be(kind, 60), 14)
    member = runtime.apartment.residents["a"]
    now = _at(14)
    # Energy as it comes back: over 65 they sleep on, at 90 the dark no longer holds them.
    for energy, sleeps in ((60, True), (66, True), (80, True), (89, True), (90, False)):
        member.energy = energy
        view = _evaluate(runtime, now, lit=(), update_plan=True)["a"]
        assert (view["activity"] in ("sleep", "nap", "charge")) is sleeps, energy
        now += TICK


async def test_moris_night_is_not_napped_away_by_day(monkeypatch):
    """The one bed stands in a room whose lamps are never on. Napping a tick at a time
    all day left Mori too rested to sleep at night (a quarter of it, before)."""
    who = ("anna", "mori")
    monkeypatch.setattr(day_sim, "ROOMS", (day_sim.ROOMS[0], day_sim.ROOMS[2]))
    monkeypatch.setattr(
        day_sim, "FURNITURE", (("plain_bed", "bed", "bed_plain", 18, 19),)
    )
    monkeypatch.setattr(
        day_sim, "RESIDENTS", {key: day_sim.RESIDENTS[key] for key in who}
    )
    run = await day_sim.run_day(
        monkeypatch,
        days=2,
        start="2026-12-14",
        lit=lambda hour: {"home"} if 18 <= hour < 23 else set(),
        friends=who,
    )
    line = run["mori"]
    night = [step.asleep for step in line if step.hour >= 23 or step.hour < 6]
    assert sum(night) >= 0.85 * len(night)
    assert not [
        now
        for before, now in pairwise(line)
        if now.asleep
        and not before.asleep
        and 9 <= now.hour < 18
        and before.energy >= 85
    ]


# -- The washing is done in a room that is only visited --------------------------------


def _laundry_runs(runtime, start, ticks):
    runs, last = [], None
    for step in range(ticks):
        now = start + step * TICK
        view = _evaluate(runtime, now, update_plan=True)["a"]
        read = _evaluate(runtime, now)["a"]["activity"]
        assert (read == "laundry") == (view["activity"] == "laundry")
        if view["activity"] == "laundry" and last != "laundry":
            runs.append([])
        if view["activity"] == "laundry":
            runs[-1].append(view["current_room_id"])
        last = view["activity"]
    return runs


def test_the_washing_is_done_in_a_room_only_visited(hass):
    resident = ResidentMember(
        "a",
        "a",
        "person_casual",
        "home",
        personality="calm",
        energy=95,
        hunger=95,
        fun=95,
    )
    runtime = _home(hass, [resident], {"home": ("sofa",), "utility": ("washer",)})
    runs = _laundry_runs(runtime, _at(9), 8 * 3600 // TICK)
    assert 1 <= len(runs) <= 2, runs
    # Begun on the one-tick visit and finished on the next.
    assert all(run == ["utility", "utility"] for run in runs), runs


def test_the_washing_is_done_whichever_room_of_the_round_it_is(hass):
    """With a seat beside it and four rooms to go round, the washer's room is only
    visited on turns that an ordinary chore never takes."""
    resident = ResidentMember(
        "a",
        "a",
        "person_casual",
        "home",
        personality="calm",
        energy=95,
        hunger=95,
        fun=95,
    )
    rooms = {
        "home": ("sofa",),
        "utility": ("washer", "armchair"),
        "third": ("sofa",),
        "fourth": ("sofa",),
    }
    runtime = _home(hass, [resident], rooms)
    runs = _laundry_runs(runtime, _at(9), 8 * 3600 // TICK)
    assert 1 <= len(runs) <= 2, runs
