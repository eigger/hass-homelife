"""HomeLife integration and Home Assistant sidebar lifecycle."""

from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .const import DOMAIN, SIGNAL_ROOM, TITLE
from .room import RoomRuntime
from .websocket import async_register_commands

type HomeLifeConfigEntry = ConfigEntry[RoomRuntime]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the module path and API once per Home Assistant process."""
    integration = await async_get_integration(hass, DOMAIN)
    version = str(integration.version)
    url = f"/{DOMAIN}_frontend/{version}"
    frontend_dir = str(Path(__file__).parent / "frontend")
    await hass.http.async_register_static_paths(
        [
            StaticPathConfig(url, frontend_dir, cache_headers=True),
            StaticPathConfig(
                f"/{DOMAIN}_frontend/latest", frontend_dir, cache_headers=False
            ),
        ]
    )
    hass.data[DOMAIN] = {
        "module_url": f"{url}/panel.js",
        "version": version,
        "room": None,
        "subscribers": 0,
    }
    async_register_commands(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: HomeLifeConfigEntry) -> bool:
    """Restore the room and expose the HomeLife sidebar panel."""
    data = hass.data[DOMAIN]
    runtime = RoomRuntime(hass)
    await runtime.async_load()
    await panel_custom.async_register_panel(
        hass,
        DOMAIN,
        "homelife-panel",
        sidebar_title=TITLE,
        sidebar_icon="mdi:home-heart",
        module_url=data["module_url"],
        config={"version": data["version"]},
        require_admin=True,
    )
    entry.runtime_data = data["room"] = runtime
    entry.async_on_unload(
        hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, runtime.async_save)
    )
    runtime.async_start()
    return True


async def async_unload_entry(hass: HomeAssistant, entry: HomeLifeConfigEntry) -> bool:
    """Remove the sidebar entry and stop the room until it is reloaded."""
    hass.data[DOMAIN]["room"] = None
    frontend.async_remove_panel(hass, DOMAIN)
    async_dispatcher_send(hass, SIGNAL_ROOM, None)
    await entry.runtime_data.async_stop()
    return True
