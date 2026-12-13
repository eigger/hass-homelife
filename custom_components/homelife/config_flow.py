"""Configuration flow for the single HomeLife room."""

from homeassistant import config_entries
from homeassistant.data_entry_flow import FlowResult

from .const import DOMAIN, TITLE


class HomeLifeConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Install one room and leave the lamp selection to its tutorial."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, object] | None = None
    ) -> FlowResult:
        """Create the single configuration entry."""
        self._async_abort_entries_match()
        if user_input is not None:
            return self.async_create_entry(title=TITLE, data={})
        return self.async_show_form(step_id="user")
