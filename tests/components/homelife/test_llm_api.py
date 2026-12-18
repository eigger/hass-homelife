"""Exercise HomeLife access through HA's LLM API registry."""

import json
from contextlib import contextmanager
from copy import deepcopy
from datetime import timedelta

import pytest
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import llm
from homeassistant.util import dt as dt_util
from probatio import to_openapi

from custom_components.homelife.const import CONF_DIAGNOSTICS, DOMAIN, WorldPreset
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
    assert flow["data_schema"]({}) == {CONF_DIAGNOSTICS: not enabled}
    await options.async_configure(flow["flow_id"], {CONF_DIAGNOSTICS: enabled})
    assert entry.options == {CONF_DIAGNOSTICS: enabled}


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
    assert len(info["data"]["features"]) == 8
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
            for tool in instance.tools:
                args = (
                    {"resident_id": who}
                    if tool.name
                    in ("get_resident", "get_relationships", "explain_behavior")
                    else {}
                )
                assert (await _read(instance, tool.name, **args))[
                    "revision"
                ] == room.observation.revision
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


async def test_sofa_and_direct_ball_evidence(api, entry, hass, freezer):
    from . import test_pet_ball as ball

    now = ball._at(12)
    freezer.move_to(dt_util.utc_from_timestamp(now))
    room = entry.runtime_data
    room.apartment = ball._sofa_game(hass).apartment
    scene = ball._start_sofa_game(room, now)
    room.apartment.residents["d"].fun = 10
    _tick(room)
    data = (await _read(api, "explain_behavior", resident_id="d"))["data"]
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
        plans = traced._evaluate_residents(
            now, {"home"}, update_plan=True, decisions=decisions
        )
        assert plans == control._evaluate_residents(now, {"home"}, update_plan=True)
        assert traced._storage_data() == control._storage_data()
        dog = decisions["d"]
        if dog.plan["ball_step"] == "fetch":
            assert any(c["reason"] == "continue_fetch" for c in dog.checks)
            assert decisions["p"].plan["ball_step"] == "wait"
            assert decisions["p"].checks[-1]["reason"] == "ball_pairing"
            replay = {}
            traced._evaluate_residents(
                now, {"home"}, update_plan=True, decisions=replay
            )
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
