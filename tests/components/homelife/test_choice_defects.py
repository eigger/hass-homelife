"""A dark room by day, and how a resident's time was taken up there (CHOICE-01)."""

from itertools import pairwise, product

import pytest

from custom_components.homelife.apartment import ResidentMember

from . import day_sim
from .test_pet_bed import TICK, _at, _evaluate, _home

# -- A dark room puts nobody who is rested to bed by day -------------------------------


def _dark_home(hass, resident, hour):
    """The needs are as given at the hour looked at: none have run down since."""
    return _home(hass, [resident], {"home": ("bed",)}, _at(hour, 1))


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
        # Both ends of the night.
        ("cat", 6, 80, True),
        ("cat", 7, 80, False),
        ("cat", 21, 80, False),
        ("cat", 22, 80, True),
        ("person_casual", 14, 80, False),
        ("person_casual", 23, 80, True),
    ],
)
def test_who_goes_to_bed_in_a_dark_room(hass, kind, hour, energy, sleeps):
    runtime = _dark_home(hass, _sleeper_to_be(kind, energy), hour)
    # A minute past: the plan tick of the full hour may begin before it.
    view = _evaluate(runtime, _at(hour, 1), lit=(), update_plan=True)["a"]
    assert (view["activity"] in ("sleep", "nap", "charge")) is sleeps, view


@pytest.mark.parametrize("lamps", ["on", "off"])
@pytest.mark.parametrize("hour", [13, 23], ids=["day", "night"])
@pytest.mark.parametrize("kind", ["person_casual", "cat", "robot", "mori"])
def test_plan_and_read_agree_about_sleep(hass, kind, hour, lamps):
    rooms = {"home": ("bed",), "x": ("sofa",)}
    lit = set(rooms) if lamps == "on" else ()
    for energy in (30, 66, 74, 95):
        member = _sleeper_to_be(kind, energy)
        runtime = _home(hass, [member], rooms, _at(hour, 1))
        for step in range(40):
            now = _at(hour, 1) + step * TICK
            plan = _evaluate(runtime, now, lit=lit, update_plan=True)["a"]
            read = _evaluate(runtime, now, lit=lit)["a"]
            for field in ("activity", "current_room_id", "furniture_id"):
                assert read[field] == plan[field], (energy, step, field)


@pytest.mark.parametrize("kind", ["cat", "robot", "mori"])
def test_a_read_names_the_sleep_the_plan_did(hass, kind):
    """A nap taken up this tick must not count as sleep already under way."""
    for energy, hour in product((66, 70, 74), (9, 13, 16)):
        member = _sleeper_to_be(kind, energy)
        runtime = _home(hass, [member], {"home": ("bed",), "x": ("sofa",)}, _at(hour))
        for step in range(60):
            now = _at(hour) + step * TICK
            plan = _evaluate(runtime, now, lit=(), update_plan=True)["a"]
            read = _evaluate(runtime, now, lit=())["a"]
            assert read["activity"] == plan["activity"], (energy, hour, step)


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
