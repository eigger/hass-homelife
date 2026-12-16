"""A sofa has two seats: residents share it, and lying down needs both."""

from custom_components.homelife.apartment import (
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_snapshot import _leisure_target, _Seats

NOON = 43200  # Pairing of friends happens on this plan slot.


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


def _person(resident_id, **kwargs):
    return ResidentMember(
        resident_id,
        resident_id,
        "person_casual",
        "home",
        needs_updated_at=NOON,
        personality="calm",
        **kwargs,
    )


def _napper(resident_id):
    """A resident whose lights-out reaction is to lie down on the sofa."""
    return _person(
        resident_id,
        reaction={
            "activity": "nap",
            "furniture_id": "sofa",
            "room_id": "home",
            "until": NOON + 600,
        },
    )


def _view(runtime, now=NOON):
    return {
        item["id"]: item for item in runtime._resident_members_snapshot(now, {"home"})
    }


def _seat(item):
    return (item["furniture_id"], item["seat_index"])


def test_two_residents_watch_tv_on_different_seats(hass):
    runtime = _runtime(hass, [_person("a"), _person("b")], chair=True)
    view = _view(runtime)
    assert [view[key]["activity"] for key in "ab"] == ["tv", "tv"]
    assert _seat(view["a"]) == ("sofa", 0)
    assert _seat(view["b"]) == ("sofa", 1)
    # Seated residents keep the sofa position instead of being pushed away.
    assert (view["a"]["x"], view["a"]["y"]) == (view["b"]["x"], view["b"]["y"])
    # The result is stable for the same time and state.
    again = _view(runtime)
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
    assert view["b"]["activity"] == "nap"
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
    assert _seat(_view(runtime)["b"]) == ("sofa", 1)
    del runtime.apartment.residents["a"]
    view = _view(runtime)
    # The first free seat is used again; nothing else is disturbed.
    assert _seat(view["b"]) == ("sofa", 0)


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
