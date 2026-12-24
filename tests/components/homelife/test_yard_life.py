"""Outdoor pieces and what is done with them (YARD-02)."""

import itertools
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.homelife import apartment, room, room_storage, yard, yard_life
from custom_components.homelife.apartment import Apartment, Furniture
from custom_components.homelife.const import MOVEMENT_SECONDS, ROOM_ID
from custom_components.homelife.room import RoomRuntime

WEATHER = "weather.home"


@pytest.fixture(autouse=True)
async def utc(hass):
    previous = dt_util.DEFAULT_TIME_ZONE
    dt_util.set_default_time_zone(UTC)
    yield
    dt_util.set_default_time_zone(previous)


@pytest.fixture(autouse=True)
def fixed_ids(monkeypatch):
    count = itertools.count(1)
    for module in (apartment, room_storage):
        monkeypatch.setattr(module, "uuid4", lambda: UUID(int=next(count) << 64))


def at(month, hour):
    return datetime(2026, month, 6, hour, tzinfo=UTC).timestamp()


class Home:
    """A home with a yard, two people who are friends and a clock."""

    def __init__(self, hass, monkeypatch, *pieces, month=5, hour=10, more=()):
        self.hass = hass
        self.now = at(month, hour)
        monkeypatch.setattr(
            dt_util, "utcnow", lambda: datetime.fromtimestamp(self.now, UTC)
        )
        monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *a: None)
        self.weather("sunny")
        self.runtime = RoomRuntime(hass)
        monkeypatch.setattr(self.runtime.store, "async_delay_save", lambda *a: None)
        self.home = self.runtime.apartment
        self.home.furniture.clear()
        self.out = self.home.add_space(ROOM_ID, "yard", "south", 6, 3)
        self.items = [
            self.home.add_furniture(self.out, kind, 20 + 30 * n, 50).id
            for n, kind in enumerate(pieces)
        ]
        self.anna = self.home.add_resident("Anna", "person_casual", ROOM_ID).id
        self.ben = self.home.add_resident("Ben", "person_casual", ROOM_ID).id
        for name, kind in (("Nabi", "cat"), *more):
            self.home.add_resident(name, kind, ROOM_ID)
        for one, other in ((self.anna, self.ben), (self.ben, self.anna)):
            self.home.residents[one].affinity[other] = 9999
        self.rest()

    def weather(self, state):
        self.hass.states.async_set(WEATHER, state, {"temperature": 20})

    def rest(self):
        for member in self.home.residents.values():
            member.energy = member.hunger = member.fun = 90.0
            member.planned_activity = "rest"
            member.needs_updated_at = self.now
            # An errand or a borrowed book would keep them off the yard for days.
            member.outing = {}

    def tick(self):
        self.now += MOVEMENT_SECONDS
        self.rest()
        self.runtime._tick(dt_util.utcnow())
        return self.views()

    def views(self):
        return {view["id"]: view for view in self.runtime._yard_views(self.now)}

    def seen(self, hours):
        """Tick along; return every view anybody in the yard was shown."""
        return [
            view
            for _ in range(int(hours * 3600 // MOVEMENT_SECONDS))
            for view in self.tick().values()
        ]

    def until(self, predicate, hours=6):
        for _ in range(int(hours * 3600 // MOVEMENT_SECONDS)):
            views = self.tick()
            if found := next(filter(predicate, views.values()), None):
                return found
        raise AssertionError("it never happened")

    def lid_open(self, item_id):
        snapshot = self.runtime._apartment_snapshot(self.now)
        return next(p for p in snapshot["furniture"] if p["id"] == item_id)["lid_open"]


def test_a_new_yard_piece_is_only_put_in_the_yard():
    home = Apartment.starter(minimal=True)
    other = home.add_space(ROOM_ID, "living", "east")
    out = home.add_space(ROOM_ID, "yard", "south")
    for kind in yard.YARD_ONLY:
        with pytest.raises(HomeAssistantError, match="furniture_yard_only"):
            home.add_furniture(ROOM_ID, kind, 50, 50)
        piece = home.add_furniture(out, kind, 50, 50)
        with pytest.raises(HomeAssistantError, match="furniture_yard_only"):
            home.move_furniture(piece.id, 50, 50, (50, 50), ROOM_ID)
        del home.furniture[piece.id]
    for kind in ("plant", "azalea_pot", "planter_box", "chair"):
        piece = home.add_furniture(ROOM_ID, kind, 50, 50)
        home.move_furniture(piece.id, 50, 50, (50, 50), out)
        del home.furniture[piece.id]
    # One from before stays usable where it is, but goes to no other room.
    home.furniture["jar"] = Furniture("jar", ROOM_ID, "jangdokdae", 30, 30)
    home.move_furniture("jar", 60, 40, (30, 30))
    home.rotate_furniture("jar", 90)
    home.resize_space(ROOM_ID, 4, 3)
    at_now = (home.furniture["jar"].x, home.furniture["jar"].y)
    with pytest.raises(HomeAssistantError, match="furniture_yard_only"):
        home.move_furniture("jar", 50, 50, at_now, other)
    assert Apartment.restore(home.dump()).furniture["jar"].room_id == ROOM_ID
    home.move_furniture("jar", 50, 50, at_now, out)
    assert home.furniture["jar"].room_id == out


async def test_a_jar_is_opened_by_day_and_covered_when_rain_comes(hass, monkeypatch):
    calls = async_mock_service(hass, "homeassistant", "turn_on")
    home = Home(hass, monkeypatch, "jangdokdae")
    jar = home.items[0]
    view = home.until(lambda v: v.get("household_step") == "check_jars")
    assert view["furniture_id"] == jar and view["current_room_id"] == home.out
    assert home.lid_open(jar)
    home.weather("rainy")
    cover = home.tick()
    assert [v["household_step"] for v in cover.values()] == ["cover_jars"]
    assert not home.lid_open(jar)
    # Then everybody is in.
    assert not home.tick()
    assert not calls


async def test_somebody_steps_out_to_cover_a_jar_in_the_evening(hass, monkeypatch):
    home = Home(hass, monkeypatch, "jangdokdae")
    jar = home.items[0]
    home.until(lambda v: v.get("household_step") == "check_jars")
    home.runtime._yard_visits.clear()
    home.now = at(5, 17)
    covering = [
        v["household_step"] for v in home.tick().values() if "household_step" in v
    ]
    assert covering == ["cover_jars"]
    assert not home.lid_open(jar)
    assert not any("household_step" in view for view in home.tick().values())


@pytest.mark.parametrize(
    ("kind", "month", "step"),
    [
        ("hammock", 5, "hammock_nap"),
        ("azalea_pot", 4, "azalea_water"),
        ("pyeongsang", 7, "pyeongsang_nap"),
    ],
)
async def test_what_is_held_once_a_day_is_held_once_in_the_yard(
    hass, monkeypatch, kind, month, step
):
    # Five residents, so that two may be out at once.
    home = Home(
        hass,
        monkeypatch,
        kind,
        month=month,
        hour=11,
        more=(("Bori", "dog"), ("Cleo", "cat")),
    )
    views = home.seen(5)
    shown = [view for view in views if view.get("shared_step")]
    assert step in {view["shared_step"] for view in shown}
    # One run: each step is seen once for each of those in it.
    runs = [(view["id"], view["shared_step"]) for view in shown]
    assert len([r for r in runs if r[1] == step]) <= 2
    assert len({view["shared_id"] for view in shown}) == 1
    logged = [
        row
        for row in home.runtime.journal
        if row["event"].startswith(f"resident_{kind.removesuffix('_pot')}")
    ]
    assert len(logged) == 1 and logged[0]["room_id"] == home.out
    if kind == "pyeongsang":
        assert {view["id"] for view in shown} == {home.anna, home.ben}
        assert {view["seat_index"] for view in shown} == {0, 1}


async def test_the_indoor_piece_keeps_the_count(hass, monkeypatch):
    home = Home(hass, monkeypatch, "hammock", "jangdokdae", hour=11)
    home.home.furniture["in1"] = Furniture("in1", ROOM_ID, "hammock", 30, 30)
    home.home.furniture["in2"] = Furniture("in2", ROOM_ID, "jangdokdae", 70, 70)
    views = home.seen(5)
    assert views
    assert not any(v.get("shared_step") or v.get("household_step") for v in views)


async def test_rain_drops_a_run_without_counting_it(hass, monkeypatch):
    home = Home(hass, monkeypatch, "hammock", hour=12)
    home.until(lambda v: v.get("shared_step") == "hammock_sway")
    home.weather("pouring")
    assert not home.tick()
    assert not getattr(home.runtime, "_comforts_held", None)
    home.weather("sunny")
    home.until(lambda v: v.get("shared_step") == "hammock_stretch")
    assert home.runtime._comforts_held["hammock"] == "2026-05-06"


async def test_nothing_of_several_steps_starts_near_the_end_of_the_day(
    hass, monkeypatch
):
    home = Home(hass, monkeypatch, "azalea_pot", hour=17)
    home.now += 3600 - 1.5 * MOVEMENT_SECONDS
    home.runtime._yard_fair_since = home.now - yard.SETTLE_SECONDS
    assert not home.runtime._yard_time_for(3, range(9, 18), home.now)
    assert home.runtime._yard_time_for(2, range(9, 18), home.now)


async def test_yard_plants_and_planters_are_tended_once_a_day(hass, monkeypatch):
    home = Home(hass, monkeypatch, "plant", "planter_box")
    plant, planter = home.items
    views = home.seen(6)
    watered = [v for v in views if v["activity"] == "water_plant"]
    assert [v["furniture_id"] for v in watered] == [plant]
    steps = [v["household_step"] for v in views if v.get("household_step")]
    assert steps == ["sow", "water", "harvest"]
    assert {v["furniture_id"] for v in views if v.get("household_step")} == {planter}


async def test_a_real_pot_in_the_yard_shows_its_soil_and_calls_nobody(
    hass, monkeypatch
):
    home = Home(hass, monkeypatch, "plant")
    pot = home.items[0]
    attributes = {"device_class": "moisture", "unit_of_measurement": "%"}
    hass.states.async_set("sensor.soil", "5", attributes)
    home.home.bindings[f"furniture:{pot}"] = "sensor.soil"
    home.runtime._index_plants(home.now)
    home.now += 700
    hass.states.async_set("sensor.soil", "6", attributes)
    views = home.seen(4)
    assert not any(v["activity"] == "water_plant" for v in views)
    assert not home.runtime._plant_looks and not home.runtime._soil_checks
    assert home.runtime._soil_stage(pot, home.now) == "parched"


async def test_the_stray_comes_over_to_whoever_is_in_the_yard(hass, monkeypatch):
    home = Home(hass, monkeypatch, "chair")
    home.runtime._yard_visits[home.anna] = {
        "yard": home.out,
        "until": 10**9,
        "seat": None,
    }
    scene = SimpleNamespace(
        id="stray-1",
        kind="stray",
        phase="active",
        started=home.now - 30,
        ends=home.now + 200,
        level=0,
        target="starter_win_kit",
        room="kitchen",
    )
    monkeypatch.setattr(home.runtime, "_visit", lambda: scene)
    met = []
    monkeypatch.setattr(
        home.runtime, "_see_visitor", lambda scene, who, now: met.append(who)
    )
    home.runtime._watch_visitor([], home.now)
    assert met == [home.anna]
    view = home.views()[home.anna]
    assert view["activity"] == yard_life.WATCH_STRAY
    events = {"active": [{"id": "stray-1"}]}
    home.runtime._mark_yard_visitor(events, home.now)
    spot = events["active"][0]["yard"]
    assert spot["room_id"] == home.out
    assert view["stray_at"] == [spot["x"], spot["y"]]
    # Looking changes nothing.
    home.runtime._yard_views(home.now)
    assert met == [home.anna]
    # With nobody left the cat is back on the front lawn.
    home.runtime._yard_visits.clear()
    assert not home.runtime._yard_visitor(scene, home.now)
    assert home.runtime._stray_yard is None
    events = {"active": [{"id": "stray-1"}]}
    home.runtime._mark_yard_visitor(events, home.now)
    assert "yard" not in events["active"][0]


async def test_reading_the_yard_changes_nothing(hass, monkeypatch):
    home = Home(hass, monkeypatch, "jangdokdae", "plant", "hammock", hour=12)
    home.until(lambda v: v.get("shared_step") or v.get("household_step"))
    runtime = home.runtime

    def state():
        return repr(
            (
                runtime._yard_visits,
                getattr(runtime, "_lids", {}),
                runtime._yard_tended,
                runtime._stray_yard,
                home.home.dump(),
            )
        )

    before = state()
    for _ in range(3):
        runtime.snapshot(home.now)
    assert state() == before
