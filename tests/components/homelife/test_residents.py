"""Exercise residents, interactions, collectibles, seasons and idle runs."""

from unittest.mock import patch

import pytest
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.util import dt as dt_util

from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.simulation import DURATION, Activity, Tutorial

from .helpers import LIGHT, _advance, _command, _room, _set_state


async def test_mori_visits_the_room_beyond_the_shared_door(
    hass, entry, hass_ws_client, freezer
):
    """The plan receives outbound, visiting and return phases during a rest."""
    client = await hass_ws_client()
    created = await _command(client, "add_fixture", room_id="home", x=50, y=50)
    assert (
        await _command(
            client,
            "set_fixture",
            light_id=created["result"]["light_id"],
            entity_id=None,
            on=True,
        )
    )["success"]
    watcher = await hass_ws_client()
    assert (await _room(watcher))["resident"]["visit"] is None
    for seconds, phase in ((7, "out"), (3, "visit"), (12, "back")):
        await _advance(hass, freezer, seconds)
        resident = (await watcher.receive_json())["event"]["resident"]
        assert resident["activity"] == Activity.REST
        assert resident["visit"]["phase"] == phase
        assert resident["visit"]["room_id"] == "hall"
        assert resident["visit"]["door"] == [3, 2.62]

    await _advance(hass, freezer, 3)
    assert (await watcher.receive_json())["event"]["resident"]["visit"] is None
    await _advance(hass, freezer, DURATION[Activity.REST] - 25)
    assert (await watcher.receive_json())["event"]["resident"][
        "activity"
    ] == Activity.DESK


async def test_multi_residents_environment_and_journal(
    hass, entry, hass_ws_client, freezer
):
    """Additional residents, sensor comfort, autonomous activities and journal persist."""
    client = await hass_ws_client()
    # Add person and cat
    alice = await _command(
        client,
        "add_resident",
        name="Alice",
        kind="person_casual",
        room_id="kitchen",
        color="#d57a62",
    )
    assert alice["success"]
    alice_id = alice["result"]["resident_id"]
    coco = await _command(
        client,
        "add_resident",
        name="Coco",
        kind="cat",
        room_id="home",
        color="#e5a365",
    )
    assert coco["success"]
    coco_id = coco["result"]["resident_id"]

    # Validate name and max resident limit (8)
    assert (
        await _command(
            client,
            "add_resident",
            name="   ",
            kind="dog",
            room_id="home",
        )
    )["error"]["message"] == "invalid_resident_name"
    extra_ids = []
    for i in range(6):
        res = await _command(
            client,
            "add_resident",
            name=f"Guest {i}",
            kind="robot",
            room_id="hall",
        )
        assert res["success"]
        extra_ids.append(res["result"]["resident_id"])
    overflow = await _command(
        client, "add_resident", name="TooMany", kind="dog", room_id="home"
    )
    assert overflow["error"]["message"] == "too_many_residents"
    for eid in extra_ids:
        assert (await _command(client, "remove_resident", resident_id=eid))["success"]

    # Update Alice and bind a °F temperature sensor in kitchen (60°F -> 15.6°C = cold!)
    assert (
        await _command(
            client,
            "update_resident",
            resident_id=alice_id,
            name="Alice Kim",
            kind="person_cozy",
            room_id="kitchen",
        )
    )["success"]
    hass.states.async_set(
        "sensor.kitchen_temp_f",
        "60.0",
        {"unit_of_measurement": "°F", "device_class": "temperature"},
    )
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_fridge",
            entity_id="sensor.kitchen_temp_f",
        )
    )["success"]

    # Deleting kitchen relocates Alice's favorite room to home cleanly
    assert (await _command(client, "remove_space", room_id="kitchen"))["success"]

    # Trigger a lights-out journal entry for Mori too
    entry.runtime_data.async_bind(LIGHT)
    entry.runtime_data.room.tutorial = Tutorial.DONE
    await _set_state(hass, STATE_ON)
    await _advance(hass, freezer, DURATION[Activity.REST] + 1)
    await _set_state(hass, STATE_OFF)

    # Rebind a chilly sensor in home and inspect snapshot
    hass.states.async_set(
        "sensor.home_temp",
        "17.0",
        {"unit_of_measurement": "°C", "device_class": "temperature"},
    )
    assert (
        await _command(
            client,
            "bind_object",
            target_type="furniture",
            target_id="starter_bed",
            entity_id="sensor.home_temp",
        )
    )["success"]

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    snap = await _room(await hass_ws_client())
    assert snap["environment"]["room_temperatures"] == {"home": 17.0}
    residents = {r["id"]: r for r in snap["apartment"]["residents"]}
    assert set(residents) == {alice_id, coco_id}
    assert residents[alice_id]["name"] == "Alice Kim"
    assert residents[alice_id]["kind"] == "person_cozy"
    assert residents[alice_id]["room_id"] == "home"
    if residents[coco_id]["current_room_id"] != "home":
        await _advance(hass, freezer, 55)
        snap = await _room(await hass_ws_client())
        residents = {r["id"]: r for r in snap["apartment"]["residents"]}
    assert residents[coco_id]["current_room_id"] == "home"
    assert residents[coco_id]["comfort"] == "cold"

    events = [item["event"] for item in snap["journal"]]
    assert "resident_joined" in events
    assert "resident_left" in events
    assert "rested" in events or "tired" in events


async def test_resident_interactions_persist_cooldown_and_do_not_control_devices(
    hass, entry, hass_ws_client, freezer
):
    """Mori and a pet respond locally; reading and HA services are untouched."""
    from dataclasses import asdict
    from unittest.mock import AsyncMock, patch

    client = await hass_ws_client()
    added = await _command(
        client, "add_resident", name="Coco", kind="cat", room_id="home"
    )
    cat_id = added["result"]["resident_id"]
    runtime = entry.runtime_data
    runtime.light = STATE_ON
    cat = runtime.apartment.residents[cat_id]
    cat.fun = 45
    now = dt_util.utcnow().timestamp()
    runtime.room.resident.activity = Activity.DESK
    runtime.room.resident.updated_at = now
    runtime.room.resident.due_at = now + 300
    before = asdict(runtime.room.resident)
    with patch.object(
        type(hass.services), "async_call", new_callable=AsyncMock
    ) as call_service:
        greeting = await _command(
            client, "interact_resident", resident_id="mori", interaction="greet"
        )
        assert greeting["success"]
        assert greeting["result"]["reaction"] == "reading"
        assert asdict(runtime.room.resident) == before
        response = await _command(
            client, "interact_resident", resident_id=cat_id, interaction="pet"
        )
        assert response["success"] and response["result"]["reaction"] == "pet_cat"
        assert cat.fun == 50
        cooldown = await _command(
            client, "interact_resident", resident_id=cat_id, interaction="play"
        )
        assert cooldown["error"]["message"] == "interaction_cooldown"
        assert cat.fun == 50
        assert call_service.await_count == 0
    await runtime.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    snapshot = await _room(await hass_ws_client())
    assert snapshot["resident"]["player"]["bond"] == 1
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert pet["player"]["bond"] == 1 and not pet["player"]["can_interact"]
    assert pet["player"]["reaction"] == "pet_cat"
    await _advance(hass, freezer, 16)
    snapshot = await _room(await hass_ws_client())
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert not pet["player"]["can_interact"] and pet["player"]["reaction"] is None
    await _advance(hass, freezer, 45)
    snapshot = await _room(await hass_ws_client())
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert pet["player"]["can_interact"] and pet["player"]["reaction"] is None


async def test_sleeping_interaction_and_invalid_pet_action(hass, entry, hass_ws_client):
    """Sleeping Mori receives a quiet response without changing their activity."""
    client = await hass_ws_client()
    now = dt_util.utcnow().timestamp()
    runtime = entry.runtime_data
    runtime.room.resident.activity = Activity.SLEEP
    runtime.room.resident.updated_at = now
    runtime.room.resident.due_at = now + 300
    invalid = await _command(
        client, "interact_resident", resident_id="mori", interaction="pet"
    )
    assert invalid["error"]["message"] == "invalid_interaction"
    quiet = await _command(
        client, "interact_resident", resident_id="mori", interaction="greet"
    )
    assert quiet["result"]["reaction"] == "sleepy"
    assert runtime.room.resident.activity == Activity.SLEEP


async def test_sleeping_pet_interaction_does_not_boost_fun(hass, entry, hass_ws_client):
    """A sleepy pet is not woken or rewarded as if active play occurred."""
    client = await hass_ws_client()
    added = await _command(
        client, "add_resident", name="Pip", kind="dog", room_id="home"
    )
    member = entry.runtime_data.apartment.residents[added["result"]["resident_id"]]
    member.energy = 0
    member.fun = 20
    result = await _command(
        client, "interact_resident", resident_id=member.id, interaction="pet"
    )
    assert result["result"]["reaction"] == "sleepy"
    assert member.fun == pytest.approx(20)
    assert member.player_bond == 1


async def test_play_raises_awake_resident_fun(
    hass, entry, hass_ws_client, monkeypatch, freezer
):
    """Playing adds fun and bond for an awake resident."""
    from custom_components.homelife import room_snapshot as room_module

    client = await hass_ws_client()
    added = await _command(
        client, "add_resident", name="Ari", kind="person_casual", room_id="home"
    )
    resident = entry.runtime_data.apartment.residents[added["result"]["resident_id"]]
    resident.fun = 40
    entry.runtime_data.light = STATE_ON
    monkeypatch.setattr(room_module, "resident_room", lambda *args: "home")
    result = await _command(
        client, "interact_resident", resident_id=resident.id, interaction="play"
    )
    assert result["success"] and result["result"]["reaction"] == "play"
    assert resident.fun == pytest.approx(48)
    assert resident.player_bond == 1


async def test_collectibles_are_gated_and_survive_resident_deletion_and_restart(
    hass, entry, hass_ws_client
):
    """Gameplay unlocks persist independently of their original residents."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    blocked = await _command(
        client, "set_room_finishes", room_id="home", wallpaper="blush", floor="default"
    )
    assert blocked["error"]["message"] == "finish_locked"
    a = (
        await _command(
            client, "add_resident", name="A", kind="person_casual", room_id="home"
        )
    )["result"]["resident_id"]
    b = (
        await _command(
            client, "add_resident", name="B", kind="person_casual", room_id="home"
        )
    )["result"]["resident_id"]
    assert (
        await _command(client, "interact_resident", resident_id=a, interaction="greet")
    )["success"]
    first = runtime.apartment.residents[a]
    first.habits["play"] = 4
    first.affinity[b] = 3600
    runtime._collect_memories(dt_util.utcnow().timestamp())
    assert runtime.unlocks == {"blush", "lavender", "gold"}
    assert (
        await _command(
            client,
            "set_room_finishes",
            room_id="home",
            wallpaper="gold",
            floor="default",
        )
    )["success"]
    assert (await _command(client, "remove_resident", resident_id=a))["success"]
    assert (await _command(client, "remove_resident", resident_id=b))["success"]
    await runtime.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    result = await _room(await hass_ws_client())
    assert result["unlocks"] == ["blush", "gold", "lavender"]
    assert (
        next(room for room in result["apartment"]["spaces"] if room["id"] == "home")[
            "wallpaper"
        ]
        == "gold"
    )


async def test_collectibles_migrate_previous_memories_and_bonds(
    hass, entry, monkeypatch
):
    """Older saves retain credit for accomplishments made before collections."""
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    saved.pop("unlocks")
    saved["mori_player"]["bond"] = 1
    saved["memories"] = [{"event": "habit_memory"}, {"event": "friend_memory"}]

    async def load():
        return saved

    monkeypatch.setattr(runtime.store, "async_load", load)
    await runtime.async_load()
    assert runtime.unlocks == {"blush", "lavender", "gold"}


async def test_season_uses_local_date_hemisphere_and_persists_once(
    hass, entry, monkeypatch
):
    """Season changes use HA local date, and journal entries survive reload once."""
    from datetime import UTC, datetime
    from zoneinfo import ZoneInfo

    runtime = entry.runtime_data
    monkeypatch.setattr(
        dt_util, "as_local", lambda value: value.astimezone(ZoneInfo("Asia/Seoul"))
    )
    timestamp = datetime(2026, 2, 28, 16, 0, tzinfo=UTC).timestamp()
    monkeypatch.setattr(hass.config, "latitude", 37.5)
    assert runtime._season(timestamp)[0] == "spring"
    monkeypatch.setattr(hass.config, "latitude", -33.8)
    assert runtime._season(timestamp)[0] == "autumn"
    runtime.season_marker = None
    runtime._record_season(timestamp)
    runtime._record_season(timestamp + 10)
    assert sum(event["event"] == "season_autumn" for event in runtime.journal) == 1
    data = runtime._storage_data()
    assert data["season_marker"] == "2026:autumn"

    async def load():
        return data

    monkeypatch.setattr(runtime.store, "async_load", load)
    await runtime.async_load()
    runtime._record_season(timestamp + 20)
    assert sum(event["event"] == "season_autumn" for event in runtime.journal) == 1
    december = datetime(2026, 12, 20, tzinfo=UTC).timestamp()
    january = datetime(2027, 1, 20, tzinfo=UTC).timestamp()
    assert runtime._season(december)[1] == runtime._season(january)[1]


async def test_idle_room_updates_resident_plan_and_season_without_subscribers(
    hass, entry, freezer
):
    """Idle ticks still replan residents and record seasons without snapshots."""
    runtime = entry.runtime_data
    resident_id = runtime.async_add_resident("Sora", "person_casual", "home")
    member = runtime.apartment.residents[resident_id]
    member.energy = 10
    member.planned_activity = "play"
    runtime.season_marker = "1999:winter"
    with patch.object(RoomRuntime, "snapshot", autospec=True) as snapshot:
        await _advance(hass, freezer, 60)
        assert snapshot.call_count == 0
    assert member.planned_activity in ("sleep", "nap")
    assert runtime.season_marker != "1999:winter"
    assert any(event["event"].startswith("season_") for event in runtime.journal)


async def test_expanded_resident_kinds_and_pet_interactions(
    hass, entry, hass_ws_client
):
    """Expanded person, shiba/husky dog, and fox kinds are accepted and pettable."""
    client = await hass_ws_client()
    shiba = await _command(
        client, "add_resident", name="Mochi", kind="dog_shiba", room_id="home"
    )
    fox = await _command(
        client, "add_resident", name="Kitsune", kind="fox", room_id="kitchen"
    )
    glasses = await _command(
        client, "add_resident", name="Joon", kind="person_glasses", room_id="home"
    )
    assert shiba["success"] and fox["success"] and glasses["success"]

    runtime = entry.runtime_data
    runtime.light = STATE_ON
    for rid in (shiba["result"]["resident_id"], fox["result"]["resident_id"]):
        member = runtime.apartment.residents[rid]
        member.energy = 100
        member.planned_activity = "play"

    pet_shiba = await _command(
        client,
        "interact_resident",
        resident_id=shiba["result"]["resident_id"],
        interaction="pet",
    )
    assert pet_shiba["success"]
    assert pet_shiba["result"]["reaction"] == "pet_dog"

    pet_fox = await _command(
        client,
        "interact_resident",
        resident_id=fox["result"]["resident_id"],
        interaction="pet",
    )
    assert pet_fox["success"]
    assert pet_fox["result"]["reaction"] == "pet_fox"

    pet_person = await _command(
        client,
        "interact_resident",
        resident_id=glasses["result"]["resident_id"],
        interaction="pet",
    )
    assert not pet_person["success"]
    assert pet_person["error"]["message"] == "invalid_interaction"
