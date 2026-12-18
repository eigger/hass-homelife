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

from .const import CONF_DIAGNOSTICS, CONF_WORLD_PRESET, DOMAIN, TITLE, WorldPreset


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
        self, user_input: dict[str, bool] | None = None
    ) -> ConfigFlowResult:
        """Allow administrators to opt in to read-only diagnostics."""
        if user_input is not None:
            return self.async_create_entry(title="", data=user_input)
        return self.async_show_form(
            step_id="init",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_DIAGNOSTICS,
                        default=self.config_entry.options.get(CONF_DIAGNOSTICS, False),
                    ): cv.boolean
                }
            ),
        )
