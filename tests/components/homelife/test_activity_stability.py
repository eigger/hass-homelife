"""Regression tests for long climate holds and short-lived action reversals."""

import pytest

from custom_components.homelife import choice, feelings, room
from custom_components.homelife.apartment import Furniture, ResidentMember
from custom_components.homelife.const import MOVEMENT_SECONDS

from .test_coping import HOMEBODY, NOON, _lit, _person, _readings, _runtime


def test_blanket_releases_routine_without_forgetting_cold(hass, monkeypatch):
    member = _person("a", HOMEBODY)
    runtime = _runtime(
        hass, furniture=[Furniture("sofa", "home", "sofa", 30, 60)], residents=[member]
    )
    _readings(monkeypatch, runtime, {"home": 14})
    lit = _lit(monkeypatch, runtime, {"home"})

    def at(seconds):
        return runtime._resident_members_snapshot(NOON + seconds, lit)[0]

    assert at(0)["coping"] == {"axis": "cold", "kind": "blanket"}
    assert at(299)["coping"]
    assert at(300)["coping"]  # Five seconds left in the current movement slot.
    for t in (305, 305, 1199):
        assert not at(t)["coping"]
        assert member.discomfort["cold"]["active"]
        assert member.discomfort["cold"]["coping_at"] == NOON
    at(1200)
    assert member.discomfort["cold"]["coping_at"] == NOON + feelings.COPING_HOLD


@pytest.mark.parametrize("energy", [24.99, 34.99])
def test_awake_rest_does_not_bounce_at_sleep_threshold(hass, monkeypatch, energy):
    member = _person("a", HOMEBODY, energy=energy)
    runtime = _runtime(hass, residents=[member])
    _readings(monkeypatch, runtime, {"home": 14 if energy < 25 else 22})
    lit = _lit(monkeypatch, runtime, {"home"})
    for t in (0, 10, 55, 110):
        [view] = runtime._resident_members_snapshot(NOON + t, lit)
        assert view["activity"] == "tired_rest"
    assert member.energy == pytest.approx(energy + 8 * 110 / 3600)
    member.hunger = 15
    [view] = runtime._resident_members_snapshot(NOON + 111, lit)
    assert view["activity"] in ("cook", "snack")


def test_daily_timer_spacing_and_explicit_deadline(hass, monkeypatch):
    member = _person("a", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    wakes = []
    monkeypatch.setattr(room.dt_util, "as_local", lambda value: value)
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda h, fn, at: wakes.append(at.timestamp()),
    )
    now = NOON
    # The active world clock still wakes on every half hour.
    while now < NOON + 6 * 3600:
        runtime._schedule_and_publish(now)
        if len(wakes) > 1:
            assert 0 < wakes[-1] - now <= 55
            if wakes[-1] - now <= 15:
                assert now % 1800 == 0 or wakes[-1] % 1800 == 0
        now = wakes[-1]
    assert 57585 in wakes and 57600 in wakes  # 16:00 event after 15 seconds
    assert any(t % 1800 == 900 and t % 55 != 0 for t in wakes)
    member.player_reaction_until = now + 3
    runtime._schedule_and_publish(now)
    assert wakes[-1] == now + 3


def test_night_sleep_lasts_past_the_wake_threshold_until_morning(hass, monkeypatch):
    monkeypatch.setattr(room.dt_util, "as_local", lambda value: value)
    night = 23 * 3600
    member = _person("a", HOMEBODY, energy=74.99)
    member.needs_updated_at = night
    runtime = _runtime(
        hass, furniture=[Furniture("bed", "home", "bed", 40, 60)], residents=[member]
    )
    _readings(monkeypatch, runtime, {"home": 22})
    lit = _lit(monkeypatch, runtime, {"home"})
    # Energy passes 77 after about seven minutes and reaches 100 within two hours.
    for t in (0, 10, 55, 110, 440, 495, 3600, 7200, 8 * 3600 - 55):
        [view] = runtime._resident_members_snapshot(night + t, lit)
        assert view["activity"] == "sleep", t
    for t in (8 * 3600, 8 * 3600 + 55, 8 * 3600 + 600):
        [view] = runtime._resident_members_snapshot(night + t, lit)
        assert view["activity"] != "sleep", t


def test_cold_day_cat_leaves_sofa_and_eats(hass, monkeypatch):
    """Simulate 24 hours with the normal clock, including half-hour event wakes."""
    cat = ResidentMember(
        "cat",
        "Cat",
        "cat",
        "home",
        needs_updated_at=NOON,
        personality="calm",
        traits=HOMEBODY.copy(),
        energy=49,
        hunger=70,
        fun=62,
    )
    runtime = _runtime(
        hass,
        residents=[cat],
        furniture=[
            Furniture("sofa", "home", "sofa", 20, 60),
            Furniture("chair", "home", "chair", 40, 40),
            Furniture("bowl", "home", "pet_bowl", 60, 60),
            Furniture("bed", "home", "pet_bed", 80, 80),
        ],
    )
    _readings(monkeypatch, runtime, {"home": 18})
    lit = _lit(monkeypatch, runtime, {"home"})
    wakes = []
    monkeypatch.setattr(room.dt_util, "as_local", lambda value: value)
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda h, fn, at: wakes.append(at.timestamp()),
    )
    now = NOON
    sitting = longest = 0
    activities = set()
    while now < NOON + 86400:
        [view] = runtime._resident_members_snapshot(now, lit)
        runtime._schedule_and_publish(now)
        assert wakes[-1] > now
        activities.add(view["activity"])
        if view["activity"] == "sit" and view["furniture_id"] == "sofa":
            sitting += wakes[-1] - now
            longest = max(longest, sitting)
        else:
            sitting = 0
        now = wakes[-1]
    # The longest a seat is chosen for, and a blanket taken on it just before the end.
    limit = 60 * choice.MINUTES["sit"][1] + feelings.BLANKET_SECONDS + MOVEMENT_SECONDS
    assert 0 < longest <= limit
    assert {"sit", "eat_bowl", "sleep", "play"} <= activities


def test_a_choice_is_kept_until_something_urgent(hass, monkeypatch):
    member = _person("a", HOMEBODY)
    runtime = _runtime(
        hass,
        ("home", "away"),
        [
            Furniture("a", "home", "chair", 20, 20),
            Furniture("b", "away", "chair", 40, 40),
        ],
        [member],
    )
    _readings(monkeypatch, runtime, dict(home=22, away=22))
    lit = _lit(monkeypatch, runtime, runtime.apartment.spaces)
    boundary = next(
        t
        for t in range(NOON + 5, NOON + 1000)
        if t % 55 == 0 and (t // 55 + ord("a")) % 8 == 5
    )

    def plan(t):
        decisions = {}
        [view] = runtime._evaluate_residents(
            t, lit, update_plan=True, decisions=decisions
        )
        return view["furniture_id"], [c["reason"] for c in decisions["a"].checks]

    assert plan(boundary - 5)[0] == "a"
    item, checks = plan(boundary)
    assert item == "a" and "keep_choice" in checks
    member.hunger = 5
    _, checks = plan(boundary + 2)
    assert "urgent_food" in checks and "early_change" in checks


def test_reading_cannot_hold_removed_furniture(hass, monkeypatch):
    member = _person("a", HOMEBODY)
    runtime = _runtime(
        hass,
        furniture=[Furniture("desk", "home", "bookcase", 30, 30)],
        residents=[member],
    )
    _readings(monkeypatch, runtime, {"home": 22})
    lit = _lit(monkeypatch, runtime, {"home"})

    def at(t):
        return runtime._resident_members_snapshot(NOON + t, lit)[0]["activity"]

    assert at(0) == at(55) == "read"
    runtime.apartment.furniture.clear()
    assert at(110) != "read"
