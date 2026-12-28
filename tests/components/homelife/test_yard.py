"""The yard (YARD-01): a space with no walls, how it is edited and who goes out."""

import itertools
from datetime import UTC, datetime
from itertools import count
from uuid import UUID

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.homelife import (
    apartment,
    energy,
    looks,
    outings,
    room,
    room_storage,
    yard,
    yard_life,
)
from custom_components.homelife.apartment import Apartment, Furniture
from custom_components.homelife.const import MOVEMENT_SECONDS, PET_KINDS, ROOM_ID
from custom_components.homelife.diagnostic_clone import DebugClones
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.room import RoomRuntime

WEATHER = "weather.home"


def add_yard(home: Apartment, anchor=ROOM_ID, side="south") -> str:
    return home.add_space(anchor, "yard", side)


def refused(code, call, *args):
    with pytest.raises(HomeAssistantError, match=code):
        call(*args)


def test_one_yard_reached_through_a_door_and_nothing_hangs_off_it():
    home = Apartment.starter()
    out = add_yard(home)
    assert home.yard.id == out
    assert [door for door in home.doors if out in door.rooms]
    assert out not in home.indoor_spaces()
    refused("yard_exists", home.add_space, "kitchen", "yard", "south")
    refused("invalid_space", home.add_space, out, "living", "south")
    refused(
        "invalid_space", home.move_space, "kitchen", out, "south", 0, (4, 0), (0, 6)
    )


def test_the_house_keeps_windows_and_outer_doors_that_face_the_yard():
    home = Apartment.starter()
    out = add_yard(home, "kitchen", "north")
    # The window kept; the new doorway took the other cell of the wall.
    assert "starter_win_kit" in home.openings
    add = home.add_opening
    refused("invalid_opening", add, out, "south", 0, "window")
    assert home.add_opening(ROOM_ID, "south", 0, "window")


def test_a_wall_taken_by_a_patio_door_gives_it_up_only_when_unlinked():
    home = Apartment.starter()
    home.set_binding("opening", "starter_patio_hall", "binary_sensor.patio")
    refused("opening_occupied", home.add_space, "hall", "yard", "north", 3, 3, 0)
    assert home.yard is None
    home.set_binding("opening", "starter_patio_hall", None)
    home.add_space("hall", "yard", "north", 3, 3, 0)
    assert "starter_patio_hall" not in home.openings


def test_the_front_door_is_the_way_out_when_it_takes_the_whole_wall():
    home = Apartment.starter()
    home.set_binding("opening", "starter_entry_hall", "lock.front")
    out = home.add_space("hall", "yard", "south", 3, 3, 0)
    (way,) = [door for door in home.doors if out in door.rooms]
    assert (set(way.rooms), way.x, way.y) == ({"hall", out}, 3.5, 3)
    front = home.openings["starter_entry_hall"]
    assert home.bindings["opening:starter_entry_hall"] == "lock.front"

    saved = Apartment.restore(home.dump())
    assert "starter_entry_hall" in saved.openings and len(saved.doors) == 3
    home.resize_space(out, 4, 2)
    assert "starter_entry_hall" in home.openings
    # Only the front door shares the cell, and it may be put back.
    home.move_opening(front.id, "hall", "south", 0)
    home.remove_opening(front.id)
    refused("opening_occupied", home.add_opening, "hall", "south", 0, "window")
    front = home.add_opening("hall", "south", 0, "entry_door")
    home.remove_space(out)
    assert front.id in home.openings and len(home.doors) == 2


def test_the_front_door_goes_before_a_window_and_a_free_cell():
    home = Apartment.starter()
    home.add_opening("kitchen", "south", 0, "entry_door")
    window = home.add_opening("kitchen", "south", 1, "window")
    out = home.add_space("kitchen", "yard", "south", 2, 2)
    assert window.id in home.openings
    assert [d.x for d in home.doors if out in d.rooms] == [4.5]

    home = Apartment.starter()
    home.add_opening("kitchen", "south", 0, "entry_door")
    out = home.add_space("kitchen", "yard", "south", 2, 2)
    assert [d.x for d in home.doors if out in d.rooms] == [4.5]


def test_a_room_and_a_yard_grow_to_twenty_cells_and_are_saved():
    home = Apartment.starter(minimal=True)
    home.resize_space(ROOM_ID, 20, 20)
    out = home.add_space(ROOM_ID, "yard", "south", 20, 20)
    refused("invalid_room_size", home.resize_space, out, 21, 20)
    saved = Apartment.restore(home.dump())
    assert (saved.yard.width, saved.yard.height) == (20, 20)


def test_no_room_is_reached_only_through_the_yard():
    home = Apartment.starter(minimal=True)
    second = home.add_space(ROOM_ID, "living", "east")
    out = home.add_space(ROOM_ID, "yard", "south", 6, 2)
    # A second way into the yard, from the other room.
    home.add_opening(second, "south", 0, "door")
    door = home.doors[0]
    refused("door_disconnects", home.remove_door, door.x, door.y, door.axis)
    # The room still comes and goes: its yard door holds nothing up.
    home.remove_space(second)
    assert home.yard.id == out


def test_the_room_with_the_only_yard_door_stays_until_the_yard_goes():
    home = Apartment.starter(minimal=True)
    second = home.add_space(ROOM_ID, "living", "east")
    out = home.add_space(second, "yard", "east")
    refused("door_disconnects", home.remove_space, second)
    home.remove_space(out)
    home.remove_space(second)


def test_the_yard_may_not_be_walled_in():
    home = Apartment.starter(minimal=True)
    home.add_space(ROOM_ID, "yard", "east", 1, 3)
    north = home.add_space(ROOM_ID, "living", "north", 4, 2, 0)
    assert home.add_space(ROOM_ID, "living", "south", 4, 2, 0)
    refused("yard_enclosed", home.add_space, north, "living", "east", 1, 4, 1)


def test_only_outdoor_pieces_stand_in_the_yard_and_there_is_no_ceiling():
    home = Apartment.starter()
    out = add_yard(home)
    home.add_furniture(out, "chair", 50, 50)
    for kind in ("bed", "tv", "computer", "curtain", "fridge"):
        refused("furniture_not_outdoor", home.add_furniture, out, kind, 25, 25)
    refused("invalid_space", home.add_light, out, 50, 50)
    refused("invalid_space", home.set_room_finishes, out, "default", "default")
    refused("invalid_space", home.add_resident, "A", "cat", out)
    bed = home.furniture["starter_bed"]
    refused(
        "furniture_not_outdoor",
        home.move_furniture,
        bed.id,
        20,
        20,
        (bed.x, bed.y),
        out,
    )
    assert [item.kind for item in home.indoor_furniture()].count("chair") == 1


def test_removing_the_yard_takes_its_furniture_and_keeps_the_house():
    home = Apartment.starter()
    before = home.dump()
    out = add_yard(home)
    home.add_furniture(out, "chair", 50, 50)
    home.remove_space(out)
    assert home.dump() == before


def test_saved_yard_returns_and_a_broken_one_takes_only_its_own_things():
    home = Apartment.starter()
    out = add_yard(home)
    piece = home.add_furniture(out, "chair", 50, 50)
    data = home.dump()
    restored = Apartment.restore(data)
    assert restored.yard.id == out
    assert piece.id in restored.furniture
    broken = next(space for space in data["spaces"] if space["id"] == out)
    broken["width"] = "wide"
    data["residents"][0]["room_id"] = out
    restored = Apartment.restore(data)
    assert restored.yard is None
    assert piece.id not in restored.furniture
    assert set(restored.spaces) == {ROOM_ID, "hall", "kitchen"}
    assert "starter_bed" in restored.furniture
    assert restored.residents["mori"].room_id == ROOM_ID


@pytest.fixture(autouse=True)
async def utc(hass):
    previous = dt_util.DEFAULT_TIME_ZONE
    dt_util.set_default_time_zone(UTC)
    yield
    dt_util.set_default_time_zone(previous)


@pytest.fixture(autouse=True)
def fixed_ids(monkeypatch):
    """The same ids in every run: routines are drawn from them and the world's."""
    count = itertools.count(1)
    for module in (apartment, room_storage):
        monkeypatch.setattr(module, "uuid4", lambda: UUID(int=next(count) << 64))


def at(hour, minute=0):
    return datetime(2026, 5, 6, hour, minute, tzinfo=UTC).timestamp()


class Clock:
    def __init__(self, hass, monkeypatch, start=None, weather="sunny"):
        self.hass = hass
        self.now = start or at(10)
        monkeypatch.setattr(
            dt_util, "utcnow", lambda: datetime.fromtimestamp(self.now, UTC)
        )
        monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *a: None)
        if weather:
            hass.states.async_set(WEATHER, weather, {"temperature": 20})
        self.runtime = RoomRuntime(hass)
        monkeypatch.setattr(self.runtime.store, "async_delay_save", lambda *a: None)
        self.home = self.runtime.apartment
        self.out = add_yard(self.home)
        self.seat = self.home.add_furniture(self.out, "chair", 50, 50).id
        self.cat = self.home.add_resident("Nabi", "cat", ROOM_ID).id
        self.rest()

    def rest(self):
        for member in self.home.residents.values():
            member.energy = member.hunger = member.fun = 90.0
            member.planned_activity = "rest"
            member.needs_updated_at = self.now

    def run(self, seconds, *, rested=True):
        """Tick along; return every tick's set of residents in the yard."""
        seen = []
        for _ in range(int(seconds // MOVEMENT_SECONDS)):
            self.now += MOVEMENT_SECONDS
            if rested:
                self.rest()
            self.runtime._tick(dt_util.utcnow())
            seen.append(self.runtime._yard_guests(self.now))
        return seen

    def until_out(self):
        for _ in range(120):
            if self.run(MOVEMENT_SECONDS)[0]:
                return next(iter(self.runtime._yard_guests(self.now)))
        raise AssertionError("nobody went out")

    def plans(self):
        return {
            plan["id"]: plan
            for plan in self.runtime._resident_members_snapshot(
                self.now, self.runtime._lit_rooms()
            )
        }


async def test_visits_are_short_spaced_and_shown_in_the_yard(hass, monkeypatch):
    clock = Clock(hass, monkeypatch)
    # Nobody goes out before the sky has stayed fair a while.
    assert not any(clock.run(yard.SETTLE_SECONDS - MOVEMENT_SECONDS))
    ticks = clock.run(6 * 3600)
    starts, lengths = [], []
    for who in (clock.cat, "mori"):
        inside = [who in guests for guests in ticks]
        spans = "".join("o" if flag else "." for flag in inside).split(".")
        lengths += [len(span) for span in spans if span]
        starts += [
            (who, i) for i, flag in enumerate(inside) if flag and not inside[i - 1]
        ]
    assert starts
    assert all(1 <= length <= yard.VISIT_SLOTS + 2 for length in lengths)
    assert all(len(guests) <= 1 for guests in ticks)
    for who in (clock.cat, "mori"):
        mine = [i for name, i in starts if name == who]
        gaps = [b - a for a, b in zip(mine, mine[1:], strict=False)]
        assert all(gap * MOVEMENT_SECONDS >= yard.REST_SECONDS for gap in gaps)


async def test_who_is_out_is_at_home_and_planned_apart(hass, monkeypatch):
    calls = async_mock_service(hass, "homeassistant", "turn_on")
    clock = Clock(hass, monkeypatch)
    who = clock.until_out()
    before = clock.home.dump()
    view = clock.plans()[who]
    assert view["current_room_id"] == clock.out
    assert view["in_yard"] and not view["away"]
    assert outings.at_home(clock.home.residents[who], clock.now)
    # Reading decides nothing.
    assert clock.home.dump() == before
    visits = {key: dict(value) for key, value in clock.runtime._yard_visits.items()}
    clock.runtime.snapshot(clock.now)
    assert clock.runtime._yard_visits == visits
    for plan in clock.plans().values():
        if plan["id"] != who:
            assert plan["current_room_id"] != clock.out
            assert plan["furniture_id"] != clock.seat
    assert clock.runtime.async_interact_resident(who, "greet")["reaction"]
    clock.runtime.diagnostics_enabled = True
    clock.run(MOVEMENT_SECONDS)
    sample = clock.runtime.observation
    copies = DebugClones()
    clone = copies.create("0", sample, dt_util.utcnow())
    for mode in ("full", "needs"):
        assert await copies.simulate(
            "0",
            clone,
            {
                "resident_id": "mori",
                "mode": mode,
                "start_hour": 10,
                "steps": 48,
                "weather": "sunny",
                "temperature": 22,
                "seed": 1,
            },
        )
    assert observe(clock.runtime, clock.now, [], {})
    assert not calls


@pytest.mark.parametrize("state", ["rainy", "snowy", "unavailable", "fog"])
async def test_bad_or_unknown_weather_calls_everybody_in(hass, monkeypatch, state):
    clock = Clock(hass, monkeypatch)
    clock.until_out()
    hass.states.async_set(WEATHER, state, {"temperature": 20})
    assert clock.run(MOVEMENT_SECONDS) == [set()]
    assert not any(clock.run(1800))
    # A dry spell must last before anybody goes out again.
    hass.states.async_set(WEATHER, "sunny", {"temperature": 20})
    assert not any(clock.run(yard.SETTLE_SECONDS))


@pytest.mark.parametrize("degrees", [-5.1, 30.1])
async def test_cold_and_heat_keep_everybody_in(hass, monkeypatch, degrees):
    clock = Clock(hass, monkeypatch)
    hass.states.async_set(WEATHER, "sunny", {"temperature": degrees})
    assert not any(clock.run(3 * 3600))


@pytest.mark.parametrize("degrees", [-5, -4.7, 2, 30])
async def test_empty_yard_in_fair_weather(hass, monkeypatch, degrees):
    clock = Clock(hass, monkeypatch)
    del clock.home.furniture[clock.seat]
    hass.states.async_set(WEATHER, "sunny", {"temperature": degrees})
    assert any(clock.run(3600))
    visits = clock.runtime.yard_history
    assert any("sweep" in v["activities"] for v in visits)
    assert any("fresh_air" in v["activities"] for v in visits)


async def test_yard_diagnostics_and_history_survive_restart(hass, monkeypatch):
    clock = Clock(hass, monkeypatch)
    runtime = clock.runtime
    who = clock.until_out()
    # Observing a visit repeatedly does not add another visit, even when its activity changes.
    clock.run(2 * MOVEMENT_SECONDS)
    runtime.snapshot(clock.now)
    runtime.snapshot(clock.now)
    sample = observe(runtime, clock.now, list(clock.plans().values()), {})
    world = query(sample, "get_world", {"room_id": clock.out})["items"]
    assert {r["id"] for r in world if r["type"] == "furniture"} == {clock.seat}
    assert clock.seat not in {f.id for f in clock.home.floor_items()}
    assert query(sample, "get_occupancy", {"furniture_id": clock.seat})["items"]
    args = {"resident_id": who}
    rows = query(sample, "get_memories", {**args, "source": "yard"})["items"]
    assert len(rows) == 1 and rows[0]["room_id"] == clock.out
    assert rows[0]["kind"] == "yard_visit"
    summary = query(sample, "get_daily_summary", args)
    assert summary["yard_visits"] == 1
    assert summary["yard_activities"] == {a: 1 for a in rows[0]["activities"]}
    saved = runtime._storage_data()
    saved["yard_history"].extend([{}, {"at": "bad"}, None])
    restored = RoomRuntime(hass)
    restored._restore_world(saved, clock.now)
    assert restored.yard_history == runtime.yard_history
    assert not restored._yard_visits
    later = observe(restored, clock.now + 86401, [], {})
    assert query(later, "get_daily_summary", {})["yard_visits"] == 0
    del saved["yard_history"]
    restored._restore_world(saved, clock.now)
    assert not restored.yard_history


async def test_yard_history_is_bounded_and_does_not_mutate_saved_rows(
    hass, monkeypatch
):
    clock = Clock(hass, monkeypatch)
    runtime = clock.runtime
    entry = {"id": "mori", "activity": "fresh_air"}
    for i in range(yard.MAX_YARD_HISTORY + 2):
        visit(clock, "mori")
        assert runtime._record_yard_visits([entry], clock.now + i)
    assert len(runtime.yard_history) == yard.MAX_YARD_HISTORY
    assert runtime.yard_history[0]["at"] == clock.now + 2
    saved = runtime._storage_data()
    assert runtime._record_yard_visits([dict(entry, activity="sweep")], clock.now + 300)
    assert saved["yard_history"][-1]["activities"] == ["fresh_air"]
    assert runtime.yard_history[-1]["activities"] == ["fresh_air", "sweep"]


async def test_night_keeps_everybody_in_and_brings_them_back(hass, monkeypatch):
    clock = Clock(hass, monkeypatch, at(17, 0))
    clock.until_out()
    assert not any(clock.run(2 * 3600)[int(3600 // MOVEMENT_SECONDS) :])


async def test_a_home_without_any_weather_uses_the_yard_by_day(hass, monkeypatch):
    clock = Clock(hass, monkeypatch, weather=None)
    assert clock.until_out()


async def test_urgent_need_a_warning_and_a_removed_yard_end_a_visit(hass, monkeypatch):
    clock = Clock(hass, monkeypatch)
    who = clock.until_out()
    clock.home.residents[who].hunger = 5
    assert who not in clock.run(MOVEMENT_SECONDS, rested=False)[0]
    who = clock.until_out()
    clock.runtime.notice_state["hazards"]["binary_sensor.smoke"] = {}
    assert clock.run(MOVEMENT_SECONDS) == [set()]
    clock.runtime.notice_state["hazards"].clear()
    who = clock.until_out()
    clock.home.remove_space(clock.out)
    assert not clock.runtime._yard_guests(clock.now)
    assert clock.plans()[who]["current_room_id"] != clock.out


async def test_props_and_events_stay_out_of_the_yard():
    home = Apartment.starter()
    out = add_yard(home)
    home.furniture["mat"] = Furniture("mat", out, "pyeongsang", 50, 50)
    assert "mat" not in [item.id for item in home.floor_items()]


async def test_reading_after_a_tick_sends_nobody_else_out(hass, monkeypatch):
    clock = Clock(hass, monkeypatch)
    for name in ("Bori", "Kong", "Dal"):
        clock.home.add_resident(name, "cat", ROOM_ID)
    for _ in range(200):
        clock.run(MOVEMENT_SECONDS)
        visits = dict(clock.runtime._yard_visits)
        clock.runtime.snapshot(clock.now)
        assert clock.runtime._yard_visits == visits


def visit(clock, who):
    clock.runtime._yard_visits[who] = {"yard": clock.out, "until": 10**9, "seat": None}


async def test_nobody_in_the_yard_is_called_indoors_for_a_look(hass, monkeypatch):
    monkeypatch.setattr(energy, "METER_WINDOWS", ((0, 1, 24 * 60),))
    clock = Clock(hass, monkeypatch)
    # Nothing else to do indoors: what Anna does must not hang on a draw of her
    # routine, such as a turn at the desk.
    clock.home.furniture.clear()
    clock.home.furniture["meter"] = Furniture("meter", ROOM_ID, "energy_meter", 40, 10)
    # The only one who reads a meter: the others here are not people.
    who = clock.home.add_resident("Anna", "person_casual", ROOM_ID).id
    member = clock.home.residents[who]
    # A dim morning room would have them busy at the light switch instead.
    member.preferences["light"] = 0.0
    clock.rest()
    visit(clock, who)
    for _ in range(3):
        view = clock.plans()[who]
        assert view["in_yard"] and view["current_room_id"] == clock.out
    # Nobody else could look, so the window is kept for later.
    assert not clock.runtime._meter_used and not clock.runtime._meter_looks
    del clock.runtime._yard_visits[who]
    assert clock.plans()[who]["activity"] == "check_meter"


@pytest.mark.parametrize("held", ["look", "sun_nap", "welcome", "ball"])
async def test_nobody_sets_out_from_something_under_way(hass, monkeypatch, held):
    clock = Clock(hass, monkeypatch)
    who = clock.cat
    until = clock.now + 10**6
    if held == "look":
        clock.runtime._pet_looks[who] = {"until": until}
    elif held == "sun_nap":
        clock.runtime._sun_naps[who] = {"at": (1.0, 1.0)}
    elif held == "welcome":
        clock.runtime._welcome.until = until
        clock.runtime._welcome.cast = {who}
    else:
        clock.runtime._throw = {"pet": who, "ends": until}
    member = clock.home.residents[who]
    assert not clock.runtime._yard_free_to_go(member, clock.now, set())


def sweepers(clock) -> set[str]:
    return {
        view["id"]
        for view in clock.runtime._yard_views(clock.now)
        if view["activity"] == "sweep"
    }


def day_of_sweeping(clock, hours=8) -> list[tuple[int, str, int, int]]:
    """Tick through; return (tick, who, x, y) for every tick somebody sweeps."""
    seen = []
    for tick in range(int(hours * 3600 // MOVEMENT_SECONDS)):
        clock.run(MOVEMENT_SECONDS)
        seen += [
            (tick, view["id"], view["x"], view["y"])
            for view in clock.runtime._yard_views(clock.now)
            if view["activity"] == "sweep"
        ]
    return seen


async def test_people_sometimes_sweep_the_yard(hass, monkeypatch):
    clock = Clock(hass, monkeypatch, start=at(9))
    clock.home.add_furniture(clock.out, "planter_box", 20, 80)
    seen = day_of_sweeping(clock)
    ticks = {(tick, who) for tick, who, *_ in seen}
    spells = [(tick, who) for tick, who in ticks if (tick - 1, who) not in ticks]
    # A few short spells a day, far less than the sitting and standing about.
    assert 1 <= len(spells) <= 8
    assert len(seen) <= len(spells) * yard_life.SWEEP_SLOTS
    for _, who, x, y in seen:
        assert clock.home.residents[who].kind not in PET_KINDS
        # On free floor, never on the chair or the planter.
        assert not clock.home._furniture_position_error(
            clock.home.yard, "chair", x, y, 0, None, None
        )


async def test_sweeping_is_the_same_every_time(hass, monkeypatch):
    def fixed_ids():
        # What is done in free time follows from who one is.
        ids = count()
        monkeypatch.setattr(
            "custom_components.homelife.apartment.uuid4",
            lambda: UUID(int=next(ids)),
        )
        # The things that pass by the window are drawn from the world's id.
        monkeypatch.setattr(
            "custom_components.homelife.room_storage.uuid4", lambda: UUID(int=1)
        )

    fixed_ids()
    first = day_of_sweeping(Clock(hass, monkeypatch, start=at(9)), hours=4)
    fixed_ids()
    second = day_of_sweeping(Clock(hass, monkeypatch, start=at(9)), hours=4)
    assert first and first == second


@pytest.mark.parametrize("weather", ["rainy", "snowy", "unavailable"])
async def test_nobody_sweeps_in_bad_weather(hass, monkeypatch, weather):
    clock = Clock(hass, monkeypatch, start=at(9), weather=weather)
    assert not day_of_sweeping(clock)


async def test_nobody_sweeps_at_night(hass, monkeypatch):
    assert not day_of_sweeping(Clock(hass, monkeypatch, start=at(19)), hours=6)


async def test_a_sweeper_is_not_drawn_into_anything_indoors(hass, monkeypatch):
    clock = Clock(hass, monkeypatch, start=at(9))
    for _ in range(600):
        clock.run(MOVEMENT_SECONDS)
        for who in sweepers(clock):
            plan = clock.plans()[who]
            assert plan["current_room_id"] == clock.out and plan["in_yard"]
            assert plan["furniture_id"] is None
            assert not any(plan.get(key) for key in looks.BUSY_KEYS)
            assert clock.home.residents[who].planned_activity == "rest"
            return
    raise AssertionError("nobody swept")
