"""The robot vacuum object: a dock with a bound ``vacuum.*`` that is only ever read."""

import pytest
from homeassistant.core import Event
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.appliances import vacuum_phase
from custom_components.homelife.planner.device_inputs import _ambient_due
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_choice import Start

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


def _runtime(hass, monkeypatch, kind="robot_vacuum", resident_kind="cat"):
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", resident_kind, "home", needs_updated_at=43200)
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
    runtime = _runtime(hass, monkeypatch, resident_kind="person_casual")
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


NOW = 43200


def _due_dock(activity, due):
    """A dock ID whose ambient turn for ``activity`` is (or is not) on at NOW."""
    return next(
        f"dock{i}" for i in range(200) if _ambient_due(f"dock{i}", NOW, activity) is due
    )


def _pets_home(hass, monkeypatch, kind, dock_id, extra=(), dock_room="home", **needs):
    runtime = _runtime(hass, monkeypatch, resident_kind=kind)
    runtime.apartment.residents["a"].__dict__.update(needs)
    from custom_components.homelife.apartment import Space

    runtime.apartment.spaces["other"] = Space("other", "bedroom", 9, 0, 3, 3)
    runtime.apartment.furniture = {
        dock_id: Furniture(dock_id, dock_room, "robot_vacuum", 30, 30),
        **{item.id: item for item in extra},
    }
    runtime.apartment.bindings = {f"furniture:{dock_id}": "vacuum.robot"}
    return runtime


def _view(runtime):
    return runtime._resident_members_snapshot(NOW, {"home", "other"})[0]


@pytest.mark.parametrize("kind", ["cat", "fox"])
def test_a_cat_or_fox_keeps_away_while_the_robot_cleans(hass, monkeypatch, kind):
    dock = _due_dock("flee_vacuum", True)
    runtime = _pets_home(hass, monkeypatch, kind, dock)
    hass.states.async_set("vacuum.robot", "cleaning")
    view = _view(runtime)
    assert view["activity"] == "flee_vacuum"
    # No tree or bed: the corner farthest from the dock (30, 30).
    assert (view["x"], view["y"]) == (85, 85)
    assert view["furniture_id"] is None
    for state in ("docked", "returning", "error", "idle", "unavailable"):
        hass.states.async_set("vacuum.robot", state)
        assert _view(runtime)["activity"] != "flee_vacuum", state


def test_a_fleeing_cat_prefers_a_free_tree_then_a_bed_and_a_fox_never_a_tree(
    hass, monkeypatch
):
    dock = _due_dock("flee_vacuum", True)
    tree = Furniture("tree", "home", "cat_tree", 70, 60)
    bed = Furniture("bed", "home", "pet_bed", 20, 70)
    hass.states.async_set("vacuum.robot", "cleaning")
    cat = _view(_pets_home(hass, monkeypatch, "cat", dock, [tree, bed]))
    assert (cat["furniture_id"], cat["cat_tree_step"]) == ("tree", "perch")
    cat = _view(_pets_home(hass, monkeypatch, "cat", dock, [bed]))
    assert (cat["furniture_id"], cat["cat_tree_step"]) == ("bed", None)
    fox = _view(_pets_home(hass, monkeypatch, "fox", dock, [tree, bed]))
    assert fox["furniture_id"] == "bed"
    assert fox["activity"] == "flee_vacuum"


def test_the_flight_is_ambient_and_only_in_the_robots_own_room(hass, monkeypatch):
    hass.states.async_set("vacuum.robot", "cleaning")
    off = _due_dock("flee_vacuum", False)
    assert _view(_pets_home(hass, monkeypatch, "cat", off))["activity"] != "flee_vacuum"
    dock = _due_dock("flee_vacuum", True)
    runtime = _pets_home(hass, monkeypatch, "cat", dock, dock_room="other")
    assert _view(runtime)["activity"] != "flee_vacuum"


def test_a_sleepy_pet_does_not_react_to_the_robot(hass, monkeypatch):
    dock = _due_dock("flee_vacuum", True)
    hass.states.async_set("vacuum.robot", "cleaning")
    runtime = _pets_home(hass, monkeypatch, "cat", dock, energy=10.0)
    assert _view(runtime)["activity"] in ("sleep", "nap")
    runtime = _pets_home(hass, monkeypatch, "cat", dock, hunger=10.0)
    assert _view(runtime)["activity"] in ("cook", "snack")


@pytest.mark.parametrize("kind", ["dog", "dog_shiba", "dog_husky"])
def test_a_dog_sometimes_follows_the_cleaning_robot(hass, monkeypatch, kind):
    hass.states.async_set("vacuum.robot", "cleaning")
    dock = _due_dock("chase_vacuum", True)
    view = _view(_pets_home(hass, monkeypatch, kind, dock))
    assert (view["activity"], view["furniture_id"]) == ("chase_vacuum", dock)
    off = _due_dock("chase_vacuum", False)
    assert _view(_pets_home(hass, monkeypatch, kind, off))["activity"] != "chase_vacuum"
    hass.states.async_set("vacuum.robot", "docked")
    assert (
        _view(_pets_home(hass, monkeypatch, kind, dock))["activity"] != "chase_vacuum"
    )
    hass.states.async_set("vacuum.robot", "cleaning")
    other = _pets_home(hass, monkeypatch, kind, dock, dock_room="other")
    assert _view(other)["activity"] != "chase_vacuum"


def _people_home(hass, monkeypatch, people):
    runtime = _runtime(hass, monkeypatch, resident_kind="person_casual")
    runtime.apartment.residents = {}
    for rid, kind, extra in people:
        needs = {"energy": 90.0, "hunger": 90.0, "fun": 90.0, **extra}
        runtime.apartment.residents[rid] = ResidentMember(
            rid, rid, kind, "home", **needs
        )
    return runtime


def _help_view(runtime, now):
    for member in runtime.apartment.residents.values():
        member.needs_updated_at = now
    return {
        view["id"]: view for view in runtime._resident_members_snapshot(now, {"home"})
    }


def test_one_person_helps_a_robot_in_error_once_per_episode(hass, monkeypatch):
    runtime = _people_home(
        hass,
        monkeypatch,
        [
            ("c", "person_casual", {}),
            ("b", "person_casual", {}),
            ("a", "person_casual", {"energy": 20.0}),
            ("0", "cat", {}),
        ],
    )
    hass.states.async_set("vacuum.robot", "error")
    began = hass.states.get("vacuum.robot").last_changed.timestamp()
    # Too soon: the robot has only just stopped.
    assert all(
        v["activity"] != "vacuum_help" for v in _help_view(runtime, began + 1).values()
    )
    views = _help_view(runtime, began + 30)
    helpers = [rid for rid, v in views.items() if v["activity"] == "vacuum_help"]
    # The lowest ID among the free people: "a" is worn out, a cat never helps.
    assert helpers == ["b"]
    assert views["b"]["furniture_id"] == "dock"
    # The episode is over after its window: nobody helps again.
    late = _help_view(runtime, began + 600)
    assert all(v["activity"] != "vacuum_help" for v in late.values())
    # A new error is a new episode.
    hass.states.async_set("vacuum.robot", "docked")
    hass.states.async_set("vacuum.robot", "error")
    again = hass.states.get("vacuum.robot").last_changed.timestamp()
    views = _help_view(runtime, max(again, began) + 20)
    assert [r for r, v in views.items() if v["activity"] == "vacuum_help"] == ["b"]


def test_nobody_helps_when_everyone_is_in_need_or_the_vacuum_is_fine(hass, monkeypatch):
    runtime = _people_home(
        hass, monkeypatch, [("a", "person_casual", {"hunger": 10.0})]
    )
    hass.states.async_set("vacuum.robot", "error")
    began = hass.states.get("vacuum.robot").last_changed.timestamp()
    views = _help_view(runtime, began + 30)
    assert views["a"]["activity"] != "vacuum_help"
    runtime.apartment.residents["a"].hunger = 90.0
    hass.states.async_set("vacuum.robot", "cleaning")
    began = hass.states.get("vacuum.robot").last_changed.timestamp()
    assert _help_view(runtime, began + 30)["a"]["activity"] != "vacuum_help"


def _vacuum_device(hass, *others):
    """A vacuum and sibling entities on one device: ``others`` are (domain, name, state)."""
    entry = MockConfigEntry(domain="roborock")
    entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={("roborock", "dev")}
    )
    registry = er.async_get(hass)
    registry.async_get_or_create(
        "vacuum", "roborock", "v", suggested_object_id="s7", device_id=device.id
    )
    hass.states.async_set("vacuum.s7", "cleaning")
    for index, (domain, name, state) in enumerate(others):
        registry.async_get_or_create(
            domain,
            "roborock",
            f"o{index}",
            suggested_object_id=name,
            device_id=device.id,
        )
        hass.states.async_set(f"{domain}.{name}", state)
    return "vacuum.s7"


@pytest.mark.parametrize(
    ("others", "mopping"),
    [
        ([("binary_sensor", "s7_mop_attached", "on")], True),
        ([("binary_sensor", "s7_mop_attached", "off")], False),
        ([("binary_sensor", "s7_mop_attached", "unavailable")], False),
        ([("binary_sensor", "s7_charging", "on")], False),
        ([("select", "s7_mop_intensity", "intense")], True),
        ([("select", "s7_mop_intensity", "off")], False),
        ([("select", "s7_mop_intensity", "none")], False),
        ([("select", "s7_cleaning_mode", "mop")], False),
        ([("select", "s7_mop_mode", "standard")], False),
        ([], False),
    ],
)
def test_mopping_is_read_from_the_vacuums_own_device(
    hass, monkeypatch, others, mopping
):
    from custom_components.homelife.appliances import vacuum_mopping

    entity_id = _vacuum_device(hass, *others)
    assert vacuum_mopping(hass, entity_id) is mopping
    runtime = _runtime(hass, monkeypatch)
    runtime.apartment.bindings = {"furniture:dock": entity_id}
    runtime._watch_light()
    runtime._light_listener()
    binding = runtime._apartment_snapshot(NOW)["bindings"]["furniture:dock"]
    assert binding["mopping"] is mopping


def test_a_vacuum_without_a_device_or_a_state_is_not_mopping(hass, monkeypatch):
    from custom_components.homelife.appliances import vacuum_mopping

    hass.states.async_set("vacuum.loose", "cleaning")
    assert vacuum_mopping(hass, "vacuum.loose") is False
    runtime = _runtime(hass, monkeypatch)
    runtime.apartment.bindings = {"furniture:dock": "vacuum.missing"}
    binding = runtime._apartment_snapshot(NOW)["bindings"]["furniture:dock"]
    assert binding["mopping"] is False


@pytest.mark.parametrize(
    ("features", "state", "actions"),
    [
        (8192 | 4 | 16, "docked", ["start", "pause", "return"]),
        (8192, "docked", ["start"]),
        (0, "docked", []),
        (None, "docked", []),
        (8192 | 4 | 16, "unavailable", []),
        (8192 | 4 | 16, "unknown", []),
    ],
)
def test_the_binding_lists_only_supported_controls(
    hass, monkeypatch, features, state, actions
):
    runtime = _runtime(hass, monkeypatch)
    hass.states.async_set("vacuum.robot", state, {"supported_features": features})
    binding = runtime._apartment_snapshot(NOW)["bindings"]["furniture:dock"]
    assert binding["actions"] == actions


@pytest.mark.parametrize(
    ("mapping", "rooms"),
    [
        (None, None),
        ({}, None),
        ({"area_kitchen": ["3"]}, ["kitchen"]),
        ({"area_kitchen": []}, None),
        ({"somewhere": ["1"]}, None),
    ],
)
def test_mapped_areas_become_the_rooms_the_robot_cleans(
    hass, monkeypatch, mapping, rooms
):
    entity_id = _vacuum_device(hass)
    if mapping is not None:
        er.async_get(hass).async_update_entity_options(
            entity_id, "vacuum", {"area_mapping": mapping}
        )
    runtime = _runtime(hass, monkeypatch)
    kitchen = RoomRuntime(hass).apartment.spaces["kitchen"]
    kitchen.area_id = "area_kitchen"
    runtime.apartment.spaces["kitchen"] = kitchen
    runtime.apartment.bindings = {"furniture:dock": entity_id}
    binding = runtime._apartment_snapshot(NOW)["bindings"]["furniture:dock"]
    assert binding["clean_rooms"] == rooms


def test_a_changed_area_mapping_is_published(hass, monkeypatch):
    runtime = _runtime(hass, monkeypatch)
    runtime.apartment.spaces["home"].area_id = "area_home"
    published = []
    monkeypatch.setattr(runtime, "_throttle_publish", lambda: published.append(1))
    monkeypatch.setattr(runtime, "_find_sensor_sources", lambda: (1, 1))
    runtime._room_sensor_sources = runtime._area_sensor_sources = 1

    def update(entity_id, changes):
        runtime._room_sensor_registry_changed(
            Event(
                "entity_registry_updated",
                {"action": "update", "entity_id": entity_id, "changes": changes},
            )
        )

    update("vacuum.other", {"options": {}})
    update("vacuum.robot", {"name": None})
    assert published == []
    update("vacuum.robot", {"options": {}})
    assert published == [1]


@pytest.mark.parametrize("where", ["home", "other"])
def test_who_helps_is_somebody_really_in_the_robots_room(hass, monkeypatch, where):
    """Not whoever has that room as their own while they are elsewhere."""
    runtime = _people_home(
        hass, monkeypatch, [("a", "person_casual", {}), ("b", "person_casual", {})]
    )
    runtime.apartment.spaces["other"] = Space("other", "bedroom", 9, 0, 3, 3)
    hass.states.async_set("vacuum.robot", "error")
    now = hass.states.get("vacuum.robot").last_changed.timestamp() + 30
    tick = int(now // 55)
    for who, room in (("a", where), ("b", "home")):
        member = runtime.apartment.residents[who]
        runtime._starts[who] = Start(
            tick, member.room_id, member.energy, member.fun, room
        )
    views = _help_view(runtime, now)
    helpers = [who for who, v in views.items() if v["activity"] == "vacuum_help"]
    assert helpers == (["a"] if where == "home" else ["b"])
