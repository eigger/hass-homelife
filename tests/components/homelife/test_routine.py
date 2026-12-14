"""Tests for added resident daily routines."""

from custom_components.homelife.apartment import Apartment, ResidentMember
from custom_components.homelife.routine import STEP, advance_needs, choose_activity


def test_routine_needs_and_offline_progress():
    """Offline progress matches regular updates and survives storage."""
    online = ResidentMember("a", "A", "cat", "home", needs_updated_at=0)
    offline = ResidentMember("b", "B", "cat", "home", needs_updated_at=0)
    hour = lambda timestamp: int(timestamp // 3600) % 24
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
    hour = lambda timestamp: int(timestamp // 3600) % 24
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


def test_environment_and_shared_target_positions(hass, monkeypatch):
    """Weather, comfort, darkness and TV remain meaningful around routines."""
    from custom_components.homelife.apartment import Furniture, Opening
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    runtime.apartment.spaces = {"home": runtime.apartment.spaces["home"]}
    runtime.apartment.residents = {
        key: ResidentMember(key, key, "cat", "home", needs_updated_at=43200)
        for key in ("a", "b")
    }
    runtime.apartment.furniture = {"bed": Furniture("bed", "home", "bed", 50, 50)}
    runtime.apartment.openings = {"win": Opening("win", "home", "north", 1, "window")}
    monkeypatch.setattr(runtime, "_room_temperatures", lambda: {"home": 17})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    snapshots = runtime._resident_members_snapshot(43200, {"home"})
    assert all(r["activity"] == "sleep" and r["comfort"] == "cold" for r in snapshots)
    assert (snapshots[0]["x"], snapshots[0]["y"]) != (
        snapshots[1]["x"],
        snapshots[1]["y"],
    )
    runtime.apartment.furniture["ac"] = Furniture(
        "ac", "home", "air_conditioner", 40, 40
    )
    monkeypatch.setattr(runtime, "_room_temperatures", lambda: {"home": 30})
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] == "hot_rest"
    )
    monkeypatch.setattr(runtime, "_room_temperatures", dict)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "rainy")
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] == "window"
    )
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    assert runtime._resident_members_snapshot(43200, set())[0]["activity"] == "sleep"
    runtime.apartment.furniture = {"tv": Furniture("tv", "home", "tv", 50, 50)}
    runtime.apartment.bindings = {"furniture:tv": "media_player.tv"}
    hass.states.async_set("media_player.tv", "playing")
    tv = runtime._resident_members_snapshot(43200, {"home"})[0]
    assert (tv["activity"], tv["furniture_id"], tv["y"]) == ("tv", "tv", 68)
    runtime.apartment.furniture = {"seat": Furniture("seat", "home", "chair", 50, 50)}
    assert runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] == "sit"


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
    monkeypatch.setattr(runtime, "_room_temperatures", dict)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )

    for entity, active, expected in (
        ("media_player.music", "playing", "music"),
        ("vacuum.robot", "cleaning", "vacuum"),
        ("fan.fan", "on", "airflow"),
        ("climate.ac", "cool", "airflow"),
    ):
        runtime.apartment.bindings = {"furniture:object": entity}
        hass.states.async_set(entity, active)
        assert (
            runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
            == expected
        )
        hass.states.async_set(entity, "unavailable")
        assert (
            runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
            != expected
        )

    runtime.apartment.bindings = {"furniture:object": "climate.ac"}
    hass.states.async_set("climate.ac", "cool", {"hvac_action": "idle"})
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"] != "airflow"
    )
    runtime.apartment.bindings = {"opening:window": "binary_sensor.window"}
    hass.states.async_set("binary_sensor.window", "on", {"device_class": "window"})
    resident = runtime._resident_members_snapshot(43200, {"home"})[0]
    assert (resident["activity"], resident["x"]) == ("fresh_air", 80)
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
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
        == "fresh_air"
    )
    hass.states.async_set("cover.window", "closed")
    assert (
        runtime._resident_members_snapshot(43200, {"home"})[0]["activity"]
        != "fresh_air"
    )
    assert calls == []
