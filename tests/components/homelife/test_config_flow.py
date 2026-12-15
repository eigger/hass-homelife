"""Tests for adding HomeLife in the Home Assistant UI."""

import pytest
from homeassistant.config_entries import SOURCE_USER
from homeassistant.data_entry_flow import FlowResultType

from custom_components.homelife.const import CONF_WORLD_PRESET, DOMAIN, WorldPreset


@pytest.mark.parametrize(
    ("preset", "room_ids", "step"),
    [
        (WorldPreset.TUTORIAL, ["home", "hall", "kitchen"], "connect"),
        (WorldPreset.MINIMAL, ["home"], "done"),
    ],
)
async def test_user_setup(hass, preset, room_ids, step):
    """The selected layout is installed without binding a light."""
    flow = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    assert flow["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(
        flow["flow_id"], {CONF_WORLD_PRESET: preset}
    )
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {CONF_WORLD_PRESET: preset}
    await hass.async_block_till_done()
    runtime = result["result"].runtime_data
    assert list(runtime.apartment.spaces) == room_ids
    assert list(runtime.apartment.residents) == ["mori"]
    assert runtime.onboarding.state == step
    assert runtime.onboarding.light_id is None
    assert runtime.lamp_hidden is (preset == WorldPreset.MINIMAL)
    assert bool(runtime.apartment.furniture) is (preset == WorldPreset.TUTORIAL)

    duplicate = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": SOURCE_USER}
    )
    assert duplicate["type"] is FlowResultType.ABORT
    assert duplicate["reason"] == "single_instance_allowed"
