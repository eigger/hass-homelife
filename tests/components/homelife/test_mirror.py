"""The full-length mirror: brush, turn the head, straighten clothes, move on."""

from datetime import datetime

from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_snapshot import (
    MIRROR_SPREAD,
    MIRROR_STEPS,
    _mirror_step,
)

TICK = 55


def _at(hour, minute=0):
    """A local clock time on a fixed day, shifted to a plan-tick boundary."""
    stamp = datetime(
        2026, 1, 5, hour, minute, tzinfo=dt_util.get_default_time_zone()
    ).timestamp()
    return stamp // TICK * TICK


def _runtime(hass, residents, kinds=("full_length_mirror",), start=None):
    start = _at(6) if start is None else start
    runtime = RoomRuntime(hass)
    for item in residents:
        item.needs_updated_at = start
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
        personality=personality,
        energy=90,
        hunger=95,
        fun=90,
    )


def _evaluate(runtime, now, lit=("home",), update_plan=False):
    return {
        item["id"]: item
        for item in runtime._evaluate_residents(now, set(lit), update_plan=update_plan)
    }


def _ticks(runtime, start, steps):
    return [
        _evaluate(runtime, start + TICK * step, update_plan=True)
        for step in range(steps)
    ]


def _mirror_ticks(views, who):
    return [i for i, view in enumerate(views) if view[who]["activity"] == "mirror"]


def test_mirror_is_a_placeable_thin_kind():
    width, depth = FURNITURE_SIZES["full_length_mirror"]
    assert (width, depth) == (12, 6)
    assert depth < width


def test_mirror_round_trips_through_save_and_restore():
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "m", "room_id": "home", "kind": "full_length_mirror", "x": 60, "y": 40}
    )
    restored = Apartment.restore(data)
    assert restored.furniture["m"].kind == "full_length_mirror"
    assert Apartment.restore(restored.dump()).furniture["m"].kind == (
        "full_length_mirror"
    )


def test_steps_are_ordered_and_only_in_waking_hours():
    # A turn is three ticks in a fixed order, two ticks into the period.
    assert [_mirror_step(slot, 7) for slot in range(1, 7)] == [
        None,
        "brush",
        "turn",
        "straighten",
        None,
        None,
    ]
    assert tuple(_mirror_step(slot, 7) for slot in (2, 3, 4)) == MIRROR_STEPS
    # The turn never falls on the room-visit tick (slot % 4 == 1).
    for hour in (7, 12):
        for slot in range(800):
            if _mirror_step(slot, hour):
                assert slot % 4 != 1
    for hour in (22, 23, 0, 3, 5):
        assert all(_mirror_step(slot, hour) is None for slot in range(800))


def test_a_resident_grooms_in_the_morning_in_order(hass):
    runtime = _runtime(hass, [_person("a")])
    start = _at(6)
    views = _ticks(runtime, start, 262)  # 06:00 to 10:00
    ticks = _mirror_ticks(views, "a")
    assert ticks, "never groomed"
    steps = [views[i]["a"]["mirror_step"] for i in ticks]
    assert all(step in MIRROR_STEPS for step in steps)
    first = views[ticks[0]]["a"]
    assert (first["furniture_id"], first["furniture_kind"]) == (
        "full_length_mirror0",
        "full_length_mirror",
    )
    assert first["seat_index"] is None
    # Whole turns follow brush, turn, straighten.
    for tick in ticks:
        item = views[tick]["a"]
        if item["mirror_step"] == "brush" and tick + 2 < len(views):
            assert [views[tick + n]["a"]["mirror_step"] for n in (1, 2)] == [
                "turn",
                "straighten",
            ]


def test_mirror_turns_do_not_repeat_within_the_window(hass):
    runtime = _runtime(hass, [_person("a")])
    views = _ticks(runtime, _at(6), 262)
    starts = [
        i for i in _mirror_ticks(views, "a") if views[i]["a"]["mirror_step"] == "brush"
    ]
    assert 1 <= len(starts) <= 3
    # Turns are at least one period (128 ticks) apart, never back to back.
    for earlier, later in zip(starts, starts[1:], strict=False):
        assert later - earlier >= 128
    # And after the turn the resident carries on with something else.
    after = {views[i]["a"]["activity"] for i in range(starts[0] + 3, starts[0] + 20)}
    assert "mirror" not in after


def test_a_whole_day_is_bounded(hass):
    runtime = _runtime(hass, [_person("a")], start=_at(6))
    views = _ticks(runtime, _at(6), 16 * 3600 // TICK)  # 06:00 to 22:00
    # Two hours' worth of morning turns plus the long daytime period.
    assert len(_mirror_ticks(views, "a")) <= 3 * (2 + 3)


def test_not_chosen_at_night(hass):
    runtime = _runtime(hass, [_person("a")], start=_at(23))
    for view in _ticks(runtime, _at(23), 300):
        assert view["a"]["activity"] != "mirror"
        assert view["a"]["mirror_step"] is None


def test_absent_mirror_means_normal_activities_and_no_step(hass):
    runtime = _runtime(hass, [_person("a")], ("chair", "desk"))
    for view in _ticks(runtime, _at(6), 262):
        item = view["a"]
        assert item["activity"] != "mirror"
        assert item["mirror_step"] is None


def test_other_activities_have_no_step(hass):
    runtime = _runtime(hass, [_person("a")], ("full_length_mirror", "chair", "desk"))
    for view in _ticks(runtime, _at(6), 262):
        item = view["a"]
        assert (item["mirror_step"] is not None) == (item["activity"] == "mirror")


def test_pets_never_use_the_mirror(hass):
    runtime = _runtime(
        hass, [_person("a", "cat", "calm"), _person("b", "dog", "social")]
    )
    for view in _ticks(runtime, _at(6), 262):
        for item in view.values():
            assert item["activity"] != "mirror"
            assert item["furniture_kind"] != "full_length_mirror"


def test_one_mirror_serves_one_resident_at_a_time(hass):
    runtime = _runtime(
        hass,
        [_person("a"), _person("b"), _person("c")],
        ("full_length_mirror", "chair", "desk", "sofa"),
    )
    views = _ticks(runtime, _at(6), 520)
    for view in views:
        at_mirror = [
            v for v in view.values() if v["furniture_id"] == "full_length_mirror0"
        ]
        assert len(at_mirror) <= 1
    # Residents of mixed seed parity all get their turn, each in valid steps.
    for who in "abc":
        ticks = _mirror_ticks(views, who)
        assert ticks, who
        assert all(views[i][who]["mirror_step"] in MIRROR_STEPS for i in ticks), who
        starts = [i for i in ticks if views[i][who]["mirror_step"] == "brush"]
        for earlier, later in zip(starts, starts[1:], strict=False):
            assert later - earlier >= 128, who
    # Nobody was frozen into one activity.
    for who in "abc":
        assert len({v[who]["activity"] for v in views}) >= 3, who


# Seeds 97, 142 and 187 differ by multiples of 45, and 45 * MIRROR_SPREAD is 1 (mod 128):
# their turns overlap one tick apart, the worst case for a single mirror.
CLASH = ("a", "GG", "Gt")


def _assert_no_orphan_steps(views, who):
    for tick, view in enumerate(views):
        step = view[who]["mirror_step"]
        if step in MIRROR_STEPS[1:]:
            previous = views[tick - 1][who] if tick else None
            expected = MIRROR_STEPS[MIRROR_STEPS.index(step) - 1]
            assert previous and previous["mirror_step"] == expected, (who, tick, step)


def test_a_taken_mirror_sends_the_other_on_with_their_normal_day(hass):
    with_mirror = _runtime(
        hass, [_person("a"), _person("GG")], ("full_length_mirror", "chair")
    )
    without = _runtime(hass, [_person("a"), _person("GG")], ("chair",))
    start = _at(6)
    seen = set()
    for step in range(520):
        now = start + TICK * step
        view = _evaluate(with_mirror, now)
        if view["a"]["activity"] == "mirror" and view["GG"]["activity"] != "mirror":
            plain = _evaluate(without, now)["GG"]
            assert view["GG"]["furniture_id"] != "full_length_mirror0"
            assert view["GG"]["activity"] == plain["activity"]
            seen.add(step)
    assert seen, "never saw a resident go on while the mirror was taken"


def test_clashing_residents_never_share_or_orphan_a_step(hass):
    runtime = _runtime(
        hass,
        [_person(name) for name in CLASH],
        ("full_length_mirror", "chair", "desk", "sofa"),
    )
    for start in (_at(6), _at(9, 40), _at(21, 40)):
        for item in runtime.apartment.residents.values():
            item.needs_updated_at = start
            item.planned_activity = None
        views = _ticks(runtime, start, 400)
        for view in views:
            at_mirror = [
                v for v in view.values() if v["furniture_id"] == "full_length_mirror0"
            ]
            assert len(at_mirror) <= 1
        for who in CLASH:
            _assert_no_orphan_steps(views, who)


def test_a_turn_under_way_keeps_the_mirror_against_a_starter(hass):
    runtime = _runtime(hass, [_person(name) for name in CLASH])
    views = _ticks(runtime, _at(6), 300)
    # Some turns ran whole although the three residents all wanted the mirror.
    brushes = {
        who: sum(v[who]["mirror_step"] == "brush" for v in views) for who in CLASH
    }
    assert sum(brushes.values()) >= 2, brushes
    assert any(v[who]["mirror_step"] == "straighten" for v in views for who in CLASH)
    for tick, view in enumerate(views):
        for who in CLASH:
            if view[who]["mirror_step"] in MIRROR_STEPS[1:]:
                # The one who continues is the one who had it a tick before.
                assert views[tick - 1][who]["activity"] == "mirror"


def test_steps_continue_only_from_the_previous_step_even_at_the_hour_edge(hass):
    runtime = _runtime(hass, [_person("a")], start=_at(9, 40))
    views = _ticks(runtime, _at(9, 40), 150)  # runs across 10:00
    _assert_no_orphan_steps(views, "a")


def test_reads_do_not_start_a_late_step(hass):
    """A read of a turn's later step with no earlier step planned is a normal pick."""
    runtime = _runtime(hass, [_person("a")])
    start = _at(6)
    for step in range(262):
        now = start + TICK * step
        if _mirror_step(int(now // TICK) + 97 * MIRROR_SPREAD, 7) == "turn":
            assert _evaluate(runtime, now)["a"]["activity"] != "mirror"
            return
    raise AssertionError("no turn tick")


def _home(hass, residents, rooms, start=None):
    """A home of several rooms (name to furniture kinds); residents live in the first."""
    start = _at(6) if start is None else start
    runtime = RoomRuntime(hass)
    for item in residents:
        item.needs_updated_at = start
        item.room_id = next(iter(rooms))
    spaces = {
        name: Space(name, "bedroom", index * 3, 0, 3, 3)
        for index, name in enumerate(rooms)
    }
    furniture = {
        f"{name}_{kind}": Furniture(f"{name}_{kind}", name, kind, 30 + 20 * n, 40)
        for name, kinds in rooms.items()
        for n, kind in enumerate(kinds)
    }
    runtime.apartment = Apartment(
        spaces=spaces,
        doors=[],
        furniture=furniture,
        residents={item.id: item for item in residents},
    )
    return runtime


def test_the_mirror_in_another_room_is_reached(hass):
    runtime = _home(
        hass,
        [_person("a")],
        {
            "bedroom": ("bed", "desk"),
            "hall": ("sofa",),
            "bath": ("full_length_mirror",),
        },
    )
    views = _ticks(runtime, _at(6), 262)
    turns = [v["a"] for v in views if v["a"]["activity"] == "mirror"]
    assert turns
    assert {v["current_room_id"] for v in turns} == {"bath"}
    assert {v["furniture_id"] for v in turns} == {"bath_full_length_mirror"}
    _assert_no_orphan_steps(views, "a")
    # Between turns the resident is back in their own room, not parked at the mirror.
    assert any(v["a"]["current_room_id"] == "bedroom" for v in views)


def test_an_unlit_bedroom_with_a_bed_still_has_its_turn_at_the_mirror(hass):
    resting = _person("a")
    resting.energy = 80
    runtime = _home(hass, [resting], {"bedroom": ("bed", "full_length_mirror", "desk")})
    views = [
        _evaluate(runtime, _at(6) + TICK * step, lit=(), update_plan=True)
        for step in range(262)
    ]
    assert _mirror_ticks(views, "a")
    _assert_no_orphan_steps(views, "a")
    # Without a mirror the old rule stands: an unlit room with a bed means sleep.
    other = _person("a")
    other.energy = 80
    plain = _home(hass, [other], {"bedroom": ("bed", "desk")})
    first = _evaluate(plain, _at(6), lit=(), update_plan=True)["a"]
    assert first["activity"] == "sleep"


def test_urgent_sleep_beats_the_mirror(hass):
    tired = _person("a")
    tired.energy = 15
    runtime = _home(hass, [tired], {"bedroom": ("bed", "full_length_mirror")})
    for step in range(3):
        view = _evaluate(runtime, _at(6) + TICK * step, lit=(), update_plan=True)["a"]
        assert view["activity"] in ("sleep", "nap")


def test_the_mirror_room_move_leaves_shared_time_accounting_alone(hass):
    from custom_components.homelife.routine import advance_social

    def affinity(kinds):
        first, second = _person("a"), _person("GG")
        runtime = _home(
            hass,
            [first, second],
            {"bedroom": ("bed", "desk"), "hall": ("sofa",), "bath": kinds},
        )
        _ticks(runtime, _at(6), 200)
        for item in (first, second):
            item.social_updated_at = _at(6)
            item.joined_at = _at(6)
        advance_social(
            runtime.apartment.residents, list(runtime.apartment.spaces), _at(6) + 3600
        )
        return first.affinity.get("GG"), second.affinity.get("a")

    # Shared time follows the schedule's room rule whether or not a mirror exists.
    assert affinity(("full_length_mirror",)) == affinity(("chair",))


def test_robots_and_mori_do_not_groom(hass):
    runtime = _runtime(hass, [_person("a", "robot"), _person("GG", "mori")])
    for view in _ticks(runtime, _at(6), 262):
        for item in view.values():
            assert item["activity"] != "mirror"


def test_a_free_second_mirror_takes_the_second_resident(hass):
    runtime = _runtime(
        hass,
        [_person("a"), _person("b")],
        ("full_length_mirror", "full_length_mirror"),
    )
    views = _ticks(runtime, _at(6), 520)
    for view in views:
        ids = [
            v["furniture_id"]
            for v in view.values()
            if v["furniture_kind"] == "full_length_mirror"
        ]
        assert len(ids) == len(set(ids))


def test_calm_resident_still_grooms_in_a_room_with_a_desk(hass):
    runtime = _runtime(hass, [_person("a")], ("desk", "full_length_mirror"))
    views = _ticks(runtime, _at(6), 262)
    activities = {v["a"]["activity"] for v in views}
    assert "mirror" in activities
    assert "read" in activities


def test_reads_between_plan_ticks_agree_with_the_plan(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], ("full_length_mirror",))
    start = _at(6)
    for step in range(300):
        now = start + TICK * step
        planned = _evaluate(runtime, now, update_plan=True)
        read = _evaluate(runtime, now)
        for who in "ab":
            assert (read[who]["activity"], read[who]["mirror_step"]) == (
                planned[who]["activity"],
                planned[who]["mirror_step"],
            ), (who, step)


def test_grooming_in_the_dark_is_not_a_reading(hass):
    runtime = _runtime(hass, [_person("a")], ("full_length_mirror", "chair"))
    start = _at(6)
    for step in range(262):
        dark = _evaluate(runtime, start + TICK * step, lit=(), update_plan=True)["a"]
        if dark["activity"] == "mirror":
            assert dark["coping"] is None
            assert dark["mirror_step"] in MIRROR_STEPS
            return
    raise AssertionError("no grooming in the dark")


def test_hungry_residents_eat_before_grooming(hass):
    hungry = _person("a")
    hungry.hunger = 20
    runtime = _runtime(hass, [hungry])
    start = _at(6)
    for step in range(3):
        assert _evaluate(runtime, start + TICK * step)["a"]["activity"] != "mirror"


def test_using_the_mirror_calls_no_services(hass):
    runtime = _runtime(hass, [_person("a")])
    runtime.apartment.bindings["furniture:full_length_mirror0"] = "light.hall"
    hass.states.async_set("light.hall", "off")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    views = _ticks(runtime, _at(6), 262)
    assert _mirror_ticks(views, "a")
    assert calls == []


def test_simulation_seed_preserves_mirror_clock(hass):
    def turns(seed):
        runtime = _runtime(hass, [_person("a")])
        runtime._simulation_seed = seed
        views = _ticks(runtime, _at(6), 150)
        return [(i, views[i]["a"]["mirror_step"]) for i in _mirror_ticks(views, "a")]

    normal = turns(0)
    assert normal and turns(1) == normal
