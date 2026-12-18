"""HomeLife integration, sidebar panel, and dashboard card resource."""

import re
from pathlib import Path

from homeassistant.components import frontend, lovelace, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.components.lovelace.resources import ResourceStorageCollection
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import EVENT_HOMEASSISTANT_STOP
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration

from .const import (
    CONF_DIAGNOSTICS,
    CONF_INTERACTIONS,
    CONF_WORLD_PRESET,
    DOMAIN,
    SIGNAL_ROOM,
    TITLE,
    WorldPreset,
)
from .llm_api import async_setup_llm_api
from .room import RoomRuntime
from .room_storage import STORAGE_KEY, STORAGE_VERSION
from .websocket import async_register_commands

type HomeLifeConfigEntry = ConfigEntry[RoomRuntime]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
CARD_RESOURCE_URL = f"/{DOMAIN}_frontend/latest/lovelace-card.js"
CARD_RESOURCE_PATH = re.compile(rf"/{DOMAIN}_frontend/[^/]+/lovelace-card\.js")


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
    async_setup_llm_api(hass)
    return True


async def _async_register_card_resource(
    hass: HomeAssistant, entry: HomeLifeConfigEntry, version: str
) -> None:
    """Add the HomeLife card module to UI-managed dashboard resources."""
    resources = hass.data[lovelace.LOVELACE_DATA].resources
    if not isinstance(resources, ResourceStorageCollection):
        return

    # Load the stored entries before checking for an existing registration.
    await resources.async_get_info()
    versioned_url = f"/{DOMAIN}_frontend/{version}/lovelace-card.js"
    outdated_id = None
    for resource in resources.async_items():
        if resource["type"] != "module":
            continue
        path = resource["url"].partition("?")[0].partition("#")[0]
        if path in (CARD_RESOURCE_URL, versioned_url):
            return
        if outdated_id is None and CARD_RESOURCE_PATH.fullmatch(path):
            outdated_id = resource["id"]

    if outdated_id is None:
        created = await resources.async_create_item(
            {"res_type": "module", "url": CARD_RESOURCE_URL}
        )
        hass.config_entries.async_update_entry(
            entry, data={**entry.data, "card_resource_id": created["id"]}
        )
    else:
        await resources.async_update_item(outdated_id, {"url": CARD_RESOURCE_URL})


async def async_setup_entry(hass: HomeAssistant, entry: HomeLifeConfigEntry) -> bool:
    """Restore the room and register the HomeLife frontend."""
    data = hass.data[DOMAIN]
    runtime = RoomRuntime(
        hass, WorldPreset(entry.data.get(CONF_WORLD_PRESET, WorldPreset.TUTORIAL))
    )
    await runtime.async_load()
    await _async_register_card_resource(hass, entry, data["version"])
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
    entry.async_on_unload(entry.add_update_listener(_update_diagnostics))
    await _update_diagnostics(hass, entry)
    runtime.async_start()
    return True


async def _update_diagnostics(hass: HomeAssistant, entry: HomeLifeConfigEntry) -> None:
    """Discard the last observation when permission is withdrawn."""
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = entry.options.get(CONF_DIAGNOSTICS) is True
    if (
        not runtime.diagnostics_enabled
        or entry.options.get(CONF_INTERACTIONS) is not True
    ):
        runtime.proposal = None
    if not runtime.diagnostics_enabled:
        runtime.debug_clones.clear()
        runtime.observation = None
        runtime.decision_history.clear()


async def async_unload_entry(hass: HomeAssistant, entry: HomeLifeConfigEntry) -> bool:
    """Remove the sidebar entry and stop the room until it is reloaded."""
    hass.data[DOMAIN]["room"] = None
    frontend.async_remove_panel(hass, DOMAIN)
    async_dispatcher_send(hass, SIGNAL_ROOM, None)
    await entry.runtime_data.async_stop()
    return True


async def async_remove_entry(hass: HomeAssistant, entry: HomeLifeConfigEntry) -> None:
    """Forget the saved world so a re-added integration starts from its chosen preset."""
    await Store(hass, STORAGE_VERSION, STORAGE_KEY).async_remove()
    resource_id = entry.data.get("card_resource_id")
    if not resource_id or lovelace.LOVELACE_DATA not in hass.data:
        return
    resources = hass.data[lovelace.LOVELACE_DATA].resources
    if not isinstance(resources, ResourceStorageCollection):
        return
    await resources.async_get_info()
    for resource in resources.async_items():
        if (
            resource["id"] == resource_id
            and resource["url"] == CARD_RESOURCE_URL
            and resource["type"] == "module"
        ):
            await resources.async_delete_item(resource_id)
            break
