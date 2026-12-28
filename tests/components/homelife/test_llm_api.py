"""Exercise HomeLife access through HA's LLM API registry."""

import asyncio
import json
from contextlib import contextmanager
from copy import deepcopy
from dataclasses import replace
from datetime import timedelta

import pytest
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import llm
from homeassistant.util import dt as dt_util
from probatio import to_openapi

from custom_components.homelife import choice
from custom_components.homelife.const import (
    CONF_DIAGNOSTICS,
    CONF_INTERACTIONS,
    DOMAIN,
    WorldPreset,
)
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.world_events import Scene

from .helpers import LIGHT


def _context(context):
    return llm.LLMContext(
        platform="mcp_server",
        context=context,
        language="en",
        assistant="conversation",
        device_id=None,
    )


def _call(instance):
    return instance.tools[0].async_call(
        instance.api.hass,
        llm.ToolInput(tool_name="get_diagnostics", tool_args={}),
        instance.llm_context,
    )


async def _configure(hass, entry, enabled):
    options = hass.config_entries.options
    flow = await options.async_init(entry.entry_id)
    assert flow["data_schema"]({}) == {
        CONF_DIAGNOSTICS: not enabled,
        CONF_INTERACTIONS: False,
    }
    await options.async_configure(flow["flow_id"], {CONF_DIAGNOSTICS: enabled})
    assert entry.options == {CONF_DIAGNOSTICS: enabled, CONF_INTERACTIONS: False}


async def test_lifecycle(hass, entry, hass_admin_user):
    """An issued instance follows option changes, unload and replacement."""
    ctx = _context(Context(user_id=hass_admin_user.id))
    room = entry.runtime_data
    assert not (await llm.async_get_api(hass, DOMAIN, ctx)).tools
    await _configure(hass, entry, True)
    instance = await llm.async_get_api(hass, DOMAIN, ctx)
    assert instance.api.name == "HomeLife"
    await _call(instance)
    await _configure(hass, entry, False)
    assert entry.runtime_data is room
    assert not (await llm.async_get_api(hass, DOMAIN, ctx)).tools
    with pytest.raises(HomeAssistantError, match="^access_denied$"):
        await _call(instance)

    await _configure(hass, entry, True)
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert not (await llm.async_get_api(hass, DOMAIN, ctx)).tools
    with pytest.raises(HomeAssistantError, match="^access_denied$"):
        await _call(instance)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert entry.runtime_data is not room
    assert (await llm.async_get_api(hass, DOMAIN, ctx)).api is instance.api
    await _call(instance)


@pytest.mark.parametrize(
    "reason", ["no_context", "no_id", "unknown", "inactive", "revoked"]
)
async def test_access(hass, entry, hass_owner_user, reason):
    """Reject missing identities and recheck previously authorized callers."""
    await _configure(hass, entry, True)
    user = await hass.auth.async_create_user("Admin", group_ids=["system-admin"])
    ctx = _context(Context(user_id=user.id))
    instance = await llm.async_get_api(hass, DOMAIN, ctx)
    tool = instance.tools[0]
    if reason == "inactive":
        await hass.auth.async_deactivate_user(user)
    elif reason == "revoked":
        await hass.auth.async_update_user(user, group_ids=["system-users"])
    else:
        ctx = _context(
            {
                "no_context": None,
                "no_id": Context(),
                "unknown": Context(user_id="unknown"),
            }[reason]
        )
    assert not (await llm.async_get_api(hass, DOMAIN, ctx)).tools
    with pytest.raises(HomeAssistantError, match="^access_denied$"):
        await tool.async_call(
            hass, llm.ToolInput(tool_name=tool.name, tool_args={}), ctx
        )


@pytest.fixture
def block_updates(hass, entry):
    with _block_updates(hass, entry):
        yield


@contextmanager
def _block_updates(hass, entry):
    """Restore normal update paths before HA shuts down the room."""

    def forbidden(*args, **kwargs):
        pytest.fail("Diagnostics attempted to update the home")

    room = entry.runtime_data
    with pytest.MonkeyPatch.context() as monkeypatch:
        for method in (
            "snapshot",
            "_evaluate_residents",
            "_throttle_publish",
            "_advance_world",
            "async_mark_seen",
            "request_forecast_check",
            "_schedule_and_publish",
        ):
            monkeypatch.setattr(room, method, forbidden)
        monkeypatch.setattr(
            "custom_components.homelife.room.async_dispatcher_send", forbidden
        )
        monkeypatch.setattr(room.store, "async_save", forbidden)
        monkeypatch.setattr(room.store, "async_delay_save", forbidden)
        monkeypatch.setattr(type(hass.services), "async_call", forbidden)
        yield


async def test_diagnostics(hass, entry, hass_admin_user, block_updates, freezer):
    """Serialize the actual schema and read repeatedly without touching the room."""
    await _configure(hass, entry, True)
    room = entry.runtime_data

    def state():
        return deepcopy(
            (
                room._storage_data(),
                room._observed_at,
                room._throw,
                hass.data[DOMAIN]["subscribers"],
                room._forecast_checked_at,
            )
        )

    before = state()
    ctx = _context(Context(user_id=hass_admin_user.id))
    for _ in range(2):
        instance = await llm.async_get_api(hass, DOMAIN, ctx)
        tool = instance.tools[0]
        assert tool.name == "get_diagnostics" and tool.integration == DOMAIN
        schema = to_openapi(
            tool.parameters,
            custom_serializer=instance.custom_serializer,
            openapi_version="3.1.0",
        )
        assert json.loads(json.dumps(schema))["properties"] == {}
        if hasattr(llm, "ToolAnnotations"):
            assert tool.annotations == llm.ToolAnnotations(
                read_only=True, destructive=False, idempotent=True, open_world=False
            )
        result = await _call(instance)
        if hasattr(llm, "ToolResult"):
            assert isinstance(result, llm.ToolResult)
            result = result.data
        assert json.loads(json.dumps(result)) == {
            "schema_version": 1,
            "revision": None,
            "observed_at": None,
            "data": {"ready": False, "features": [t.name for t in instance.tools]},
            "warnings": [],
        }
    for args in ({"secret": "x" * 10000}, [], None, "secret"):
        with pytest.raises(HomeAssistantError, match="^invalid_arguments$"):
            await tool.async_call(
                hass, llm.ToolInput(tool_name=tool.name, tool_args=args), ctx
            )
    assert state() == before


async def _read(instance, name, **args):
    tool = next(t for t in instance.tools if t.name == name)
    result = await tool.async_call(
        instance.api.hass,
        llm.ToolInput(tool_name=name, tool_args=args),
        instance.llm_context,
    )
    return json.loads(json.dumps(getattr(result, "data", result), allow_nan=False))


@pytest.fixture
async def api(hass, entry, hass_admin_user, freezer):
    await _configure(hass, entry, True)
    await hass.async_block_till_done()
    return await llm.async_get_api(
        hass, DOMAIN, _context(Context(user_id=hass_admin_user.id))
    )


def _tick(room):
    if room._timer:
        room._timer()
    room._tick(dt_util.utcnow())


async def test_world(api, entry, hass):
    room = entry.runtime_data
    with pytest.raises(HomeAssistantError, match="not_ready"):
        await _read(api, "get_world")
    a, b = [room.async_add_resident("Twin", "cat", "home") for _ in range(2)]
    now = dt_util.utcnow().timestamp()
    room.apartment.residents[a].affinity[b] = 5
    room._log_journal(
        now,
        resident_id=a,
        resident_name="Twin",
        room_id="home",
        event="shared",
        peer_id=b,
        detail="sensor.private",
    )
    room.events.cooldowns["parcel"] = now + 600
    item = next(iter(room.apartment.furniture.values()))
    room.apartment.bindings[f"furniture:{item.id}"] = "sensor.private"
    hass.states.async_set("sensor.private", "on", {"secret": "hidden"})
    _tick(room)
    assert not hass.data[DOMAIN]["subscribers"]
    info = await _read(api, "get_diagnostics")
    revision = info["revision"]
    assert info["data"]["ready"]
    assert len(info["data"]["features"]) == 16
    for tool in api.tools:
        schema = to_openapi(
            tool.parameters,
            custom_serializer=api.custom_serializer,
            openapi_version="3.1.0",
        )
        assert (
            json.loads(json.dumps(schema))["properties"].keys()
            == tool.parameters.schema.keys()
        )
    params = dict(query="twin", limit=1, revision=revision)
    page = (await _read(api, "get_world", **params))["data"]
    cursor = page["next_cursor"]
    last = (await _read(api, "get_world", **params, cursor=cursor))["data"]
    assert [page["items"][0]["id"], last["items"][0]["id"]] == sorted([a, b])
    assert last["next_cursor"] is None
    resident = await _read(api, "get_resident", resident_id=a, revision=revision)
    assert resident["data"]["assigned_room_id"] == "home"
    assert resident["data"]["current_room_id"] in room.apartment.spaces
    assert resident["data"]["needs"]
    room.apartment.residents[a].name = "Changed"
    resident["data"]["needs"].clear()
    assert (await _read(api, "get_resident", resident_id=a))["data"]["needs"]
    assert (await _read(api, "get_world", **params))["data"] == page
    for name, args, error in (
        ("get_resident", {"resident_id": "Twin"}, "not_found"),
        ("get_world", {"room_id": "missing"}, "not_found"),
        ("get_world", {"cursor": cursor}, "invalid_arguments"),
        (
            "get_world",
            {"cursor": "foreign." + cursor.split(".", 1)[1]},
            "revision_changed",
        ),
        ("get_world", {"limit": True}, "invalid_arguments"),
        ("get_world", {"limit": 51}, "invalid_arguments"),
        ("get_world", {"query": "x" * 129}, "invalid_arguments"),
        ("get_memories", {"since": "2026-12-18"}, "invalid_arguments"),
    ):
        with pytest.raises(HomeAssistantError, match=error):
            await _read(api, name, **args)
    events = await _read(api, "get_events", kind="parcel")
    assert events["data"]["items"][0]["phase"] == "cooldown"
    memories = await _read(
        api, "get_memories", resident_id=b, since="2000-01-01T00:00:00Z"
    )
    assert memories["data"]["truncated"] and memories["data"]["start"]
    peers = (await _read(api, "get_relationships", resident_id=a))["data"]["items"]
    assert any(
        r["id"] == b and r["last_interaction"]["kind"] == "shared" for r in peers
    )
    bindings = await _read(api, "get_bindings", room_id=item.room_id)
    assert any(
        r["id"] == item.id and r["domain"] == "sensor" and r["available"]
        for r in bindings["data"]["items"]
    )
    for secret in (
        "sensor.private",
        "hidden",
        "dedupe_key",
        "world_id",
        "relationship",
        "seed",
    ):
        assert secret not in json.dumps([resident, events, bindings, memories])
    _tick(room)
    for args in (params, {"cursor": cursor}):
        with pytest.raises(HomeAssistantError, match="revision_changed"):
            await _read(api, "get_world", **args)
    room.async_add_resident("New", "cat", "home")
    assert room.observation is None


async def test_discard(api, entry, hass):
    room = entry.runtime_data
    _tick(room)
    assert room.observation
    await room.async_reset_world(WorldPreset.MINIMAL)
    assert room.observation is None
    _tick(room)
    assert room.observation
    await _configure(hass, entry, False)
    await hass.async_block_till_done()
    assert room.observation is None
    _tick(room)
    assert room.observation is None
    await _configure(hass, entry, True)
    await hass.async_block_till_done()
    _tick(room)
    assert room.observation
    room.async_add_resident("Buddy", "dog", "home")
    _tick(room)
    assert room.decision_history
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert room.observation is None
    assert not room.decision_history


async def test_reads_leave_next_tick_unchanged(api, hass, entry, freezer):
    """Compare normal server ticks with and without diagnostic collection."""
    room = entry.runtime_data
    who = room.async_add_resident("Buddy", "dog", "home")
    room.async_add_resident("Friend", "person_casual", "home")
    control = RoomRuntime(hass)
    saved = room._storage_data()
    room._restore_world(deepcopy(saved), dt_util.utcnow().timestamp())
    control._restore_world(deepcopy(saved), dt_util.utcnow().timestamp())
    _tick(room)
    _tick(control)
    assert control.observation is None
    assert room._storage_data() == control._storage_data()

    def state():
        return deepcopy(
            (
                room._storage_data(),
                room._observed_at,
                room._seat_memory,
                room._throw,
                room._last_ball_plays,
                room.events.dump(),
                hass.data[DOMAIN]["subscribers"],
                room._forecast_checked_at,
            )
        )

    before = state()
    timer = room._timer
    with _block_updates(hass, entry):
        for _ in range(2):
            instance = await llm.async_get_api(hass, DOMAIN, api.llm_context)
            arguments = {
                name: {"resident_id": who}
                for name in ("get_resident", "get_relationships", "explain_behavior")
            }
            for tool in instance.tools:
                result = await _read(
                    instance, tool.name, **arguments.get(tool.name, {})
                )
                assert result["revision"] == room.observation.revision
                if tool.name == "create_clone":
                    clone_id = result["data"]["clone_id"]
                    arguments.update(
                        simulate=dict(
                            clone_id=clone_id, resident_id=who, seed=0, weather="rainy"
                        ),
                        inspect_clone=dict(clone_id=clone_id),
                        set_needs=dict(
                            clone_id=clone_id, resident_id=who, needs={"energy": 0}
                        ),
                        trigger_event=dict(
                            clone_id=clone_id, room_id="home", kind="rainbow"
                        ),
                    )
    assert state() == before and timer is room._timer
    freezer.tick(timedelta(seconds=55))
    _tick(room)
    _tick(control)
    assert room._storage_data() == control._storage_data()
    assert room.events.dump() == control.events.dump()
    assert room._seat_memory == control._seat_memory
    control._timer()


async def test_retained_records_and_binding_age(api, entry, hass, freezer):
    room = entry.runtime_data
    hass.states.async_set("sensor.private", "22", {"unit_of_measurement": "°C"})
    freezer.tick(timedelta(hours=7))
    item = next(iter(room.apartment.furniture.values()))
    item.kind = "thermometer"
    room.apartment.bindings[f"furniture:{item.id}"] = "sensor.private"
    now = dt_util.utcnow().timestamp()
    room._remember(room.apartment.residents["mori"], "first_snow", now - 10, "home")
    room.events.active.append(
        Scene("0123456789abcdef", "rainbow", "home", "home", (0, 0), now, now + 360, 1)
    )
    _tick(room)
    events = (await _read(api, "get_events", room_id="home", kind="rainbow"))["data"][
        "items"
    ]
    assert events[0]["target_id"] == "home" and events[0]["expires_at"]
    readings = (await _read(api, "get_bindings"))["data"]["items"]
    assert any(r["id"] == item.id and r["stale"] for r in readings)
    entries = (await _read(api, "get_memories", resident_id="mori"))["data"]["items"]
    assert any(r["source"] == "memory" and r["kind"] == "first_snow" for r in entries)


async def test_custom_label_default_lamp_and_repeated_memory(api, entry):
    room = entry.runtime_data
    item = next(iter(room.apartment.furniture.values()))
    room.async_rename_object("furniture", item.id, "Reading corner")
    room.async_bind(LIGHT)
    assert room.lamp_position is None
    pet = room.async_add_resident("Buddy", "dog", "home")
    now = dt_util.utcnow()
    for days in (1, 0):
        room._remember(
            room.apartment.residents["mori"],
            "ball_help",
            (now - timedelta(days=days)).timestamp(),
            "home",
            partner=pet,
            detail="example",
        )
    _tick(room)
    matches = (await _read(api, "get_world", query="reading corner"))["data"]["items"]
    assert [r["id"] for r in matches] == [item.id]
    lamps = (await _read(api, "get_bindings", room_id="home"))["data"]["items"]
    assert any(r["id"] == "lamp" and r["domain"] == "light" for r in lamps)
    since = (now - timedelta(hours=1)).isoformat()
    rows = (await _read(api, "get_memories", resident_id=pet, since=since))["data"][
        "items"
    ]
    recent = next(r for r in rows if r["kind"] == "ball_help")
    peers = (await _read(api, "get_relationships", resident_id=pet))["data"]["items"]
    assert (
        next(r for r in peers if r["id"] == "mori")["last_interaction"]["at"]
        == recent["at"]
    )


async def test_decision_history(api, entry, freezer, hass):
    room = entry.runtime_data
    who = room.async_add_resident("Buddy", "dog", "home")
    other = room.async_add_resident("Twin", "dog", "home")
    member = room.apartment.residents[who]
    member.energy = member.hunger = member.fun = 10

    async def explain(**args):
        return await _read(api, "explain_behavior", resident_id=who, **args)

    with pytest.raises(HomeAssistantError, match="not_ready"):
        await explain()
    _tick(room)
    first = await explain()
    data = first["data"]
    assert data["selected"] == member.planned_activity
    assert data["selected"] in ("sleep", "nap")
    assert [
        c["reason"] for c in data["checks"] if c["reason"].startswith("urgent")
    ] == ["urgent_sleep"]
    assert data["decided_at"] == first["observed_at"]
    assert data["browser_motion"] == "not_observed"
    assert not data["truncated"]
    key = data["decision_id"]
    assert first == await explain(decision_id=key, revision=first["revision"])
    assert len(room.decision_history[who]) == 1
    with pytest.raises(HomeAssistantError, match="trace_unavailable"):
        await _read(api, "explain_behavior", resident_id=other, decision_id=key)
    for bad in ("", "a" * 129, False, 1):
        with pytest.raises(HomeAssistantError, match="invalid_arguments"):
            await explain(decision_id=bad)
    for _ in range(7):
        freezer.tick(timedelta(seconds=55))
        _tick(room)
    assert (await explain(decision_id=key))["data"] == data
    with pytest.raises(HomeAssistantError, match="revision_changed"):
        await explain(revision=first["revision"])
    _tick(room)
    with pytest.raises(HomeAssistantError, match="trace_unavailable"):
        await explain(decision_id=key)
    assert len(room.decision_history[who]) == 8
    await _configure(hass, entry, False)
    assert not room.decision_history
    with pytest.raises(HomeAssistantError, match="access_denied"):
        await explain()


async def test_seat_evidence(api, entry, hass, freezer):
    from . import test_seats as seats

    freezer.move_to(dt_util.utc_from_timestamp(seats.NOON_UTC))
    room = entry.runtime_data
    room.apartment = seats._runtime(
        hass, [seats._person(who) for who in "abc"]
    ).apartment
    _tick(room)
    last = (await _read(api, "explain_behavior", resident_id="c"))["data"]
    assert last["evaluation_order"] == 3
    assert {"reason": "seats_full", "target_id": "sofa"} in last["checks"]
    assert last["plan"]["furniture_id"] != "sofa"
    params = dict(room_id="home", furniture_id="sofa", limit=1)
    first = (await _read(api, "get_occupancy", **params))["data"]
    second = (await _read(api, "get_occupancy", **params, cursor=first["next_cursor"]))[
        "data"
    ]
    places = first["items"] + second["items"]
    assert [r["seat_index"] for r in places] == [0, 1]
    assert {r["occupants"][0]["resident_id"] for r in places} == {"a", "b"}
    assert not (await _read(api, "validate_world"))["data"]["items"]
    with pytest.raises(HomeAssistantError, match="not_found"):
        await _read(api, "get_occupancy", furniture_id="unknown")
    with pytest.raises(HomeAssistantError, match="invalid_arguments"):
        await _read(api, "validate_world", cursor=first["next_cursor"])

    original = room.observation
    views = json.loads(original.payload)
    steps = views["occupancy"]["steps"]
    steps["b"]["seat_index"] = steps["a"]["seat_index"]
    views["get_resident"]["c"]["furniture_id"] = "deleted"
    room.observation = replace(original, payload=json.dumps(views))
    issues = (await _read(api, "validate_world", room_id="home"))["data"]["items"]
    conflict, missing = issues
    assert conflict["code"] == "duplicate_occupancy"
    assert conflict["furniture_id"] == "sofa"
    assert {r["resident_id"] for r in conflict["occupants"]} == {"a", "b"}
    assert missing["code"] == "invalid_reference"
    assert missing["target_id"] == "deleted" and missing["resident_id"] == "c"
    assert json.loads(room.observation.payload) == views
    steps["a"]["seat_index"] = 2
    views["get_resident"]["c"]["furniture_id"] = None
    room.observation = replace(original, payload=json.dumps(views))
    (invalid,) = (await _read(api, "validate_world"))["data"]["items"]
    assert invalid["code"] == "invalid_seat" and invalid["seat_index"] == 2
    steps["a"]["seat_index"] = None
    views["get_resident"]["a"]["activity"] = "nap"
    views["get_resident"]["b"]["furniture_id"] = None
    room.observation = replace(original, payload=json.dumps(views))
    sofa = await _read(api, "get_occupancy", furniture_id="sofa")
    assert [p["occupants"][0]["resident_id"] for p in sofa["data"]["items"]] == [
        "a",
        "a",
    ]


def test_alarm_is_a_shared_signal(hass, monkeypatch):
    from . import test_notice_objects as notices

    room = notices._sleepers(
        hass,
        monkeypatch,
        {
            "clock": (
                "sensor.next_alarm",
                notices._stamp(notices.NOON),
                0,
                notices.TIMESTAMP,
            )
        },
        extra_furniture=[notices.Furniture("second", "home", "bed", 20, 80)],
        residents=[notices._person(who, notices.HOMEBODY) for who in "ab"],
    )
    plans = list(notices._asleep(room).values())
    assert [p["activity"] for p in plans] == ["wake_alarm", "wake_alarm"]
    sample = observe(room, notices.NOON, plans, {})
    assert not query(sample, "validate_world", {})["items"]
    (clock,) = query(sample, "get_occupancy", {"furniture_id": "clock"})["items"]
    assert not clock["occupants"]


async def test_sofa_and_direct_ball_evidence(api, entry, hass, freezer, monkeypatch):
    # The pets are at something else than the ball, so it is free to throw.
    monkeypatch.setitem(choice.BASE, "groom", 50.0)
    from . import test_pet_ball as ball

    now = ball._at(12)
    freezer.move_to(dt_util.utc_from_timestamp(now))
    room = entry.runtime_data
    room.apartment = ball._sofa_game(hass).apartment
    scene = ball._start_sofa_game(room, now)
    room.apartment.residents["d"].fun = 10
    _tick(room)
    world = await _read(api, "get_world")
    revision = world["revision"]
    ids = {r["kind"]: r["id"] for r in world["data"]["items"]}
    resident = await _read(
        api, "get_resident", resident_id=ids["dog"], revision=revision
    )
    seat = await _read(
        api, "get_occupancy", furniture_id=ids["pet_ball"], revision=revision
    )
    (reservation,) = seat["data"]["items"][0]["reservations"]
    assert reservation["source"] == "sofa_event"
    assert reservation["resident_id"] == resident["data"]["resident_id"]
    data = (
        await _read(api, "explain_behavior", resident_id=ids["dog"], revision=revision)
    )["data"]
    events = await _read(api, "get_events", kind="ball", revision=revision)
    assert (
        reservation["event_id"]
        == scene.id
        == next(e["id"] for e in events["data"]["items"] if e["phase"] != "cooldown")
    )
    assert not (await _read(api, "validate_world"))["data"]["items"]
    original = room.observation
    views = json.loads(original.payload)
    views["get_resident"]["d"]["furniture_id"] = ids["pet_ball"]
    room.observation = replace(original, payload=json.dumps(views))
    (conflict,) = (await _read(api, "validate_world"))["data"]["items"]
    assert conflict["code"] == "duplicate_occupancy"
    assert conflict["reservations"] == [reservation]
    views = json.loads(original.payload)
    views["explain_behavior"].clear()
    room.observation = replace(original, payload=json.dumps(views))
    with pytest.raises(HomeAssistantError, match="trace_unavailable"):
        await _read(api, "explain_behavior", resident_id=ids["dog"])
    room.observation = original
    assert {
        "reason": "reserved_by_sofa_event",
        "target_id": ball.BALL,
        "event_id": scene.id,
    } in data["checks"]
    assert not data["plan"]["ball_step"]
    dog = room.apartment.residents["d"]
    dog.energy = 10
    _tick(room)
    asleep = (await _read(api, "explain_behavior", resident_id="d"))["data"]
    assert not any(c["reason"] == "reserved_by_sofa_event" for c in asleep["checks"])
    await room.async_reset_world(WorldPreset.MINIMAL)
    assert not room.decision_history
    room.apartment = ball._runtime(hass, [ball._pet("d", fun=85)]).apartment
    room.async_throw_ball("home", 85, 85)
    room.apartment.residents["d"].energy = 10
    _tick(room)
    data = (await _read(api, "explain_behavior", resident_id="d"))["data"]
    original = room.observation
    views = json.loads(original.payload)
    before = deepcopy(room._throw)
    for delta in (0.01, 0, -0.01):
        views["occupancy"]["reservations"][0]["ends"] = now + delta
        room.observation = replace(original, payload=json.dumps(views))
        seat = await _read(api, "get_occupancy", furniture_id=ball.BALL)
        reservations = seat["data"]["items"][0]["reservations"]
        issues = (await _read(api, "validate_world"))["data"]["items"]
        if delta > 0:
            assert reservations[0]["source"] == "direct_throw" and not issues
        else:
            assert not reservations and issues[0]["code"] == "expired_reservation"
            assert issues[0]["furniture_id"] == ball.BALL
        assert room._throw == before
    assert data["display_override"] == {
        "activity": "play",
        "target_id": ball.BALL,
        "reason": "direct_throw",
        "applied": "not_observed",
    }
    assert data["selected"] in ("sleep", "nap")
    assert data["selected"] == room.apartment.residents["d"].planned_activity


async def test_fetch_evidence_matches_untraced_plans(hass, freezer):
    from . import test_pet_ball as ball

    traced, control = [
        ball._runtime(hass, [ball._person("p"), ball._pet("d")]) for _ in range(2)
    ]
    control.world_id = traced.world_id
    for step in range(80):
        now = ball._at(12) + step * ball.TICK
        decisions = {}
        plans = traced._evaluate_residents(now, {"home"}, decisions=decisions)
        assert plans == control._evaluate_residents(now, {"home"})
        assert traced._storage_data() == control._storage_data()
        dog = decisions["d"]
        if dog.plan["ball_step"] == "fetch":
            assert any(c["reason"] == "continue_fetch" for c in dog.checks)
            assert decisions["p"].plan["ball_step"] == "wait"
            assert decisions["p"].checks[-1]["reason"] == "ball_pairing"
            sample = observe(traced, now, plans, decisions)
            assert not query(sample, "validate_world", {})["items"]
            (seat,) = query(sample, "get_occupancy", {"furniture_id": ball.BALL})[
                "items"
            ]
            assert {c["step"] for c in seat["occupants"]} == {"fetch", "wait"}
            views = json.loads(sample.payload)
            views["get_resident"]["p"]["ball_partner_id"] = None
            damaged = replace(sample, payload=json.dumps(views))
            assert (
                query(damaged, "validate_world", {})["items"][0]["code"]
                == "duplicate_occupancy"
            )
            replay = {}
            traced._evaluate_residents(now, {"home"}, decisions=replay)
            assert any(c["reason"] == "keep_ball_step" for c in replay["d"].checks)
            break
    else:
        pytest.fail("Expected a fetch round")


def test_check_limit_preserves_final_plan():
    from custom_components.homelife.diagnostic_behavior import Decision

    decision = Decision(1)
    for i in range(16):
        decision.record("seats_full", target_id=str(i))
    assert not decision.truncated
    decision.checkpoint("paper_event", {"activity": "rest", "event_id": "e1"})
    assert decision.truncated and len(decision.checks) == 16
    assert decision.plan["event_id"] == "e1"


async def test_clone_edits(api, entry, hass, freezer):
    room = entry.runtime_data
    with pytest.raises(HomeAssistantError, match="not_ready"):
        await _read(api, "create_clone")
    who = room.async_add_resident("Buddy", "dog", "home")
    room.events.next_response = dt_util.utcnow().timestamp() + 60
    _tick(room)
    original = room.observation
    for tool in api.tools:
        if hasattr(llm, "ToolAnnotations"):
            assert tool.annotations.read_only == (
                tool.name
                not in {"create_clone", "set_needs", "trigger_event", "simulate"}
            )
    with _block_updates(hass, entry):
        clone = await _read(api, "create_clone", revision=original.revision)
        key = {"clone_id": clone["data"]["clone_id"]}
        target = {**key, "resident_id": who}
        initial = (await _read(api, "get_resident", resident_id=who))["data"]["needs"]
        assert (await _read(api, "inspect_clone", **target))["data"]["needs"] == initial
        for needs in (
            {},
            {"bad": 1},
            {"energy": True},
            {"energy": -1},
            {"fun": 101},
            {"hunger": 1.2},
            {"comfort": "0"},
        ):
            with pytest.raises(HomeAssistantError, match="invalid_arguments"):
                await _read(api, "set_needs", **target, needs=needs)
        with pytest.raises(HomeAssistantError, match="not_found"):
            await _read(
                api, "set_needs", **key, resident_id="missing", needs={"energy": 1}
            )
        with pytest.raises(HomeAssistantError, match="revision_changed"):
            await _read(api, "create_clone", revision="old")
        with pytest.raises(HomeAssistantError, match="revision_changed"):
            await _read(api, "set_needs", **target, revision="old", needs={"energy": 1})
        await _read(api, "set_needs", **target, needs={"energy": 0, "fun": 100})
        for kind, place, error in (
            ("service", "home", "invalid_arguments"),
            ("parcel", "missing", "not_found"),
        ):
            with pytest.raises(HomeAssistantError, match=error):
                await _read(api, "trigger_event", **key, kind=kind, room_id=place)
        for kind in ("rainbow", "parcel"):
            await _read(api, "trigger_event", **key, kind=kind, room_id="home")
            with pytest.raises(HomeAssistantError, match="event_conflict"):
                await _read(api, "trigger_event", **key, kind=kind, room_id="home")
        assert room.observation is original
        assert (await _read(api, "get_resident", resident_id=who))["data"][
            "needs"
        ] == initial
        assert not room.events.active
    freezer.tick(timedelta(seconds=10))
    _tick(room)
    assert room.observation.revision != original.revision
    result = await _read(api, "inspect_clone", **target, revision=original.revision)
    assert result["observed_at"] == original.observed_at
    assert result["data"]["needs"] == {**initial, "energy": 0, "fun": 100}
    assert [e["kind"] for e in result["data"]["events"]] == ["rainbow", "parcel"]


async def test_clone_owner_and_expiry(api, hass, entry, freezer):
    _tick(entry.runtime_data)
    user = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    other = await llm.async_get_api(hass, DOMAIN, _context(Context(user_id=user.id)))
    old = (await _read(api, "create_clone"))["data"]
    current = (await _read(api, "create_clone"))["data"]
    assert (
        current["expires_at"] == (dt_util.utcnow() + timedelta(minutes=5)).isoformat()
    )
    key = {"clone_id": current["clone_id"]}
    for caller, token in (
        (api, old["clone_id"]),
        (other, current["clone_id"]),
        (api, "unknown"),
    ):
        with pytest.raises(HomeAssistantError, match="clone_unavailable"):
            await _read(caller, "inspect_clone", clone_id=token)
    with pytest.raises(HomeAssistantError, match="clone_unavailable"):
        await _read(other, "trigger_event", **key, kind="parcel", room_id="home")
    await hass.auth.async_update_user(user, group_ids=["system-users"])
    with pytest.raises(HomeAssistantError, match="access_denied"):
        await _read(other, "create_clone")
    freezer.tick(timedelta(seconds=299))
    assert (await _read(api, "inspect_clone", **key))["data"] == current
    freezer.tick(timedelta(seconds=1))
    with pytest.raises(HomeAssistantError, match="clone_unavailable"):
        await _read(api, "inspect_clone", **key)


@pytest.mark.parametrize("action", ["reset", "disable", "reload"])
async def test_clone_discard(api, hass, entry, action):
    room = entry.runtime_data
    _tick(room)
    token = (await _read(api, "create_clone"))["data"]["clone_id"]
    if action == "reset":
        await room.async_reset_world(WorldPreset.MINIMAL)
    elif action == "disable":
        await _configure(hass, entry, False)
        await hass.async_block_till_done()
        await _configure(hass, entry, True)
    else:
        await hass.config_entries.async_reload(entry.entry_id)
    assert not room.debug_clones._copies
    with pytest.raises(HomeAssistantError, match="clone_unavailable"):
        await _read(api, "inspect_clone", clone_id=token)


async def test_clone_capacity_and_detachment(api, entry):
    from custom_components.homelife.diagnostic_clone import MAX_CLONES, TTL

    room = entry.runtime_data
    _tick(room)
    copies = room.debug_clones
    now = dt_util.utcnow()
    for i in range(MAX_CLONES):
        clone = copies.create(str(i), room.observation, now)
        json.dumps(
            [
                clone.revision,
                clone.observed_at,
                list(clone.rooms),
                clone.needs,
                clone.events,
            ],
            allow_nan=False,
        )
    with pytest.raises(HomeAssistantError, match="clone_limit"):
        await _read(api, "create_clone")
    copies.create("0", room.observation, now)
    copies.prune(now + TTL)
    assert not copies._copies


@pytest.fixture
async def scenario(api, entry):
    room = entry.runtime_data
    who = room.async_add_resident("Buddy", "person_casual", "home")
    _tick(room)
    clone = (await _read(api, "create_clone"))["data"]
    return dict(clone_id=clone["clone_id"], resident_id=who, seed=7, weather="rainy")


async def test_simulation(api, scenario, freezer):
    target = {key: scenario[key] for key in ("clone_id", "resident_id")}
    await _read(api, "set_needs", **target, needs=dict(energy=100, hunger=100, fun=100))
    before = await _read(api, "inspect_clone", **target)
    daily = await _read(api, "simulate", **scenario, revision=before["revision"])
    freezer.tick(timedelta(seconds=60))
    assert daily == await _read(api, "simulate", **scenario)
    assert before == await _read(api, "inspect_clone", **target)
    data = daily["data"]
    assert data["start"] == daily["observed_at"][:10] + "T00:00:00+00:00"
    assert sum(data["activity_counts"].values()) == data["steps"] == 96
    assert data["step_seconds"] == 900
    assert data["activity_counts"]["window"] > 0
    variants = [
        (await _read(api, "simulate", **(scenario | {"seed": seed}), steps=1))["data"][
            "activity_counts"
        ]
        for seed in range(12)
    ]
    assert variants.count({"window": 1}) == 2
    dry = await _read(api, "simulate", **(scenario | {"weather": "sunny"}))
    assert "window" not in dry["data"]["activity_counts"]
    await _read(api, "set_needs", **target, needs={"energy": 0})
    short = (await _read(api, "simulate", **scenario, steps=1, start_hour=12))["data"]
    assert short["activity_counts"] == {"sleep": 1}
    assert short["final_needs"]["energy"] == 4.5
    assert short["end"].endswith("T12:15:00+00:00")


async def test_simulation_inputs(api, scenario):
    for change in (
        {"steps": 0},
        {"steps": True},
        {"mode": "live"},
        {"temperature": True},
        {"temperature": 51},
        {"seed": False},
        {"seed": -1},
        {"start_hour": 24},
        {"weather": "sensor.private"},
        {"service": "light.turn_on"},
    ):
        with pytest.raises(HomeAssistantError, match="invalid_arguments"):
            await _read(api, "simulate", **(scenario | change))
    with pytest.raises(HomeAssistantError, match="revision_changed"):
        await _read(api, "simulate", **scenario, revision="old")
    with pytest.raises(HomeAssistantError, match="not_found"):
        await _read(api, "simulate", **(scenario | {"resident_id": "unknown"}))
    with pytest.raises(HomeAssistantError, match="simulation_limit"):
        await _read(api, "simulate", **scenario, steps=97)
    with pytest.raises(HomeAssistantError, match="clone_unavailable"):
        await _read(api, "simulate", **scenario)


@pytest.mark.parametrize("action", ["cancel", "replace", "timeout", "expire"])
async def test_simulation_cleanup(api, scenario, action, monkeypatch, freezer, hass):
    from custom_components.homelife import diagnostic_clone

    user = await hass.auth.async_create_user("Other", group_ids=["system-admin"])
    other = await llm.async_get_api(hass, DOMAIN, _context(Context(user_id=user.id)))
    with pytest.raises(HomeAssistantError, match="clone_unavailable"):
        await _read(other, "simulate", **scenario)
    if action == "expire":
        freezer.tick(timedelta(minutes=5, milliseconds=-100))
    entered = asyncio.Event()
    resume = asyncio.Event()
    replay = diagnostic_clone.replay

    async def pause(*args):
        entered.set()
        await resume.wait()
        return await replay(*args)

    with monkeypatch.context() as patch:
        patch.setattr(diagnostic_clone, "replay", pause)
        if action == "timeout":
            patch.setattr(diagnostic_clone, "MAX_SECONDS", 0)
        task = asyncio.create_task(_read(api, "simulate", **scenario))
        await entered.wait()
        if action == "cancel":
            token = (await _read(other, "create_clone"))["data"]["clone_id"]
            with pytest.raises(HomeAssistantError, match="simulation_limit"):
                await _read(other, "simulate", **(scenario | {"clone_id": token}))
            with pytest.raises(HomeAssistantError, match="clone_unavailable"):
                await _read(other, "inspect_clone", clone_id=token)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
        elif action == "timeout":
            with pytest.raises(HomeAssistantError, match="simulation_limit"):
                await task
        else:
            if action == "expire":
                freezer.tick(timedelta(milliseconds=100))
            else:
                replacement = (await _read(api, "create_clone"))["data"]["clone_id"]
            resume.set()
            with pytest.raises(HomeAssistantError, match="clone_unavailable"):
                await task
    with pytest.raises(HomeAssistantError, match="clone_unavailable"):
        await _read(api, "inspect_clone", clone_id=scenario["clone_id"])
    if action != "replace":
        replacement = (await _read(api, "create_clone"))["data"]["clone_id"]
    await _read(api, "simulate", **(scenario | {"clone_id": replacement}))


async def test_yard_tools(api, entry, hass, freezer):
    freezer.move_to("2026-01-05 12:00:00")
    room = entry.runtime_data
    yard_id = room.apartment.add_space("home", "yard", "south")
    seat = room.apartment.add_furniture(yard_id, "chair", 50, 50)
    now = dt_util.utcnow().timestamp()
    room.yard_history = [
        {
            "resident_id": "mori",
            "room_id": yard_id,
            "at": now - age,
            "activities": ["sweep", "sit"],
        }
        for age in (86401, 86400, 60)
    ]
    _tick(room)
    with _block_updates(hass, entry):
        world = (await _read(api, "get_world", room_id=yard_id))["data"]
        assert any(item["id"] == seat.id for item in world["items"])
        summary = (await _read(api, "get_daily_summary", resident_id="mori"))["data"]
        assert summary["yard_visits"] == 2
        assert summary["yard_activities"] == {"sweep": 2, "sit": 2}
        args = {
            "resident_id": "mori",
            "source": "yard",
            "since": "2026-01-04T12:00:00Z",
            "limit": 1,
        }
        first = (await _read(api, "get_memories", **args))["data"]
        second = (
            await _read(api, "get_memories", **args, cursor=first["next_cursor"])
        )["data"]
        assert first["items"][0]["activities"] == ["sweep", "sit"]
        assert second["items"][0]["at"] != first["items"][0]["at"]
        assert second["next_cursor"] is None


async def test_daily_summary(api, entry, hass, freezer):
    freezer.move_to("2026-01-05 12:00:00")
    room = entry.runtime_data
    who = room.async_add_resident("Buddy", "dog", "home")
    now = dt_util.utcnow().timestamp()
    for age in (86401, 86400, 1):
        room._log_journal(
            now - age,
            resident_id=who,
            resident_name="Buddy",
            room_id="home",
            event="interaction",
            detail="light.secret",
        )
    _tick(room)
    with _block_updates(hass, entry):
        summary = (await _read(api, "get_daily_summary", resident_id=who))["data"]
        assert summary["retained"]["journal"]["interaction"] == 2
        assert summary["truncated"] and "secret" not in str(summary)
        assert sum(summary["activities"].values()) == 1
        with pytest.raises(HomeAssistantError, match="revision_changed"):
            await _read(api, "get_daily_summary", revision="stale")


_LIVE = {CONF_DIAGNOSTICS: True, CONF_INTERACTIONS: True}


@pytest.fixture
async def live(api, hass, entry):
    assert not any(t.name.startswith("preview_") for t in api.tools)
    options = hass.config_entries.options
    flow = await options.async_init(entry.entry_id)
    await options.async_configure(flow["flow_id"], dict(_LIVE))
    await hass.async_block_till_done()
    instance = await llm.async_get_api(hass, DOMAIN, api.llm_context)
    assert len(instance.tools) == 18
    for t in instance.tools[-2:]:
        to_openapi(
            t.parameters,
            custom_serializer=instance.custom_serializer,
            openapi_version="3.1.0",
        )
        if hasattr(llm, "ToolAnnotations"):
            assert not t.annotations.read_only and not t.annotations.idempotent
    return instance


async def _approval(hass, entry):
    options = hass.config_entries.options
    flow = await options.async_init(entry.entry_id)
    selector = flow["data_schema"].schema["approve_interaction"]
    key = selector.config["options"][0]["value"]
    return options.async_configure(
        flow["flow_id"], {**_LIVE, "approve_interaction": key}
    )


async def test_greeting(live, entry, hass, monkeypatch):
    room = entry.runtime_data
    _tick(room)
    who = next(iter(room.apartment.residents))
    args = dict(resident_id=who, revision=room.observation.revision)
    before = deepcopy(room._storage_data())
    with _block_updates(hass, entry):
        for extra in (
            {"approved": True},
            {"service": "light.turn_on"},
            {"action": "approve_request"},
        ):
            with pytest.raises(HomeAssistantError, match="invalid_arguments"):
                await _read(live, "preview_greeting", **args, **extra)
        result = await _read(live, "preview_greeting", **args)
        assert result["data"]["status"] == "pending_approval"
        assert room.proposal.key not in str(result)
        with pytest.raises(HomeAssistantError, match="rate_limited"):
            await _read(live, "preview_greeting", **args)
        assert before == room._storage_data()
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *a, **kw: pytest.fail("service")
    )
    options = hass.config_entries.options
    skip = await options.async_init(entry.entry_id)
    await options.async_configure(skip["flow_id"], dict(_LIVE))
    assert room.apartment.residents[who].player_last_at is None
    first = await _approval(hass, entry)
    second = await _approval(hass, entry)
    assert (await first)["type"] == "create_entry"
    assert room.apartment.residents[who].player_last_at is not None
    assert room.proposal is None and entry.options == _LIVE
    assert (await second)["reason"] == "interaction_unavailable"


@pytest.mark.parametrize(
    "change", ["tick", "expire", "revoke", "disable", "replace", "removed"]
)
async def test_recheck(live, hass, entry, freezer, monkeypatch, change):
    room = entry.runtime_data
    _tick(room)
    who = next(iter(room.apartment.residents))
    member = room.apartment.residents[who]
    args = dict(resident_id=who, revision=room.observation.revision)
    await _read(live, "preview_greeting", **args)
    approval = await _approval(hass, entry)
    if change == "tick":
        _tick(room)
    elif change == "expire":
        freezer.tick(60)
    elif change == "revoke":

        async def revoked(user_id):
            return None

        monkeypatch.setattr(hass.auth, "async_get_user", revoked)
    elif change == "disable":
        hass.config_entries.async_update_entry(entry, options={CONF_DIAGNOSTICS: True})
        await hass.async_block_till_done()
        assert room.proposal is None
        with pytest.raises(HomeAssistantError, match="access_denied"):
            await _read(live, "preview_greeting", **args)
    elif change == "replace":
        freezer.tick(5)
        await _read(live, "preview_greeting", **args)
    else:
        del room.apartment.residents[who]
    assert (await approval)["reason"] == "interaction_unavailable"
    assert member.player_last_at is None


@pytest.mark.parametrize("swap", [False, True])
async def test_ball_preview(live, hass, entry, freezer, monkeypatch, swap):
    # The pets are at something else than the ball, so it is free to throw.
    monkeypatch.setitem(choice.BASE, "groom", 50.0)
    from . import test_pet_ball as ball

    freezer.move_to(dt_util.utc_from_timestamp(ball._at(12)))
    room = entry.runtime_data
    room.apartment = ball._runtime(hass, [ball._pet("d", fun=85)]).apartment
    _tick(room)
    with _block_updates(hass, entry):
        result = await _read(
            live,
            "preview_ball_throw",
            room_id="home",
            x=85,
            y=85,
            revision=room.observation.revision,
        )
        assert result["data"]["resident_id"] == "d" and not room._throw
    if swap:
        other = ball._pet("other", fun=85)
        other.planned_activity = "rest"
        room.apartment = ball._runtime(hass, [other]).apartment
        before = deepcopy(room._storage_data())
        monkeypatch.setattr(
            room, "_advance_world", lambda *a, **kw: pytest.fail("world advanced")
        )
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *a, **kw: pytest.fail("service")
    )
    approval = await _approval(hass, entry)
    result = await approval
    if swap:
        assert result["reason"] == "interaction_unavailable" and not room._throw
        assert before == room._storage_data()
        monkeypatch.undo()
    else:
        assert room._throw["pet"] == "d" and room._throw["target"] == "pet_ball0"
    _tick(room)


async def test_full_simulation(api, scenario, entry):
    room = entry.runtime_data
    target = {key: scenario[key] for key in ("clone_id", "resident_id")}
    await _read(api, "set_needs", **target, needs=dict(energy=100, hunger=100, fun=100))
    before = await _read(api, "inspect_clone", **target)
    live = deepcopy(room.apartment.dump())
    args = dict(scenario, mode="full", temperature=18, start_hour=12)
    first = await _read(api, "simulate", **args)
    assert first == await _read(api, "simulate", **args)
    data = first["data"]
    assert data["residents"] == 2
    assert sum(data["activity_seconds"].values()) == 86400
    assert data["ticks"] > 1500
    assert sum(data["activity_counts"].values()) < data["ticks"]
    assert any(
        k not in {"rest", "play", "cook", "sleep", "window"}
        for k in data["activity_counts"]
    )
    assert before == await _read(api, "inspect_clone", **target)
    assert live == room.apartment.dump()
    await _read(api, "set_needs", **target, needs=dict(energy=0))
    short = (await _read(api, "simulate", **args, steps=1))["data"]
    assert sum(short["activity_seconds"].values()) == 900
    assert short["final_needs"]["energy"] < 5
    assert live == room.apartment.dump()
