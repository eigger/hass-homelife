"""A sofa has two seats: residents share it, and lying down needs both."""

from custom_components.homelife import creativity
from custom_components.homelife.apartment import (
    Apartment,
    CeilingLight,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_snapshot import _leisure_target, _Seats

from .test_routine import _due

NOON_UTC = 43200  # 12:00 UTC; friends pair on this plan slot.


def _runtime(hass, residents, *, sofa=True, chair=False, rotation=None):
    furniture = {"tv": Furniture("tv", "home", "tv", 20, 20)}
    if sofa:
        furniture["sofa"] = Furniture("sofa", "home", "sofa", 50, 60)
    if chair:
        furniture["chair"] = Furniture("chair", "home", "chair", 80, 60)
    runtime = RoomRuntime(hass)
    runtime.apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture=furniture,
        residents={item.id: item for item in residents},
    )
    if rotation is not None:
        runtime.apartment.rotations["sofa"] = rotation
    runtime.apartment.bindings["furniture:tv"] = "media_player.tv"
    hass.states.async_set("media_player.tv", "playing")
    return runtime


DAY_BREAK = 86400 + 55 * 13


def _person(resident_id, **kwargs):
    return ResidentMember(
        resident_id,
        resident_id,
        "person_casual",
        "home",
        needs_updated_at=NOON_UTC,
        personality="calm",
        **kwargs,
    )


def _napper(resident_id):
    """A resident with a timed reaction that lies down on the sofa (a nap)."""
    return _person(
        resident_id,
        reaction={
            "activity": "nap",
            "furniture_id": "sofa",
            "room_id": "home",
            "until": NOON_UTC + 600,
        },
    )


def _plan(runtime, now=NOON_UTC):
    """A plan tick: this is what remembers who sits where."""
    return {
        item["id"]: item
        for item in runtime._evaluate_residents(now, {"home"}, update_plan=True)
    }


def _view(runtime, now=NOON_UTC):
    return {
        item["id"]: item for item in runtime._resident_members_snapshot(now, {"home"})
    }


def _seat(item):
    return (item["furniture_id"], item["seat_index"])


def test_two_residents_watch_tv_on_different_seats(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], chair=True)
    view = _view(runtime, _due("tv", "tv"))
    assert [view[key]["activity"] for key in "ab"] == ["tv", "tv"]
    assert _seat(view["a"]) == ("sofa", 0)
    assert _seat(view["b"]) == ("sofa", 1)
    # Seated residents keep the sofa position instead of being pushed away.
    assert (view["a"]["x"], view["a"]["y"]) == (view["b"]["x"], view["b"]["y"])
    # The result is stable for the same time and state.
    again = _view(runtime, _due("tv", "tv"))
    assert [_seat(again[key]) for key in "ab"] == [_seat(view[key]) for key in "ab"]


def test_third_resident_falls_back_to_chair(hass):
    runtime = _runtime(hass, [_person(k) for k in "abc"], chair=True)
    view = _view(runtime)
    assert _seat(view["a"]) == ("sofa", 0)
    assert _seat(view["b"]) == ("sofa", 1)
    assert view["c"]["furniture_id"] == "chair"
    assert view["c"]["seat_index"] is None


def test_single_seat_kinds_have_no_seat_index(hass):
    runtime = _runtime(hass, [_person("a")], sofa=False, chair=True)
    view = _view(runtime)
    assert view["a"]["furniture_id"] == "chair"
    assert view["a"]["seat_index"] is None


def test_nap_on_free_sofa_blocks_both_seats(hass):
    runtime = _runtime(hass, [_napper("a"), _person("b"), _person("c")], chair=True)
    view = _view(runtime)
    assert (view["a"]["activity"], view["a"]["furniture_id"]) == ("nap", "sofa")
    assert view["a"]["seat_index"] is None
    # Nobody else can sit on the sofa while it is a bed.
    assert view["b"]["furniture_id"] == "chair"
    assert view["c"]["furniture_id"] != "sofa"
    assert all(item["seat_index"] is None for item in view.values())


def test_nap_is_refused_when_one_seat_is_taken(hass):
    runtime = _runtime(hass, [_person("a"), _napper("b")])
    view = _view(runtime)
    assert _seat(view["a"]) == ("sofa", 0)
    assert view["b"]["activity"] == "sweep"
    assert view["b"]["furniture_id"] is None
    assert view["b"]["seat_index"] is None


def test_nap_falls_back_to_a_free_bed(hass):
    runtime = _runtime(hass, [_person("a"), _napper("b")])
    runtime.apartment.furniture["bed"] = Furniture("bed", "home", "bed", 80, 80)
    view = _view(runtime)
    assert _seat(view["a"]) == ("sofa", 0)
    assert (view["b"]["activity"], view["b"]["furniture_id"]) == ("nap", "bed")


def test_leisure_nap_needs_an_empty_sofa():
    sofa = Furniture("sofa", "home", "sofa", 50, 60)
    member = _person("a")
    member.energy = 40
    seats = _Seats()
    assert _leisure_target([sofa], seats, member, 8) == ("nap", sofa)
    seats.take(sofa)
    assert not seats.full(sofa)
    assert _leisure_target([sofa], seats, member, 8) == ("sweep", None)


def test_seats_are_numbered_and_whole_take_fills_the_sofa():
    sofa = Furniture("sofa", "home", "sofa", 50, 60)
    chair = Furniture("chair", "home", "chair", 10, 10)
    seats = _Seats()
    assert [seats.take(sofa), seats.take(sofa), seats.take(sofa)] == [0, 1, None]
    assert seats.full(sofa)
    assert seats.take(chair) is None and seats.full(chair)
    other = Furniture("sofa2", "home", "sofa", 30, 30)
    seats.take(other, whole=True)
    assert seats.full(other) and not seats.empty(other)


def test_friends_keep_their_seats_while_talking(hass):
    runtime = _runtime(
        hass,
        [_person("a", affinity={"b": 4000}), _person("b", affinity={"a": 4000})],
    )
    view = _view(runtime)
    assert (view["a"]["social_peer_id"], view["b"]["social_peer_id"]) == ("b", "a")
    assert _seat(view["a"]) == ("sofa", 0)
    assert _seat(view["b"]) == ("sofa", 1)


def test_one_resident_leaving_keeps_the_other_seat(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")])
    assert _seat(_plan(runtime)["b"]) == ("sofa", 1)
    del runtime.apartment.residents["a"]
    assert _seat(_view(runtime)["b"]) == ("sofa", 1)
    assert _seat(_plan(runtime)["b"]) == ("sofa", 1)
    # The free seat is used by the next one to arrive.
    runtime.apartment.residents["c"] = _person("c")
    assert _seat(_plan(runtime)["c"]) == ("sofa", 0)


def test_lower_id_newcomer_does_not_displace_sitters(hass):
    runtime = _runtime(hass, [_person("b"), _person("c")], chair=True)
    now = _due("tv", "tv")
    first = _plan(runtime, now)
    assert (_seat(first["b"]), _seat(first["c"])) == (("sofa", 0), ("sofa", 1))
    runtime.apartment.residents["a"] = _person("a")
    for run in (_view, _plan, _view):
        view = run(runtime, now)
        assert _seat(view["b"]) == ("sofa", 0)
        assert _seat(view["c"]) == ("sofa", 1)
        assert view["a"]["furniture_id"] == "chair"


def test_repeated_reads_give_identical_seats(hass):
    runtime = _runtime(hass, [_person(k) for k in "abc"], chair=True)
    first = _plan(runtime)
    seats = {key: _seat(item) for key, item in first.items()}
    for _ in range(3):
        assert {k: _seat(i) for k, i in _view(runtime).items()} == seats
    assert {k: _seat(i) for k, i in _plan(runtime).items()} == seats


def test_leisure_sofa_nap_runs_through_evaluation(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")])
    del runtime.apartment.furniture["tv"]
    hass.states.async_remove("media_player.tv")
    runtime.apartment.residents["a"].energy = 64
    # Plan slot 1680 (resident "a" adds 97) is a quiet break; the test clock
    # is behind UTC, so this is the afternoon and the routine is leisure.
    # Evaluate without advancing the needs, which would make "a" sleepy.
    view = {
        item["id"]: item
        for item in runtime._evaluate_residents(DAY_BREAK, {"home"}, update_plan=False)
    }
    assert (view["a"]["activity"], view["a"]["furniture_id"]) == ("nap", "sofa")
    assert view["a"]["seat_index"] is None
    # The napper holds the whole sofa, so nobody else sits there.
    assert view["b"]["furniture_id"] != "sofa"


def test_rotated_and_removed_sofa_do_not_break_seating(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], rotation=90)
    view = _view(runtime)
    assert [view[key]["seat_index"] for key in "ab"] == [0, 1]
    runtime.apartment.rotate_furniture("sofa", 180)
    assert [item["seat_index"] for item in _view(runtime).values()] == [0, 1]
    runtime.apartment.furniture.pop("sofa")
    view = _view(runtime)
    assert all(item["seat_index"] is None for item in view.values())
    assert all(item["furniture_id"] != "sofa" for item in view.values())


def test_saves_without_seats_still_restore():
    apartment = Apartment.starter().dump()
    apartment["furniture"].append(
        {"id": "sofa1", "room_id": "home", "kind": "sofa", "x": 20, "y": 60}
    )
    restored = Apartment.restore(apartment)
    assert restored.furniture["sofa1"].kind == "sofa"
    dumped = str(restored.dump())
    assert "seat" not in dumped


def test_leisure_nap_prefers_sofa_to_armchair_in_any_order():
    member = _person("a")
    member.energy = 40
    sofa = Furniture("sofa", "home", "sofa", 50, 60)
    chair = Furniture("armchair", "home", "armchair", 30, 30)
    assert _leisure_target([chair, sofa], _Seats(), member, 8) == ("nap", sofa)


def test_comfortable_leisure_spot_is_occasional_and_quiet():
    from custom_components.homelife.room_snapshot import _comfortable_leisure_spot

    person = _person("a")
    chair = Furniture("chair", "home", "armchair", 10, 10)
    desk = Furniture("desk", "home", "desk", 60, 60)
    tv = Furniture("tv", "home", "tv", 65, 60)
    seats = _Seats()

    def pick(items, lit, turn):
        return _comfortable_leisure_spot(items, seats, person, "read", chair, lit, turn)

    assert pick([chair, desk], True, 5) == desk
    assert pick([chair, desk], False, 5) == chair
    assert pick([chair, desk], True, 6) == chair
    assert pick([chair, desk, tv], True, 5) == chair


def test_comfortable_sofa_requires_nearby_rug_and_free_seat():
    from custom_components.homelife.room_snapshot import _comfortable_leisure_spot

    member = _person("a")
    chair = Furniture("chair", "home", "chair", 10, 10)
    sofa = Furniture("sofa", "home", "sofa", 60, 60)
    rug = Furniture("rug", "home", "rug", 65, 60)
    seats = _Seats()
    assert (
        _comfortable_leisure_spot(
            [chair, sofa, rug], seats, member, "sit", chair, True, 5
        )
        == sofa
    )
    assert (
        _comfortable_leisure_spot([chair, sofa], seats, member, "sit", chair, True, 5)
        == chair
    )
    seats.take(sofa, "other", whole=True)
    assert (
        _comfortable_leisure_spot(
            [chair, sofa, rug], seats, member, "sit", chair, True, 5
        )
        == chair
    )


# Resident "a" adds 97 slots, making this leisure turn 440.
READ_TIME = 783 * 55


def _reading_corner(hass):
    runtime = _runtime(hass, [_person("a")], sofa=False)
    runtime.apartment.furniture = {
        "a_books": Furniture("a_books", "home", "bookcase", 50, 80),
        "left": Furniture("left", "home", "desk", 20, 20),
        "right": Furniture("right", "home", "desk", 80, 20),
    }
    runtime.apartment.bindings.clear()
    return runtime


def test_reading_follows_lights_and_rearranged_desks(hass, monkeypatch):
    # Isolate the reading seat from a project that could take over this turn.
    monkeypatch.setattr(creativity, "work_turn", lambda *args, **kwargs: False)
    runtime = _reading_corner(hass)
    home = runtime.apartment
    left = CeilingLight("l", "home", 20, 20, on=True)
    right = CeilingLight("r", "home", 80, 20)
    home.lights = {"l": left, "r": right}

    def pick(turn=0):
        [view] = runtime._evaluate_residents(
            READ_TIME + turn * 110, runtime._lit_rooms(), update_plan=False
        )
        assert view["activity"] == "read"
        return view["furniture_id"]

    assert pick() == "left"
    left.on, right.on = False, True
    ordinary = ["a_books"] * 4
    assert [pick(i) for i in range(20)] == ["right", *ordinary] * 4
    home.furniture["left"].x, home.furniture["right"].x = 80, 20
    assert [pick(i) for i in range(20)] == ["left", *ordinary] * 4
    home.furniture["tv"] = Furniture("tv", "home", "tv", 80, 50)
    assert pick() == "right"


def test_daylight_preference_requires_current_bright_reading(hass, monkeypatch):
    from .test_humidity_light import _lux

    runtime = _reading_corner(hass)

    def pick(value, age=0):
        _lux(monkeypatch, runtime, {"home": value}, age=age)
        [view] = runtime._evaluate_residents(READ_TIME, set(), update_plan=False)
        return view["furniture_id"]

    assert pick(300) == "left"
    assert pick(95) == "a_books"
    assert pick(300, 36000) == "a_books"
    assert pick(None) == "a_books"


def test_reading_corner_preserves_needs_and_room_visits(hass):
    runtime = _reading_corner(hass)
    home = runtime.apartment
    home.spaces["study"] = Space("study", "bedroom", 3, 0, 3, 3)
    home.furniture["other"] = Furniture("other", "study", "bookcase", 50, 50)
    # Slot 901 is both a visit and a preference turn.
    [visit] = runtime._evaluate_residents(
        804 * 55, {"home", "study"}, update_plan=False
    )
    assert (visit["current_room_id"], visit["furniture_id"]) == ("study", "other")
    home.furniture["bed"] = Furniture("bed", "home", "bed", 80, 80)
    home.residents["a"].energy = 10
    assert _plan(runtime, READ_TIME)["a"]["activity"] == "sleep"


def test_bound_and_placed_lamps_only_attract_readers_when_on(hass, monkeypatch):
    # Isolate the reading seat from a project that could take over this turn.
    monkeypatch.setattr(creativity, "work_turn", lambda *args, **kwargs: False)
    runtime = _reading_corner(hass)
    home = runtime.apartment
    home.furniture["lamp1"] = Furniture("lamp1", "home", "floor_lamp", 80, 45)
    home.bindings["furniture:lamp1"] = "switch.floor"
    runtime.lamp_room_id = "home"
    runtime.lamp_position = (65, 40)
    runtime.lamp_hidden = False
    runtime.light = "off"

    def pick():
        [view] = runtime._evaluate_residents(READ_TIME, {"home"}, update_plan=False)
        return view["furniture_id"]

    hass.states.async_set("switch.floor", "on")
    assert pick() == "right"
    hass.states.async_set("switch.floor", "unavailable")
    assert pick() == "left"
    runtime.light = "on"
    assert pick() == "right"


def test_rest_follows_rug_without_displacing_occupants():
    from custom_components.homelife.room_snapshot import _comfortable_leisure_spot

    member = _person("a")
    left = Furniture("left", "home", "sofa", 20, 25)
    right = Furniture("right", "home", "sofa", 80, 25)
    rug = Furniture("rug", "home", "runner_rug", 80, 55)
    seats = _Seats()

    def pick():
        return _comfortable_leisure_spot(
            [left, right, rug], seats, member, "sit", left, False, 5
        )

    assert pick() == right
    rug.x = 20
    assert pick() == left
    rug.x = 80
    seats.take(right, "b")
    assert pick() == right
    seats.take(right, "c")
    assert pick() == left
