"""Fixtures for HomeLife."""

# <!-- hass-standards:domain-fixtures:start -->
# Use pytest_homeassistant_custom_component.common.MockConfigEntry for
# mock_config_entry when the integration uses config entries.
# Define mock_client only when an external communication client is present.
# Mock external communication boundaries, never Home Assistant core modules.
# Keep integration-specific fixtures below this managed block.
# <!-- hass-standards:domain-fixtures:end -->

import pytest
from homeassistant.const import STATE_OFF
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.const import DOMAIN

from .helpers import _set_state


@pytest.fixture
async def entry(hass):
    """Load the config entry with a mocked physical light boundary."""
    config_entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    config_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    await _set_state(hass, STATE_OFF)
    return config_entry


def pytest_collection_modifyitems(items):
    """Start the longest simulations first, so parallel workers do not wait for one at the end."""
    items.sort(key=lambda item: item.get_closest_marker("timeout") is None)
