"""The coffee machine: brew at the machine, carry the cup to a seat, sip."""

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_snapshot import _coffee_stage
from custom_components.homelife.routine import advance_needs

DAY = 86400 + 55 * 13


def _runtime(hass, residents, kinds=("coffee_machine",)):
    runtime = RoomRuntime(hass)
    runtime.apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={
            f"{kind}{index}": Furniture(
                f"{kind}{index}", "home", kind, 20 + index * 25, 40
            )
            for index, kind in enumerate(kinds)
        },
        residents={item.id: item for item in residents},
    )
    return runtime


def _person(resident_id, kind="person_casual", personality="calm"):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        needs_updated_at=DAY,
        personality=personality,
        energy=90,
        fun=50,
    )


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item
        for item in runtime._evaluate_residents(now, set(lit), update_plan=update_plan)
    }


def _find(runtime, check, steps=600):
    for step in range(steps):
        now = DAY + 55 * step
        view = _evaluate(runtime, now)
        if check(view):
            return now, view
    raise AssertionError("scene never happened")


def test_coffee_machine_is_a_placeable_kind():
    assert FURNITURE_SIZES["coffee_machine"] == (16, 14)


def test_coffee_machine_round_trips_through_save_and_restore():
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "cm", "room_id": "home", "kind": "coffee_machine", "x": 60, "y": 40}
    )
    restored = Apartment.restore(data)
    assert restored.furniture["cm"].kind == "coffee_machine"
    again = Apartment.restore(restored.dump())
    assert again.furniture["cm"].kind == "coffee_machine"


def test_stage_alternates_brew_then_sip():
    assert [_coffee_stage(slot) for slot in range(4)] == ["brew", "sip", "brew", "sip"]


def test_brew_then_sip_over_consecutive_ticks_with_a_seat(hass):
    runtime = _runtime(hass, [_person("a")], ("coffee_machine", "chair"))
    now, brew = _find(
        runtime,
        lambda v: v["a"]["activity"] == "coffee" and v["a"]["coffee_stage"] == "brew",
    )
    first = brew["a"]
    assert (first["furniture_id"], first["furniture_kind"]) == (
        "coffee_machine0",
        "coffee_machine",
    )
    assert first["seat_index"] is None
    # The very same time gives the very same stage.
    assert _evaluate(runtime, now)["a"]["coffee_stage"] == "brew"
    # One plan tick later the cup is carried to the free chair.
    second = _evaluate(runtime, now + 55)["a"]
    assert second["activity"] == "coffee"
    assert second["coffee_stage"] == "sip"
    assert (second["furniture_id"], second["furniture_kind"]) == ("chair1", "chair")


def test_without_a_seat_the_cup_is_finished_beside_the_machine(hass):
    runtime = _runtime(hass, [_person("a")])
    now, _ = _find(
        runtime,
        lambda v: v["a"]["activity"] == "coffee" and v["a"]["coffee_stage"] == "brew",
    )
    sip = _evaluate(runtime, now + 55)["a"]
    assert sip["activity"] == "coffee"
    assert sip["coffee_stage"] == "sip"
    assert sip["furniture_kind"] == "coffee_machine"


def test_a_sofa_seat_is_claimed_through_the_ledger(hass):
    runtime = _runtime(
        hass,
        [_person("a"), _person("b")],
        ("coffee_machine", "sofa"),
    )

    def sipping(view):
        mine = view["a"]
        return mine["activity"] == "coffee" and mine["coffee_stage"] == "sip"

    now, view = _find(
        runtime, lambda v: sipping(v) and v["a"]["furniture_kind"] == "sofa"
    )
    assert view["a"]["seat_index"] in (0, 1)
    # Never the seat of someone else on the same sofa.
    other = view["b"]
    if other["furniture_id"] == "sofa1":
        assert other["seat_index"] != view["a"]["seat_index"]


def test_a_taken_seat_is_not_used_for_the_cup(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], ("coffee_machine", "chair"))
    now, view = _find(
        runtime,
        lambda v: (
            v["b"]["activity"] == "coffee"
            and v["b"]["coffee_stage"] == "sip"
            and v["a"]["furniture_id"] == "chair1"
        ),
    )
    # The only chair is a's: b finishes beside the machine instead.
    assert view["b"]["furniture_id"] == "coffee_machine0"


def test_an_occupied_machine_sends_the_second_resident_elsewhere(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")])
    crowded = 0
    for step in range(600):
        view = _evaluate(runtime, DAY + 55 * step)
        at_machine = [
            v for v in view.values() if v["furniture_id"] == "coffee_machine0"
        ]
        # The machine has one place: nobody shares it, whatever the stage.
        assert len(at_machine) <= 1
        crowded += all(v["activity"] == "coffee" for v in view.values())
    assert crowded == 0


def test_two_machines_serve_two_residents(hass):
    runtime = _runtime(
        hass, [_person("a"), _person("b")], ("coffee_machine", "coffee_machine")
    )
    _find(
        runtime,
        lambda v: (
            v["a"]["furniture_kind"] == v["b"]["furniture_kind"] == "coffee_machine"
            and v["a"]["activity"] == v["b"]["activity"] == "coffee"
            and v["a"]["furniture_id"] != v["b"]["furniture_id"]
        ),
    )


def test_pets_never_use_the_coffee_machine(hass):
    runtime = _runtime(
        hass, [_person("a", "cat", "calm"), _person("b", "dog", "social")]
    )
    for step in range(300):
        for item in _evaluate(runtime, DAY + 55 * step).values():
            assert item["activity"] != "coffee"
            assert item["furniture_kind"] != "coffee_machine"
            assert item["coffee_stage"] is None


def test_other_activities_have_no_stage(hass):
    runtime = _runtime(hass, [_person("a")], ("coffee_machine", "chair", "desk"))
    for step in range(120):
        item = _evaluate(runtime, DAY + 55 * step)["a"]
        assert (item["coffee_stage"] is not None) == (item["activity"] == "coffee")


def test_without_a_machine_nobody_makes_coffee(hass):
    runtime = _runtime(hass, [_person("a")], ("chair", "desk"))
    for step in range(200):
        assert _evaluate(runtime, DAY + 55 * step)["a"]["activity"] != "coffee"


def test_coffee_in_the_dark_is_not_a_reading_and_keeps_its_stage(hass):
    """Coffee is no read, so darkness coping leaves it alone; unlit rooms still work."""
    runtime = _runtime(hass, [_person("a")], ("coffee_machine", "chair"))
    for step in range(600):
        now = DAY + 55 * step
        dark = _evaluate(runtime, now, lit=(), update_plan=True)["a"]
        if dark["activity"] == "coffee":
            assert dark["coping"] is None
            return
    raise AssertionError("no coffee in the dark")


def test_unlit_rooms_never_leave_a_half_coffee_state(hass):
    """Stage and furniture stay consistent when the room is dark, counter or not."""
    runtime = _runtime(
        hass, [_person("a"), _person("b")], ("coffee_machine", "kitchen_counter")
    )
    seen = set()
    for step in range(600):
        for item in _evaluate(runtime, DAY + 55 * step, lit=()).values():
            if item["activity"] == "coffee":
                assert item["coffee_stage"] in ("brew", "sip")
                assert item["furniture_kind"] == "coffee_machine"
            else:
                assert item["coffee_stage"] is None
            seen.add(item["activity"])
    assert "coffee" in seen


def test_using_the_machine_calls_no_services(hass):
    runtime = _runtime(hass, [_person("a")])
    runtime.apartment.bindings["furniture:coffee_machine0"] = "switch.brewer"
    hass.states.async_set("switch.brewer", "on")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    now, _ = _find(runtime, lambda v: v["a"]["activity"] == "coffee")
    runtime._evaluate_residents(now, {"home"}, update_plan=True)
    assert calls == []


def test_coffee_restores_energy_a_little():
    def after(activity):
        member = _person("a")
        member.energy = 50
        member.planned_activity = activity
        member.needs_updated_at = 0.0
        advance_needs(member, 3600.0, lambda _t: 12)
        return member.energy

    assert after("coffee") > after("rest")
    assert after("coffee") < after("sleep")
    # Coffee does not restore hunger or fun beyond what resting does.
    member = _person("a")
    member.hunger = member.fun = 50
    member.planned_activity = "coffee"
    member.needs_updated_at = 0.0
    advance_needs(member, 3600.0, lambda _t: 12)
    assert member.hunger < 50 and member.fun < 50
