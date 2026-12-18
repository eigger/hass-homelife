"""Exercise HomeLife access through HA's LLM API registry."""

import json
from copy import deepcopy

import pytest
from homeassistant.core import Context
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import llm
from probatio import to_openapi

from custom_components.homelife.const import CONF_DIAGNOSTICS, DOMAIN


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
    (tool,) = instance.tools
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
        (tool,) = instance.tools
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
            "data": {"ready": False, "features": ["get_diagnostics"]},
            "warnings": [],
        }
    for args in ({"secret": "x" * 10000}, [], None, "secret"):
        with pytest.raises(HomeAssistantError, match="^invalid_arguments$"):
            await tool.async_call(
                hass, llm.ToolInput(tool_name=tool.name, tool_args=args), ctx
            )
    assert state() == before
