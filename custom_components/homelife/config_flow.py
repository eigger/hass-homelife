"""Configuration flow for the single HomeLife room."""

import voluptuous as vol
from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.helpers.selector import (
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
)

from .const import CONF_WORLD_PRESET, DOMAIN, TITLE, WorldPreset


class HomeLifeConfigFlow(ConfigFlow, domain=DOMAIN):
    """Choose the initial world layout."""

    VERSION = 1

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
