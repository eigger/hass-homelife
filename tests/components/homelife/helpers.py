"""Shared test helpers for HomeLife integration tests."""

from datetime import timedelta

from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_fire_time_changed

from custom_components.homelife.const import DOMAIN

LIGHT = "light.study"


async def _command(client, action, **data):
    """Send one command and return its result.

    A subscribed client is also sent the room whenever it is published, for one when a
    server tick falls due, so what arrives next need not be the answer.
    """
    message = {"type": f"{DOMAIN}/{action}", **data}
    await client.send_json_auto_id(message)
    while True:
        response = await client.receive_json()
        if response["type"] == "result" and response["id"] == message["id"]:
            return response


async def _room(client):
    assert (await _command(client, "subscribe"))["success"]
    return (await client.receive_json())["event"]


async def _set_state(hass, state):
    hass.states.async_set(LIGHT, state, {"friendly_name": "Study"})
    await hass.async_block_till_done()


async def _advance(hass, freezer, seconds):
    freezer.tick(timedelta(seconds=seconds))
    async_fire_time_changed(hass, dt_util.utcnow())
    await hass.async_block_till_done()


def _layout(apartment):
    """The floor plan without the residents, whose clocks move with time."""
    return {key: value for key, value in apartment.items() if key != "residents"}
