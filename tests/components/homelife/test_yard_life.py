"""Outdoor pieces and what is done with them (YARD-02)."""

import itertools
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.homelife import (
    apartment,
    creativity,
    room,
    room_storage,
    yard,
    yard_life,
)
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
    # Nobody has a project to grow there.
    monkeypatch.setattr(creativity, "work_turn", lambda *args: False)
    views = home.seen(6)
    watered = [v for v in views if v["activity"] == "water_plant"]
    assert [v["furniture_id"] for v in watered] == [plant]
    steps = [v["household_step"] for v in views if v.get("household_step")]
    assert steps == ["sow", "water", "harvest"]
    assert {v["furniture_id"] for v in views if v.get("household_step")} == {planter}


SOIL = {"device_class": "moisture", "unit_of_measurement": "%"}


@pytest.mark.parametrize("kind", ["plant", "planter_box"])
async def test_tending_stops_once_the_pot_is_linked(hass, monkeypatch, kind):
    home = Home(hass, monkeypatch, kind, "chair")
    pot = home.items[0]
    monkeypatch.setattr(creativity, "work_turn", lambda *args, **kwargs: False)

    def pretending(view):
        return view["activity"] == "water_plant" or view.get("household_step")

    home.until(pretending)
    hass.states.async_set("sensor.soil", "50", SOIL)
    home.runtime.async_bind_object("furniture", pot, "sensor.soil")
    assert not any(map(pretending, home.views().values()))
    assert not any(map(pretending, home.seen(1)))


def link_soil(home, item_id, value="5"):
    home.hass.states.async_set("sensor.soil", value, SOIL)
    home.home.bindings[f"furniture:{item_id}"] = "sensor.soil"
    home.runtime._index_plants(home.now)
    home.now += 700
    home.hass.states.async_set("sensor.soil", str(float(value) + 1), SOIL)


@pytest.mark.parametrize("kind", ["plant", "planter_box"])
async def test_a_dry_real_pot_is_checked_by_somebody_already_out(
    hass, monkeypatch, kind
):
    home = Home(hass, monkeypatch, kind, "chair")
    pot = home.items[0]
    link_soil(home, pot)
    views = []
    for _ in range(int(4 * 3600 // MOVEMENT_SECONDS)):
        before = set(home.runtime._yard_visits)
        shown = home.tick()
        checking = {w for w, v in shown.items() if v["activity"] == "check_soil"}
        # Whoever checks was out already, or has just set out as on any other day.
        assert checking <= before
        views += shown.values()
    checks = [v for v in views if v["activity"] == "check_soil"]
    # Three times in one dry spell at most, an hour apart.
    assert len(checks) == 3
    assert {v["furniture_id"] for v in checks} == {pot}
    assert not any(
        v["activity"] in ("water_plant", "create") or v.get("household_step")
        for v in views
    )
    # Nobody indoors is called.
    assert not home.runtime._plant_looks
    assert home.runtime._soil_stage(pot, home.now) == "parched"


async def test_watering_a_real_yard_pot_pleases_whoever_is_out_once(hass, monkeypatch):
    home = Home(hass, monkeypatch, "plant", "chair")
    pot = home.items[0]
    link_soil(home, pot, "50")
    home.until(lambda view: view["kind"].startswith("person_"))
    home.runtime._cheers["sensor.soil"] = home.now + 600
    calls = async_mock_service(hass, "switch", "turn_on")
    views = home.tick()
    cheering = [who for who, v in views.items() if v["activity"] == "plant_cheer"]
    assert len(cheering) == 1
    assert views[cheering[0]]["furniture_id"] == pot
    assert not home.runtime._cheers
    assert not any(v["activity"] == "plant_cheer" for v in home.seen(1))
    assert not calls


async def test_a_look_that_starts_late_in_a_tick_still_lasts(hass, monkeypatch):
    home = Home(hass, monkeypatch, "plant", "chair")
    link_soil(home, home.items[0], "50")
    home.until(lambda view: view["kind"].startswith("person_"))
    home.runtime._cheers["sensor.soil"] = home.now + 600
    # The sensor reports two seconds before the next slot.
    home.now = (home.now // MOVEMENT_SECONDS + 1) * MOVEMENT_SECONDS - 2

    def cheering():
        home.runtime._advance_yard(home.now)
        return [v for v in home.views().values() if v["activity"] == "plant_cheer"]

    assert len(cheering()) == 1
    home.now += 40
    assert len(cheering()) == 1
    home.now += 20
    assert not cheering()


async def test_a_real_planter_shows_its_threshold_only_in_the_yard(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box")
    planter = home.items[0]
    link_soil(home, planter)
    home.runtime.async_set_soil_threshold(planter, 40)
    key = f"furniture:{planter}"
    binding = home.runtime._apartment_snapshot(home.now)["bindings"][key]
    assert binding["soil_threshold"] == 40
    assert Apartment.restore(home.home.dump()).soil_thresholds == {planter: 40}
    home.home.furniture[planter].room_id = ROOM_ID
    binding = home.runtime._apartment_snapshot(home.now)["bindings"][key]
    assert "soil_threshold" not in binding


def garden_goal(home, who, kind="sprouts"):
    member = home.home.residents[who]
    task = creativity.TASKS[kind]
    member.creative.sequence += 1
    member.creative.goal = creativity.Goal(
        f"{who}:{member.creative.sequence}",
        "gardening",
        kind,
        creativity.NO_SUBJECT,
        "daily",
        home.now,
        task.minutes * 60 * creativity.SECOND,
    )
    return member.creative.goal


def gardening(view):
    return view["activity"] == "create"


async def test_a_garden_project_grows_over_visits_to_a_harvest(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box", "planter_box")
    member = home.home.residents[home.anna]
    goal = garden_goal(home, home.anna)
    spent, stages, desks, breaks = 0, [], set(), 0
    was = False
    for _ in range(int(7 * 3600 // MOVEMENT_SECONDS)):
        view = home.tick().get(home.anna)
        working = bool(view and gardening(view))
        breaks += was and not working
        was = working
        if working:
            spent += 1
            desks.add(view["furniture_id"])
            stages.append(view["household_step"])
            assert view["project"]["goal"]["reason"] is None
        if goal.id in home.home.pantry:
            break
    row = home.home.pantry[goal.id]
    assert (row["result"], row["crop"], row["grower"]) == (
        "harvest",
        "sprouts",
        home.anna,
    )
    # Only time spent out there counts, over more than one visit and in one planter.
    assert abs(spent * MOVEMENT_SECONDS - 1800) <= 2 * MOVEMENT_SECONDS
    assert breaks > 1 and len(desks) == 1
    assert list(dict.fromkeys(stages)) == ["sow", "water", "harvest"]
    assert member.creative.skill["gardening"] > 0
    assert any(
        entry["event"] == "resident_harvested" and entry["room_id"] == home.out
        for entry in home.runtime.journal
    )


async def test_rain_and_a_restart_keep_what_was_grown(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box")
    goal = garden_goal(home, home.anna, "herbs")
    home.until(lambda view: view["id"] == home.anna and gardening(view))
    home.tick()
    home.tick()
    home.weather("rainy")
    assert not home.tick()
    assert goal.since_us is None and goal.reason == "yard"
    grown = goal.progress_us
    assert grown == 3 * MOVEMENT_SECONDS * creativity.SECOND
    home.seen(2)
    assert goal.progress_us == grown
    saved = Apartment.restore(home.home.dump()).residents[home.anna].creative.goal
    assert (saved.progress_us, saved.desk) == (grown, home.items[0])
    home.weather("sunny")
    home.until(lambda view: view["id"] == home.anna and gardening(view))
    home.tick()
    assert goal.progress_us > grown


@pytest.mark.parametrize("change", ["remove", "move", "link", "yard"])
async def test_a_planter_that_goes_away_ends_the_work(hass, monkeypatch, change):
    home = Home(hass, monkeypatch, "planter_box")
    planter = home.items[0]
    goal = garden_goal(home, home.anna, "herbs")
    home.until(gardening)
    if change == "remove":
        del home.home.furniture[planter]
    elif change == "move":
        home.home.furniture[planter].room_id = ROOM_ID
    elif change == "link":
        home.home.bindings[f"furniture:{planter}"] = "sensor.soil"
    else:
        home.home.remove_space(home.out)
    if change != "link":
        assert not any(map(gardening, home.views().values()))
    assert not any(map(gardening, home.tick().values()))
    assert goal.progress_us <= 2 * MOVEMENT_SECONDS * creativity.SECOND


async def test_two_gardeners_never_share_a_planter(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box", more=(("Cho", "person_casual"),))
    garden_goal(home, home.anna, "herbs")
    garden_goal(home, home.ben, "herbs")
    seen = set()
    for _ in range(int(6 * 3600 // MOVEMENT_SECONDS)):
        views = home.tick()
        at_work = [who for who, view in views.items() if gardening(view)]
        assert len(at_work) <= 1
        # Nobody plays at sowing among somebody's crop.
        assert not any(
            view.get("household_step") and not gardening(view)
            for view in views.values()
        )
        seen.update(at_work)
    assert seen >= {home.anna, home.ben}


async def test_a_new_crop_goes_into_an_empty_planter(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box", "planter_box")
    first = sorted(home.items)[0]
    garden_goal(home, home.anna, "herbs").desk = first
    garden_goal(home, home.ben, "herbs")
    home.home.residents[home.anna].outing = {"book": 1}
    monkeypatch.setattr(home, "rest", lambda: None)
    visit = {"yard": home.out, "until": 0, "seat": None}
    home.runtime._yard_visits[home.ben] = visit
    ben = home.home.residents[home.ben]
    slot = int(home.now // MOVEMENT_SECONDS)
    assert home.runtime._start_yard_garden(ben, visit, home.home.yard, home.now, slot)
    assert visit["task"]["item"] != first


async def test_renaming_a_gardener_settles_the_work(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box")
    goal = garden_goal(home, home.anna, "herbs")
    home.until(gardening)
    home.now += 20
    home.runtime.async_update_resident(home.anna, name="Annie")
    assert goal.since_us is None and goal.progress_us == 20 * creativity.SECOND


async def test_a_yard_garden_is_taken_up_and_given_up_after_a_day(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box")
    member = home.home.residents[home.anna]
    monkeypatch.setattr(creativity, "work_turn", lambda *args: args[1] is member)
    home.seen(0.5)
    goal = member.creative.goal
    # With no desk or stove at home, the garden is all there is to choose.
    assert goal.field == "gardening"
    home.weather("rainy")
    home.seen(1)
    assert member.creative.goal is goal and goal.reason == "yard"
    home.seen(30)
    assert member.creative.goal is None


async def test_an_indoor_planter_keeps_the_garden_indoors(hass, monkeypatch):
    home = Home(hass, monkeypatch, "planter_box")
    home.home.add_furniture(ROOM_ID, "planter_box", 50, 50)
    garden_goal(home, home.anna, "herbs")
    assert not any(map(gardening, home.seen(5)))
    assert not home.runtime._yard_garden_open(home.home.residents[home.anna], home.now)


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
