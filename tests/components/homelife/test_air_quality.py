"""Stuffy air from real CO2 and PM2.5 sensors, and asking to air the room (HA-08)."""

import json
import uuid
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import ServiceRegistry, State
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife import air, creativity, feelings, safety
from custom_components.homelife import apartment as apartment_module
from custom_components.homelife import requests_rules as rules
from custom_components.homelife.apartment import Furniture
from custom_components.homelife.diagnostic_world import observe

from .helpers import _advance, _set_state

MOMENT = datetime(2026, 11, 4, 20, 0, tzinfo=UTC)  # early afternoon at home
MICRO = "\u03bcg/m\u00b3"
NAME = "Very Private Air Name"
CO2 = "sensor.air_one"
PM = "sensor.air_two"
CO2_B = "sensor.air_three"
OUTSIDE = "sensor.air_outside"


@pytest.fixture
async def clock(hass, entry, freezer):
    freezer.move_to(MOMENT)
    await _set_state(hass, "on")
    # No window bird or parcel: whether one comes depends on the random world ID, and
    # an event's participant is rightly not shown minding the air.
    entry.runtime_data.events.offer = lambda *args, **kwargs: None
    return freezer


def now():
    return dt_util.utcnow().timestamp()


def put(hass, entity, value, metric="co2", unit=None, **extra):
    hass.states.async_set(
        entity,
        str(value),
        {
            "device_class": air.DEVICE_CLASSES[metric],
            "unit_of_measurement": unit or ("ppm" if metric == "co2" else MICRO),
            "friendly_name": NAME,
            **extra,
        },
    )


async def change(hass, entity, value, metric="co2"):
    put(hass, entity, value, metric)
    await hass.async_block_till_done()


async def meter(hass, runtime, entity, value, metric="co2", room="home"):
    """Link a sensor and let it change once, so that it is one to believe."""
    item_id = entity.partition(".")[2]
    runtime.apartment.furniture[item_id] = Furniture(item_id, room, "rug", 20, 20)
    await change(hass, entity, value + 1, metric)
    runtime.async_bind_object("furniture", item_id, entity)
    await change(hass, entity, value, metric)


def person(runtime, name="Ana", kind="person_casual"):
    for item_id, item in list(runtime.apartment.furniture.items()):
        if (item.room_id != "home" and item.kind != "rug") or item.kind == "desk":
            del runtime.apartment.furniture[item_id]
    before = set(runtime.apartment.residents)
    runtime.async_add_resident(name, kind, "home")
    (who,) = set(runtime.apartment.residents) - before
    refresh(runtime)
    return who


def refresh(runtime):
    for member in runtime.apartment.residents.values():
        member.energy = member.hunger = member.fun = 100
        member.needs_updated_at = now()


def views(runtime):
    return {
        view["id"]: view
        for view in runtime._resident_members_snapshot(now(), runtime._lit_rooms())
    }


async def live(hass, clock, runtime, seconds, step=60):
    """Ticks of a house where nobody gets hungry or tired; yields after each."""
    for _ in range(seconds // step):
        await _advance(hass, clock, step)
        refresh(runtime)
        yield views(runtime)


async def run(hass, clock, runtime, seconds):
    seen = []
    async for view in live(hass, clock, runtime, seconds):
        seen.append(view)
    return seen


def stuffy(runtime, who):
    entry = runtime.apartment.residents[who].discomfort.get("stuffy")
    return bool(entry and entry["active"])


def picking(kind):
    """Choose this coping whenever it is offered (the real draw is by resident id)."""
    real = feelings.choose_coping

    def choose(level, traits, values, options, key):
        return kind if kind in options else real(level, traits, values, options, key)

    return patch.object(feelings, "choose_coping", choose)


# --------------------------------------------------------------------------- pure


@pytest.mark.parametrize(
    ("metric", "value", "unit", "device_class", "expected"),
    [
        ("co2", "900", "ppm", "carbon_dioxide", 900),
        ("pm25", "12", MICRO, "pm25", 12),
        ("pm25", "12", "\u00b5g/m\u00b3", "pm25", 12),
        ("pm25", "0", MICRO, "pm25", 0),
        ("co2", "0", "ppm", "carbon_dioxide", None),
        ("co2", "5000", "ppm", "carbon_dioxide", None),
        ("pm25", "999", MICRO, "pm25", None),
        ("pm25", "-1", MICRO, "pm25", None),
        ("co2", "900", "mg/m\u00b3", "carbon_dioxide", None),
        ("co2", "900", "ppm", "volatile_organic_compounds_parts", None),
        ("pm25", "12", MICRO, "pm10", None),
        ("co2", "nan", "ppm", "carbon_dioxide", None),
        ("co2", "unavailable", "ppm", "carbon_dioxide", None),
    ],
)
def test_only_a_plausible_value_in_the_right_unit_counts(
    metric, value, unit, device_class, expected
):
    state = State(
        "sensor.x",
        value,
        {"device_class": device_class, "unit_of_measurement": unit},
    )
    assert air.air_value(state, metric) == expected


def test_starts_high_and_needs_a_wider_drop_to_clear():
    for co2, active, expected in (
        (1199, False, ()),
        (1200, False, ("co2",)),
        (1100, False, ()),
        (1100, True, ("co2",)),
        (999, True, ()),
    ):
        assert air.causes({"co2": co2, "pm25": None}, active) == expected
    assert air.causes({"pm25": 35}, False) == ("pm25",)
    assert air.causes({"pm25": 26}, True) == ("pm25",)
    assert air.causes({"pm25": 24}, True) == ()
    assert air.pressure({"co2": 1200}, False) == air.BASE_PRESSURE
    assert air.pressure({"co2": 4000}, False) == 100
    assert air.pressure({"co2": None, "pm25": None}, True) == 0


@pytest.mark.parametrize(
    ("condition", "celsius", "outside", "inside", "allowed"),
    [
        ("sunny", 18, 10, 40, True),
        ("cloudy", 5, 40, 40, True),
        ("windy", 30, 0, 0, True),
        ("rainy", 18, 10, 40, False),
        ("pouring", 18, 10, 40, False),
        ("snowy", 18, 10, 40, False),
        ("fog", 18, 10, 40, False),
        (None, 18, 10, 40, False),
        ("unavailable", 18, 10, 40, False),
        ("sunny", 4.9, 10, 40, False),
        ("sunny", 30.1, 10, 40, False),
        ("sunny", None, 10, 40, False),
        ("sunny", 18, 41, 40, False),
        ("sunny", 18, None, 40, False),
        ("sunny", 18, 10, None, False),
    ],
)
def test_a_window_needs_everything_known_and_mild(
    condition, celsius, outside, inside, allowed
):
    assert air.window_allowed(condition, celsius, outside, inside) is allowed


def test_only_windows_fans_and_purifier_switches_may_be_asked_to_ventilate():
    eligible = safety.eligible_kinds
    assert "ventilate" in eligible("opening:x", "cover", "window", "window")
    for device_class in (None, "blind", "curtain", "shade", "door", "garage", "gate"):
        assert "ventilate" not in eligible("opening:x", "cover", device_class, "window")
    assert "ventilate" not in eligible("furniture:x", "cover", "window", "sofa")
    assert "ventilate" in eligible("furniture:x", "fan", None, "air_purifier")
    assert eligible("furniture:x", "switch", None, "air_purifier") == ("ventilate",)
    assert eligible("furniture:x", "switch", None, "rug") == ()


# ------------------------------------------------------------------------ sensors


async def test_a_value_is_believed_after_a_change_and_until_six_hours(
    hass, entry, clock
):
    runtime = entry.runtime_data
    who = person(runtime)
    runtime.apartment.furniture["m"] = Furniture("m", "home", "rug", 20, 20)
    await change(hass, CO2, 2000)
    runtime.async_bind_object("furniture", "m", CO2)
    reading = lambda: runtime._room_air_readings("co2", now()).get("home")  # noqa: E731
    assert not reading().valid  # never seen to move
    await change(hass, CO2, 2001)
    assert reading().value == 2001
    clock.tick(air.STUCK_SECONDS - 1)
    put(hass, CO2, 2001)  # reported again, but it has not moved
    assert reading().valid
    clock.tick(2)
    assert not reading().valid
    await change(hass, CO2, 1800)
    assert reading().valid
    for broken in ("unavailable", 5000):
        await change(hass, CO2, broken)
        await change(hass, CO2, 1800)  # back with the old number: not yet proof
        assert not reading().valid, broken
        await change(hass, CO2, 1801)
        await change(hass, CO2, 1800)
    assert who


async def test_a_restart_does_not_revive_a_stuck_sensor(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    await meter(hass, runtime, CO2, 2000)
    assert runtime._room_air_readings("co2", now())["home"].valid
    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    runtime = entry.runtime_data
    hass.states.async_set(CO2, "unavailable")
    put(hass, CO2, 2000)  # restored by Home Assistant with a new last_changed
    await hass.async_block_till_done()
    assert not runtime._room_air_readings("co2", now())["home"].valid


# ------------------------------------------------------------------ feeling it


async def test_only_people_feel_stuffy_until_the_air_is_well_clear(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    cat = person(runtime, "Momo", "cat")
    await meter(hass, runtime, CO2, 2000)
    await run(hass, clock, runtime, 900)
    assert stuffy(runtime, who)
    for other in (cat, "mori"):
        assert "stuffy" not in runtime.apartment.residents[other].discomfort
    await change(hass, CO2, 1100)
    await run(hass, clock, runtime, 900)
    assert stuffy(runtime, who)  # not clear enough yet
    await change(hass, CO2, 600)
    await run(hass, clock, runtime, 1800)
    assert not stuffy(runtime, who)


async def test_fanning_is_only_shown_and_nothing_private_is_kept(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    await meter(hass, runtime, CO2, 2345)
    with patch.object(ServiceRegistry, "async_call") as service:
        seen = await run(hass, clock, runtime, 3600)
    service.assert_not_called()
    assert any(view[who]["activity"] == "stuffy" for view in seen)
    member = runtime.apartment.residents[who]
    assert member.planned_activity != "stuffy"
    observe(runtime, now(), [], {})
    kept = json.dumps(
        [
            runtime._storage_data(),
            runtime._storage_data()["journal"],
            list(runtime.decision_history),
        ],
        default=str,
        ensure_ascii=False,
    )
    for secret in (CO2, NAME, "2345", "carbon_dioxide", '"co2"'):
        if secret == CO2:
            # The link itself is the user's own setting.
            kept_without_bindings = kept.replace(f'"furniture:air_one": "{CO2}"', "")
            assert secret not in kept_without_bindings
        else:
            assert secret not in kept, secret


async def test_moves_to_a_clearly_better_room_and_stays(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    with picking(air.MOVE_FRESH):
        await meter(hass, runtime, CO2, 2000)
        await meter(hass, runtime, CO2_B, 600, room="kitchen")
        rooms, moved = [], set()
        async for view in live(hass, clock, runtime, 3600):
            rooms.append(view[who]["current_room_id"])
            moved.add(runtime._air_moved.get(who))
    moved.discard(None)
    assert len(moved) == 1
    assert rooms[-30:] == ["kitchen"] * 30, rooms


async def test_no_ping_pong_when_the_air_keeps_turning_over(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    moved = set()
    with picking(air.MOVE_FRESH):
        await meter(hass, runtime, CO2, 2000)
        await meter(hass, runtime, CO2_B, 600, room="kitchen")
        for turn in range(12):
            here, there = (2000, 600) if turn % 2 == 0 else (600, 2000)
            await change(hass, CO2, here + turn)
            await change(hass, CO2_B, there + turn)
            async for _ in live(hass, clock, runtime, 600):
                moved.add(runtime._air_moved.get(who))
    moved.discard(None)
    times = sorted(moved)
    assert times
    assert all(
        b - a >= air.MOVE_COOLDOWN for a, b in zip(times, times[1:], strict=False)
    )


async def test_someone_who_left_goes_back_to_work_at_their_desk(hass, entry, clock):
    runtime = entry.runtime_data
    # Leisure turns are drawn from the resident id: pin it.
    with patch.object(apartment_module, "uuid4", return_value=uuid.UUID(int=7)):
        who = person(runtime)
    runtime.apartment.furniture["desk"] = Furniture("desk", "home", "desk", 40, 60)
    with (
        picking(air.MOVE_FRESH),
        patch.object(creativity, "work_turn", return_value=False) as turn,
    ):
        await meter(hass, runtime, CO2_B, 600, room="kitchen")
        await meter(hass, runtime, CO2, 2000)
        await run(hass, clock, runtime, 300)
        assert runtime._air_holds[who]["room_id"] == "kitchen"
        turn.return_value = True
        # Which leisure turn may hold a project depends on the resident.
        seen = await run(hass, clock, runtime, 3600)
    assert any(
        (view[who]["activity"], view[who]["current_room_id"]) == ("create", "home")
        for view in seen
    )
    assert who not in runtime._air_holds
    assert len(runtime._air_moved) == 1  # and they do not leave again this time


@pytest.mark.parametrize("other", [None, 1100, 1900])
async def test_an_unknown_or_barely_better_room_is_not_fresher(
    hass, entry, clock, other
):
    runtime = entry.runtime_data
    who = person(runtime)
    with picking(air.MOVE_FRESH):
        await meter(hass, runtime, CO2, 2000)
        if other:
            await meter(hass, runtime, CO2_B, other, room="kitchen")
        await run(hass, clock, runtime, 1800)
    assert stuffy(runtime, who)
    assert who not in runtime._air_moved and who not in runtime._air_holds


async def test_stands_by_a_running_purifier_for_dust_only(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    runtime.apartment.furniture["clean"] = Furniture(
        "clean", "home", "air_purifier", 60, 40
    )
    hass.states.async_set("fan.clean", "on")
    runtime.async_bind_object("furniture", "clean", "fan.clean")
    await meter(hass, runtime, PM, 80, "pm25")
    with picking(air.AIR_CLEAN), patch.object(ServiceRegistry, "async_call") as call:
        seen = await run(hass, clock, runtime, 3600)
        assert any(view[who]["furniture_id"] == "clean" for view in seen)
        hass.states.async_set("fan.clean", "off")
        await hass.async_block_till_done()
        seen = await run(hass, clock, runtime, 1200)
    call.assert_not_called()
    assert all(view[who]["furniture_id"] != "clean" for view in seen)


async def test_good_air_changes_nothing(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    person(runtime, "Bo")
    runtime.apartment.furniture["air_one"] = Furniture("air_one", "home", "rug", 20, 20)

    def plans():
        return [
            runtime._evaluate_residents(
                MOMENT.timestamp() + 55 * slot, {"home"}, update_plan=False
            )
            for slot in range(100)
        ]

    before = plans()
    await meter(hass, runtime, CO2, 600)
    assert plans() == before


# -------------------------------------------------------------------- asking


async def ventilating(hass, entry, clock, *, outside=10, weather="sunny"):
    """A stuffy, dusty room with a closed motor window the user opted in."""
    runtime = entry.runtime_data
    who = person(runtime)
    hass.states.async_set(
        "weather.out", weather, {"temperature": 18, "temperature_unit": "°C"}
    )
    runtime.weather_entity = "weather.out"
    await change(hass, OUTSIDE, outside + 1, "pm25")
    runtime.request_settings["outdoor_pm25_entity"] = OUTSIDE
    opening = next(
        (
            item_id
            for item_id, item in runtime.apartment.openings.items()
            if item.room_id == "home" and item.kind == "window"
        ),
        None,
    ) or runtime.async_add_opening("home", "n", 1, "window")
    key = f"opening:{opening}"
    hass.states.async_set(
        "cover.pane", "closed", {"device_class": "window", "supported_features": 3}
    )
    runtime.async_bind_object("opening", opening, "cover.pane")
    await change(hass, OUTSIDE, outside, "pm25")
    await meter(hass, runtime, PM, 80, "pm25")
    runtime.apartment.requestable[key] = ["ventilate"]
    runtime.request_settings["quiet_hours"] = ["00:00", "00:00"]
    return runtime, who, key


def asked(runtime):
    return [r for r in runtime.requests if r["kind"] == "ventilate"]


async def test_asks_for_the_window_and_opens_it_only_when_approved(hass, entry, clock):
    with patch.object(rules, "is_chosen", return_value=True):
        runtime, who, key = await ventilating(hass, entry, clock)
        with patch.object(
            ServiceRegistry, "async_call", new_callable=AsyncMock
        ) as call:
            await run(hass, clock, runtime, 2400)
            [request] = asked(runtime)
            assert request["object_key"] == key
            assert request["purpose"] == {"axis": "air"}
            assert request["message"]["key"] == "request_ventilate_window"
            call.assert_not_called()
            kept = json.dumps(
                [
                    runtime.requests,
                    runtime._storage_data()["journal"],
                    runtime.decision_history,
                ],
                default=str,
            )
            for secret in (NAME, PM, OUTSIDE):
                assert secret not in kept
            await runtime.async_apply_request(request["id"], user_id="u", context=None)
    call.assert_awaited_once()
    assert call.await_args.args == ("cover", "open_cover", {"entity_id": "cover.pane"})


@pytest.mark.parametrize("turn", ["rain", "outside_dust", "unbound", "no_outside"])
async def test_approval_after_things_changed_is_refused(hass, entry, clock, turn):
    with patch.object(rules, "is_chosen", return_value=True):
        runtime, _, key = await ventilating(hass, entry, clock)
        await run(hass, clock, runtime, 2400)
    [request] = asked(runtime)
    assert request["state"] == "pending"
    if turn == "rain":
        hass.states.async_set(
            "weather.out", "rainy", {"temperature": 18, "temperature_unit": "°C"}
        )
    elif turn == "outside_dust":
        put(hass, OUTSIDE, 300, "pm25")
    elif turn == "no_outside":
        hass.states.async_set(OUTSIDE, "unavailable")
    else:
        del runtime.apartment.bindings[key]
    await hass.async_block_till_done()
    with (
        patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call,
        pytest.raises(HomeAssistantError),
    ):
        await runtime.async_apply_request(request["id"], user_id="u", context=None)
    call.assert_not_called()


@pytest.mark.parametrize(
    ("outside", "weather"), [(300, "sunny"), (10, "rainy"), (10, "snowy")]
)
async def test_no_window_request_when_outside_is_no_good(
    hass, entry, clock, outside, weather
):
    with patch.object(rules, "is_chosen", return_value=True):
        runtime, who, _ = await ventilating(
            hass, entry, clock, outside=outside, weather=weather
        )
        await run(hass, clock, runtime, 2400)
    assert stuffy(runtime, who)
    assert not asked(runtime)


@pytest.mark.parametrize(
    ("domain", "metric", "expected"),
    [
        ("fan", "pm25", "request_ventilate_purifier"),
        ("switch", "pm25", "request_ventilate_purifier"),
        ("fan", "co2", None),
        ("switch", "co2", None),
    ],
)
async def test_a_purifier_is_asked_for_dust_and_never_for_co2(
    hass, entry, clock, domain, metric, expected
):
    runtime = entry.runtime_data
    person(runtime)
    entity = f"{domain}.clean"
    runtime.apartment.furniture["clean"] = Furniture(
        "clean", "home", "air_purifier", 60, 40
    )
    hass.states.async_set(entity, "off")
    runtime.async_bind_object("furniture", "clean", entity)
    if metric == "co2":
        await meter(hass, runtime, CO2, 2000)
    else:
        await meter(hass, runtime, PM, 80, "pm25")
    runtime.apartment.requestable["furniture:clean"] = ["ventilate"]
    runtime.request_settings["quiet_hours"] = ["00:00", "00:00"]
    with patch.object(rules, "is_chosen", return_value=True):
        await run(hass, clock, runtime, 2400)
    assert [r["message"]["key"] for r in asked(runtime)] == (
        [expected] if expected else []
    )


async def test_outdoor_sensor_setting(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    put(hass, OUTSIDE, 10, "pm25")

    async def send(value):
        await client.send_json_auto_id(
            {"type": "homelife/set_request_settings", "outdoor_pm25_entity": value}
        )
        return await client.receive_json()

    assert (await send(OUTSIDE))["success"]
    assert entry.runtime_data.request_settings["outdoor_pm25_entity"] == OUTSIDE
    for bad in ("light.x", "binary_sensor.air"):
        assert not (await send(bad))["success"], bad
    hass.states.async_set("sensor.t", "20", {"device_class": "temperature"})
    await client.send_json_auto_id({"type": "homelife/request_settings"})
    result = (await client.receive_json())["result"]
    assert [c["entity_id"] for c in result["outdoor_pm25_candidates"]] == [OUTSIDE]
    assert (await send(None))["success"]
    assert entry.runtime_data.request_settings["outdoor_pm25_entity"] is None


# ------------------------------------------------------- together with other looks


SOIL = "sensor.soil"


async def pot(hass, runtime, value, room="home"):
    runtime.apartment.furniture["pot"] = Furniture("pot", room, "plant", 40, 40)
    await soil(hass, value)
    runtime.async_bind_object("furniture", "pot", SOIL)
    await hass.async_block_till_done()


async def soil(hass, value):
    hass.states.async_set(
        SOIL, str(value), {"device_class": "moisture", "unit_of_measurement": "%"}
    )
    await hass.async_block_till_done()


def pinned_person(runtime):
    with patch.object(apartment_module, "uuid4", return_value=uuid.UUID(int=7)):
        return person(runtime)


@pytest.mark.parametrize(
    ("before", "after", "activity"),
    [(50, 10, "check_soil"), (10, 40, "plant_cheer")],
)
async def test_a_plant_look_in_the_room_moved_to_is_shown(
    hass, entry, clock, before, after, activity
):
    runtime = entry.runtime_data
    who = pinned_person(runtime)
    with picking(air.MOVE_FRESH):
        await meter(hass, runtime, CO2_B, 600, room="kitchen")
        await pot(hass, runtime, 50, room="kitchen")
        await meter(hass, runtime, CO2, 2000)
        await run(hass, clock, runtime, 300)
        assert views(runtime)[who]["coping"]["kind"] == air.MOVE_FRESH
        await soil(hass, before)
        await soil(hass, after)
        chosen = False
        for _ in range(40):
            view = views(runtime)[who]
            if look := runtime._plant_looks.get(who):
                chosen = chosen or look["activity"] == activity
                assert view["activity"] == look["activity"]
                assert view["furniture_id"] == "pot"
            await _advance(hass, clock, 20)
            refresh(runtime)
    assert chosen


@pytest.mark.parametrize("shown", ["stuffy", "fresh_air"])
@pytest.mark.parametrize(("before", "after"), [(50, 10), (30, 45)])
async def test_someone_minding_the_air_is_not_taken_for_a_plant(
    hass, entry, clock, shown, before, after
):
    runtime = entry.runtime_data
    who = pinned_person(runtime)
    await pot(hass, runtime, before)
    with picking(air.AIR_CLEAN if shown == "fresh_air" else air.REST):
        if shown == "fresh_air":
            runtime.apartment.furniture["clean"] = Furniture(
                "clean", "home", "air_purifier", 60, 40
            )
            hass.states.async_set("fan.clean", "on")
            runtime.async_bind_object("furniture", "clean", "fan.clean")
            await meter(hass, runtime, PM, 80, "pm25")
        else:
            await meter(hass, runtime, CO2, 2000)
    assert views(runtime)[who]["activity"] == shown
    await soil(hass, after)
    assert views(runtime)[who]["activity"] == shown
    assert who not in runtime._plant_looks
    assert not runtime._soil_checks
    if after > before:
        assert runtime._cheers  # still waiting for somebody free
    # Once they are done with the air, the plant gets its turn.
    seen = [view async for view in live(hass, clock, runtime, 200, step=20)]
    assert any(view[who]["activity"] in ("check_soil", "plant_cheer") for view in seen)
