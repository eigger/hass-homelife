"""PLAN-02: what a panel reads is the plan that was stored, never a second decision."""

from datetime import UTC, datetime

from homeassistant.util import dt as dt_util

from custom_components.homelife import room
from custom_components.homelife.planner import decide
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep

from .test_pet_bed import TICK, _at, _home, _person
from .test_world_events import bird_home, local

ROOMS = {"home": ("sofa", "computer", "rug"), "other": ("bed",)}


def _runtime(hass, monkeypatch, *members):
    now = _at(12)
    people = list(members) or [_person("a", "mori", energy=80), _person("b", "cat")]
    runtime = _home(hass, people, ROOMS, now - TICK)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    return runtime, now


def _views(runtime, now):
    return runtime._resident_members_snapshot(now, runtime._lit_rooms())


def _count_decisions(monkeypatch):
    calls = []
    plan = decide.plan

    def counted(home, now, *args, **kwargs):
        calls.append(now)
        return plan(home, now, *args, **kwargs)

    monkeypatch.setattr(decide, "plan", counted)
    return calls


def test_a_snapshot_decides_once(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch)
    calls = _count_decisions(monkeypatch)
    _views(runtime, now)
    assert calls == [now]


def test_reading_the_stored_plan_changes_nothing(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch)
    runtime._advance_world(now)
    saved = runtime._storage_data()
    first = runtime._read_plan(now)
    calls = _count_decisions(monkeypatch)
    assert runtime._read_plan(now) == first
    assert runtime._read_plan(now + 30) == first
    assert not calls
    assert runtime._storage_data() == saved


def test_a_reader_cannot_edit_the_stored_plan(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch)
    runtime._advance_world(now)
    first = runtime._read_plan(now)
    changed = runtime._read_plan(now)
    changed[0]["activity"] = "nothing"
    changed[0]["needs"]["energy"] = -1
    changed[0]["player"]["reaction"] = "nothing"
    assert runtime._read_plan(now) == first


def test_a_read_shows_the_resident_as_they_are_now(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch)
    runtime._advance_world(now)
    before = runtime._read_plan(now)[0]
    runtime.apartment.residents["a"].mood = 5
    after = runtime._read_plan(now)[0]
    assert after["mood"] == 5
    # "comfort" in a view is the plan's word for the room, not the need.
    assert after["comfort"] == before["comfort"]


def test_an_edit_is_on_the_next_snapshot(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch, _person("a", "mori", energy=5))
    [view] = _views(runtime, now)
    assert view["furniture_id"]
    del runtime.apartment.furniture[view["furniture_id"]]
    [after] = _views(runtime, now)
    assert after["furniture_id"] != view["furniture_id"]


def test_a_removed_resident_is_not_on_the_next_snapshot(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch)
    _views(runtime, now)
    del runtime.apartment.residents["b"]
    assert [v["id"] for v in _views(runtime, now)] == ["a"]
    del runtime.apartment.residents["a"]
    assert _views(runtime, now) == []


def test_an_interaction_is_on_the_next_snapshot(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch, _person("a", "mori", energy=80))
    _views(runtime, now)
    runtime.async_interact_resident("a", "greet")
    [view] = _views(runtime, now)
    assert view["player"]["reaction"]
    runtime._timer()


def test_only_a_tick_takes_on_somebody_for_a_parcel(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    home = runtime.apartment
    home.furniture.clear()
    home.spaces["home"].kind = "living"
    now = local() + 1080
    runtime.world_id, _ = bird_home(home, now)
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "pouring")
    runtime._tick(dt_util.utcnow())
    (scene,) = runtime.events.active
    now = scene.transition
    runtime._tick(dt_util.utcnow())
    assert scene.roles == {"lead": "mori"}
    scene.roles.clear()
    [view] = _views(runtime, now + 1)
    assert "event_id" not in view
    runtime._tick(datetime.fromtimestamp(now + 2, UTC))
    assert scene.roles == {"lead": "mori"}


async def test_a_restarted_home_without_residents_keeps_ticking(hass, monkeypatch):
    before = RoomRuntime(hass)
    before.apartment.residents.clear()
    saved = before._storage_data()
    runtime = RoomRuntime(hass)
    runtime._restore_world(saved, local())
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    runtime._tick(dt_util.utcnow())
    assert runtime._resident_members_snapshot(local(), set()) == []


def test_a_first_read_has_the_needs_the_plan_settled(hass, monkeypatch):
    runtime, now = _runtime(hass, monkeypatch, _person("a", "mori", energy=80))
    member = runtime.apartment.residents["a"]
    runtime._advance_world(now)
    member.comfort = 12
    assert runtime._read_plan(now)[0]["needs"]["comfort"] == 12
