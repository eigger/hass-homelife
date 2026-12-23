"""Registry changes and read-only appliance signals."""

from types import SimpleNamespace

from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.homelife.apartment import Furniture
from custom_components.homelife.device_roles import resolve

from .test_appliance_objects import _scene
from .test_coping import NOON

KEY = "furniture:m"


def device(hass, platform="lg_thinq"):
    entry = MockConfigEntry(domain=platform)
    entry.add_to_hass(hass)
    dev = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(platform, "laundry")}
    )

    def add(domain, name, key=None, cls=None):
        return (
            er.async_get(hass)
            .async_get_or_create(
                domain,
                platform,
                name,
                suggested_object_id=name,
                translation_key=key,
                original_device_class=cls,
                device_id=dev.id,
            )
            .entity_id
        )

    return add


def test_roles(hass, monkeypatch):
    add = device(hass)
    switch = add("switch", "laundry")
    phase = add("sensor", "renamed", "current_state", "enum")
    door = add("binary_sensor", "contact", None, "opening")
    add("sensor", "ignore", "humidity", "humidity")
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        bind={"m": (switch, "on", 1)},
    )
    runtime._watch_light()
    try:
        assert {door, phase} <= runtime._bound_entities
        binding = runtime._apartment_snapshot(NOON)["bindings"][KEY]
        assert binding["read_roles"] == ["door", "phase"]
        assert binding["entity_id"] == switch and phase not in str(binding)
        other = add("sensor", "second", "current_state", "enum")
        runtime._room_sensor_registry_changed(SimpleNamespace(data={}))
        assert phase not in runtime._bound_entities
        runtime.apartment.bindings[KEY] = phase
        assert resolve(hass, runtime.apartment)[KEY]["phase"].entity_id == phase
        runtime.apartment.bindings[KEY] = switch
        er.async_get(hass).async_update_entity(
            other, disabled_by=er.RegistryEntryDisabler.USER
        )
        assert resolve(hass, runtime.apartment)[KEY]["phase"].entity_id == phase
    finally:
        runtime._light_listener()
        if runtime._publish_timer:
            runtime._publish_timer()


async def test_completion_requires_transition(hass, monkeypatch):
    from time import time

    add = device(hass)
    switch = add("switch", "washer")
    phase = add("sensor", "cycle", "current_state", "enum")
    hass.states.async_set(phase, "end")
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        bind={"m": (switch, "on", 1)},
    )
    runtime._watch_light()

    def read():
        return runtime._apartment_snapshot(time())["bindings"][KEY]["appliance_phase"]

    try:
        assert read() is None
        for value in ("running", "unavailable", "end", "running", "power_off"):
            hass.states.async_set(phase, value)
            await hass.async_block_till_done()
            assert read() == ("running" if value == "running" else None)
        for value in ("running", "end", "power_off"):
            hass.states.async_set(phase, value)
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
    for seconds, watts, expected in [
        (0, 10, None),
        (119, 11, None),
        (120, 12, "running"),
        (130, 2, "running"),
        (429, 3, "running"),
        (429.5, 10, "running"),
        (500, 3, "running"),
        (800, 2, "done"),
        (1401, 1, None),
    ]:
        cycle.power(seconds, watts)
        assert cycle.view(seconds) == expected


def test_platforms_and_events():
    from datetime import UTC, datetime

    from homeassistant.core import State

    from custom_components.homelife.cycles import Cycle
    from custom_components.homelife.device_roles import Signal

    for platform, start, end in [
        ("lg_thinq", "soaking", "end"),
        ("home_connect", "run", "finished"),
        ("miele", "in_use", "program_ended"),
        ("smartthings", "run", "finish"),
        ("other", "running", "end"),
    ]:
        cycle = Cycle()
        signal = Signal("sensor.a", platform)

        def sample(value):
            return State("sensor.a", value)

        cycle.observe("phase", signal, None, sample(start), 100, "washer")
        assert cycle.view(100) == "running"
        cycle.observe("phase", signal, sample(start), sample(end), 110, "washer")
        assert cycle.view(110) == "done"
    cycle = Cycle()
    signal = Signal("event.a", "lg_thinq")

    def event(stamp):
        return State(
            "event.a",
            datetime.fromtimestamp(stamp, UTC).isoformat(),
            {"event_type": "washing_is_complete"},
        )

    cycle.observe("complete", signal, None, event(101), 101, "washer")
    assert cycle.view(101) is None
    cycle.observe("complete", signal, event(101), event(104), 105, "dryer")
    assert cycle.view(105) is None
    cycle.observe("complete", signal, event(101), event(104), 105, "washer")
    assert cycle.finished == 104
    cycle.observe("phase", signal, sample("running"), sample("running"), 106, "washer")
    assert cycle.finished == 104
    cycle.observe("phase", signal, sample("running"), sample("end"), 108, "washer")
    assert cycle.finished == 104
    cycle.reading(110, "running")
    cycle.observe("complete", signal, event(101), event(104), 112, "washer")
    assert cycle.view(112) == "running"
    cycle = Cycle()
    for stamp in (150, 160, 800):
        cycle.observe(
            "complete", signal, event(stamp - 1), event(stamp), stamp, "washer"
        )
        assert cycle.finished == (150 if stamp < 800 else 800)
    signal = Signal("sensor.job", "smartthings")
    cycle = Cycle()
    cycle.reading(10, "running")
    cycle.observe("job", signal, sample("finish"), sample("finish"), 11, "washer")
    assert cycle.view(11) == "running"
    cycle.observe("phase", signal, sample("run"), sample("stop"), 12, "washer")
    cycle.observe("job", signal, sample("spin"), sample("finish"), 13, "washer")
    assert cycle.view(13) == "done"


async def test_doorbell_requires_observed_edge(hass, monkeypatch):
    entity = "binary_sensor.button"
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "doorbell", 50, 50)],
        bind={"m": (entity, "on", 1)},
    )
    runtime._watch_light()

    def ringing():
        return runtime._apartment_snapshot(NOON)["bindings"][KEY]["ringing"]

    try:
        assert not ringing()
        for cls, expected in [
            (None, True),
            ("motion", False),
            ("door", False),
            ("doorbell", True),
        ]:
            attrs = {"device_class": cls} if cls else {}
            hass.states.async_set(entity, "off", attrs, timestamp=NOON - 2)
            hass.states.async_set(entity, "on", attrs, timestamp=NOON - 1)
            await hass.async_block_till_done()
            assert ringing() == expected
            assert not runtime._apartment_snapshot(NOON + 125)["bindings"][KEY][
                "ringing"
            ]
    finally:
        runtime._light_listener()
        if runtime._publish_timer:
            runtime._publish_timer()


def test_thermostat_estimate(hass, monkeypatch):
    entity = "climate.floor"
    item = Furniture("m", "home", "thermostat", 50, 50)
    runtime = _scene(hass, monkeypatch, [item], bind={"m": (entity, "heat", 1)})
    for extra, expected in [
        ({}, True),
        ({"hvac_action": None}, False),
        ({"hvac_action": "idle"}, False),
        ({"current_temperature": "18"}, False),
        ({"current_temperature": 23}, False),
        ({"temperature": float("nan")}, False),
    ]:
        hass.states.async_set(
            entity, "heat", {"temperature": 22, "current_temperature": 18, **extra}
        )
        assert (
            runtime._apartment_snapshot(NOON)["bindings"][KEY]["heating_inferred"]
            == expected
        )
        assert (
            runtime._device_activity(item, hass.states.get(entity)) == "warm_floor"
        ) == expected


def test_water_contact_is_shared_by_one_person(hass, monkeypatch):
    from .test_appliance_objects import _views
    from .test_coping import HOMEBODY, _person

    add = device(hass)
    switch = add("switch", "water")
    sensor = add("binary_sensor", "outlet", None, "opening")
    hass.states.async_set(sensor, "on", {"device_class": "opening"}, timestamp=NOON - 2)
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "water_purifier", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
        bind={"m": (switch, "off", 1)},
    )
    runtime._watch_light()
    runtime._light_listener()
    runtime._light_listener = None
    assert sum(v["activity"] == "drink" for v in _views(runtime).values()) == 1
    assert not any(
        v["activity"] == "drink" for v in _views(runtime, NOON + 301).values()
    )
    runtime.apartment.bindings[KEY] = sensor
    runtime._watch_light()
    runtime._light_listener()
    runtime._light_listener = None
    assert sum(v["activity"] == "drink" for v in _views(runtime).values()) == 1


def test_same_load_is_not_reassigned(hass, monkeypatch):
    from .test_coping import HOMEBODY, _person

    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
        bind={"m": ("sensor.a", "end", 5)},
    )
    cycle = runtime._cycles[KEY]
    runtime._evaluate_residents(NOON, {"home"}, update_plan=False)
    assert cycle.owner is None
    runtime._advance_world(NOON)
    owner = cycle.owner
    assert owner in ("a", "b")
    assert not cycle.may_unload("b" if owner == "a" else "a", NOON + 5)
    assert not cycle.may_unload(owner, NOON + 111)
    runtime._commit_unloading([], NOON + 10)
    assert not cycle.may_unload(owner, NOON + 11)
    cycle.reading(NOON + 20, "running")
    cycle.finish(NOON + 40)
    assert cycle.may_unload(owner, NOON + 41)


def test_unrelated_enum_cannot_mask_cycle():
    from custom_components.homelife.device_roles import classify

    assert (
        classify("sensor", "enum", "program", ["cotton", "wool"], "washer", True)
        is None
    )


async def test_power_only_switch_and_release(hass, monkeypatch):
    from homeassistant.util import dt as dt_util

    from custom_components.homelife.cycles import current

    add = device(hass, "plug")
    switch = add("switch", "laundry")
    power = add("sensor", "meter", None, "power")
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        bind={"m": (switch, "on", 1)},
    )
    runtime._watch_light()
    now = dt_util.utcnow().timestamp()
    try:
        assert current(runtime, KEY, now) == "running"
        hass.states.async_set(
            power, "0.015", {"unit_of_measurement": "kW", "device_class": "power"}
        )
        await hass.async_block_till_done()
        cycle = runtime._cycles[KEY]
        assert current(runtime, KEY, now) is None
        assert list(cycle.deadlines(now)) == [cycle.since + 120]
        cycle.advance(cycle.since + 120)
        assert current(runtime, KEY, now + 121) == "running"
        runtime.apartment.bindings.clear()
        runtime._watch_light()
        assert KEY not in runtime._cycles and power not in runtime._bound_entities
    finally:
        if runtime._light_listener:
            runtime._light_listener()
        if runtime._timer:
            runtime._timer()
