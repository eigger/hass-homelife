"""The real planner over every climate, household, layout and half of the day.

The guard for wiring the selector in (CHOICE-02 2/2). What goes wrong in ``main`` is in
``choice_engine_known``; anything more is a failure. Between them the homes hold the
traps of docs/RESIDENT-CHOICE-DESIGN.md (CHOICE-02): a room fled to that turns bad
(``turning``), sleepers and their beds in another room (``bedroom``), a home that is
bad all over, and chores in a room nobody else has a reason to go to (``utility``).
Where a flight begins and ends is checked closer in ``test_choice_refuge_matrix``.
"""

from itertools import product

import pytest

from custom_components.homelife import chores, routine

from .choice_engine import (
    CLIMATES,
    HOUSEHOLDS,
    ROOM_PLANS,
    SCOPES,
    TIMES,
    faults,
    run,
)
from .choice_engine_known import KNOWN

# A comfortable home has no rooms to tell apart.
WEATHERS = [
    (climate, scope)
    for climate, scope in product(CLIMATES, SCOPES)
    if climate != "comfort" or scope == "all"
]


def test_every_known_fault_belongs_to_a_case():
    cases = {
        "/".join((*weather, rooms, household, time))
        for weather in WEATHERS
        for rooms, household, time in product(ROOM_PLANS, HOUSEHOLDS, TIMES)
    }
    assert KNOWN.keys() <= cases


@pytest.mark.parametrize(("climate", "scope"), WEATHERS)
def test_nothing_new_goes_wrong(hass, monkeypatch, climate, scope):
    wrong = {}
    for rooms, household, time in product(ROOM_PLANS, HOUSEHOLDS, TIMES):
        case = "/".join((climate, scope, rooms, household, time))
        with monkeypatch.context() as patch:
            result = run(hass, patch, climate, scope, rooms, household, time)
        if found := faults(result, KNOWN.get(case, {})):
            wrong[case] = found
    assert not wrong


# --- the checks can see what they are there for ----------------------------------

# A home that does its chores: everybody flees to the room with the washer.
CHORE_HOME = ("dry", "living", "utility", "solo", "day")
CHORE_NIGHT = ("comfort", "all", "bedroom", "pets", "night")


def _found(hass, monkeypatch, case):
    with monkeypatch.context() as patch:
        result = run(hass, patch, *case)
    return result, faults(result, KNOWN.get("/".join(case), {}))


def test_chores_are_counted(hass, monkeypatch):
    result, found = _found(hass, monkeypatch, CHORE_HOME)
    assert result.chore_starts == {"laundry": 2, "fold_laundry": 2, "water_plant": 1}
    assert not found


def test_a_chore_without_a_daily_limit_is_caught(hass, monkeypatch):
    monkeypatch.setattr(chores.ChoreLog, "open", lambda *args: True)
    _, found = _found(hass, monkeypatch, CHORE_HOME)
    assert "over_limit" in found


def test_a_chore_dropped_after_a_tick_is_caught(hass, monkeypatch):
    monkeypatch.setattr(chores.ChoreLog, "under_way", lambda *args: None)
    monkeypatch.setattr(chores.ChoreLog, "holds", lambda *args: False)
    _, found = _found(hass, monkeypatch, CHORE_HOME)
    assert "cut_short" in found


def test_a_shuttled_sleeper_is_caught(hass, monkeypatch):
    # Every other tick is a visit, and nobody keeps their place.
    monkeypatch.setattr(
        routine, "visit_index", lambda slot: slot // 2 if slot % 2 else None
    )
    _, found = _found(hass, monkeypatch, CHORE_NIGHT)
    assert "moved_sleeper" in found


def test_a_read_that_differs_from_its_plan_is_caught(hass, monkeypatch):
    result, _ = _found(hass, monkeypatch, CHORE_HOME)
    assert not result.plan_read
    from custom_components.homelife.room_snapshot import SnapshotMixin

    evaluate = SnapshotMixin._evaluate_all

    def forgetful(self, now, lit, *, update_plan, **kwargs):
        views = evaluate(self, now, lit, update_plan=update_plan, **kwargs)
        if not update_plan:
            views[0]["activity"] = "something else"
        return views

    monkeypatch.setattr(SnapshotMixin, "_evaluate_all", forgetful)
    _, found = _found(hass, monkeypatch, CHORE_HOME)
    assert "plan_read" in found


def test_a_night_awake_is_caught(hass, monkeypatch):
    monkeypatch.setattr(routine, "sleeps_through_night", lambda kind: False)
    monkeypatch.setattr(routine, "is_night", lambda hour: False)
    from custom_components.homelife import room_snapshot

    monkeypatch.setattr(room_snapshot, "sleeps_through_night", lambda kind: False)
    monkeypatch.setattr(room_snapshot, "is_night", lambda hour: False)
    _, found = _found(hass, monkeypatch, CHORE_NIGHT)
    assert "night_asleep" in found


def test_a_pet_woken_and_taken_elsewhere_is_caught(hass, monkeypatch):
    """It is never asleep on two ticks in a row, so no sleeper is seen to move."""
    from custom_components.homelife.room_snapshot import SnapshotMixin

    evaluate = SnapshotMixin._evaluate_all

    def roused(self, now, lit, **kwargs):
        views = evaluate(self, now, lit, **kwargs)
        if int(now // 55) % 2 == 0:
            for view in views:
                if view["id"] != "r0" and view["activity"] in ("sleep", "nap"):
                    view.update(activity="play", current_room_id="util")
        return views

    monkeypatch.setattr(SnapshotMixin, "_evaluate_all", roused)
    _, found = _found(hass, monkeypatch, CHORE_NIGHT)
    assert {"woken_away", "short_sleep"} <= found.keys()


# How often main goes to each in that half day (c129632).
HOBBIES_ON_MAIN = {"camera": 14, "dumbbells": 14, "piano": 15, "storage_box": 14}


def test_hobbies_are_not_lost(hass, monkeypatch):
    """The selector takes the place of the visits that lead to them (CHOICE-02 2/2)."""
    result, _ = _found(hass, monkeypatch, ("comfort", "all", "hobbies", "solo", "day"))
    short = {
        kind: result.hobbies.get(kind, 0)
        for kind, count in HOBBIES_ON_MAIN.items()
        if result.hobbies.get(kind, 0) < 0.9 * count
    }
    assert not short
