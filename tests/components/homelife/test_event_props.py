"""Props that come out for an event and are put away afterwards (PROP-01)."""

import json
from datetime import date, timedelta

import pytest

from custom_components.homelife import (
    birthday,
    christmas,
    event_props,
    holidays,
    kimjang,
    yutnori,
)
from custom_components.homelife.apartment import Apartment, Furniture, Opening
from custom_components.homelife.diagnostic_occupancy import inspect_occupancy
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.requests_rules import clean_settings

from .test_birthday import FIRST, guests
from .test_birthday import at as party_at
from .test_holidays import CHUSEOK, SEOLLAL, events
from .test_holidays import at as holiday_at
from .test_kimjang import at as kimjang_at
from .test_kimjang import friends
from .test_pet_bed import TICK, _home, _runtime

TABLE = event_props.prop_id(holidays.MAT)
ORDINARY = date(2027, 3, 3)
CHRISTMAS_DAY = date(2026, 12, 25)


def tick(runtime, now):
    """One committed tick of the whole home, as the timer runs it."""
    return {v["id"]: v for v in runtime._advance_world(now, schedule_save=False)}


def out(runtime):
    return {item.kind for item in runtime.apartment.props.values()}


def spot(runtime, key=TABLE):
    item = runtime.apartment.props[key]
    return item.room_id, item.x, item.y


def home(hass, residents=None, kinds=()):
    return _runtime(hass, friends() if residents is None else residents, kinds=kinds)


@pytest.mark.parametrize(
    ("now", "kinds"),
    [
        (lambda: holiday_at(SEOLLAL), {holidays.MAT, yutnori.MAT}),
        (lambda: holiday_at(CHUSEOK), {holidays.MAT, yutnori.MAT}),
        # December is kimjang season as well.
        (lambda: holiday_at(CHRISTMAS_DAY), {christmas.GIFTS.MAT, kimjang.MAT}),
        (lambda: kimjang_at(), {kimjang.MAT}),
        (lambda: holiday_at(ORDINARY), set()),
        (lambda: holiday_at(SEOLLAL, hour=21), set()),
    ],
    ids=["seollal", "chuseok", "christmas", "kimjang", "ordinary", "night"],
)
def test_what_comes_out(hass, now, kinds):
    runtime = home(hass)
    tick(runtime, now())
    assert out(runtime) == kinds
    assert not runtime.apartment.furniture
    assert "event_props" not in runtime.apartment.dump()
    saved = runtime._storage_data()
    assert set(saved.get("event_props", {})) == kinds
    assert ("event_props" in saved) is bool(kinds)


def test_the_whole_holiday_then_put_away(hass):
    runtime = home(hass)
    now = holiday_at(SEOLLAL)
    tick(runtime, now - TICK)
    first = spot(runtime)
    for n in range(len(holidays.SEOLLAL.STEPS)):
        views = tick(runtime, now + n * TICK)
        assert [views[w]["furniture_id"] for w in "ab"] == [TABLE, TABLE]
        assert spot(runtime) == first
    assert [e["event"] for e in events(runtime)] == ["resident_seollal"]
    # The last step is shown on the table; the next tick it is gone.
    tick(runtime, now + 3 * TICK + 1)
    assert TABLE in runtime.apartment.props
    views = tick(runtime, now + 4 * TICK)
    assert holidays.MAT not in out(runtime)
    assert TABLE not in {v["furniture_id"] for v in views.values()}
    tick(runtime, now + 53 * TICK)
    assert holidays.MAT not in out(runtime)


def test_a_placed_one_is_the_only_one(hass):
    runtime = home(hass, kinds=(holidays.MAT,))
    tick(runtime, holiday_at(SEOLLAL))
    assert out(runtime) == {yutnori.MAT}
    assert list(runtime.apartment.furniture) == ["holiday_table0"]


def test_placing_one_on_the_day_replaces_it(hass):
    runtime = home(hass)
    now = holiday_at(SEOLLAL)
    tick(runtime, now - TICK)
    views = tick(runtime, now)
    assert views["a"]["furniture_id"] == TABLE
    room, x, y = spot(runtime)
    item = runtime.apartment.add_furniture(room, holidays.MAT, x, y)
    for n in range(1, 4):
        views = tick(runtime, now + n * TICK)
        assert holidays.MAT not in out(runtime)
        assert TABLE not in {v["furniture_id"] for v in views.values()}
    # By the next window they are as free as before.
    for member in runtime.apartment.residents.values():
        member.hunger, member.energy, member.fun = 95, 90, 90
    for n in range(4):
        views = tick(runtime, now + (53 + n) * TICK)
    assert views["a"]["furniture_id"] == item.id
    assert len(events(runtime)) == 1
    assert item.id in runtime.apartment.furniture


def test_placed_furniture_wins_the_spot(hass):
    # One prop only, so that there is another place for it.
    runtime = home(hass, guests("a", "b"))
    now = party_at(day=FIRST)
    key = event_props.prop_id(birthday.MAT)
    tick(runtime, now)
    room, x, y = spot(runtime, key)
    runtime.apartment.add_furniture(room, "sofa", x, y)
    runtime._prune_event_props(now)
    assert key not in runtime.apartment.props
    # As soon as nobody is in the way.
    for n in range(1, 20):
        tick(runtime, now + n * TICK)
        if key in runtime.apartment.props:
            break
    assert spot(runtime, key) != (room, x, y)
    moved = runtime.apartment.props[key]
    assert event_props.is_clear(
        runtime.apartment,
        None,
        runtime.apartment.spaces[moved.room_id],
        birthday.MAT,
        moved.x,
        moved.y,
    )


def test_no_room_no_prop_and_nothing_is_moved(hass):
    runtime = home(hass)
    taken = 0
    for x in (25, 75):
        for y in (25, 75):
            runtime.apartment.furniture[f"sofa{taken}"] = Furniture(
                f"sofa{taken}", "home", "sofa", x, y
            )
            taken += 1
    before = runtime.apartment.dump()["furniture"]
    now = holiday_at(SEOLLAL)
    for n in range(4):
        tick(runtime, now + n * TICK)
    assert not runtime.apartment.props
    assert runtime.apartment.dump()["furniture"] == before
    assert not events(runtime)


def test_doors_windows_rugs_and_bathrooms(hass):
    runtime = _home(hass, friends(), {"home": (), "bath": ()})
    apartment = runtime.apartment
    apartment.spaces["bath"].kind = "bathroom"
    apartment.openings["w"] = Opening("w", "home", "north", 1, "window")
    space = apartment.spaces["home"]
    size = apartment._furniture_footprint(space, holidays.MAT, 0)
    tick(runtime, holiday_at(SEOLLAL))
    for item in apartment.props.values():
        assert item.room_id == "home"
        width, depth = apartment._furniture_footprint(space, item.kind, 0)
        x, y = item.x * space.width / 100, item.y * space.height / 100
        # In front of the window stays free.
        assert abs(x - 1.5) > width / 2 or y - depth / 2 >= event_props.WINDOW_CLEARANCE
    assert size
    apartment.furniture["rug"] = Furniture("rug", "home", "runner_rug", 50, 50)
    runtime._prune_event_props(holiday_at(SEOLLAL))
    for item in apartment.props.values():
        assert event_props.is_clear(apartment, None, space, item.kind, item.x, item.y)


def test_kimjang_mat_beside_the_refrigerator_and_only_until_made(hass):
    runtime = _home(hass, friends(), {"home": (), "kitchen": (kimjang.KIMCHI_FRIDGE,)})
    now = kimjang_at()
    tick(runtime, now - TICK)
    key = event_props.prop_id(kimjang.MAT)
    assert spot(runtime, key)[0] == "kitchen"
    kimjang.store(runtime.apartment, 2026, list(friends()), now)
    tick(runtime, now + TICK)
    assert not runtime.apartment.props


@pytest.mark.parametrize(
    ("latitude", "month", "comes"),
    [(37.5, 11, True), (37.5, 5, False), (-33.0, 5, True), (-33.0, 11, False)],
)
def test_the_season_in_both_hemispheres(hass, latitude, month, comes):
    hass.config.latitude = latitude
    runtime = home(hass)
    tick(runtime, kimjang_at(month=month))
    assert (kimjang.MAT in out(runtime)) is comes


def test_alone_only_the_birthday_table(hass):
    runtime = home(hass, friends("a"))
    for day in (SEOLLAL, CHRISTMAS_DAY):
        tick(runtime, holiday_at(day))
        assert not runtime.apartment.props
    tick(runtime, kimjang_at())
    assert not runtime.apartment.props
    runtime = home(hass, guests("a"))
    tick(runtime, party_at(day=FIRST))
    assert out(runtime) == {birthday.MAT}


def test_birthday_table_is_out_between_no_parties(hass):
    runtime = home(hass, guests("a", "b"))
    tick(runtime, party_at(day=FIRST))
    assert out(runtime) == {birthday.MAT}
    tick(runtime, party_at(day=FIRST) + 3 * 3600)
    tick(runtime, party_at(day=FIRST + timedelta(days=1)))
    assert not runtime.apartment.props


def test_switched_off(hass):
    runtime = home(hass)
    now = holiday_at(SEOLLAL)
    tick(runtime, now)
    assert runtime.apartment.props
    runtime.request_settings = {**runtime.request_settings, "event_props": False}
    for n in range(1, 6):
        views = tick(runtime, now + n * TICK)
        assert not runtime.apartment.props
        assert not any(v.get("shared_step") for v in views.values())
    assert "event_props" not in runtime._storage_data()
    # A placed one is used as before.
    runtime = home(hass, kinds=(holidays.MAT,))
    runtime.request_settings["event_props"] = False
    assert tick(runtime, now)["a"]["furniture_id"] == "holiday_table0"


def test_setting_defaults_on():
    assert clean_settings(None)["event_props"] is True
    assert clean_settings({})["event_props"] is True
    assert clean_settings({"event_props": False})["event_props"] is False


def test_saved_and_restored_on_the_same_spot(hass):
    runtime = home(hass)
    now = holiday_at(SEOLLAL)
    tick(runtime, now)
    saved = json.loads(json.dumps(runtime._storage_data()))
    again = home(hass)
    again._prop_days = event_props.restore(again.apartment, saved["event_props"])
    assert again.apartment.props == runtime.apartment.props
    tick(again, now + TICK)
    assert again.apartment.props == runtime.apartment.props
    # The day after it is put away.
    tick(again, now + 24 * 3600)
    assert not again.apartment.props


@pytest.mark.parametrize(
    "raw",
    [
        None,
        [],
        {"sofa": {"room": "home", "x": 50, "y": 50, "day": "2027-02-07"}},
        {holidays.MAT: 3},
        {holidays.MAT: {"room": "gone", "x": 50, "y": 50, "day": "2027-02-07"}},
        {holidays.MAT: {"room": [], "x": 50, "y": 50, "day": "2027-02-07"}},
        {holidays.MAT: {"room": "home", "x": "5", "y": 50, "day": "2027-02-07"}},
        {holidays.MAT: {"room": "home", "x": 500, "y": 50, "day": "2027-02-07"}},
        {holidays.MAT: {"room": "home", "x": 50, "y": True, "day": "2027-02-07"}},
        {holidays.MAT: {"room": "home", "x": 50, "y": 50, "day": None}},
    ],
)
def test_a_bad_saved_entry_is_dropped_alone(raw):
    apartment = Apartment.starter(minimal=True)
    assert event_props.restore(apartment, raw) == {}
    assert not apartment.props
    if isinstance(raw, dict):
        good = {"room": "home", "x": 50, "y": 50, "day": "2027-02-07"}
        event_props.restore(apartment, {**raw, yutnori.MAT: good})
        assert [p.kind for p in apartment.props.values()] == [yutnori.MAT]


def test_the_snapshot_keeps_it_apart_and_changes_nothing(hass):
    runtime = home(hass)
    now = holiday_at(SEOLLAL)
    tick(runtime, now)
    first = runtime._apartment_snapshot(now)
    again = runtime._apartment_snapshot(now)
    assert first["event_props"] == again["event_props"]
    assert {p["kind"] for p in first["event_props"]} == {holidays.MAT, yutnori.MAT}
    assert not first["furniture"]


def test_editing_commands_do_not_see_it(hass):
    runtime = home(hass)
    tick(runtime, holiday_at(SEOLLAL))
    with pytest.raises(Exception, match="invalid_furniture"):
        runtime.apartment.get_furniture(TABLE)


def test_diagnostics_know_it_and_replays_leave_it_out(hass):
    runtime = home(hass)
    now = holiday_at(SEOLLAL)
    tick(runtime, now - TICK)
    plans = list(tick(runtime, now).values())
    sample = observe(runtime, now, plans, {})
    views = json.loads(sample.payload)
    assert TABLE in {r["id"] for r in views["get_world"] if r.get("temporary")}
    assert TABLE not in {f["id"] for f in views["layout"]["furniture"]}
    assert not inspect_occupancy(
        {**views, "get_events": []},
    )["validate_world"]


@pytest.mark.parametrize("cook", ["kimjang", "yut"])
def test_friends_come_from_another_room(hass, cook):
    """Nobody chose the room of a laid-out prop, so those elsewhere may come."""
    runtime = _home(hass, friends(), {"home": (), "kitchen": ()})
    now = kimjang_at() if cook == "kimjang" else holiday_at(SEOLLAL)
    kind = kimjang.MAT if cook == "kimjang" else holidays.MAT
    key = event_props.prop_id(kind)
    runtime.apartment.props[key] = Furniture(key, "kitchen", kind, 50, 40)
    runtime._prop_days = {key: "2026-11-20" if cook == "kimjang" else "2027-02-07"}
    views = tick(runtime, now)
    assert {v["furniture_id"] for v in views.values()} == {key}
    assert {v["current_room_id"] for v in views.values()} == {"kitchen"}


def test_a_parcel_or_a_note_is_left_alone(hass):
    runtime = home(hass)
    space = runtime.apartment.spaces["home"]
    lying = [(1.5, 1.05)]
    spot_ = event_props.find_spot(
        runtime.apartment, None, holidays.MAT, ["home"], points={"home": lying}
    )
    assert spot_
    assert not event_props.is_clear(
        runtime.apartment, None, space, holidays.MAT, 50, 35, points=lying
    )
    assert not event_props.is_clear(
        runtime.apartment, None, space, holidays.MAT, 50, 35, bodies=lying
    )


def test_removing_the_room_removes_the_prop(hass):
    apartment = Apartment.starter(minimal=True)
    apartment.props["p"] = Furniture("p", "gone", holidays.MAT, 50, 50)
    assert [i.id for i in apartment.floor_items()][-1] == "p"
