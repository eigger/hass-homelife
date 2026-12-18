"""Configuration flow for the single HomeLife room."""

import voluptuous as vol
from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.selector import (
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
)
from homeassistant.util import dt as dt_util

from .const import (
    CONF_DIAGNOSTICS,
    CONF_INTERACTIONS,
    CONF_WORLD_PRESET,
    DOMAIN,
    TITLE,
    WorldPreset,
)
from .diagnostic_interaction import approve


class HomeLifeConfigFlow(ConfigFlow, domain=DOMAIN):
    """Choose the initial world layout."""

    VERSION = 1

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Configure access without restarting the room."""
        return HomeLifeOptionsFlow()

    async def async_step_user(
        self, user_input: dict[str, object] | None = None
    ) -> ConfigFlowResult:
        """Create the single configuration entry."""
        if user_input is not None:
            return self.async_create_entry(title=TITLE, data=user_input)
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_WORLD_PRESET, default=WorldPreset.TUTORIAL
                    ): SelectSelector(
                        SelectSelectorConfig(
                            options=list(WorldPreset),
                            mode=SelectSelectorMode.LIST,
                            translation_key=CONF_WORLD_PRESET,
                        )
                    )
                }
            ),
        )


class HomeLifeOptionsFlow(OptionsFlow):
    """Manage optional diagnostics independently of world storage."""

    async def async_step_init(
        self, user_input: dict[str, bool | str] | None = None
    ) -> ConfigFlowResult:
        """Offer a single explicit approval only when a preview is current."""
        entry = self.config_entry
        if user_input is not None:
            data = dict(user_input)
            key = data.pop("approve_interaction", None)
            if not data.get(CONF_DIAGNOSTICS):
                data[CONF_INTERACTIONS] = False
            if (
                key
                and data.get(CONF_INTERACTIONS)
                and not await approve(self.hass, entry, key)
            ):
                return self.async_abort(reason="interaction_unavailable")
            return self.async_create_entry(title="", data=data)
        fields = {
            vol.Required(option, default=entry.options.get(option, False)): cv.boolean
            for option in (CONF_DIAGNOSTICS, CONF_INTERACTIONS)
        }
        room = self.hass.data.get(DOMAIN, {}).get("room")
        proposal = room.proposal if room else None
        if proposal and proposal.valid(room, dt_util.utcnow()):
            target = proposal.target
            member = room.apartment.residents.get(target["resident_id"])
            label = " · ".join(str(v) for v in target.values())
            if member:
                label = f"{label} · {member.name}"
            fields[vol.Optional("approve_interaction")] = SelectSelector(
                SelectSelectorConfig(
                    options=[{"value": proposal.key, "label": label}],
                    mode=SelectSelectorMode.DROPDOWN,
                )
            )
        return self.async_show_form(step_id="init", data_schema=vol.Schema(fields))
