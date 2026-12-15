"""Exercise the world store: fresh installs, round trips and starting over."""

from datetime import timedelta
from unittest.mock import patch

import pytest
from homeassistant.const import STATE_OFF
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import Apartment
from custom_components.homelife.const import DOMAIN
from custom_components.homelife.room_onboarding import OnboardingStep

from .helpers import LIGHT, _advance, _command, _room, _set_state


def _seed_world(hass_storage, **overrides):
    """Store a current world whose apartment carries one extra sofa."""
    apartment = Apartment.starter().dump()
    apartment["furniture"].append(
        {"id": "sofa1", "room_id": "home", "kind": "sofa", "x": 20, "y": 60}
    )
    data = {
        "saved_at": dt_util.utcnow().timestamp(),
        "apartment": apartment,
        "onboarding": {"state": "connect", "light_id": None},
        "traces": [],
        **overrides,
    }
    hass_storage["homelife.world"] = {
        "key": "homelife.world",
        "version": 1,
        "minor_version": 1,
        "data": data,
    }
    return data


def _seed_legacy(hass_storage, version=3):
    hass_storage["homelife.room"] = {
        "key": "homelife.room",
        "version": version,
        "minor_version": 1,
        "data": {
            "saved_at": dt_util.utcnow().timestamp(),
            "apartment": Apartment.starter().dump(),
            "light_id": LIGHT,
            "tutorial": "done",
            "chair_spot": "rug",
            "resident": {"activity": "rest", "updated_at": 0},
            "trace": None,
        },
    }


async def _setup(hass, hass_ws_client):
    entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    return entry, await _room(await hass_ws_client())


def _ids(room):
    return [item["id"] for item in room["apartment"]["furniture"]]


async def test_fresh_install_starts_with_the_starter_home_and_mori(
    hass, hass_storage, hass_ws_client
):
    """No saved data means the starter home, Mori, and no reset notice."""
    with patch("custom_components.homelife.room_storage.shutil.copyfile") as copy:
        _, room = await _setup(hass, hass_ws_client)
    assert [item["id"] for item in room["apartment"]["residents"]] == ["mori"]
    assert room["onboarding"] == {"state": "connect", "light_id": None}
    assert [i["event"] for i in room["journal"]] == ["season_winter"]
    assert not copy.called


async def test_world_round_trip_survives_a_reload(hass, hass_storage, hass_ws_client):
    """Everything the world keeps comes back after a reload."""
    await _set_state(hass, STATE_OFF)
    entry, _ = await _setup(hass, hass_ws_client)
    client = await hass_ws_client()
    runtime = entry.runtime_data
    assert (await _command(client, "bind", entity_id=LIGHT))["success"]
    added = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=30, y=60
    )
    assert added["success"]
    await _command(client, "add_resident", name="Ann", kind="cat", room_id="home")
    runtime.traces.append(
        {
            "resident_id": "mori",
            "prop": "book",
            "location": "chair",
            "furniture_id": "starter_chair",
            "reason": "rested",
            "at": 12.5,
        }
    )
    runtime.unlocks.add("blush")
    saved = await _room(await hass_ws_client())
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert hass_storage["homelife.world"]["data"]["traces"] == runtime.traces
    assert await hass.config_entries.async_setup(entry.entry_id)
    restored = await _room(await hass_ws_client())
    assert restored["onboarding"] == {"state": "game_on", "light_id": LIGHT}
    assert restored["traces"] == saved["traces"] == entry.runtime_data.traces
    assert restored["unlocks"] == ["blush"]
    assert restored["apartment"]["furniture"] == saved["apartment"]["furniture"]
    assert [r["name"] for r in restored["apartment"]["residents"]] == ["Mori", "Ann"]
    assert "world_reset" not in [item["event"] for item in restored["journal"]]
    assert "room" not in hass_storage["homelife.world"]["data"]
    assert "mori_player" not in hass_storage["homelife.world"]["data"]


@pytest.mark.parametrize("version", [1, 2, 3])
async def test_old_room_file_is_backed_up_once_and_a_new_world_starts(
    hass, hass_storage, hass_ws_client, version, caplog
):
    """The previous format is never read: copied aside, then a fresh world."""
    _seed_legacy(hass_storage, version)
    with patch("custom_components.homelife.room_storage.shutil.copyfile") as copy:
        entry, room = await _setup(hass, hass_ws_client)
        assert "sofa1" not in _ids(room)
        assert [item["id"] for item in room["apartment"]["residents"]] == ["mori"]
        assert room["lamp"]["entity_id"] is None
        assert room["onboarding"]["state"] == "connect"
        assert room["traces"] == []
        [reset] = [i for i in room["journal"] if i["event"] == "world_reset"]
        assert (reset["resident_id"], reset["detail"]) == ("mori", "legacy")
        source, target = copy.call_args.args
        assert source.endswith("homelife.room")
        assert "homelife.room.backup_" in target
        assert target.rsplit("/", 1)[-1].rsplit("\\", 1)[-1] in caplog.text
        assert hass_storage["homelife.world"]["data"]["journal"][0] == reset

        # The next start finds the new world and leaves the old file alone.
        assert await hass.config_entries.async_unload(entry.entry_id)
        assert await hass.config_entries.async_setup(entry.entry_id)
        assert copy.call_count == 1
    assert "homelife.room" in hass_storage


async def test_backup_failure_only_warns(hass, hass_storage, hass_ws_client, caplog):
    """A failed raw-file copy cannot block the new world."""
    _seed_legacy(hass_storage)
    with patch(
        "custom_components.homelife.room_storage.shutil.copyfile",
        side_effect=FileNotFoundError("gone"),
    ):
        _, room = await _setup(hass, hass_ws_client)
    assert room["apartment"]["spaces"]
    assert "could not back up the old file" in caplog.text


@pytest.mark.parametrize("garbage", [None, "oops", 7, {"spaces": 3}, {}])
async def test_garbage_apartment_starts_a_new_world(
    hass, hass_storage, hass_ws_client, garbage
):
    """An unreadable apartment is replaced, not partially restored."""
    _seed_world(hass_storage, apartment=garbage)
    with patch("custom_components.homelife.room_storage.shutil.copyfile") as copy:
        _, room = await _setup(hass, hass_ws_client)
    assert "sofa1" not in _ids(room)
    assert room["journal"][0]["event"] == "world_reset"
    assert room["journal"][0]["detail"] == "corrupt"
    assert copy.call_args.args[0].endswith("homelife.world")


@pytest.mark.parametrize(
    "overrides",
    [
        {"onboarding": {"state": "nonsense", "light_id": LIGHT}},
        {"onboarding": None},
        {"onboarding": {"state": "done", "light_id": 5}},
    ],
)
async def test_bad_onboarding_starts_a_new_world(
    hass, hass_storage, hass_ws_client, overrides
):
    """A world that cannot say where onboarding stands starts over."""
    _seed_world(hass_storage, **overrides)
    _, room = await _setup(hass, hass_ws_client)
    assert "sofa1" not in _ids(room)
    assert room["journal"][0]["event"] == "world_reset"


async def test_non_dict_save_starts_a_new_world(hass, hass_storage, hass_ws_client):
    """Even a save that is not a dictionary cannot block setup."""
    _seed_world(hass_storage)
    hass_storage["homelife.world"]["data"] = ["not", "a", "dict"]
    _, room = await _setup(hass, hass_ws_client)
    assert room["apartment"]["spaces"]
    assert room["journal"][0]["event"] == "world_reset"


async def test_wrong_optional_types_do_not_crash_the_load(
    hass, hass_storage, hass_ws_client
):
    """Optional fields of the wrong type fall back to empty values."""
    _seed_world(
        hass_storage,
        journal="nope",
        memories=5,
        unlocks=3,
        traces="x",
        lamp_position="x",
        lamp_room_id=["a"],
        weather_entity_id=4,
        season_marker=[],
    )
    _, room = await _setup(hass, hass_ws_client)
    assert "sofa1" in _ids(room)
    assert room["traces"] == []
    assert "world_reset" not in [item["event"] for item in room["journal"]]


async def test_malformed_items_are_skipped(hass, hass_storage, hass_ws_client, caplog):
    """A broken furniture entry or a trace of a departed resident costs only itself."""
    data = _seed_world(
        hass_storage,
        traces=[
            {
                "resident_id": "ghost",
                "prop": "book",
                "location": "desk",
                "furniture_id": None,
                "reason": "tired",
                "at": 1,
            },
            {
                "resident_id": "mori",
                "prop": "book",
                "location": "chair",
                "furniture_id": "starter_chair",
                "reason": "rested",
                "at": 2,
            },
            {
                "resident_id": "mori",
                "prop": "book",
                "location": "desk",
                "furniture_id": None,
                "reason": "tired",
                "at": 3,
            },
        ],
    )
    data["apartment"]["furniture"].append({"id": "broken", "kind": "sofa"})
    data["apartment"]["furniture"].append("junk")
    _, room = await _setup(hass, hass_ws_client)
    ids = _ids(room)
    assert "sofa1" in ids and "broken" not in ids
    assert "Skipping malformed saved furniture" in caplog.text
    assert [(t["resident_id"], t["at"]) for t in room["traces"]] == [("mori", 2)]


async def test_downtime_does_not_move_a_pinned_moris_needs(
    hass, hass_storage, hass_ws_client, freezer
):
    """Offline hours pass for everyone but Mori while onboarding is unfinished."""
    data = _seed_world(hass_storage)
    data["onboarding"] = {"state": "game_on", "light_id": LIGHT}
    now = dt_util.utcnow().timestamp()
    for member in data["apartment"]["residents"]:
        member.update(
            needs_updated_at=now - 6 * 3600, planned_activity="read", energy=70.0
        )
    entry, room = await _setup(hass, hass_ws_client)
    mori = next(r for r in room["apartment"]["residents"] if r["id"] == "mori")
    assert mori["needs"]["energy"] == 70
    assert entry.runtime_data.onboarding.state == OnboardingStep.GAME_ON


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
