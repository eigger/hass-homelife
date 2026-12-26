"""The computer: one seat, a variant chosen from the slot, reading at a desk instead."""

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime

DAY = 86400 + 55 * 13  # 00:11 UTC, afternoon only under the fixture time zone.


def _runtime(hass, residents, kinds=("computer",)):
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


def _evaluate(runtime, now):
    return {
        item["id"]: item
        for item in runtime._evaluate_residents(now, {"home"}, update_plan=False)
    }


def _computer_times(runtime, who="a", count=3):
    """Times at which the resident sits at a computer, found deterministically."""
    found = []
    for step in range(400):
        now = DAY + 55 * step
        if _evaluate(runtime, now)[who]["activity"] == "computer":
            found.append(now)
        if len(found) == count:
            break
    return found


def test_computer_is_a_placeable_kind():
    assert FURNITURE_SIZES["computer"] == (30, 18)


def test_computer_round_trips_through_save_and_restore():
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "pc", "room_id": "home", "kind": "computer", "x": 60, "y": 40}
    )
    restored = Apartment.restore(data)
    assert restored.furniture["pc"].kind == "computer"
    assert Apartment.restore(restored.dump()).furniture["pc"].kind == "computer"


def test_resident_uses_the_computer_with_a_stable_mode(hass):
    runtime = _runtime(hass, [_person("a")])
    times = _computer_times(runtime)
    assert times
    first = _evaluate(runtime, times[0])["a"]
    assert (first["furniture_id"], first["furniture_kind"]) == ("computer0", "computer")
    assert first["computer_mode"] in ("type", "video", "game")
    assert first["seat_index"] is None
    # The same time and state give the same mode.
    assert _evaluate(runtime, times[0])["a"]["computer_mode"] == first["computer_mode"]
    modes = {
        _evaluate(runtime, now)["a"]["computer_mode"]
        for now in _computer_times(runtime, count=40)
    }
    assert modes == {"type", "video", "game"}


def test_mode_order_depends_on_personality():
    from custom_components.homelife.room_snapshot import _computer_mode

    calm = _person("a", personality="calm")
    playful = _person("a", personality="playful")
    assert _computer_mode(calm, 0) == "type"
    assert _computer_mode(playful, 0) == "game"
    assert _computer_mode(calm, 8) == _computer_mode(calm, 15) is not None


def test_other_activities_have_no_mode(hass):
    runtime = _runtime(hass, [_person("a")])
    for now in (DAY + 55 * step for step in range(60)):
        item = _evaluate(runtime, now)["a"]
        assert (item["computer_mode"] is not None) == (item["activity"] == "computer")


def test_occupied_computer_sends_the_second_resident_to_a_desk(hass):
    # Playful residents: calm ones keep their reading corner when a desk is free.
    runtime = _runtime(
        hass,
        [_person("a", personality="playful"), _person("b", personality="playful")],
        ("computer", "desk"),
    )
    seen = False
    for step in range(400):
        view = _evaluate(runtime, DAY + 55 * step)
        if view["a"]["activity"] == "computer" and view["b"]["activity"] == "read":
            assert view["a"]["furniture_id"] == "computer0"
            assert view["b"]["furniture_id"] == "desk1"
            seen = True
            break
    assert seen


def test_two_computers_serve_two_residents(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], ("computer", "computer"))
    for step in range(400):
        view = _evaluate(runtime, DAY + 55 * step)
        if view["a"]["activity"] == view["b"]["activity"] == "computer":
            assert {view["a"]["furniture_id"], view["b"]["furniture_id"]} == {
                "computer0",
                "computer1",
            }
            return
    raise AssertionError("both residents never used a computer")


def test_without_a_computer_nobody_chooses_it(hass):
    runtime = _runtime(hass, [_person("a")], ("desk", "chair"))
    for step in range(200):
        assert _evaluate(runtime, DAY + 55 * step)["a"]["activity"] != "computer"


def test_pets_never_use_the_computer(hass):
    runtime = _runtime(
        hass, [_person("a", "cat", "playful"), _person("b", "dog")], ("computer",)
    )
    for step in range(300):
        for item in _evaluate(runtime, DAY + 55 * step).values():
            assert item["activity"] != "computer"
            assert item["furniture_kind"] != "computer"


def test_using_a_computer_calls_no_services(hass):
    runtime = _runtime(hass, [_person("a")])
    runtime.apartment.bindings["furniture:computer0"] = "switch.pc"
    hass.states.async_set("switch.pc", "on")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    times = _computer_times(runtime)
    assert times
    runtime._evaluate_residents(times[0], {"home"}, update_plan=True)
    assert calls == []


def test_desk_fallback_reading_in_the_dark_gets_dark_coping(hass):
    """The read that replaces a taken computer is judged like any other read."""
    traits = {
        "sociability": 0.1,
        "activity": 0.1,
        "sensitivity": 0.9,
        "independence": 0.9,
        "curiosity": 0.2,
    }
    runtime = _runtime(
        hass,
        [_person("a", personality="playful"), _person("b", personality="playful")],
        ("computer", "desk"),
    )
    runtime.apartment.residents["b"].traits = traits
    for step in range(400):
        now = DAY + 55 * step
        view = _evaluate(runtime, now)
        if (view["a"]["activity"], view["b"]["activity"]) == ("computer", "read"):
            break
    else:
        raise AssertionError("no time with a computer user and a desk reader")
    runtime._evaluate_residents(now, {"home"}, update_plan=True)
    dark = {
        item["id"]: item
        for item in runtime._evaluate_residents(now + 55, set(), update_plan=True)
    }
    assert dark["a"]["activity"] == "computer"
    assert dark["b"]["coping"] == {"axis": "dark", "kind": "dark_switch"}
    assert dark["b"]["activity"] == "rest"


def test_calm_resident_still_uses_the_computer_in_a_room_with_a_desk(hass):
    """A computer is more than a reading corner: calm residents do not only read."""
    runtime = _runtime(hass, [_person("a")], ("desk", "computer"))
    activities = {
        runtime._evaluate_residents(DAY + 55 * step, {"home"}, update_plan=True)[0][
            "activity"
        ]
        for step in range(600)
    }
    assert "computer" in activities
