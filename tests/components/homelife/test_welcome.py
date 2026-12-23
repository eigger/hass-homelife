"""Household welcome transitions, settings and protected plans."""

from datetime import UTC, datetime

import pytest
from homeassistant.core import State

from custom_components.homelife.apartment import (
    Furniture,
    Opening,
    ResidentMember,
    Space,
)
from custom_components.homelife.welcome import ACTIONS, Welcome

from .test_appliance_objects import NOON, _scene
from .test_coping import HOMEBODY, _person
from .test_creativity import creative_home, find_work
from .test_room_occupancy import _command


def test_debounce_and_cooldown():
    w = Welcome()
    w.observe(None, False, 0)
    w.observe(False, True, 600)
    assert w.deadline is None
    w.observe(True, False, 601)
    w.observe(False, False, 900)
    w.observe(False, True, 1202)
    w.observe(True, True, 1212)
    assert w.deadline == 1232
    w.confirm(1231, True)
    assert not w.active(1231)
    w.observe(True, False, 1231)
    w.confirm(1232, True)
    assert w.deadline is None
    w.observe(False, True, 1900)
    w.confirm(1930, True)
    assert w.active(1930) and not w.active(1950)
    w.observe(True, False, 2000)
    w.observe(False, True, 2700)
    assert w.deadline is None
    w.observe(True, False, 2701)
    w.observe(False, True, 3730)
    assert w.deadline == 3760


@pytest.mark.parametrize("state", ["unknown", "unavailable", "bad", None])
def test_disconnected(state):
    w = Welcome()
    missing = w.read(State("binary_sensor.house", state) if state else None)
    assert missing is None
    w.observe(None, False, 0)
    w.observe(False, missing, 700)
    w.observe(missing, True, 710)
    assert w.deadline is None
    w.observe(True, False, 800)
    w.observe(False, True, 1500)
    w.observe(True, missing, 1510)
    w.confirm(1530, True)
    assert not w.active(1530)


async def test_subscription(hass, entry, hass_ws_client, freezer):
    runtime = entry.runtime_data
    client = await hass_ws_client()
    entity = "zone.house"
    hass.states.async_set(entity, "0")
    assert not (await _command(client, "set_request_settings", welcome_home="yes"))[
        "success"
    ]
    assert (
        await _command(
            client, "set_request_settings", presence_entity=entity, welcome_home=True
        )
    )["success"]
    assert runtime._storage_data()["request_settings"]["welcome_home"] is True
    freezer.tick(601)
    hass.states.async_set(entity, "1", {"persons": ["person.private"]})
    await hass.async_block_till_done()
    w = runtime._welcome
    assert w.pending
    assert "person.private" not in str(runtime.snapshot(w.pending - 1))
    runtime._watch_welcome()
    assert w.deadline is None
    hass.states.async_set(entity, "0")
    await hass.async_block_till_done()
    freezer.tick(601)
    hass.states.async_set(entity, "2")
    await hass.async_block_till_done()
    due = w.pending
    assert due
    runtime.diagnostics_enabled = True
    freezer.tick(30)
    runtime._tick(datetime.fromtimestamp(due, UTC))
    assert w.active(due)
    assert runtime.observation is None and not runtime.decision_history
    runtime.async_set_request_settings({"welcome_home": False})
    assert w.deadline is None and runtime._welcome_listener is None


def test_people_and_pets(hass, monkeypatch):
    people = [_person(i, HOMEBODY) for i in "abc"]
    pet = ResidentMember("p", "P", "cat", "home")
    runtime = _scene(hass, monkeypatch, [], [*people, pet])
    people[0].energy = 5
    runtime.apartment.spaces["hall"] = Space("hall", "living", 3, 0, 3, 3)
    doors = runtime.apartment.openings
    doors["entry"] = Opening("entry", "hall", "north", 1, "entry_door")
    w = runtime._welcome
    w.until = NOON + 20

    def plans(now=NOON):
        return runtime._evaluate_residents(now, {"home", "hall"}, update_plan=False)

    views = plans()
    w.lock(views, NOON)
    assert w.cast == {"b", "p"}
    assert {v["activity"] for v in views if v["id"] in w.cast} == set(ACTIONS)
    for v in views:
        if v["id"] in w.cast:
            assert v["current_room_id"] == "hall" and v["opening_id"] == "entry"
            assert v["furniture_id"] is None
    doors.clear()
    doors["door"] = Opening("door", "home", "east", 0, "door")
    people[1].hunger = 5
    views = plans()
    assert not any(v["activity"] == "welcome_home" for v in views)
    assert next(v for v in views if v["id"] == "p")["opening_id"] == "door"
    assert not any(v["activity"] in ACTIONS for v in plans(NOON + 20))


def test_no_arrival_in_memories(hass, monkeypatch):
    runtime = _scene(hass, monkeypatch, [])
    now = datetime.now(UTC).timestamp()
    monkeypatch.setattr(
        runtime, "_weather_state", lambda: State("weather.test", "snowy")
    )
    runtime._observe_memories(
        now, [{"id": "a", "current_room_id": "home", "activity": "welcome_home"}]
    )
    assert runtime.memories[0]["kind"] == "first_snow"
    assert not runtime.memories[0].get("activity")


def test_work_in_progress_is_protected(hass):
    runtime, member = creative_home(hass)
    now = find_work(runtime)
    runtime._welcome.until = now + 20
    assert runtime._plan_residents(now + 1)[0]["activity"] == "create"
    assert member.creative.goal.reason is None


def test_cooking_is_protected(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("stove", "home", "induction", 50, 50)],
        [_person("a", HOMEBODY), _person("b", HOMEBODY)],
    )
    runtime.apartment.residents["a"].hunger = 5
    assert runtime._plan_residents(NOON)[0]["activity"] == "cook"
    runtime._welcome.until = NOON + 20
    plans = runtime._plan_residents(NOON + 1)
    assert {p["id"]: p["activity"] for p in plans} == {"a": "cook", "b": "welcome_home"}
    assert "welcome_home" not in str(runtime._storage_data()["apartment"])
