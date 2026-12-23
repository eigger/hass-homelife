"""The trip to the library (LIFE-10): stages, exclusion, recovery and the book."""

from datetime import UTC, date, datetime, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import outings, room
from custom_components.homelife.const import MOVEMENT_SECONDS, WorldPreset
from custom_components.homelife.diagnostic_clone import DebugClones
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.outings import (
    AWAY_SECONDS,
    PREPARE_SECONDS,
    READ_SECONDS,
    RETURN_SECONDS,
    at_home,
    clean,
    stage,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import Onboarding, OnboardingStep

GONE = PREPARE_SECONDS + AWAY_SECONDS
BOOKS = ("resident_borrowed_book", "resident_returned_book")


@pytest.fixture(autouse=True)
async def seoul(hass):
    """A zone ahead of UTC, so a UTC day would differ from the local one."""
    zone = await dt_util.async_get_time_zone("Asia/Seoul")
    previous = dt_util.DEFAULT_TIME_ZONE
    dt_util.set_default_time_zone(zone)
    yield
    dt_util.set_default_time_zone(previous)


# The first day of November 2026 on which a household may make its trip.
DAY = next(
    day
    for day in range(1, 8)
    if date(2026, 11, day).toordinal() % outings.EVERY_DAYS == 0
)


def at(day=DAY, hour=16, minute=0, second=0):
    local = datetime(
        2026, 11, 1, hour, minute, second, tzinfo=dt_util.DEFAULT_TIME_ZONE
    )
    return (local + timedelta(days=day - 1)).timestamp()


class Clock:
    def __init__(self, hass, monkeypatch, start):
        self.now = start
        monkeypatch.setattr(
            dt_util, "utcnow", lambda: datetime.fromtimestamp(self.now, UTC)
        )
        monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *a: None)
        self.runtime = RoomRuntime(hass)
        monkeypatch.setattr(self.runtime.store, "async_delay_save", lambda *a: None)
        for member in self.runtime.apartment.residents.values():
            rested(member, start)

    @property
    def mori(self):
        return self.runtime.apartment.residents["mori"]

    def tick(self, seconds=0):
        self.now += seconds
        self.runtime._tick(dt_util.utcnow())

    def plans(self):
        return {
            plan["id"]: plan
            for plan in self.runtime._resident_members_snapshot(
                self.now, self.runtime._lit_rooms()
            )
        }

    def events(self):
        return [row["event"] for row in self.runtime.journal if row["event"] in BOOKS]

    def leave(self):
        """Set a trip going and step past the front door."""
        self.mori.planned_activity = "rest"
        self.runtime._advance_outings(self.now)
        assert stage(self.mori, self.now) == "prepare"
        self.tick(PREPARE_SECONDS)


def rested(member, now):
    member.energy = member.hunger = member.fun = 100
    member.needs_updated_at = member.social_updated_at = member.joined_at = now
    member.planned_activity = "rest"


@pytest.fixture
def home(hass, monkeypatch):
    return Clock(hass, monkeypatch, at())


def test_the_stage_follows_the_clock_alone():
    member = type(
        "Member", (), {"kind": "mori", "outing": {"at": 1000.0, "book": "due"}}
    )()
    edges = [
        (999, None),
        (1000, "prepare"),
        (1000 + PREPARE_SECONDS, "away"),
        (1000 + GONE - 1, "away"),
        (1000 + GONE, "return"),
        (1000 + GONE + RETURN_SECONDS, None),
        (10**9, None),
    ]
    assert [stage(member, when) for when, _ in edges] == [part for _, part in edges]
    assert [at_home(member, when) for when, _ in edges] == [
        True,
        True,
        False,
        False,
        True,
        True,
        True,
    ]
    assert list(outings.deadlines(member, 1000)) == [
        1000 + PREPARE_SECONDS,
        1000 + GONE,
        1000 + GONE + RETURN_SECONDS,
    ]


def test_the_whole_trip_and_the_book(home):
    door = outings.entry_door(home.runtime.apartment)
    home.mori.planned_activity = "rest"
    home.tick()
    plan = home.plans()["mori"]
    assert plan["activity"] == "outing_prepare"
    assert plan["current_room_id"] == door.room_id
    assert plan["opening_id"] == door.id

    home.tick(PREPARE_SECONDS)
    away = home.plans()["mori"]
    assert away["away"] and away["activity"] == "outing_away"
    assert away["x"] is None and away["furniture_id"] is None
    assert home.events() == []

    home.tick(AWAY_SECONDS)
    back = home.plans()["mori"]
    assert back["activity"] == "outing_return" and back["opening_id"] == door.id
    assert home.events() == ["resident_borrowed_book"]

    home.tick(RETURN_SECONDS)
    reading = home.plans()["mori"]
    assert reading["activity"] == "read" and reading["borrowed_book"]
    skill = dict(home.mori.creative.skill)
    works = dict(home.runtime.apartment.works)
    turns = 0
    while home.mori.outing and turns < 3 * READ_SECONDS // MOVEMENT_SECONDS:
        home.tick(MOVEMENT_SECONDS)
        turns += 1
    # Five turns of reading, not necessarily in a row.
    assert turns >= READ_SECONDS // MOVEMENT_SECONDS and home.mori.outing == {}
    assert home.events() == list(BOOKS)
    # The book is neither a work of theirs nor something they learned from.
    assert home.mori.creative.skill == skill
    assert home.runtime.apartment.works == works
    # Nothing is handed over or returned twice, and no second trip that day.
    for _ in range(40):
        home.tick(MOVEMENT_SECONDS)
    assert home.events() == list(BOOKS)
    assert home.mori.outing == {}


def test_shoes_go_on_at_a_cabinet_by_the_door(home):
    door = outings.entry_door(home.runtime.apartment)
    home.runtime.apartment.add_furniture(door.room_id, "shoe_cabinet", 50, 30)
    home.mori.planned_activity = "rest"
    home.tick()
    plan = home.plans()["mori"]
    assert plan["furniture_kind"] == "shoe_cabinet"
    assert plan["household_step"] == "shoes"


@pytest.mark.parametrize(
    "spoil",
    [
        "other_day",
        "too_early",
        "evening",
        "night",
        "no_door",
        "onboarding",
        "welcome",
        "request",
        "creating",
        "cooking",
        "busy",
        "tired",
        "hungry",
        "bored",
        "reaction",
        "pet",
        "robot",
        "already_went",
        "holding_a_book",
    ],
)
def test_what_keeps_a_resident_at_home(home, spoil):
    member, runtime = home.mori, home.runtime
    now = home.now
    if spoil == "other_day":
        now = at(DAY + 1)
    elif spoil == "too_early":
        now = at(hour=9, minute=59)
    elif spoil == "evening":
        now = at(hour=17)
    elif spoil == "night":
        now = at(hour=23)
    elif spoil == "no_door":
        door = outings.entry_door(runtime.apartment)
        runtime.apartment.remove_opening(door.id)
    elif spoil == "onboarding":
        runtime.onboarding = Onboarding(OnboardingStep.EXTERNAL_OFF, "light.lamp")
    elif spoil == "welcome":
        runtime._welcome.pending = now + 10
    elif spoil == "request":
        runtime.requests = [{"resident_id": "mori", "state": "pending"}]
    elif spoil == "creating":
        member.creative.goal = type("Goal", (), {"since_us": 1})()
    elif spoil == "cooking":
        runtime._cooking = {"mori": object()}
    elif spoil == "busy":
        member.planned_activity = "shower"
    elif spoil == "tired":
        member.energy = 40
    elif spoil == "hungry":
        member.hunger = 30
    elif spoil == "bored":
        member.fun = 10
    elif spoil == "reaction":
        member.reaction = {"until": now + 100, "activity": "sit"}
    elif spoil in ("pet", "robot"):
        member.kind = "cat" if spoil == "pet" else "robot"
    elif spoil == "already_went":
        runtime.outing_day = (
            dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().isoformat()
        )
    elif spoil == "holding_a_book":
        member.outing = {"at": now - 3 * 86400, "book": "held", "read": 0.0}
    before = dict(member.outing)
    runtime._start_outing(now)
    assert member.outing == before


def test_one_at_a_time_and_once_a_day(home):
    runtime = home.runtime
    for name, kind in (("Luna", "person_cozy"), ("Nabi", "cat")):
        rested(
            runtime.apartment.residents[
                runtime.apartment.add_resident(name, kind, "home").id
            ],
            home.now,
        )
    runtime._advance_outings(home.now)
    out = [m for m in runtime.apartment.residents.values() if m.outing]
    assert len(out) == 1 and outings.can_travel(out[0])
    for seconds in (0, PREPARE_SECONDS, GONE + RETURN_SECONDS, 3600):
        runtime._advance_outings(home.now + seconds)
        others = [m for m in runtime.apartment.residents.values() if m.outing]
        assert others == out


def test_whoever_is_out_takes_part_in_nothing(home):
    runtime = home.runtime
    friend = runtime.apartment.add_resident("Luna", "person_cozy", "home")
    rested(friend, home.now)
    friend.planned_activity = "shower"
    for first, second in ((home.mori, friend), (friend, home.mori)):
        first.affinity[second.id] = 7200
    home.leave()
    affinity = dict(home.mori.affinity)
    familiarity = dict(home.mori.relationship)
    for _ in range(AWAY_SECONDS // MOVEMENT_SECONDS - 1):
        home.tick(MOVEMENT_SECONDS)
        plans = home.plans()
        assert plans["mori"]["away"]
        assert plans[friend.id]["social_peer_id"] is None
        assert plans[friend.id].get("dance_peer_id") is None
        assert "mori" not in runtime._activity_turns
        assert "mori" not in runtime._seat_memory
        assert "mori" not in runtime._device_positions
    assert home.mori.affinity == affinity
    assert home.mori.relationship == familiarity
    # Nothing that happens in the house becomes a memory of theirs. A friendship
    # already earned is not such a thing.
    assert not any(
        row.get("resident_id") == "mori" and row.get("event") != "friend_memory"
        for row in runtime.memories
    )


def test_greeting_somebody_who_is_out_does_nothing(home):
    home.leave()
    journal = len(home.runtime.journal)
    state = home.runtime.async_interact_resident("mori", "greet")
    assert state == {"can_interact": True, "reaction": None}
    assert home.runtime.async_interact_resident("mori", "play") == state
    assert home.mori.player_last_at is None
    assert len(home.runtime.journal) == journal


def test_the_only_resident_is_away_for_ten_minutes(home):
    home.leave()
    seconds = 0
    while not at_home(home.mori, home.now):
        home.tick(5)
        seconds += 5
    assert seconds == AWAY_SECONDS == 600


@pytest.mark.parametrize(
    ("after", "part", "events"),
    [
        (10, "prepare", []),
        (PREPARE_SECONDS + 60, "away", []),
        (GONE + 1, "return", ["resident_borrowed_book"]),
        (GONE + RETURN_SECONDS + 1, None, ["resident_borrowed_book"]),
        (30 * 86400, None, ["resident_borrowed_book"]),
    ],
)
def test_a_restart_at_any_point(hass, home, monkeypatch, after, part, events):
    home.mori.planned_activity = "rest"
    home.runtime._advance_outings(home.now)
    saved = home.runtime._storage_data()
    home.now += after
    for _ in range(2):
        again = RoomRuntime(hass)
        monkeypatch.setattr(again.store, "async_delay_save", lambda *a: None)
        again._restore_world(saved, home.now)
        again._advance_world(home.now)
        member = again.apartment.residents["mori"]
        assert stage(member, home.now) == part
        assert [r["event"] for r in again.journal if r["event"] in BOOKS] == events
        # The second restart, from what the first one saved, hands over nothing more.
        saved = again._storage_data()


def test_a_clock_set_back_brings_the_resident_home(home):
    home.leave()
    home.now -= 86400
    assert at_home(home.mori, home.now)
    home.runtime._advance_outings(home.now)
    assert home.events() == ["resident_borrowed_book"]


def test_reading_pauses_across_an_interruption_and_a_stop(home):
    home.leave()
    home.tick(AWAY_SECONDS)
    home.tick(RETURN_SECONDS)
    home.tick(MOVEMENT_SECONDS)
    read = home.mori.outing["read"]
    assert read == MOVEMENT_SECONDS
    home.mori.energy = 1
    home.tick(MOVEMENT_SECONDS)
    assert home.plans()["mori"]["activity"] != "read"
    home.tick(MOVEMENT_SECONDS)
    assert home.mori.outing["read"] == read
    # Hours of a stopped server are not hours of reading.
    rested(home.mori, home.now)
    home.tick(3600)
    assert home.mori.outing["read"] == read


@pytest.mark.parametrize(
    "record",
    [
        None,
        "out",
        [],
        {"at": "now", "book": "due"},
        {"at": -1, "book": "due"},
        {"at": float("nan"), "book": "due"},
        {"at": 1, "book": "stolen"},
        {"book": "held"},
    ],
)
def test_damaged_records_are_no_trip(record):
    assert clean(record) == {}


def test_damaged_progress_and_older_saves(hass):
    assert clean({"at": 1, "book": "held", "read": "all", "seen": "x"}) == {
        "at": 1.0,
        "book": "held",
        "read": 0.0,
    }
    runtime = RoomRuntime(hass)
    saved = runtime._storage_data()
    del saved["outing_day"]
    del saved["apartment"]["residents"][0]["outing"]
    restored = RoomRuntime(hass)
    restored._restore_world(saved, at())
    assert restored.outing_day is None
    assert restored.apartment.residents["mori"].outing == {}
    saved["outing_day"] = 7
    restored._restore_world(saved, at())
    assert restored.outing_day is None


@pytest.mark.parametrize("when", [0, PREPARE_SECONDS + 1])
def test_the_front_door_is_removed(home, when):
    home.mori.planned_activity = "rest"
    home.runtime._advance_outings(home.now)
    home.tick(when)
    door = outings.entry_door(home.runtime.apartment)
    home.runtime.apartment.remove_opening(door.id)
    home.tick(1)
    if when:
        # Already gone: they come back all the same, with the book.
        home.tick(GONE)
        assert home.events() == ["resident_borrowed_book"]
    else:
        assert home.mori.outing == {}
    assert at_home(home.mori, home.now)
    assert home.plans()["mori"]["activity"] != "outing_return"


def test_a_resident_removed_or_turned_into_a_pet_while_out(home):
    runtime = home.runtime
    luna = runtime.apartment.add_resident("Luna", "person_cozy", "home")
    rested(luna, home.now)
    home.mori.planned_activity = "shower"
    runtime._advance_outings(home.now)
    assert luna.outing
    home.tick(PREPARE_SECONDS)
    runtime.async_remove_resident(luna.id)
    assert luna.id not in home.plans()
    home.tick(GONE)
    assert home.events() == []
    # The household has had its trip for today.
    rested(home.mori, home.now)
    runtime._start_outing(home.now)
    assert home.mori.outing == {}

    home.now = at(DAY + outings.EVERY_DAYS)
    rested(home.mori, home.now)
    home.leave()
    runtime.async_update_resident("mori", kind="cat")
    assert not home.plans()["mori"].get("away")
    home.tick(1)
    assert home.mori.outing == {}


async def test_a_new_world_forgets_the_trip(home, monkeypatch):
    async def save(*_):
        return None

    home.leave()
    monkeypatch.setattr(home.runtime.store, "async_save", save)
    monkeypatch.setattr(home.runtime, "_watch_light", lambda: None)
    await home.runtime.async_reset_world(WorldPreset.TUTORIAL)
    assert home.runtime.outing_day is None
    assert home.mori.outing == {}


async def test_diagnostics_while_somebody_is_out(home):
    runtime = home.runtime
    home.leave()
    runtime.diagnostics_enabled = True
    home.tick(MOVEMENT_SECONDS)
    sample = runtime.observation
    assert sample is not None
    assert '"activity": "outing_away"' in sample.payload
    copies = DebugClones()
    clone = copies.create("0", sample, datetime.fromtimestamp(home.now, UTC))
    assert clone.needs["mori"]
    # A day replayed from that moment starts with the resident at home.
    for mode in ("full", "needs"):
        result = await copies.simulate(
            "0",
            clone,
            {
                "mode": mode,
                "resident_id": "mori",
                "start_hour": 7,
                "steps": 48,
                "weather": "sunny",
                "temperature": 22,
                "seed": 1,
            },
        )
        assert result
    # And the projection itself, with nobody at home.
    assert observe(runtime, home.now, [], {})


def test_many_days_keep_the_rest_of_life(hass, monkeypatch):
    """Nine days: three trips of ten minutes, and sleep, meals and work go on."""

    source = RoomRuntime(hass)
    rested(source.apartment.residents["mori"], at(DAY, 7))
    saved = source._storage_data()

    def run(trips):
        now = at(DAY, 7)
        with monkeypatch.context() as patch:
            patch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
            patch.setattr(room, "async_track_point_in_utc_time", lambda *a: None)
            if not trips:
                patch.setattr(
                    outings.OutingMixin, "_start_outing", lambda self, at: None
                )
            runtime = RoomRuntime(hass)
            patch.setattr(runtime.store, "async_delay_save", lambda *a: None)
            runtime._restore_world(saved, now)
            counts = {"away": 0, "sleep": 0, "cook": 0, "create": 0}
            stop = now + 9 * 86400
            while now < stop:
                runtime._tick(dt_util.utcnow())
                member = runtime.apartment.residents["mori"]
                if not at_home(member, now):
                    counts["away"] += 1
                elif member.planned_activity in counts:
                    counts[member.planned_activity] += 1
                now += MOVEMENT_SECONDS
        return runtime, counts

    _, plain = run(False)
    runtime, travelled = run(True)
    borrowed = [r for r in runtime.journal if r["event"] == "resident_borrowed_book"]
    returned = [r for r in runtime.journal if r["event"] == "resident_returned_book"]
    days = {
        dt_util.as_local(datetime.fromtimestamp(row["at"], UTC)).date()
        for row in borrowed
    }
    assert plain["away"] == 0
    assert 1 <= len(borrowed) == len(days) <= 3
    assert len(returned) >= len(borrowed) - 1
    assert travelled["away"] <= len(borrowed) * (AWAY_SECONDS // MOVEMENT_SECONDS + 1)
    for activity in ("sleep", "cook", "create"):
        assert travelled[activity] >= plain[activity] * 0.9, (
            activity,
            plain,
            travelled,
        )
    print("LIFE-10 nine days", plain, travelled, len(borrowed))
