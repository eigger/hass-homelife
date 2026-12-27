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


def _shard(value):
    """``N/COUNT`` as two numbers; one that would run no test at all is refused."""
    n, count = (int(part) for part in value.split("/"))
    if not 1 <= n <= count:
        raise ValueError(value)
    return n, count


def pytest_addoption(parser):
    parser.addoption(
        "--shard", type=_shard, metavar="N/COUNT", help="run every COUNTth test, from N"
    )


def pytest_collection_modifyitems(config, items):
    """Start the longest simulations first, so parallel workers do not wait for one at the end.

    CI jobs share the tests: dealt out in turn, the slow ones of a file are shared too.
    """
    items.sort(key=lambda item: item.get_closest_marker("timeout") is None)
    if shard := config.getoption("--shard", None):
        n, count = shard
        config.hook.pytest_deselected(
            items=[item for i, item in enumerate(items) if i % count != n - 1]
        )
        items[:] = items[n - 1 :: count]
