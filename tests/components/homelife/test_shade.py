"""SHADE-01: curtains and blinds of a window."""

from datetime import datetime

import pytest
from homeassistant.core import State
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife import shade
from custom_components.homelife.apartment import Apartment, Opening

from .test_editing import _command, _room

WINDOW = "starter_win_bed_n"


def _cover(position=None, state="open", device_class="curtain"):
    attributes = {"device_class": device_class, "supported_features": 15}
    if position is not None:
        attributes["current_position"] = position
    return State("cover.x", state, attributes)


def test_position_and_light():
    assert shade.position(_cover(40)) == 40
    assert shade.position(_cover(state="closed")) == 0
    assert shade.position(_cover(state="opening")) == 100
    assert shade.position(_cover(40, state="unavailable")) is None
    assert shade.light({}) == shade.DIRECT
    assert shade.light({"sheer": 0, "blackout": 100}) == shade.DIFFUSE
    assert shade.light({"sheer": 100, "blackout": 0}) == shade.DARK
    assert shade.light({"sheer": None, "blackout": 0}) == shade.DARK
    assert shade.light({"sheer": 100, "blackout": None}) is None
    assert not shade.accepts(_cover(device_class="garage"))
    assert not shade.accepts(_cover(device_class="window"))
    assert shade.accepts(_cover(device_class="blind"))
    assert not shade.is_glass_cover(_cover())
    assert shade.is_glass_cover(_cover(device_class="window"))


async def test_link_persist_retype_and_remove(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    for entity, kind in (("cover.sheer", "curtain"), ("cover.black", "curtain")):
        hass.states.async_set(
            entity,
            "open",
            {"device_class": kind, "current_position": 30, "supported_features": 15},
        )
    hass.states.async_set("cover.glass", "closed", {"device_class": "window"})

    async def link(layer, entity, target="shade"):
        return await _command(
            client,
            "bind_object",
            target_type=target,
            target_id=f"{WINDOW}:{layer}" if layer else WINDOW,
            entity_id=entity,
        )

    # No layer exists before a type is chosen, and a curtain is never the glass.
    assert not (await link("sheer", "cover.sheer"))["success"]
    assert not (await link(None, "cover.sheer", "opening"))["success"]
    done = await _command(client, "set_window_shade", opening_id=WINDOW, shade="double")
    assert done["success"], done
    assert not (await link("sheer", "cover.glass"))["success"]
    assert (await link("sheer", "cover.sheer"))["success"]
    assert (await link("blackout", "cover.black"))["success"]
    assert (await link(None, "cover.glass", "opening"))["success"]

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    apartment = (await _room(client))["apartment"]
    window = next(op for op in apartment["openings"] if op["id"] == WINDOW)
    assert window["shade"] == {
        "type": "double",
        "layers": {"sheer": {"position": 30}, "blackout": {"position": 30}},
    }
    assert apartment["bindings"][f"shade:{WINDOW}:sheer"]["controls"]["position"]

    # A layer that stops answering keeps its place on the screen only.
    hass.states.async_set("cover.sheer", "unavailable")
    apartment = (await _room(client))["apartment"]
    window = next(op for op in apartment["openings"] if op["id"] == WINDOW)
    assert window["shade"]["layers"]["sheer"] == {"position": 30, "unknown": True}

    done = await _command(client, "set_window_shade", opening_id=WINDOW, shade="blinds")
    assert done["success"], done
    home = entry.runtime_data.apartment
    assert sorted(home.bindings) == [f"opening:{WINDOW}"]
    assert home.shades == {WINDOW: "blinds"}
    done = await _command(client, "remove_opening", opening_id=WINDOW)
    assert done["success"], done
    assert not home.shades and not home.bindings


def test_saved_nonsense_is_dropped():
    data = Apartment.starter().dump()
    data["shades"] = {WINDOW: "double", "gone": "curtain", "starter_patio_hall": "none"}
    data["bindings"] = {f"shade:{WINDOW}:curtain": "cover.x"}
    restored = Apartment.restore(data)
    assert restored.shades == {WINDOW: "double"}
    assert not restored.bindings
    data["shades"] = {WINDOW: "velvet"}
    assert not Apartment.restore(data).shades


async def test_a_linked_layer_is_never_moved_by_itself(hass, entry, hass_ws_client):
    calls = []
    hass.services.async_register("cover", "open_cover", calls.append)
    hass.services.async_register("cover", "close_cover", calls.append)
    runtime = entry.runtime_data
    hass.states.async_set("cover.c", "closed", {"device_class": "curtain"})
    runtime.async_set_window_shade(WINDOW, "curtain")
    runtime.async_bind_object("shade", f"{WINDOW}:curtain", "cover.c")
    for hour in (7, 19):
        now = datetime(
            2026, 1, 5, hour, 1, tzinfo=dt_util.get_default_time_zone()
        ).timestamp()
        for tick in range(20):
            runtime._plan_residents(now + tick * 110)
    await hass.async_block_till_done()
    assert not calls
    # Only the linked window is judged by its device.
    assert WINDOW not in [w.id for w in runtime._watch_windows("home", now)]
    assert len(runtime._watch_windows("home", now)) == 2


async def test_nobody_looks_out_past_a_drawn_curtain(hass, entry):
    runtime = entry.runtime_data
    hass.states.async_set("cover.c", "closed", {"device_class": "curtain"})
    windows = [
        op.id for op in runtime.apartment.openings.values() if op.kind == "window"
    ]
    for window in windows:
        runtime.async_set_window_shade(window, "curtain")
        runtime.async_bind_object("shade", f"{window}:curtain", "cover.c")
    start = datetime(2026, 1, 5, 10, tzinfo=dt_util.get_default_time_zone())
    for tick in range(300):
        plans = runtime._plan_residents(start.timestamp() + tick * 110)
        # The patio door has no curtain; every window is shut.
        assert not [
            p for p in plans if p["activity"] == "window" and p["opening_id"] in windows
        ]


def test_a_yard_keeps_a_window_with_a_linked_curtain():
    home = Apartment.starter()
    home.openings = {
        f"s{n}": Opening(f"s{n}", "home", "south", n, "window") for n in range(3)
    }
    home.shades = dict.fromkeys(home.openings, "curtain")
    home.bindings = {f"shade:s{n}:curtain": f"cover.c{n}" for n in range(3)}
    with pytest.raises(HomeAssistantError):
        home.add_space("home", "yard", "south", 3, 3, 0)
    assert len(home.openings) == 3
