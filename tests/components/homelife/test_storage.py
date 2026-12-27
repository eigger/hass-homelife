"""Exercise the world store: fresh installs, round trips and starting over."""

from datetime import timedelta
from unittest.mock import patch

import pytest
from homeassistant.const import STATE_OFF
from homeassistant.exceptions import ConfigEntryError, ConfigEntryNotReady
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import Apartment, Furniture
from custom_components.homelife.const import DOMAIN
from custom_components.homelife.room import RoomRuntime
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


# Start at night so Mori has no daytime project before the first assertion.
@pytest.mark.freeze_time("2026-01-15 11:00:00+00:00")
async def test_fresh_install_starts_with_the_starter_home_and_mori(
    hass, hass_storage, hass_ws_client
):
    """No saved data means the starter home, Mori, and no reset notice."""
    _, room = await _setup(hass, hass_ws_client)
    assert [item["id"] for item in room["apartment"]["residents"]] == ["mori"]
    assert room["onboarding"] == {"state": "connect", "light_id": None}
    assert [i["event"] for i in room["journal"]] == ["season_winter"]


async def test_reset_world_replaces_and_persists_both_presets(
    hass, hass_storage, hass_ws_client
):
    """Reset publishes the new world and persists it independently of install choices."""
    _seed_world(hass_storage, onboarding={"state": "done", "light_id": LIGHT})
    entry, room = await _setup(hass, hass_ws_client)
    client = await hass_ws_client()
    subscriber = await hass_ws_client()
    await _room(subscriber)
    assert "sofa1" in _ids(room)
    assert not (await _command(client, "reset_world", preset="invalid"))["success"]

    assert (await _command(client, "reset_world", preset="minimal"))["success"]
    minimal = (await subscriber.receive_json())["event"]
    assert minimal["world_id"] != room["world_id"]
    assert [space["id"] for space in minimal["apartment"]["spaces"]] == ["home"]
    assert [resident["id"] for resident in minimal["apartment"]["residents"]] == [
        "mori"
    ]
    for key in ("doors", "furniture", "lights", "openings"):
        assert minimal["apartment"][key] == []
    assert minimal["onboarding"] == {"state": "done", "light_id": None}
    assert minimal["lamp"]["hidden"]
    assert hass_storage["homelife.world"]["data"]["world_id"] == minimal["world_id"]
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    restored = await _room(await hass_ws_client())
    assert restored["world_id"] == minimal["world_id"]
    assert restored["onboarding"] == minimal["onboarding"]
    assert restored["apartment"]["spaces"] == minimal["apartment"]["spaces"]

    assert (await _command(client, "reset_world", preset="tutorial"))["success"]
    tutorial = await _room(await hass_ws_client())
    assert tutorial["world_id"] != restored["world_id"]
    assert [space["id"] for space in tutorial["apartment"]["spaces"]] == [
        "home",
        "hall",
        "kitchen",
    ]
    assert _ids(tutorial) and "sofa1" not in _ids(tutorial)
    assert tutorial["onboarding"] == {"state": "connect", "light_id": None}
    assert not tutorial["lamp"]["hidden"]
    assert hass_storage["homelife.world"]["data"]["world_id"] == tutorial["world_id"]


@pytest.mark.freeze_time("2026-01-15 20:00:00+00:00")
async def test_world_round_trip_survives_a_reload(hass, hass_storage, hass_ws_client):
    """Everything the world keeps comes back after a reload."""
    await _set_state(hass, STATE_OFF)
    entry, _ = await _setup(hass, hass_ws_client)
    client = await hass_ws_client()
    runtime = entry.runtime_data
    assert (await _command(client, "bind", entity_id=LIGHT))["success"]
    added = await _command(
        client, "add_furniture", room_id="home", kind="sofa", x=45, y=75
    )
    assert added["success"]
    # Ann's new ID decides which room she is in on the next plan, and a blanket takes a
    # seat: where there is none she learns, rightly, that it does not work.
    for room_id in runtime.apartment.indoor_spaces():
        for x in (30, 70):
            seat = Furniture(f"{room_id}_seat{x}", room_id, "chair", x, 50)
            runtime.apartment.furniture[seat.id] = seat
    await _command(client, "add_resident", name="Ann", kind="cat", room_id="home")
    ann = runtime.apartment.residents[
        next(i for i in runtime.apartment.residents if i != "mori")
    ]
    ann.coping_value["blanket"] = 0.9
    ann.preferences["temperature"] = {"ideal": 24.5, "tolerance": 2.5}
    ann.discomfort = {
        "cold": {
            "level": 60.0,
            "since": dt_util.utcnow().timestamp(),
            "at": dt_util.utcnow().timestamp(),
            "active": True,
            "coping": "blanket",
            "coping_at": dt_util.utcnow().timestamp(),
            "refuge": None,
        }
    }
    feelings = (ann.traits, ann.preferences, ann.coping_value)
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
    back = entry.runtime_data.apartment.residents[ann.id]
    assert (back.traits, back.preferences, back.coping_value) == feelings
    assert back.discomfort["cold"]["coping"] == "blanket"
    assert back.discomfort["cold"]["active"]
    assert "room" not in hass_storage["homelife.world"]["data"]
    assert "mori_player" not in hass_storage["homelife.world"]["data"]


# Start at night so Mori has no daytime project before the first assertion.
@pytest.mark.freeze_time("2026-01-15 11:00:00+00:00")
@pytest.mark.parametrize("version", [1, 2, 3])
async def test_old_room_file_is_ignored_and_a_new_world_starts(
    hass, hass_storage, hass_ws_client, version
):
    """The previous format is neither read nor backed up: just a fresh world."""
    _seed_legacy(hass_storage, version)
    _, room = await _setup(hass, hass_ws_client)
    assert "sofa1" not in _ids(room)
    assert [item["id"] for item in room["apartment"]["residents"]] == ["mori"]
    assert room["lamp"]["entity_id"] is None
    assert room["onboarding"]["state"] == "connect"
    assert room["traces"] == []
    assert [i["event"] for i in room["journal"]] == ["season_winter"]
    assert not [key for key in hass_storage if "backup" in key]
    assert "homelife.room" in hass_storage


@pytest.mark.parametrize(
    ("failure", "expected"),
    [(OSError(), ConfigEntryNotReady), (NotImplementedError(), ConfigEntryError)],
)
async def test_load_failure_preserves_world(hass, failure, expected):
    """Failed reads must never be treated as first installs."""
    runtime = RoomRuntime(hass)
    with (
        patch.object(runtime.store, "async_load", side_effect=failure),
        patch.object(runtime.store, "async_save") as save,
        pytest.raises(expected),
    ):
        await runtime.async_load()
    save.assert_not_called()


@pytest.mark.parametrize(
    "overrides",
    [
        *({"apartment": value} for value in [None, "oops", 7, {"spaces": 3}, {}]),
        {"onboarding": {"state": "nonsense", "light_id": LIGHT}},
        {"onboarding": None},
        {"onboarding": {"state": "done", "light_id": 5}},
    ],
)
async def test_invalid_world_is_preserved(hass, hass_storage, overrides):
    """Invalid worlds stop setup without replacing data."""
    _seed_world(hass_storage, **overrides)
    runtime = RoomRuntime(hass)
    with (
        patch.object(runtime.store, "async_save") as save,
        pytest.raises(ConfigEntryError),
    ):
        await runtime.async_load()
    save.assert_not_called()


@pytest.mark.parametrize("value", [[], {}, ["not", "a", "dict"]])
async def test_invalid_root_is_preserved(hass, hass_storage, value):
    """Empty or malformed data differs from a missing store."""
    _seed_world(hass_storage)
    hass_storage["homelife.world"]["data"] = value
    with pytest.raises(ConfigEntryError):
        await RoomRuntime(hass).async_load()
    assert hass_storage["homelife.world"]["data"] == value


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


def test_restore_cleans_needs_reaction_and_furniture_kinds():
    """Out-of-range needs, half-formed reactions and unknown furniture are repaired."""
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "ghost", "room_id": "home", "kind": "hologram", "x": 5, "y": 5}
    )
    base = {"id": "a", "name": "A", "kind": "cat", "room_id": "home"}
    data["residents"] = [
        {
            **base,
            "energy": 900,
            "hunger": "full",
            "fun": float("nan"),
            "reaction": {"x": 1},
        },
        {
            **base,
            "id": "b",
            "reaction": {"activity": "sit", "until": "later"},
        },
        {
            **base,
            "id": "c",
            "energy": -5,
            "reaction": {"activity": "sit", "until": 50.0, "room_id": "home"},
        },
    ]
    restored = Apartment.restore(data)
    assert "ghost" not in restored.furniture
    first, second, third = (restored.residents[key] for key in "abc")
    assert (first.energy, first.hunger, first.fun) == (100.0, 80.0, 80.0)
    assert first.reaction is None and second.reaction is None
    assert third.energy == 0.0
    assert third.reaction == {"activity": "sit", "until": 50.0, "room_id": "home"}


def test_restore_without_the_home_room_is_unreadable():
    """A save with no bedroom cannot be a world; the loader starts a fresh one."""
    data = Apartment.starter().dump()
    data["spaces"] = [space for space in data["spaces"] if space["id"] != "home"]
    with pytest.raises(KeyError):
        Apartment.restore(data)


async def test_save_without_the_home_room_is_preserved(hass, hass_storage):
    """A plan missing its bedroom must not be overwritten."""
    apartment = Apartment.starter().dump()
    apartment["spaces"] = [s for s in apartment["spaces"] if s["id"] != "home"]
    _seed_world(hass_storage, apartment=apartment)
    with pytest.raises(ConfigEntryError):
        await RoomRuntime(hass).async_load()
    assert hass_storage["homelife.world"]["data"]["apartment"] == apartment


def test_area_unlinked_is_saved_only_when_set_and_read_tolerantly():
    """Old saves load; a non-boolean flag counts as not set."""
    data = Apartment.starter().dump()
    assert all("area_unlinked" not in space for space in data["spaces"])
    data["spaces"][0]["area_unlinked"] = "yes"
    assert not Apartment.restore(data).spaces["home"].area_unlinked
    data["spaces"][0]["area_unlinked"] = True
    restored = Apartment.restore(data)
    assert restored.spaces["home"].area_unlinked
    assert restored.dump()["spaces"][0]["area_unlinked"] is True
