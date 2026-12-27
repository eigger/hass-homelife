"""Residents linked to real people (LIFE-11): timing, exclusion, links and privacy."""

import json
from datetime import UTC, datetime

import pytest
from homeassistant.core import State
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife import family, outings
from custom_components.homelife.const import MOVEMENT_SECONDS, WorldPreset
from custom_components.homelife.diagnostic_clone import DebugClones
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.family import (
    LEAVE_AFTER,
    RETURN_AFTER,
    Presence,
    clean_links,
)
from custom_components.homelife.outings import at_home, trip_stage
from custom_components.homelife.routine import choose_activity

from .helpers import _command
from .test_outings import Clock, at, home, seoul  # noqa: F401

DOOR = MOVEMENT_SECONDS
WORK = "Secret Workplace"


class House(Clock):
    """A household whose people the test can move about."""

    def __init__(self, hass, monkeypatch, start):
        super().__init__(hass, monkeypatch, start)
        self.hass = hass

    async def set(self, value, who="person.anna"):
        if value is None:
            self.hass.states.async_remove(who)
        else:
            self.hass.states.async_set(who, value)
        await self.hass.async_block_till_done()

    async def link(self, resident="mori", who="person.anna", value="home"):
        await self.set(value, who)
        self.runtime.async_set_family_link(resident, who)

    async def gone(self, who="person.anna", value=WORK):
        """Take a person away long enough for the resident to be out of the door."""
        await self.set(value, who)
        self.tick(LEAVE_AFTER)
        self.tick(DOOR)

    def add(self, name, kind="person_casual"):
        before = set(self.runtime.apartment.residents)
        self.runtime.async_add_resident(name, kind, "home")
        (who,) = set(self.runtime.apartment.residents) - before
        member = self.runtime.apartment.residents[who]
        member.energy = member.hunger = member.fun = 100
        return who


@pytest.fixture
def house(hass, monkeypatch):
    # An evening without a library trip, so only the person moves anybody.
    return House(hass, monkeypatch, at(hour=18))


def test_only_a_sustained_reading_moves_anybody():
    p = Presence()
    p.observe(False, 0)
    p.settle(LEAVE_AFTER - 1, True)
    assert p.stage(LEAVE_AFTER - 1) is None
    p.settle(LEAVE_AFTER, True)
    assert p.stage(LEAVE_AFTER) == "prepare"
    assert p.stage(LEAVE_AFTER + DOOR) == "away"
    # A blip of home shorter than the return wait changes nothing.
    p.observe(True, 2000)
    p.settle(2000 + RETURN_AFTER - 1, True)
    p.observe(False, 2000 + RETURN_AFTER - 1)
    p.settle(4000, True)
    assert p.stage(4000) == "away"
    p.observe(True, 5000)
    p.settle(5000 + RETURN_AFTER, True)
    assert p.stage(5000 + RETURN_AFTER) == "return"
    assert p.stage(5000 + RETURN_AFTER + DOOR) is None


def test_a_short_absence_and_a_flapping_one_keep_them_home():
    p = Presence()
    for start in range(0, 4000, LEAVE_AFTER - 1):
        p.observe(False, start)
        p.settle(start + LEAVE_AFTER - 2, True)
        p.observe(True, start + LEAVE_AFTER - 2)
    assert not p.away and p.stage(4000) is None


def test_back_before_the_door_closed_is_not_a_return():
    p = Presence()
    p.observe(False, 0)
    p.settle(LEAVE_AFTER, True)
    p.observe(True, LEAVE_AFTER + 1)
    p.settle(LEAVE_AFTER + 1 + RETURN_AFTER, True)
    assert not p.away and p.stage(LEAVE_AFTER + 1 + RETURN_AFTER) is None


def test_no_door_no_departure_until_there_is_one():
    p = Presence()
    p.observe(False, 0)
    p.settle(9000, False)
    assert not p.away
    p.settle(9001, True)
    assert p.stage(9001) == "prepare"


@pytest.mark.parametrize("state", ["unknown", "unavailable", "", None])
def test_an_unclear_state_is_not_guessed_at(state):
    reading = family.read(None if state is None else State("person.a", state))
    assert reading is None
    p = Presence()
    p.observe(False, 0)
    p.settle(LEAVE_AFTER, True)
    p.observe(reading, LEAVE_AFTER + 100)
    assert not p.away and p.stage(LEAVE_AFTER + 100) is None
    # Coming through unknown starts the wait again, and nobody is seen arriving.
    p.observe(False, 2000)
    assert p.due() == 2000 + LEAVE_AFTER
    p.observe(reading, 2100)
    p.observe(True, 2200)
    assert p.arrived is None and p.due() is None


def test_a_zone_name_means_away():
    assert family.read(State("person.a", "home")) is True
    assert family.read(State("person.a", "not_home")) is False
    assert family.read(State("person.a", WORK)) is False


async def test_out_and_back(house):
    await house.link()
    await house.set(WORK)
    house.tick(LEAVE_AFTER - 1)
    assert at_home(house.mori, house.now) and house.plans()["mori"].get("away") is None

    house.tick(1)
    leaving = house.plans()["mori"]
    assert leaving["activity"] == "family_leave" and leaving["opening_id"]
    house.tick(DOOR)
    away = house.plans()["mori"]
    assert away["away"] and away["activity"] == "family_away" and away["x"] is None
    greet = house.runtime.async_interact_resident("mori", "greet")
    assert greet["reaction"] is None

    await house.set("home")
    house.tick(RETURN_AFTER - 1)
    assert not at_home(house.mori, house.now)
    house.tick(1)
    assert house.plans()["mori"]["activity"] == "family_return"
    house.tick(DOOR)
    plan = house.plans()["mori"]
    assert plan.get("away") is None and not plan["activity"].startswith("family")
    assert not house.events() and house.mori.outing == {}


async def test_a_long_day_out_leaves_nothing_urgent(house):
    await house.link()
    await house.gone()
    for _ in range(20):
        house.tick(3600)
    assert not at_home(house.mori, house.now)
    assert house.mori.energy >= family.OUT_ENERGY
    assert house.mori.hunger >= family.OUT_HUNGER
    assert house.mori.fun >= family.OUT_FUN
    await house.set("home")
    house.tick(RETURN_AFTER)
    house.tick(DOOR)
    # Back at two in the afternoon: nothing urgent is waiting.
    # Back at two in the afternoon: the routine asks for nothing but rest.
    mori = house.mori
    assert choose_activity(mori.energy + 1, mori.hunger + 1, mori.fun + 1, 14) == "rest"


@pytest.mark.parametrize("value", ["unknown", "unavailable", None])
async def test_losing_the_state_brings_them_home_at_once(house, value):
    await house.link()
    await house.gone()
    await house.set(value)
    assert at_home(house.mori, house.now)
    assert house.plans()["mori"].get("away") is None
    # And a new absence is counted from when it is observed again.
    await house.set(WORK)
    house.tick(LEAVE_AFTER - 1)
    assert at_home(house.mori, house.now)


async def test_a_restart_observes_again(house, hass_storage):
    await house.link()
    await house.gone()
    saved = house.runtime._storage_data()
    assert saved["family_links"] == {"mori": "person.anna"}
    text = json.dumps(saved, default=str)
    assert WORK not in text and "arrived" not in text and '"left"' not in text

    restarted = House(house.hass, pytest.MonkeyPatch(), house.now + 5000)
    runtime = restarted.runtime
    runtime._restore_world(saved, restarted.now)
    assert runtime.family_links == {"mori": "person.anna"}
    runtime._watch_family()
    mori = runtime.apartment.residents["mori"]
    presence = mori.family
    assert at_home(mori, restarted.now)
    assert presence.since == restarted.now
    restarted.tick(LEAVE_AFTER - 1)
    assert at_home(mori, restarted.now)
    restarted.tick(1)
    restarted.tick(DOOR)
    assert not at_home(mori, restarted.now)


def assert_no_walk_saved(runtime):
    text = json.dumps(runtime._storage_data(), default=str)
    for plan in outings.FAMILY_PLANS:
        assert plan not in text


async def test_the_walk_is_never_saved(house):
    await house.link()
    mori = house.runtime.apartment.residents["mori"]
    seen = set()

    def check():
        seen.add(mori.planned_activity)
        assert_no_walk_saved(house.runtime)

    await house.set(WORK)
    for seconds in (LEAVE_AFTER, 1, DOOR, 3600):
        house.tick(seconds)
        check()
    await house.set("home")
    for seconds in (RETURN_AFTER, 1, DOOR):
        house.tick(seconds)
        check()
    # The walks really happened, and stayed in memory only.
    assert set(outings.FAMILY_ACTIVITIES) <= seen


async def test_a_restart_during_an_absence(house):
    await house.link()
    await house.gone()
    mori = house.runtime.apartment.residents["mori"]
    assert mori.planned_activity in outings.FAMILY_PLANS
    saved = house.runtime._storage_data()
    row = next(r for r in saved["apartment"]["residents"] if r["id"] == "mori")
    assert row["planned_activity"] is None
    needs = (mori.energy, mori.hunger, mori.fun)

    # A file written before this rule still loads, and the value is dropped.
    for plan in (None, *outings.FAMILY_PLANS):
        row["planned_activity"] = plan
        restarted = House(house.hass, pytest.MonkeyPatch(), house.now + 60)
        runtime = restarted.runtime
        runtime._restore_world(saved, restarted.now)
        member = runtime.apartment.residents["mori"]
        assert member.planned_activity is None
        assert (member.energy, member.hunger, member.fun) == pytest.approx(needs, abs=2)
        runtime._watch_family()
        restarted.tick(MOVEMENT_SECONDS)
        assert member.planned_activity not in (None, *outings.FAMILY_PLANS)


def test_saved_links_are_cleaned():
    member = type("M", (), {"kind": "person"})
    robot = type("M", (), {"kind": "robot"})
    residents = {"a": member(), "b": member(), "r": robot()}
    assert clean_links(None, residents) == {}
    assert clean_links(["x"], residents) == {}
    assert clean_links(
        {
            "a": "person.x",
            "b": "person.x",
            "r": "person.y",
            "gone": "person.z",
        },
        residents,
    ) == {"a": "person.x"}
    assert clean_links({"a": "zone.home", "b": 3}, residents) == {}


async def test_an_older_save_has_no_links(house):
    saved = house.runtime._storage_data()
    del saved["family_links"]
    house.runtime._restore_world(saved, house.now)
    assert house.runtime.family_links == {}


@pytest.mark.parametrize("how", ["unlink", "remove", "pet", "relink", "reset"])
async def test_ending_a_link_forgets_everything(house, how):
    who = house.add("Ben")
    await house.link(who)
    await house.gone()
    member = house.runtime.apartment.residents[who]
    assert not at_home(member, house.now)
    runtime = house.runtime
    if how == "unlink":
        runtime.async_set_family_link(who, None)
    elif how == "remove":
        runtime.async_remove_resident(who)
    elif how == "pet":
        runtime.async_update_resident(who, kind="cat")
    elif how == "relink":
        await house.set("home", "person.carl")
        runtime.async_set_family_link(who, "person.carl")
    else:
        await runtime.async_reset_world(WorldPreset.TUTORIAL)
    if how == "relink":
        assert runtime.family_links == {who: "person.carl"}
        assert runtime._presence[who].arrived is None
    else:
        assert runtime.family_links == {} and runtime._presence == {}
        assert runtime._family_listener is None
    if how in ("unlink", "pet", "relink"):
        assert at_home(member, house.now)
    assert "person.anna" not in json.dumps(runtime._storage_data(), default=str)


async def test_who_can_be_linked(house):
    cat = house.add("Tom", "cat")
    other = house.add("Ben")
    runtime = house.runtime
    await house.link()
    for who, entity in (
        (cat, "person.tom"),
        ("nobody", "person.tom"),
        (other, "person.anna"),
        (other, "zone.home"),
    ):
        with pytest.raises(HomeAssistantError):
            runtime.async_set_family_link(who, entity)
    assert runtime.family_links == {"mori": "person.anna"}


@pytest.mark.parametrize("part", ["prepare", "away"])
async def test_linking_during_a_library_trip(home, hass, part):  # noqa: F811
    home.mori.planned_activity = "rest"
    home.runtime._advance_outings(home.now)
    if part == "away":
        home.tick(outings.PREPARE_SECONDS)
    assert trip_stage(home.mori, home.now) == part
    hass.states.async_set("person.anna", "home")
    home.runtime.async_set_family_link("mori", "person.anna")
    home.tick()
    if part == "prepare":
        assert home.mori.outing == {} and home.events() == []
    else:
        # Nobody appears out of nowhere: the trip runs its course, book and all.
        assert trip_stage(home.mori, home.now) == "away"
        home.tick(outings.AWAY_SECONDS)
        home.tick(outings.RETURN_SECONDS)
        assert home.events() == ["resident_borrowed_book"]
    # No new trip starts while linked, on this trip day or a later one.
    for day in range(1, 10):
        home.now = at(day=day, hour=12)
        rested_mori(home)
        home.runtime._advance_outings(home.now)
        assert trip_stage(home.mori, home.now) is None


def rested_mori(clock):
    clock.mori.energy = clock.mori.hunger = clock.mori.fun = 100
    clock.mori.planned_activity = "rest"


async def test_several_out_at_once_and_one_still_reads(house):
    others = [house.add("Ben"), house.add("Cleo")]
    await house.link()
    await house.link(others[0], "person.ben")
    await house.set(WORK)
    await house.set("not_home", "person.ben")
    house.tick(LEAVE_AFTER)
    house.tick(DOOR)
    plans = house.plans()
    assert {w for w, p in plans.items() if p.get("away")} == {"mori", others[0]}
    assert not plans[others[1]].get("away")
    house.tick(MOVEMENT_SECONDS)


async def test_departures_amid_company_do_not_break_the_day(house):
    """People walk out during whatever two residents were doing together."""
    ben = house.add("Ben")
    rooms = house.runtime.apartment
    rooms.residents["mori"].affinity[ben] = 90000
    rooms.residents[ben].affinity["mori"] = 90000
    await house.link()
    await house.link(ben, "person.ben")
    start = house.now
    step = 0
    while house.now < start + 2 * 86400:
        if step % 37 == 0:
            await house.set("home" if (step // 37) % 3 else WORK)
        if step % 53 == 0:
            await house.set("home" if (step // 53) % 2 else WORK, "person.ben")
        house.tick(MOVEMENT_SECONDS)
        house.runtime.snapshot(house.now)
        step += 1


async def test_the_one_arriving_is_not_the_welcomer(house, hass):
    ben = house.add("Ben")
    runtime = house.runtime
    hass.states.async_set("zone.home", "0")
    await house.link()
    runtime.async_set_request_settings({"presence_entity": "zone.home"})
    await house.gone()
    runtime._welcome.observe(None, False, house.now - LEAVE_AFTER - 100)
    hass.states.async_set("zone.home", "1")
    runtime._welcome.observe(False, True, house.now)
    await house.set("home")
    house.tick(RETURN_AFTER)
    assert runtime._welcome.cast == {ben}
    plans = house.plans()
    assert plans["mori"]["activity"] == "family_return"
    assert plans[ben]["activity"] == "welcome_home"
    house.tick(DOOR)


async def test_a_person_who_never_left_the_house_still_arrives(house, hass):
    """The house saw an absence the resident had not yet left for."""
    ben = house.add("Ben")
    runtime = house.runtime
    hass.states.async_set("zone.home", "0")
    await house.link()
    runtime.async_set_request_settings({"presence_entity": "zone.home"})
    runtime._welcome.observe(None, False, house.now)
    house.tick(700)
    await house.set(WORK)
    house.tick(100)
    hass.states.async_set("zone.home", "1")
    runtime._welcome.observe(False, True, house.now)
    await house.set("home")
    house.tick(RETURN_AFTER)
    assert runtime._welcome.cast == {ben}


async def test_nothing_of_the_person_shows(house):
    await house.link()
    await house.gone()
    runtime = house.runtime
    now = house.now
    runtime.diagnostics_enabled = True
    shown = [
        runtime.snapshot(now),
        runtime.journal,
        runtime.memories,
        runtime.newsletters.view(now),
        observe(runtime, now, house.runtime._plan_residents(now), {}).payload,
    ]
    text = json.dumps(shown, default=str)
    for secret in ("person.anna", WORK, "family_links", "arrived"):
        assert secret not in text
    member = next(r for r in shown[0]["apartment"]["residents"] if r["id"] == "mori")
    assert member["away"] and "family" not in member


async def test_links_are_for_administrators(
    hass, entry, hass_ws_client, hass_read_only_access_token
):
    hass.states.async_set("person.anna", "home", {"friendly_name": "Anna"})
    client = await hass_ws_client()
    reply = await _command(client, "family_links")
    assert reply["result"] == {
        "links": {},
        "candidates": [{"entity_id": "person.anna", "name": "Anna"}],
    }
    reply = await _command(
        client, "set_family_link", resident_id="mori", person_entity="person.anna"
    )
    assert reply["result"]["links"] == {"mori": "person.anna"}
    assert not (
        await _command(
            client, "set_family_link", resident_id="mori", person_entity="zone.x"
        )
    )["success"]

    other = await hass_ws_client(hass, hass_read_only_access_token)
    for name, data in (
        ("family_links", {}),
        ("set_family_link", {"resident_id": "mori", "person_entity": None}),
        ("subscribe", {}),
    ):
        reply = await _command(other, name, **data)
        assert reply["error"]["code"] == "unauthorized"

    runtime = entry.runtime_data
    assert runtime._family_listener is not None
    await runtime.async_stop()
    assert runtime._family_listener is None


async def test_an_unlinked_home_ignores_people(hass, monkeypatch):
    """The same home, with and without people moving about, lives the same days."""

    async def lived(moving):
        clock = House(hass, monkeypatch, at(hour=8))
        clock.runtime.world_id = "one-world"
        for step in range(3 * 1440):
            if moving and step % 40 == 0:
                await clock.set("home" if step % 80 else WORK)
            clock.tick(60)
        data = clock.runtime._storage_data()
        data.pop("world_id")
        return json.dumps(data, sort_keys=True, default=str)

    assert await lived(False) == await lived(True)


async def test_diagnostics_keep_no_time_of_a_person(house):
    """A real tick with diagnostics on, out and back: nothing dated is kept."""
    runtime = house.runtime
    ben = house.add("Ben")
    runtime.diagnostics_enabled = True
    house.tick(MOVEMENT_SECONDS)
    assert {"mori", ben} <= set(runtime.decision_history)

    await house.link()
    assert "mori" not in runtime.decision_history
    assert runtime.observation is None or (
        json.loads(runtime.observation.payload)["explain_behavior"].keys() == {ben}
    )
    samples = []

    def collect():
        samples.append(runtime.observation)

    await house.set(WORK)
    for seconds in (MOVEMENT_SECONDS, LEAVE_AFTER, DOOR, 3600):
        house.tick(seconds)
        collect()
    await house.set("home")
    for seconds in (RETURN_AFTER, DOOR, MOVEMENT_SECONDS):
        house.tick(seconds)
        collect()

    assert "mori" not in runtime.decision_history and ben in runtime.decision_history
    shown = {}
    for sample in samples:
        assert sample is not None
        views = json.loads(sample.payload)
        assert "mori" not in views["explain_behavior"]
        for name in ("explain_behavior", "get_memories"):
            text = json.dumps(views[name])
            assert "family_" not in text
        with pytest.raises(HomeAssistantError, match="trace_unavailable"):
            query(sample, "explain_behavior", {"resident_id": "mori"})
        assert query(sample, "explain_behavior", {"resident_id": ben})
        mori = query(sample, "get_resident", {"resident_id": "mori"})
        shown.setdefault(mori["activity"], set()).add(mori["idle_step"])
        for name in ("get_world", "get_occupancy", "get_daily_summary"):
            query(sample, name, {})
        copies = DebugClones()
        clone = copies.create("0", sample, datetime.fromtimestamp(house.now, UTC))
        assert await copies.simulate(
            "0",
            clone,
            {
                "mode": "full",
                "resident_id": "mori",
                "start_hour": 7,
                "steps": 8,
                "weather": "sunny",
                "temperature": 22,
                "seed": 1,
            },
        )
    # Nothing is told of what they do on the way out, away or on the way in.
    on_the_way = {k: v for k, v in shown.items() if k.startswith("family_")}
    assert on_the_way == {
        k: {None} for k in ("family_leave", "family_away", "family_return")
    }
    saved = json.dumps(runtime._storage_data(), default=str)
    assert "family_leave" not in saved and "family_return" not in saved


async def test_a_walk_out_or_in_is_not_remembered(house, hass):
    await house.link()
    runtime = house.runtime
    runtime.weather_entity_id = "weather.home"
    hass.states.async_set("weather.home", "snowy")
    await house.set(WORK)
    runtime.memories.clear()
    house.mori.memory_marks.clear()
    house.mori.family.settle(house.now + LEAVE_AFTER, True)
    house.now += LEAVE_AFTER
    plan = {"id": "mori", "current_room_id": "home", "activity": "family_leave"}
    runtime._observe_memories(house.now, [plan])
    assert not runtime.memories
    for activity in ("family_leave", "family_return"):
        runtime._remember(
            house.mori, "first_interaction", house.now, "home", activity=activity
        )
        assert runtime.memories[-1].get("activity") is None
        runtime.memories.clear()
        house.mori.memory_marks.clear()


async def test_leaving_dates_neither_a_request_nor_a_dream(house):
    await house.link()
    runtime = house.runtime
    runtime.requests = [
        {"id": "rq_a", "resident_id": "mori", "state": "pending"},
        {"id": "rq_b", "resident_id": "mori", "state": "resolved"},
    ]
    house.mori.sleep_dream = {"asleep": True, "seen": house.now}
    await house.set(WORK)
    presence = house.mori.family
    presence.settle(house.now + LEAVE_AFTER, True)
    house.now += LEAVE_AFTER
    runtime._forget_departed()
    runtime._observe_sleep_dreams(
        house.now, [{"id": "mori", "activity": "family_leave"}]
    )
    assert [r["id"] for r in runtime.requests] == ["rq_b"]
    assert house.mori.sleep_dream == {}
