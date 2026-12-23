"""Registry changes and read-only appliance signals."""

from types import SimpleNamespace

from homeassistant.helpers import device_registry as dr, entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import Furniture
from custom_components.homelife.device_roles import resolve

from .test_appliance_objects import _scene
from .test_coping import NOON

KEY = "furniture:m"


def device(hass, platform="lg_thinq"):
    entry = MockConfigEntry(domain=platform)
    entry.add_to_hass(hass)
    dev = dr.async_get(hass).async_get_or_create(config_entry_id=entry.entry_id, identifiers={(platform, "laundry")})
    def add(domain, name, key=None, cls=None):
        return er.async_get(hass).async_get_or_create(domain, platform, name, suggested_object_id=name, translation_key=key, original_device_class=cls, device_id=dev.id).entity_id
    return add


def test_roles(hass, monkeypatch):
    add = device(hass)
    switch = add("switch", "laundry")
    phase = add("sensor", "renamed", "current_state", "enum")
    door = add("binary_sensor", "contact", None, "opening")
    add("sensor", "ignore", "humidity", "humidity")
    runtime = _scene(hass, monkeypatch, [Furniture("m","home","washer",50,50)],bind={"m":(switch,"on",1)})
    runtime._watch_light()
    try:
        assert {door,phase} <= runtime._bound_entities
        binding = runtime._apartment_snapshot(NOON)["bindings"][KEY]
        assert binding["read_roles"] == ["door","phase"]
        assert binding["entity_id"] == switch and phase not in str(binding)
        other = add("sensor","second","current_state","enum")
        runtime._room_sensor_registry_changed(SimpleNamespace(data={}))
        assert phase not in runtime._bound_entities
        runtime.apartment.bindings[KEY] = phase
        assert resolve(hass,runtime.apartment)[KEY]["phase"].entity_id == phase
        runtime.apartment.bindings[KEY] = switch
        er.async_get(hass).async_update_entity(other,disabled_by=er.RegistryEntryDisabler.USER)
        assert resolve(hass,runtime.apartment)[KEY]["phase"].entity_id == phase
    finally:
        runtime._light_listener()
        if runtime._publish_timer:
            runtime._publish_timer()


async def test_completion_requires_transition(hass, monkeypatch):
    from time import time
    add = device(hass)
    switch = add("switch","washer")
    phase = add("sensor","cycle","current_state","enum")
    hass.states.async_set(phase, "end")
    runtime = _scene(hass,monkeypatch,[Furniture("m","home","washer",50,50)],bind={"m":(switch,"on",1)})
    runtime._watch_light()
    def read():
        return runtime._apartment_snapshot(time())["bindings"][KEY]["appliance_phase"]
    try:
        assert read() is None
        for value in ("running","unavailable","end","running","power_off"):
            hass.states.async_set(phase,value)
            await hass.async_block_till_done()
            assert read() == ("running" if value == "running" else None)
        for value in ("running","end","power_off"):
            hass.states.async_set(phase,value)
        await hass.async_block_till_done()
        assert read() == "done"
        first = runtime._cycles[KEY].finished
        runtime._watch_light()
        assert runtime._cycles[KEY].finished == first
        runtime._cycles.clear()
        runtime._watch_light()
        assert read() is None
    finally:
        runtime._light_listener()
        if runtime._publish_timer:
            runtime._publish_timer()


def test_power_hysteresis():
    from custom_components.homelife.cycles import Cycle
    cycle = Cycle()
    for seconds, watts, expected in [(0,10,None),(119,11,None),(120,12,"running"),(130,2,"running"),(429,3,"running"),(430,10,"running"),(500,3,"running"),(800,2,"done"),(1401,1,None)]:
        cycle.power(seconds,watts)
        assert cycle.view(seconds) == expected
