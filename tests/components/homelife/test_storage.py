"""Exercise storage migrations, persistence and corrupt-save recovery."""

from datetime import timedelta
from unittest.mock import patch

import pytest
from homeassistant.const import STATE_OFF
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import Apartment
from custom_components.homelife.const import DOMAIN

from .helpers import LIGHT, _advance, _room, _set_state


@pytest.mark.parametrize("spot", [None, "window"])
async def test_v2_chair_migrates_to_furniture(hass, hass_storage, hass_ws_client, spot):
    """A missing or previously moved chair retains its placement across the upgrade."""
    apartment = Apartment.starter().dump()
    del apartment["furniture"]
    now = dt_util.utcnow().timestamp()
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": 2,
        "minor_version": 1,
        "data": {
            "saved_at": now,
            "apartment": apartment,
            "light_id": None,
            "tutorial": "connect",
            "chair_spot": spot,
            "resident": {"activity": "rest", "updated_at": now},
            "trace": None,
        },
    }
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert room["chair"]["spot"] == spot
    assert room["apartment"]["furniture"] == (
        [{"id": "chair", "room_id": "home", "kind": "chair", "x": 52, "y": 34}]
        if spot
        else []
    )



async def test_legacy_bedroom_storage_migrates(hass, hass_storage, hass_ws_client):
    """The V1 chair, trace and light survive insertion into the floor plan."""
    now = dt_util.utcnow().timestamp()
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": 1,
        "minor_version": 1,
        "data": {
            "saved_at": now - 2,
            "light_id": LIGHT,
            "tutorial": "done",
            "chair_spot": "corner",
            "resident": {
                "activity": "sleep",
                "fatigue": 62,
                "updated_at": now - 10,
                "due_at": now + 80,
            },
            "trace": {
                "location": "desk",
                "activity": "sleep",
                "reason": "tired",
                "at": now - 10,
            },
        },
    }
    await _set_state(hass, STATE_OFF)
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    room = await _room(await hass_ws_client())
    assert room["lamp"]["entity_id"] == LIGHT
    assert room["chair"]["spot"] == "corner"
    assert {
        "id": "chair",
        "room_id": "home",
        "kind": "chair",
        "x": 64,
        "y": 76,
    } in room["apartment"]["furniture"]
    assert room["book"]["trace"]["reason"] == "tired"
    assert [space["kind"] for space in room["apartment"]["spaces"]] == [
        "bedroom",
        "hallway",
        "kitchen",
    ]



def _seed_room(hass_storage, **overrides):
    """Store a current-version save whose apartment carries one extra sofa."""
    apartment = Apartment.starter().dump()
    apartment["furniture"].append(
        {"id": "sofa1", "room_id": "home", "kind": "sofa", "x": 20, "y": 60}
    )
    now = dt_util.utcnow().timestamp()
    data = {
        "saved_at": now,
        "apartment": apartment,
        "light_id": None,
        "tutorial": "connect",
        "chair_spot": "rug",
        "resident": {"activity": "rest", "updated_at": now},
        "trace": None,
        **overrides,
    }
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": 3,
        "minor_version": 1,
        "data": data,
    }
    return data



def _backups(hass_storage):
    return {
        key: value
        for key, value in hass_storage.items()
        if key.startswith("homelife.room.corrupt_")
    }



async def _setup_seeded(hass, hass_ws_client):
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    return await _room(await hass_ws_client())



async def test_missing_room_keys_keep_the_apartment(
    hass, hass_storage, hass_ws_client, caplog
):
    """A save that lost its room part still restores the world."""
    data = _seed_room(hass_storage, light_id=LIGHT)
    del data["resident"], data["trace"]
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert room["lamp"]["entity_id"] is None
    assert "Reset the Mori room" in caplog.text
    backups = _backups(hass_storage)
    assert len(backups) == 1
    assert next(iter(backups)) in caplog.text
    assert next(iter(backups.values()))["data"]["light_id"] == LIGHT



async def test_bad_tutorial_value_resets_only_the_room(
    hass, hass_storage, hass_ws_client
):
    """An unknown tutorial step is a room fault, not an apartment fault."""
    _seed_room(hass_storage, tutorial="nonsense", light_id=LIGHT)
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert room["lamp"]["entity_id"] is None
    assert len(_backups(hass_storage)) == 1



@pytest.mark.parametrize("garbage", [None, "oops", 7, {"spaces": 3}, {}])
async def test_garbage_apartment_falls_back_to_the_starter(
    hass, hass_storage, hass_ws_client, garbage, caplog
):
    """An unreadable apartment is replaced by the starter and preserved."""
    _seed_room(hass_storage, apartment=garbage)
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" not in [item["id"] for item in room["apartment"]["furniture"]]
    assert "apartment and Mori room" in caplog.text
    (backup,) = _backups(hass_storage).values()
    assert backup["data"]["apartment"] == garbage



async def test_non_dict_save_is_preserved_and_reset(hass, hass_storage, hass_ws_client):
    """Even a save that is not a dictionary cannot block setup."""
    _seed_room(hass_storage)
    hass_storage["homelife.room"]["data"] = ["not", "a", "dict"]
    room = await _setup_seeded(hass, hass_ws_client)
    assert room["apartment"]["spaces"]
    assert len(_backups(hass_storage)) == 1



async def test_wrong_optional_types_do_not_crash_the_load(
    hass, hass_storage, hass_ws_client
):
    """Optional fields of the wrong type fall back to empty values."""
    _seed_room(
        hass_storage,
        journal="nope",
        memories=5,
        unlocks=3,
        mori_player=[1],
        lamp_position="x",
        lamp_room_id=["a"],
        weather_entity_id=4,
        season_marker=[],
    )
    room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert not _backups(hass_storage)



async def test_malformed_furniture_item_is_skipped(
    hass, hass_storage, hass_ws_client, caplog
):
    """One broken furniture entry costs only that entry."""
    data = _seed_room(hass_storage)
    data["apartment"]["furniture"].append({"id": "broken", "kind": "sofa"})
    data["apartment"]["furniture"].append("junk")
    room = await _setup_seeded(hass, hass_ws_client)
    ids = [item["id"] for item in room["apartment"]["furniture"]]
    assert "sofa1" in ids
    assert "broken" not in ids
    assert "Skipping malformed saved furniture" in caplog.text
    assert not _backups(hass_storage)



async def test_valid_save_restores_without_a_backup(hass, hass_storage, hass_ws_client):
    """A healthy save is neither reset nor copied."""
    _seed_room(hass_storage, light_id=LIGHT, tutorial="done", chair_spot="window")
    await _set_state(hass, STATE_OFF)
    room = await _setup_seeded(hass, hass_ws_client)
    assert room["lamp"]["entity_id"] == LIGHT
    assert room["chair"]["spot"] == "window"
    assert "sofa1" in [item["id"] for item in room["apartment"]["furniture"]]
    assert not _backups(hass_storage)



async def test_failing_migration_falls_back_and_copies_the_file(
    hass, hass_storage, hass_ws_client, caplog
):
    """A save that cannot be migrated cannot block setup, and the file is kept."""
    _seed_room(hass_storage)
    with (
        patch(
            "custom_components.homelife.room.ApartmentStore._async_migrate_func",
            side_effect=ValueError("bad legacy save"),
        ),
        patch("custom_components.homelife.room_storage.shutil.copyfile") as copy,
    ):
        hass_storage["homelife.room"]["version"] = 2
        room = await _setup_seeded(hass, hass_ws_client)
    assert "sofa1" not in [item["id"] for item in room["apartment"]["furniture"]]
    assert room["apartment"]["spaces"]
    source, target = copy.call_args.args
    assert source.endswith("homelife.room")
    assert target.rsplit("homelife.room.", 1)[1].startswith("corrupt_")
    assert target.rsplit("/", 1)[-1].rsplit("\\", 1)[-1] in caplog.text



async def test_failing_migration_tolerates_a_missing_file(
    hass, hass_storage, hass_ws_client, caplog
):
    """A failed raw-file copy only warns."""
    _seed_room(hass_storage)
    hass_storage["homelife.room"]["version"] = 2
    with (
        patch(
            "custom_components.homelife.room.ApartmentStore._async_migrate_func",
            side_effect=TypeError("bad legacy save"),
        ),
        patch(
            "custom_components.homelife.room_storage.shutil.copyfile",
            side_effect=FileNotFoundError("gone"),
        ),
    ):
        room = await _setup_seeded(hass, hass_ws_client)
    assert room["apartment"]["spaces"]
    assert "could not back up the old file" in caplog.text



async def test_storage_data_does_not_advance_simulation(hass, entry, freezer):
    """Serializing is read-only; only explicit simulation steps advance state."""
    runtime = entry.runtime_data
    runtime.async_add_resident("Ann", "person_casual", "home")
    runtime.async_add_resident("Bo", "cat", "home")
    await _advance(hass, freezer, 10)
    freezer.tick(timedelta(hours=2))

    def state():
        return (
            runtime.apartment.dump(),
            list(runtime.journal),
            list(runtime.memories),
            set(runtime.unlocks),
        )

    before = state()
    first = runtime._storage_data()
    freezer.tick(timedelta(hours=1))
    runtime._storage_data()
    assert state() == before
    assert first["apartment"] == before[0]
    # An explicit step does advance the world.
    runtime._advance_world(dt_util.utcnow().timestamp())
    assert runtime.apartment.dump() != before[0]

