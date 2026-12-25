"""Exercise residents, interactions, collectibles, seasons and idle runs."""

from unittest.mock import patch

import pytest
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.util import dt as dt_util

from custom_components.homelife import memory_book
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep

from .helpers import LIGHT, _advance, _command, _room, _set_state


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
    for i in range(5):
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
    entry.runtime_data.onboarding.state = OnboardingStep.EXTERNAL_OFF
    await _set_state(hass, STATE_ON)
    await _advance(hass, freezer, 1)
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
    assert set(residents) == {alice_id, coco_id, "mori"}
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
    runtime.onboarding.state = OnboardingStep.GAME_ON
    mori = runtime.apartment.residents["mori"]
    before = (mori.energy, mori.hunger)
    with patch.object(
        type(hass.services), "async_call", new_callable=AsyncMock
    ) as call_service:
        greeting = await _command(
            client, "interact_resident", resident_id="mori", interaction="greet"
        )
        assert greeting["success"]
        assert greeting["result"]["reaction"] == "reading"
        assert (mori.energy, mori.hunger) == before
        assert mori.relationship["familiarity"] == 0.25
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
    mori = next(r for r in snapshot["apartment"]["residents"] if r["id"] == "mori")
    assert mori["relationship"]["familiarity"] == 0.25
    pet = next(r for r in snapshot["apartment"]["residents"] if r["id"] == cat_id)
    assert (
        pet["relationship"]["familiarity"] == 0.25 and not pet["player"]["can_interact"]
    )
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
    runtime = entry.runtime_data
    runtime.onboarding.state = OnboardingStep.DONE
    runtime.apartment.residents["mori"].energy = 10
    invalid = await _command(
        client, "interact_resident", resident_id="mori", interaction="pet"
    )
    assert invalid["error"]["message"] == "invalid_interaction"
    quiet = await _command(
        client, "interact_resident", resident_id="mori", interaction="greet"
    )
    assert quiet["result"]["reaction"] == "sleepy"
    mori = next(
        r
        for r in runtime.snapshot(dt_util.utcnow().timestamp())["apartment"][
            "residents"
        ]
        if r["id"] == "mori"
    )
    assert mori["activity"] in ("sleep", "nap")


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
    assert member.relationship["familiarity"] == 0.25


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
    assert resident.relationship["familiarity"] == 0.25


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
    now = dt_util.utcnow().timestamp()
    runtime._collect_memories(now)
    # Wallpapers come from the number of cards, not from what was just done:
    # newcomers, a habit and a friendship (and a greeting, unless they are sleepy)
    # are too few cards.
    assert {"newcomer", "habit", "best_friends"} <= set(runtime.memory_book.cards)
    assert len(runtime.memory_book.cards) < memory_book.REWARDS["blush"]
    assert not runtime.unlocks
    for n, events in enumerate(memory_book.CARDS.values()):
        runtime._note_in_book(
            {"event": events[0], "at": now + n, "resident_id": a, "resident_name": "A"}
        )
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


def _book(resident_id, furniture_id, location="desk"):
    return {
        "resident_id": resident_id,
        "prop": "book",
        "location": location,
        "furniture_id": furniture_id,
        "reason": "read",
        "at": 0.0,
    }


async def test_removing_a_resident_drops_their_book_and_observations(hass, entry):
    """Nothing keyed by a resident outlives them."""
    runtime = entry.runtime_data
    stayer = runtime.async_add_resident("Stay", "cat", "home")
    leaver = runtime.async_add_resident("Leave", "cat", "home")
    runtime.traces = [_book(stayer, None), _book(leaver, None)]
    runtime._memory_observations = {
        f"{leaver}:first_snow": {"since": 0, "last": 0, "recorded": False},
        f"{stayer}:first_snow": {"since": 0, "last": 0, "recorded": False},
    }
    runtime.async_remove_resident(leaver)
    assert [trace["resident_id"] for trace in runtime.traces] == [stayer]
    assert list(runtime._memory_observations) == [f"{stayer}:first_snow"]


async def test_removing_furniture_a_room_or_by_history_repoints_books(hass, entry):
    """A book on deleted furniture goes to a desk that is left, however it was deleted."""
    runtime = entry.runtime_data
    resident = runtime.async_add_resident("Reader", "cat", "kitchen")
    first = runtime.async_add_furniture("kitchen", "desk", 30, 40)
    second = runtime.async_add_furniture("kitchen", "desk", 74, 36)
    runtime.traces = [_book(resident, first)]
    state = runtime._furniture_history_state(first)
    runtime.async_apply_furniture_history(first, state, None)
    assert runtime.traces[0]["furniture_id"] == second
    # Deleting the whole room takes the desk too; the reader moves home to its desk.
    runtime.async_remove_space("kitchen")
    assert runtime.apartment.residents[resident].room_id == "home"
    assert runtime.traces[0]["furniture_id"] == "starter_desk"


async def test_removing_a_room_settles_requests(hass, entry, monkeypatch):
    """Requests are re-evaluated without creating new ones when a room goes."""
    runtime = entry.runtime_data
    calls = []
    monkeypatch.setattr(
        runtime, "_update_requests", lambda now, create=True: calls.append(create)
    )
    runtime.async_remove_space("kitchen")
    assert calls == [False]


async def test_interaction_is_recorded_where_the_resident_is(hass, entry, monkeypatch):
    """The journal and memory use the room they are in, not their assigned one."""
    runtime = entry.runtime_data
    resident = runtime.async_add_resident("Pat", "person_casual", "home")
    view = {"id": resident, "activity": "idle", "current_room_id": "kitchen"}
    monkeypatch.setattr(
        runtime, "snapshot", lambda now: {"apartment": {"residents": [view]}}
    )
    with patch.object(runtime, "_remember") as remember:
        runtime.async_interact_resident(resident, "greet")
    logged = [e for e in runtime.journal if e["event"] == "interaction"][-1]
    assert logged["room_id"] == "kitchen"
    assert remember.call_args.args[3] == "kitchen"
