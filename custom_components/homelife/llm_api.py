"""Opt-in, administrator-only HomeLife diagnostics for HA LLM clients."""

from typing import Any

import voluptuous as vol
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import llm

from .const import CONF_DIAGNOSTICS, DOMAIN, TITLE


@callback
def async_setup_llm_api(hass: HomeAssistant) -> None:
    """Register once during integration setup, independently of the MCP server."""
    llm.async_register_api(hass, HomeLifeAPI(hass=hass, id=DOMAIN, name=TITLE))


async def _can_diagnose(hass: HomeAssistant, context: llm.LLMContext) -> bool:
    """Check the current user and the live room after the auth lookup."""
    if not context.context or not context.context.user_id:
        return False
    user = await hass.auth.async_get_user(context.context.user_id)
    if not user or not user.is_active or not user.is_admin:
        return False

    room = hass.data[DOMAIN]["room"]
    return room is not None and any(
        entry.runtime_data is room and entry.options.get(CONF_DIAGNOSTICS) is True
        for entry in hass.config_entries.async_loaded_entries(DOMAIN)
    )


def _tool_result(data: dict[str, Any]) -> Any:
    """HA 2026.9 returns plain JSON, newer versions expect ToolResult."""
    result_type = getattr(llm, "ToolResult", None)
    return data if result_type is None else result_type(data=data)


class HomeLifeAPI(llm.API):
    """Expose only tools available to the caller."""

    async def async_get_api_instance(
        self, llm_context: llm.LLMContext
    ) -> llm.APIInstance:
        """Build a fresh tool list for this context."""
        allowed = await _can_diagnose(self.hass, llm_context)
        return llm.APIInstance(
            api=self,
            llm_context=llm_context,
            api_prompt=(
                "Call get_diagnostics first. If not ready, no world data is available. "
                "Do not retry to trigger collection."
            )
            if allowed
            else "",
            tools=[GetDiagnosticsTool()] if allowed else [],
        )


class GetDiagnosticsTool(llm.Tool):
    """Report readiness without observing or advancing the room."""

    name = "get_diagnostics"
    integration = DOMAIN
    description = (
        "Check HomeLife diagnostics features and readiness without changing the home. "
        "Takes no arguments. The revision and UTC observation time are null before "
        "the first sample."
    )
    parameters = vol.Schema({})
    if hasattr(llm, "ToolAnnotations"):
        annotations = llm.ToolAnnotations(
            read_only=True, destructive=False, idempotent=True, open_world=False
        )

    async def async_call(
        self,
        hass: HomeAssistant,
        tool_input: llm.ToolInput,
        llm_context: llm.LLMContext,
    ) -> Any:
        """Recheck access even for a previously issued tool."""
        if not await _can_diagnose(hass, llm_context):
            raise HomeAssistantError("access_denied")
        try:
            self.parameters(tool_input.tool_args)
        except vol.Invalid:
            raise HomeAssistantError("invalid_arguments") from None

        return _tool_result(
            {
                "schema_version": 1,
                "revision": None,
                "observed_at": None,
                "data": {"features": [self.name], "ready": False},
                "warnings": [],
            }
        )
