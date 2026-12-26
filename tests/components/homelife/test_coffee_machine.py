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


def _ticks(runtime, steps=600):
    """Plan ticks in order: a sip continues the plan the brew tick left behind."""
    return [
        _evaluate(runtime, DAY + 55 * step, update_plan=True) for step in range(steps)
    ]


def _find(runtime, check, steps=600):
    views = _ticks(runtime, steps)
    for step, view in enumerate(views):
        if check(view):
            return step, views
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


def _brewing(who):
    return lambda v: v[who]["activity"] == "coffee" and v[who]["coffee_stage"] == "brew"


def test_brew_then_sip_over_consecutive_ticks_with_a_seat(hass):
    runtime = _runtime(hass, [_person("a")], ("coffee_machine", "chair"))
    # Read the sip while it is current, before planning any later ticks.
    for step in range(600):
        views = _evaluate(runtime, DAY + step * 55, update_plan=True)
        if _brewing("a")(views):
            break
    else:
        raise AssertionError("no brew")
    first = views["a"]
    assert (first["furniture_id"], first["furniture_kind"]) == (
        "coffee_machine0",
        "coffee_machine",
    )
    assert first["seat_index"] is None
    # One plan tick later the cup is carried to the free chair.
    second = _evaluate(runtime, DAY + (step + 1) * 55, update_plan=True)["a"]
    assert second["activity"] == "coffee"
    assert second["coffee_stage"] == "sip"
    assert (second["furniture_id"], second["furniture_kind"]) == ("chair1", "chair")
    # A read between ticks agrees with the plan tick.
    now = DAY + 55 * (step + 1)
    again = _evaluate(runtime, now)["a"]
    assert (again["activity"], again["coffee_stage"], again["furniture_id"]) == (
        "coffee",
        "sip",
        "chair1",
    )


def test_without_a_seat_the_cup_is_finished_beside_the_machine(hass):
    runtime = _runtime(hass, [_person("a")])
    step, views = _find(runtime, _brewing("a"))
    sip = views[step + 1]["a"]
    assert sip["activity"] == "coffee"
    assert sip["coffee_stage"] == "sip"
    assert sip["furniture_kind"] == "coffee_machine"


def test_a_sofa_seat_is_claimed_through_the_ledger(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], ("coffee_machine", "sofa"))
    views = _ticks(runtime)
    for view in views:
        mine = view["a"]
        if (
            mine["activity"] == "coffee"
            and mine["coffee_stage"] == "sip"
            and mine["furniture_kind"] == "sofa"
        ):
            assert mine["seat_index"] in (0, 1)
            other = view["b"]
            if other["furniture_id"] == "sofa1":
                assert other["seat_index"] != mine["seat_index"]
            return
    raise AssertionError("never sipped on the sofa")


def test_a_taken_seat_is_not_used_for_the_cup(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], ("coffee_machine", "chair"))
    _step, views = _find(
        runtime,
        lambda v: (
            v["b"]["activity"] == "coffee"
            and v["b"]["coffee_stage"] == "sip"
            and v["a"]["furniture_id"] == "chair1"
        ),
    )
    # The only chair is a's: b never shares it.
    for view in views:
        sitting = [v for v in view.values() if v["furniture_id"] == "chair1"]
        assert len(sitting) <= 1


def test_an_occupied_machine_sends_the_second_resident_elsewhere(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")])
    for view in _ticks(runtime):
        at_machine = [
            v for v in view.values() if v["furniture_id"] == "coffee_machine0"
        ]
        # The machine has one place: nobody shares it, whatever the stage.
        assert len(at_machine) <= 1


def test_a_sipper_beside_a_busy_machine_stands_next_to_it(hass):
    """b finishes the cup while a already brews the next one: no sharing."""
    runtime = _runtime(hass, [_person("a"), _person("b")])
    seen = False
    for view in _ticks(runtime, 1500):
        for who in "ab":
            item = view[who]
            if (
                item["activity"] == "coffee"
                and item["coffee_stage"] == "sip"
                and item["furniture_id"] is None
            ):
                seen = True
                assert view["a" if who == "b" else "b"]["furniture_id"] == (
                    "coffee_machine0"
                )
    assert seen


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
    for view in _ticks(runtime, 120):
        item = view["a"]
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
        views = _evaluate(runtime, DAY + 55 * step, lit=(), update_plan=True)
        for item in views.values():
            if item["activity"] == "coffee":
                assert item["coffee_stage"] in ("brew", "sip")
                assert item["furniture_kind"] in ("coffee_machine", None)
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
    _find(runtime, lambda v: v["a"]["activity"] == "coffee")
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


def _assert_every_brew_pairs_with_its_sip(views, who):
    for tick, view in enumerate(views):
        item = view[who]
        if item["activity"] != "coffee":
            continue
        if item["coffee_stage"] == "sip":
            # Nobody starts at the sip: their own brew came just before.
            previous = views[tick - 1][who] if tick else None
            assert previous and previous["activity"] == "coffee", (who, tick)
            assert previous["coffee_stage"] == "brew", (who, tick)
        elif tick + 1 < len(views):
            # Nothing here outranks the sip, so every brew is followed by it.
            following = views[tick + 1][who]
            assert (following["activity"], following["coffee_stage"]) == (
                "coffee",
                "sip",
            ), (who, tick, following["activity"])


def test_two_residents_of_opposite_parity_always_brew_then_sip(hass):
    # "a" and "b" have seeds of opposite parity, so their stages are opposite.
    runtime = _runtime(hass, [_person("a"), _person("b")], ("coffee_machine", "sofa"))
    views = _ticks(runtime, 1500)
    for who in "ab":
        assert sum(v[who]["coffee_stage"] == "brew" for v in views) > 20, who
        assert sum(v[who]["coffee_stage"] == "sip" for v in views) > 20, who
        _assert_every_brew_pairs_with_its_sip(views, who)


def test_three_residents_share_machine_seats_and_never_orphan_a_sip(hass):
    runtime = _runtime(
        hass,
        [_person("a"), _person("b"), _person("c")],
        ("coffee_machine", "chair", "sofa", "desk"),
    )
    views = _ticks(runtime, 1500)
    for who in "abc":
        assert sum(v[who]["coffee_stage"] == "sip" for v in views) > 5, who
        _assert_every_brew_pairs_with_its_sip(views, who)
    for view in views:
        # One place at the machine and one per seat, whoever sips.
        assert (
            len([v for v in view.values() if v["furniture_id"] == "coffee_machine0"])
            <= 1
        )
        assert len([v for v in view.values() if v["furniture_id"] == "chair1"]) <= 1


def test_reads_between_plan_ticks_agree_with_the_plan(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], ("coffee_machine", "sofa"))
    for step in range(400):
        now = DAY + 55 * step
        planned = _evaluate(runtime, now, update_plan=True)
        read = _evaluate(runtime, now)
        for who in "ab":
            assert (read[who]["activity"], read[who]["coffee_stage"]) == (
                planned[who]["activity"],
                planned[who]["coffee_stage"],
            ), (who, step)


def test_calm_resident_still_uses_the_machine_in_a_room_with_a_desk(hass):
    runtime = _runtime(hass, [_person("a")], ("desk", "coffee_machine"))
    activities = {v["a"]["activity"] for v in _ticks(runtime, 600)}
    assert "coffee" in activities
