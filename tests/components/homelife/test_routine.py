"""Tests for added resident daily routines."""

from custom_components.homelife.apartment import Apartment, ResidentMember
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.routine import STEP, advance_needs, choose_activity


def test_leisure_routine_is_stable_rotates_and_survives_storage():
    """Two plan slots share a choice; later turns rotate through linked activities."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room_snapshot import (
        _leisure_target,
        _routine_leisure,
        _Seats,
    )

    apartment = Apartment.starter()
    member = ResidentMember("alice", "Alice", "person_casual", "home")
    apartment.residents[member.id] = member
    items = [
        Furniture("counter", "home", "kitchen_counter", 20, 20),
        Furniture("chair", "home", "chair", 40, 40),
        Furniture("book", "home", "bookcase", 60, 60),
    ]

    def pick(resident, furniture, slot):
        return _leisure_target(furniture, _Seats(), resident, slot, hour=10)[0]

    first = [pick(member, items, slot) for slot in range(12)]
    assert all(first[i] == first[i + 1] for i in range(0, 12, 2))
    assert all(first[i] != first[i + 2] for i in range(0, 10, 2))
    assert first == [pick(member, list(reversed(items)), slot) for slot in range(12)]
    restored = Apartment.restore(apartment.dump()).residents[member.id]
    assert first == [pick(restored, items, slot) for slot in range(12)]
    sequence = [_routine_leisure(items, member, turn, 10)[0] for turn in range(3)]
    assert sequence[(sequence.index("cook") + 1) % 3] == "sit"
    assert _routine_leisure(items, member, 0, 10) != _routine_leisure(
        items, member, 0, 14
    )
    four = items + [Furniture("rug", "home", "rug", 80, 80)]
    # A chore every fourth turn must not permanently hide one choice.
    assert {
        _routine_leisure(four, member, turn, 10)[0] for turn in range(32) if turn % 4
    } == {"cook", "sit", "read", "play"}
    assert choose_activity(5, 5, 5, 10) == "sleep"
    assert choose_activity(90, 5, 90, 10) == "cook"


def _set_temps(monkeypatch, runtime, source):
    """Make the residents perceive room temperatures from a callable (real, fresh)."""
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda now: {
            room: Reading(value, "real", 0.0, True) for room, value in source().items()
        },
    )


def test_routine_needs_and_offline_progress():
    """Offline progress matches regular updates and survives storage."""
    online = ResidentMember(
        "a", "A", "cat", "home", needs_updated_at=0, personality="calm"
    )
    offline = ResidentMember(
        "b", "B", "cat", "home", needs_updated_at=0, personality="calm"
    )

    def hour(timestamp):
        return int(timestamp // 3600) % 24

    for now in range(STEP, 86401, STEP):
        advance_needs(online, now, hour)
    advance_needs(offline, 86400, hour)
    assert (online.energy, online.hunger, online.fun) == (
        offline.energy,
        offline.hunger,
        offline.fun,
    )
    assert (offline.energy, offline.hunger, offline.fun) != (80, 80, 80)
    apartment = Apartment.starter()
    apartment.residents[offline.id] = offline
    restored = Apartment.restore(apartment.dump()).residents[offline.id]
    assert restored == offline


def test_routine_priorities_and_legacy_defaults():
    """Time and each low need influence decisions; old saves get defaults."""
    assert choose_activity(60, 80, 80, 23) == "sleep"
    assert choose_activity(20, 10, 10, 12) == "sleep"
    assert choose_activity(80, 20, 80, 12) == "cook"
    assert choose_activity(80, 80, 20, 12) == "play"
    data = Apartment.starter().dump()
    data["residents"] = [{"id": "a", "name": "A", "kind": "cat", "room_id": "home"}]
    resident = Apartment.restore(data).residents["a"]
    assert (resident.energy, resident.hunger, resident.fun) == (80, 80, 80)
    assert resident.needs_updated_at is None


def test_needs_do_not_depend_on_snapshot_frequency():
    """Partial steps must never change persisted needs or the next decision."""
    sparse = ResidentMember("a", "A", "cat", "home", needs_updated_at=123)
    frequent = ResidentMember("b", "B", "cat", "home", needs_updated_at=123)

    def hour(timestamp):
        return int(timestamp // 3600) % 24

    for now in range(124, 10000, 17):
        advance_needs(frequent, now, hour)
    advance_needs(sparse, 9999, hour)
    advance_needs(frequent, 9999, hour)
    assert (sparse.energy, sparse.hunger, sparse.fun, sparse.needs_updated_at) == (
        frequent.energy,
        frequent.hunger,
        frequent.fun,
        frequent.needs_updated_at,
    )


def _due(item, act, start=43200):
    from custom_components.homelife.room_snapshot import _ambient_due

    return next(t for t in range(start, start + 880, 110) if _ambient_due(item, t, act))


def test_environment_and_shared_target_positions(hass, monkeypatch):
    """Comfort, darkness and TV remain meaningful around routines."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        key: ResidentMember(key, key, "cat", "home", needs_updated_at=43200)
        for key in ("a", "b")
    }
    runtime.apartment.furniture = {"bed": Furniture("bed", "home", "bed", 50, 50)}
    _set_temps(monkeypatch, runtime, lambda: {"home": 17})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    snapshots = runtime._resident_members_snapshot(43200, {"home"})
    assert [r["activity"] for r in snapshots] == ["sleep", "nap"]
    assert all(r["comfort"] == "cold" for r in snapshots)
    assert (snapshots[0]["x"], snapshots[0]["y"]) != (
        snapshots[1]["x"],
        snapshots[1]["y"],
    )
    runtime.apartment.furniture["ac"] = Furniture(
        "ac", "home", "air_conditioner", 40, 40
    )
    _set_temps(monkeypatch, runtime, lambda: {"home": 30})
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] == "hot_rest"
    )
    _set_temps(monkeypatch, runtime, dict)
    now = 43800  # Let the earlier heat discomfort fade.
    assert runtime._resident_members_snapshot(now, set())[0]["activity"] == "sleep"
    runtime.apartment.furniture = {"tv": Furniture("tv", "home", "tv", 50, 50)}
    runtime.apartment.bindings = {"furniture:tv": "media_player.tv"}
    hass.states.async_set("media_player.tv", "playing")
    tv = runtime._resident_members_snapshot(_due("tv", "tv", now), {"home"})[0]
    assert (tv["activity"], tv["furniture_id"], tv["y"]) == ("pet_watch_tv", "tv", 68)
    runtime.apartment.furniture = {"seat": Furniture("seat", "home", "chair", 50, 50)}
    assert runtime._resident_members_snapshot(now, {"home"})[0]["activity"] == "sit"


def test_rain_watch_uses_the_window_and_gives_way_to_routines(hass, monkeypatch):
    """Persistent rain permits brief window visits, sitting and sleep."""
    from datetime import UTC, datetime

    from homeassistant.core import State
    from homeassistant.util import dt as dt_util

    from custom_components.homelife.apartment import Furniture, Opening
    from custom_components.homelife.room import RoomRuntime

    monkeypatch.setattr(dt_util, "as_local", lambda value: value)
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {
        key: runtime.apartment.spaces[key] for key in ("home", "kitchen")
    }
    now = 44055
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "cat", "home", needs_updated_at=now),
        # Tired enough to lie down by day once the lamp goes out.
        "b": ResidentMember(
            "b", "B", "cat", "kitchen", energy=60, needs_updated_at=now
        ),
    }
    runtime.apartment.furniture = {
        "sofa": Furniture("sofa", "home", "sofa", 50, 50),
        "bed": Furniture("bed", "kitchen", "bed", 50, 50),
    }
    runtime.apartment.openings = {
        "north": Opening("north", "home", "north", 2, "window"),
        "east": Opening("east", "kitchen", "east", 0, "window"),
    }
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "rainy")
    weather = State(
        "weather.test", "rainy", last_updated=datetime.fromtimestamp(now, UTC)
    )
    monkeypatch.setattr(runtime, "_weather_state", lambda: weather)

    lit = {"home", "kitchen"}
    first, second = runtime._resident_members_snapshot(now, lit)
    assert (first["activity"], first["opening_id"]) == ("window", "north")
    assert (second["activity"], second["opening_id"]) == ("window", "east")
    assert first["x"] == 100 * 2.5 / 3
    assert first["y"] == 100 * 0.55 / 3
    assert second["x"] == 100 - 100 * 0.55 / 2
    assert second["y"] == 100 * 0.5 / 3
    assert not any(memory["kind"] == "rain_window" for memory in runtime.memories)
    first, second = runtime._resident_members_snapshot(now + 55, {"home"})
    assert first["activity"] == "window"
    assert (second["activity"], second["furniture_id"]) == ("sleep", "bed")
    assert any(
        memory["kind"] == "rain_window" and memory["resident_id"] == "a"
        for memory in runtime.memories
    )
    first = runtime._resident_members_snapshot(now + 110, lit)[0]
    assert (first["activity"], first["furniture_id"]) == ("sit", "sofa")


def test_adding_resident_schedules_routine_tick(hass, monkeypatch):
    """The first added resident starts a timer even if Mori has no deadline."""
    from custom_components.homelife import room

    runtime = room.RoomRuntime(hass)
    calls = []
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda *args: calls.append(args) or (lambda: None),
    )
    monkeypatch.setattr(runtime.store, "async_delay_save", lambda *args: None)
    monkeypatch.setattr(room, "async_dispatcher_send", lambda *args: None)
    runtime.async_add_resident("A", "cat", "home")
    assert calls
    assert runtime._timer is not None
    now = calls[-1][2].timestamp()
    runtime._schedule_and_publish(1000)
    assert calls[-1][2].timestamp() == 1045
    assert now > 0


def test_personalities_choose_distinct_leisure_when_needs_are_met(hass):
    """Calm readers, playful rug users and social sitters choose different targets."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {
        kind: Furniture(kind, "home", kind, 50, 50)
        for kind in ("bookcase", "rug", "sofa")
    }
    runtime.apartment.residents = {
        personality: ResidentMember(
            personality,
            personality,
            "person_casual",
            "home",
            personality=personality,
        )
        for personality in ("calm", "playful", "social")
    }

    residents = runtime._resident_members_snapshot(43200, {"home"})
    assert {
        item["personality"]: (item["activity"], item["furniture_kind"])
        for item in residents
    } == {
        "calm": ("read", "bookcase"),
        "playful": ("play", "rug"),
        "social": ("sit", "sofa"),
    }


def test_resident_device_reactions_are_room_local_and_read_only(hass, monkeypatch):
    """Only active, supported states on bound objects produce reactions."""
    from custom_components.homelife.apartment import Furniture, Opening
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "cat", "home", needs_updated_at=43200)
    }
    item = Furniture("object", "home", "chair", 50, 50)
    window = Opening("window", "home", "east", 1, "window")
    runtime.apartment.furniture = {item.id: item}
    runtime.apartment.openings = {window.id: window}
    _set_temps(monkeypatch, runtime, dict)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )

    for entity, active, expected in (
        ("media_player.music", "playing", "pet_groove"),
        ("vacuum.robot", "cleaning", "vacuum"),
        ("fan.fan", "on", "pet_breeze"),
    ):
        runtime.apartment.bindings = {"furniture:object": entity}
        hass.states.async_set(entity, active)
        now = _due(
            "object",
            {"pet_groove": "music", "pet_breeze": "airflow"}.get(expected, expected),
        )
        assert (
            runtime._resident_members_snapshot(now, {"home"})[0]["activity"] == expected
        )
        hass.states.async_set(entity, "unavailable")
        assert (
            runtime._resident_members_snapshot(now, {"home"})[0]["activity"] != expected
        )

    runtime.apartment.bindings = {"furniture:object": "climate.ac"}
    hass.states.async_set("climate.ac", "cool", {"hvac_action": "idle"})
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] != "airflow"
    )
    runtime.apartment.bindings = {"opening:window": "binary_sensor.window"}
    hass.states.async_set("binary_sensor.window", "on", {"device_class": "window"})
    resident = runtime._resident_members_snapshot(
        _due("window", "fresh_air"), {"home"}
    )[0]
    assert (resident["activity"], resident["opening_id"]) == ("fresh_air", "window")
    assert (resident["x"], resident["y"]) == (100 - 100 * 0.55 / 3, 50)
    hass.states.async_set("binary_sensor.window", "off", {"device_class": "window"})
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
        != "fresh_air"
    )
    hass.states.async_set("binary_sensor.window", "on", {"device_class": "motion"})
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
        != "fresh_air"
    )
    runtime.apartment.bindings = {"opening:window": "cover.window"}
    hass.states.async_set("cover.window", "open")
    assert (
        runtime._resident_members_snapshot(_due("window", "fresh_air"), {"home"})[0][
            "activity"
        ]
        == "fresh_air"
    )
    hass.states.async_set("cover.window", "closed")
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
        != "fresh_air"
    )
    assert calls == []


def test_personalities_habits_and_social_progress_are_persistent():
    """Personality and learned habits influence choices; repeated reads add nothing."""
    from custom_components.homelife.routine import advance_social

    assert choose_activity(80, 80, 55, 12, "playful") == "play"
    assert choose_activity(80, 80, 55, 12, "calm") == "rest"
    assert choose_activity(80, 45, 80, 16, "calm", {"cook": 4}) == "cook"
    # A habit starts a meal only for somebody peckish.
    assert choose_activity(80, 80, 80, 16, "calm", {"cook": 4}) == "rest"
    apartment = Apartment.starter()
    a = ResidentMember(
        "a",
        "A",
        "cat",
        "home",
        personality="social",
        joined_at=0,
        social_updated_at=0,
        needs_updated_at=0,
    )
    b = ResidentMember(
        "b",
        "B",
        "dog",
        "home",
        personality="calm",
        joined_at=0,
        social_updated_at=0,
        needs_updated_at=0,
    )
    apartment.residents = {"a": a, "b": b}

    def hour(_):
        return 12

    advance_needs(a, 3600, hour)
    advance_social(apartment.residents, ["home"], 3600)
    assert a.affinity["b"] == b.affinity["a"] == 3600
    habits = dict(a.habits)
    for now in range(3600, 4499, 19):
        advance_needs(a, now, hour)
        advance_social(apartment.residents, ["home"], now)
    assert a.affinity["b"] == 3600
    assert a.habits == habits
    restored = Apartment.restore(apartment.dump())
    assert restored.residents["a"] == a
    restored.remove_resident("b")
    assert "b" not in restored.residents["a"].affinity


def test_residents_socialize_after_shared_time(hass, monkeypatch):
    """Familiar residents together in a calm room can choose a social activity."""
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {}
    runtime.apartment.openings = {}
    runtime.apartment.residents = {
        "a": ResidentMember(
            "a",
            "A",
            "cat",
            "home",
            personality="social",
            affinity={"b": 3600},
            joined_at=0,
            social_updated_at=43200,
            needs_updated_at=43200,
        ),
        "b": ResidentMember(
            "b",
            "B",
            "dog",
            "home",
            personality="calm",
            affinity={"a": 3600},
            joined_at=0,
            social_updated_at=43200,
            needs_updated_at=43200,
        ),
    }
    _set_temps(monkeypatch, runtime, dict)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    residents = runtime._resident_members_snapshot(43200, {"home"})
    assert [r["activity"] for r in residents] == ["groom", "groom"]
    assert [r["social_peer_id"] for r in residents] == ["b", "a"]
    assert (residents[0]["x"], residents[0]["y"]) != (
        residents[1]["x"],
        residents[1]["y"],
    )


def test_periodic_shared_time_matches_slot_reference():
    """Cycle counting matches a direct integration including partial slots."""
    from custom_components.homelife.routine import _shared_seconds, resident_room

    first = ResidentMember("resident-abc", "A", "cat", "home")
    second = ResidentMember("resident-xyz", "B", "dog", "kitchen")
    for spaces in ([], ["home"], ["home", "kitchen"], ["home", "kitchen", "hall"]):
        for start, end in ((0, 900), (13, 97), (899, 7201), (165, 100000)):
            cursor = start
            expected = 0
            while cursor < end:
                next_slot = min(end, (cursor // 55 + 1) * 55)
                if resident_room(first, spaces, cursor) == resident_room(
                    second, spaces, cursor
                ):
                    expected += next_slot - cursor
                cursor = next_slot
            assert _shared_seconds(first, second, spaces, start, end) == expected


def test_staggered_join_affinity_is_symmetric():
    """A pair starts accumulating together on the later aligned step."""
    from custom_components.homelife.routine import advance_social

    first = ResidentMember("a", "A", "cat", "home", joined_at=0, social_updated_at=0)
    second = ResidentMember(
        "b", "B", "dog", "home", joined_at=901, social_updated_at=901
    )
    members = {"a": first, "b": second}
    advance_social(members, ["home"], 3600)
    assert first.affinity["b"] == second.affinity["a"] == 1800
    advance_social(members, ["home"], 3601)
    assert first.affinity["b"] == second.affinity["a"] == 1800


def test_milestones_persist_once_after_reload(hass, monkeypatch):
    """Habit and friendship memories remain unique after journal rollover and reload."""
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    a = ResidentMember(
        "a", "A", "cat", "home", habits={"play": 3}, affinity={"b": 3600}
    )
    b = ResidentMember("b", "B", "dog", "home", affinity={"a": 3600})
    runtime.apartment.residents = {"a": a, "b": b}
    monkeypatch.setattr(runtime.store, "async_delay_save", lambda *args: None)
    runtime._collect_memories(99)
    assert [entry["event"] for entry in runtime.memories] == ["friend_memory"]
    a.habits["play"] = 4
    runtime._collect_memories(100)
    assert [entry["event"] for entry in runtime.memories] == [
        "friend_memory",
        "habit_memory",
    ]
    assert runtime.memories[0]["peer_id"] == "b"
    assert runtime.memories[0]["peer_name"] == "B"
    runtime.journal.clear()
    runtime._collect_memories(101)
    assert runtime.journal == []
    saved = runtime._storage_data()
    restored = RoomRuntime(hass)
    restored.apartment = Apartment.restore(saved["apartment"])
    restored.memories = saved["memories"]
    monkeypatch.setattr(restored.store, "async_delay_save", lambda *args: None)
    restored._collect_memories(102)
    assert restored.journal == []
    assert len(restored.memories) == 2


def test_actual_activity_progress_and_offline_fallback():
    """Actual elapsed activities update needs and habits without duplicate gains."""
    import pytest

    def hour(_):
        return 12

    frequent = ResidentMember(
        "a", "A", "cat", "home", needs_updated_at=0, planned_activity="sleep"
    )
    sparse = ResidentMember(
        "b", "B", "cat", "home", needs_updated_at=0, planned_activity="sleep"
    )
    for now in range(100, 901, 100):
        advance_needs(frequent, now, hour)
    advance_needs(sparse, 900, hour)
    assert frequent.energy == pytest.approx(sparse.energy)
    assert frequent.habits == sparse.habits == {"sleep": 1}
    advance_needs(frequent, 900, hour)
    assert frequent.habits == {"sleep": 1}
    frequent.planned_activity = "music"
    before = frequent.fun
    advance_needs(frequent, 1800, hour)
    assert frequent.fun > before
    assert frequent.habits["music"] == 1
    offline = ResidentMember(
        "x",
        "X",
        "cat",
        "home",
        energy=80,
        fun=80,
        hunger=80,
        needs_updated_at=0,
        planned_activity="sleep",
        personality="calm",
    )
    advance_needs(offline, 900, hour, offline=True)
    assert offline.energy == 79
    assert offline.habits == {"rest": 1}


def test_furniture_reservation_and_actual_plan(hass, monkeypatch):
    """Solitary beds are assigned deterministically, with a safe fallback."""
    import pytest

    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.openings = {}
    runtime.apartment.furniture = {"bed": Furniture("bed", "home", "bed", 50, 50)}
    runtime.apartment.residents = {
        key: ResidentMember(
            key, key, "cat", "home", needs_updated_at=43200, personality="calm"
        )
        for key in ("b", "a")
    }
    _set_temps(monkeypatch, runtime, lambda: {"home": 17})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    first = runtime._resident_members_snapshot(43200, {"home"})
    assert [(r["id"], r["activity"], r["furniture_id"]) for r in first] == [
        ("a", "sleep", "bed"),
        ("b", "nap", None),
    ]
    again = runtime._resident_members_snapshot(44100, {"home"})
    assert again[0]["needs"]["energy"] == 84
    assert runtime.apartment.residents["a"].energy == pytest.approx(84.5)
    assert runtime.apartment.residents["b"].energy == pytest.approx(84.5)
    assert runtime.apartment.residents["a"].habits["sleep"] == 1
    runtime.apartment.furniture["bed2"] = Furniture("bed2", "home", "bed", 75, 50)
    alternative = runtime._resident_members_snapshot(44100, {"home"})
    assert {r["furniture_id"] for r in alternative} == {"bed", "bed2"}


def test_environment_changes_apply_previous_plan_until_change(hass, monkeypatch):
    """A new observation closes the old plan before selecting the new one."""
    import pytest

    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.openings = {}
    runtime.apartment.furniture = {"bed": Furniture("bed", "home", "bed", 50, 50)}
    resident = ResidentMember(
        "a", "A", "cat", "home", needs_updated_at=43200, personality="calm"
    )
    runtime.apartment.residents = {"a": resident}
    temp = {"home": 17}
    _set_temps(monkeypatch, runtime, lambda: temp)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    assert runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] == "sleep"
    temp["home"] = 30
    assert (
        runtime._resident_members_snapshot(44100, {"home"})[0]["activity"] == "hot_rest"
    )
    assert resident.energy == pytest.approx(84.5)
    runtime._resident_members_snapshot(45000, {"home"})
    assert resident.energy == pytest.approx(83.5)
    assert resident.habits["sleep"] == 1
    assert resident.habits["hot_rest"] == 1


def test_hot_rest_uses_available_sofa_seats(hass, monkeypatch):
    """Residents cooling down can share a sofa without exceeding its capacity."""
    from custom_components.homelife import feelings
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {"sofa": Furniture("sofa", "home", "sofa", 50, 50)}
    runtime.apartment.residents = {
        key: ResidentMember(key, key, "person_casual", "home", needs_updated_at=43200)
        for key in ("a", "b", "c")
    }
    _set_temps(monkeypatch, runtime, lambda: {"home": 30})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "rainy")
    now = 43200
    runtime._resident_members_snapshot(now, {"home"})
    # An existing household can already be cooling off together.
    for resident in runtime.apartment.residents.values():
        resident.discomfort["hot"]["coping_at"] = now
    snapshots = runtime._resident_members_snapshot(now, {"home"})
    assert [resident["activity"] for resident in snapshots] == ["hot_rest"] * 3
    assert [resident["coping"]["kind"] for resident in snapshots] == ["hot_rest"] * 3
    assert [resident["furniture_id"] for resident in snapshots] == [
        "sofa",
        "sofa",
        None,
    ]
    assert [resident["seat_index"] for resident in snapshots] == [0, 1, None]
    pause_start = now + feelings.HEAT_COPE_SECONDS
    runtime._resident_members_snapshot(pause_start, {"home"})
    next_rest = runtime._resident_members_snapshot(
        pause_start + feelings.HEAT_CALM_SECONDS, {"home"}
    )
    assert [r["id"] for r in next_rest if r["activity"] == "hot_rest"] == ["a"]


def test_people_sleep_on_furniture_and_keep_daytime_routines(hass, monkeypatch):
    """People can visit a bed, use a sofa, or rest awake when no bed is free."""
    from homeassistant.util import dt as dt_util

    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    monkeypatch.setattr(dt_util, "as_local", lambda value: value)
    runtime = RoomRuntime(hass)
    runtime.apartment.furniture = {
        "bed": Furniture("bed", "home", "bed", 50, 50),
        "sofa": Furniture("sofa", "kitchen", "sofa", 50, 50),
    }
    person = ResidentMember("a", "A", "person_casual", "home", needs_updated_at=43200)
    runtime.apartment.residents = {person.id: person}
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    _set_temps(monkeypatch, runtime, dict)

    [awake] = runtime._resident_members_snapshot(43200, set())
    assert awake["activity"] not in ("sleep", "nap")

    person.room_id = "kitchen"
    person.energy = 20
    [asleep] = runtime._resident_members_snapshot(43200, set())
    assert (asleep["activity"], asleep["current_room_id"], asleep["furniture_id"]) == (
        "sleep",
        "home",
        "bed",
    )
    del runtime.apartment.furniture["bed"]
    [napping] = runtime._resident_members_snapshot(43200, set())
    assert (napping["activity"], napping["furniture_id"]) == ("nap", "sofa")

    person.energy = 80
    person.planned_activity = None
    runtime.apartment.openings = {}
    sofa_room_activities = {
        runtime._evaluate_residents(now, set(), update_plan=False)[0]["activity"]
        for now in range(43200, 44300, 55)
    }
    assert {"sit", "sweep"} <= sofa_room_activities

    person.energy = 20
    del runtime.apartment.furniture["sofa"]
    [resting] = runtime._resident_members_snapshot(43200, set())
    assert (resting["activity"], resting["furniture_id"]) == ("tired_rest", None)
    runtime._resident_members_snapshot(44100, set())
    assert person.energy > 20


def test_residents_take_turns_resting_when_heat_starts_together(hass, monkeypatch):
    """Three residents feeling the same heat start resting five minutes apart."""
    from custom_components.homelife import feelings
    from custom_components.homelife.room import RoomRuntime

    now = 43200
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {}
    runtime.apartment.residents = {
        key: ResidentMember(key, key, "person_casual", "home", needs_updated_at=now)
        for key in ("a", "b", "c")
    }
    _set_temps(monkeypatch, runtime, lambda: {"home": 30})

    for index, expected in enumerate(("a", "b", "c")):
        snapshots = runtime._resident_members_snapshot(
            now + index * feelings.HEAT_COPE_SECONDS, {"home"}
        )
        assert {resident["comfort"] for resident in snapshots} == {"hot"}
        assert [r["id"] for r in snapshots if r["activity"] == "hot_rest"] == [expected]


def test_sustained_heat_leaves_time_for_normal_routines(hass, monkeypatch):
    """Hot residents return to their routine and can try cooling off again later."""
    from custom_components.homelife import feelings
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    start = 43200
    resume_routine = start + feelings.HEAT_COPE_SECONDS
    resume_coping = resume_routine + feelings.HEAT_CALM_SECONDS
    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {"sofa": Furniture("sofa", "home", "sofa", 50, 50)}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "person_casual", "home", needs_updated_at=start)
    }
    _set_temps(monkeypatch, runtime, lambda: {"home": 30})
    lit = {"home"}

    assert runtime._resident_members_snapshot(start, lit)[0]["activity"] == "hot_rest"
    assert (
        runtime._resident_members_snapshot(resume_routine - 1, lit)[0]["activity"]
        == "hot_rest"
    )
    routine = runtime._resident_members_snapshot(resume_routine, lit)[0]
    assert (routine["activity"], routine["comfort"], routine["coping"]) == (
        "sit",
        "hot",
        None,
    )
    runtime._restore_world(runtime._storage_data(), resume_routine)
    entry = runtime.apartment.residents["a"].discomfort["hot"]
    assert entry["active"] and entry["coping"] == "hot_rest"
    assert entry["calm_until"] == resume_coping
    assert (
        runtime._resident_members_snapshot(resume_coping - 1, lit)[0]["coping"] is None
    )
    assert (
        runtime._resident_members_snapshot(resume_coping, lit)[0]["activity"]
        == "hot_rest"
    )


def test_urgent_needs_recover_without_furniture_despite_tv(hass, monkeypatch):
    """Residents nap and snack independently even under a persistent TV reaction."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.openings = {}
    runtime.apartment.furniture = {"tv": Furniture("tv", "home", "tv", 50, 50)}
    runtime.apartment.bindings = {"furniture:tv": "media_player.tv"}
    hass.states.async_set("media_player.tv", "playing")
    runtime.apartment.residents = {
        key: ResidentMember(
            key,
            key,
            "cat",
            "home",
            needs_updated_at=43200,
            energy=20,
            hunger=10,
            fun=80,
        )
        for key in ("a", "b")
    }
    _set_temps(monkeypatch, runtime, dict)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    start = runtime._resident_members_snapshot(43200, {"home"})
    assert all(r["activity"] == "nap" and r["furniture_id"] is None for r in start)
    runtime._resident_members_snapshot(46800, {"home"})
    snack = runtime._resident_members_snapshot(50400, {"home"})
    assert all(r["activity"] == "snack" and r["furniture_id"] is None for r in snack)
    end = runtime._resident_members_snapshot(54000, {"home"})
    assert all(r["needs"]["energy"] > 20 and r["needs"]["hunger"] > 10 for r in end)
    assert all(runtime.apartment.residents[r["id"]].habits["cook"] >= 1 for r in end)


def test_urgent_fun_can_interrupt_passive_comfort(hass, monkeypatch):
    """An uncomfortable room does not suppress play forever."""
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "cat", "home", needs_updated_at=43200, fun=10)
    }
    _set_temps(monkeypatch, runtime, lambda: {"home": 30})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    assert runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] == "play"
    runtime._resident_members_snapshot(44100, {"home"})
    assert runtime.apartment.residents["a"].fun > 10


def test_friends_share_breaks_and_use_free_furniture(hass):
    """A busy favourite does not leave the second reader standing around."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {
        kind: Furniture(kind, "home", kind, 50, 50) for kind in ("desk", "rug")
    }
    runtime.apartment.residents = {
        key: ResidentMember(
            key, key, "person_casual", "home", personality="calm", affinity={peer: 4000}
        )
        for key, peer in (("a", "b"), ("b", "a"))
    }
    for slot in (786, 787, 788):
        members = runtime._evaluate_residents(slot * 55, {"home"}, update_plan=False)
        assert [(item["activity"], item["furniture_id"]) for item in members] == [
            ("read", "desk"),
            ("play", "rug"),
        ]
        expected = [None, None] if slot == 787 else ["b", "a"]
        assert [item["social_peer_id"] for item in members] == expected


def test_urgent_play_uses_table(hass):
    """A resident needing fun goes to a play surface."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.furniture = {"t": Furniture("t", "home", "table", 30, 40)}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "person_casual", "home", fun=10)
    }
    [member] = runtime._resident_members_snapshot(43200, {"home"})
    assert (member["activity"], member["furniture_id"]) == ("play", "t")
    assert (member["x"], member["y"]) == (30, 64)


def test_empty_room_and_single_object_breaks(hass):
    """A lone plant does not need constant watering, and pets do not do chores."""
    from homeassistant.util import dt as dt_util

    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.furniture = {"pot": Furniture("pot", "home", "plant", 50, 50)}
    runtime.apartment.openings = {}
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "person_casual", "home"),
        "b": ResidentMember("b", "B", "cat", "home"),
    }
    assert runtime._visit_rooms() == ["home"]
    activities = set()
    pet_activities = set()
    noon = dt_util.now().replace(hour=12, minute=0, second=0)
    start = int(noon.timestamp() // 55)
    for member in runtime.apartment.residents.values():
        member.energy = 70
    for slot in range(start, start + 24):
        person, pet = runtime._evaluate_residents(
            slot * 55, {"home"}, update_plan=False
        )
        activities.add(person["activity"])
        pet_activities.add(pet["activity"])
        if person["activity"] == "water_plant":
            assert person["furniture_id"] == "pot"
    assert activities == {"water_plant", "sweep"}
    assert pet_activities == {"play", "groom", "nap"}

    # A well-rested pet stays available for play even in an empty room.
    for energy in (80, 100):
        runtime.apartment.residents["b"].energy = energy
        for slot in range(start, start + 24):
            _, pet = runtime._evaluate_residents(slot * 55, {"home"}, update_plan=False)
            assert pet["activity"] in {"play", "groom"}


def test_tv_seat_keeps_screen_and_excludes_sleeping_peer(hass):
    """Use a spare sofa for TV while a friend sleeps in the same room."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.furniture = {
        kind: Furniture(kind, "home", kind, 50, 50) for kind in ("bed", "sofa", "tv")
    }
    runtime.apartment.bindings = {"furniture:tv": "media_player.tv"}
    hass.states.async_set("media_player.tv", "playing")
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "person_casual", "home", affinity={"b": 4000}),
        "b": ResidentMember("b", "B", "cat", "home", energy=10, affinity={"a": 4000}),
    }
    viewer, sleeper = runtime._evaluate_residents(
        _due("tv", "tv"), {"home"}, update_plan=False
    )
    assert (viewer["activity"], viewer["furniture_id"], viewer["tv_id"]) == (
        "tv",
        "sofa",
        "tv",
    )
    assert sleeper["activity"] == "sleep"
    assert viewer["social_peer_id"] is sleeper["social_peer_id"] is None


def test_meal_uses_free_kitchen_stations_in_order(hass):
    """A hungry resident can prepare food and eat at the table."""
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.furniture = {
        kind: Furniture(kind, "home", kind, 50, 50)
        for kind in ("fridge", "kitchen_counter", "dining_table")
    }
    runtime.apartment.residents = {
        "a": ResidentMember("a", "A", "person_casual", "home", hunger=10)
    }
    meals = []
    for slot in range(787, 790):
        [member] = runtime._evaluate_residents(slot * 55, {"home"}, update_plan=True)
        meals.append((member["activity"], member["furniture_id"]))
    assert meals == [
        ("cook", "fridge"),
        ("cook", "kitchen_counter"),
        ("snack", "dining_table"),
    ]


def test_climate_and_fan_airflow_are_intermittent(hass):
    from custom_components.homelife.apartment import Furniture
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    item = Furniture("ac", "home", "chair", 50, 50)
    runtime.apartment.bindings = {"furniture:ac": "climate.ac"}
    hass.states.async_set("climate.ac", "cool")
    reactions = [
        runtime._resident_device_reaction([item], [], t * 110) for t in range(8)
    ]
    assert 0 < sum(r is not None for r in reactions) < 8
    runtime.apartment.bindings = {"furniture:ac": "fan.fan"}
    hass.states.async_set("fan.fan", "on")
    assert (
        sum(
            runtime._resident_device_reaction([item], [], t * 110) is not None
            for t in range(8)
        )
        == 2
    )
