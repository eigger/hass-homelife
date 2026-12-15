"""Configuration flow for the single HomeLife room."""

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN, TITLE


class HomeLifeConfigFlow(ConfigFlow, domain=DOMAIN):
    """Install one room and leave the lamp selection to its tutorial."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, object] | None = None
    ) -> ConfigFlowResult:
        """Create the single configuration entry."""
        if user_input is not None:
            return self.async_create_entry(title=TITLE, data={})
        return self.async_show_form(step_id="user")
