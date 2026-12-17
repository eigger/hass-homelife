"""The robot vacuum object: a dock with a bound ``vacuum.*`` that is only ever read."""

import pytest

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Furniture,
    ResidentMember,
)
from custom_components.homelife.appliances import vacuum_phase
from custom_components.homelife.room import RoomRuntime

from .test_routine import _set_temps


def test_robot_vacuum_has_a_size():
    assert FURNITURE_SIZES["robot_vacuum"] == (14, 14)


@pytest.mark.parametrize(
    ("state", "phase"),
    [
        ("cleaning", "cleaning"),
        ("returning", "returning"),
        ("docked", "docked"),
        ("idle", "idle"),
        ("paused", "idle"),
        ("error", "error"),
        (" Cleaning ", "cleaning"),
        ("unavailable", None),
        ("unknown", None),
        ("on", None),
        ("charging", None),
        ("", None),
    ],
)
def test_vacuum_phase_is_conservative(state, phase):
    assert vacuum_phase("vacuum", state) == phase


def test_only_a_vacuum_entity_has_a_phase():
    for domain in ("switch", "sensor", "binary_sensor", "fan"):
        assert vacuum_phase(domain, "cleaning") is None


def _runtime(hass, monkeypatch, kind="robot_vacuum"):
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "cat", "home", needs_updated_at=43200)
    }
    runtime.apartment.furniture = {"dock": Furniture("dock", "home", kind, 50, 50)}
    runtime.apartment.bindings = {"furniture:dock": "vacuum.robot"}
    _set_temps(monkeypatch, runtime, dict)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    return runtime


def test_binding_exposes_the_phase_and_how_long_ago_it_began(hass, monkeypatch):
    runtime = _runtime(hass, monkeypatch)
    hass.states.async_set("vacuum.robot", "cleaning")
    now = hass.states.get("vacuum.robot").last_changed.timestamp() + 30
    binding = runtime._apartment_snapshot(now)["bindings"]["furniture:dock"]
    assert binding["domain"] == "vacuum"
    assert binding["state"] == "cleaning"
    assert binding["vacuum_phase"] == "cleaning"
    assert binding["changed_age"] == pytest.approx(30, abs=0.1)
    assert binding["last_changed"] == pytest.approx(
        hass.states.get("vacuum.robot").last_changed.timestamp(), abs=0.001
    )
    hass.states.async_set("vacuum.robot", "unavailable")
    binding = runtime._apartment_snapshot(now)["bindings"]["furniture:dock"]
    assert binding["vacuum_phase"] is None


def test_unavailable_vacuum_has_no_age_and_other_domains_have_no_phase(
    hass, monkeypatch
):
    runtime = _runtime(hass, monkeypatch)
    binding = runtime._apartment_snapshot(43200)["bindings"]["furniture:dock"]
    assert binding["vacuum_phase"] is None
    assert "changed_age" not in binding
    runtime.apartment.bindings = {"furniture:dock": "switch.robot"}
    hass.states.async_set("switch.robot", "on")
    binding = runtime._apartment_snapshot(43200)["bindings"]["furniture:dock"]
    assert "vacuum_phase" not in binding


def test_residents_watch_a_cleaning_robot_vacuum_and_nothing_is_called(
    hass, monkeypatch
):
    runtime = _runtime(hass, monkeypatch)
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )
    for state, watching in (
        ("cleaning", True),
        ("returning", False),
        ("docked", False),
        ("idle", False),
        ("error", False),
        ("unavailable", False),
    ):
        hass.states.async_set("vacuum.robot", state)
        resident = runtime._resident_members_snapshot(43200, {"home"})[0]
        assert (resident["activity"] == "vacuum") is watching, state
        if watching:
            assert resident["furniture_kind"] == "robot_vacuum"
            assert resident["furniture_id"] == "dock"
    assert calls == []


def test_the_dock_is_never_a_leisure_destination(hass, monkeypatch):
    runtime = _runtime(hass, monkeypatch)
    runtime.apartment.bindings = {}
    for now in range(43200, 43200 + 55 * 40, 55):
        resident = runtime._resident_members_snapshot(now, {"home"})[0]
        assert resident["furniture_kind"] != "robot_vacuum"
