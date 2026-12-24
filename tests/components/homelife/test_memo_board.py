"""A memo board that follows a to-do list (HA-11)."""

import json
import logging
import uuid
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from homeassistant.core import ServiceRegistry, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.util import dt as dt_util

from custom_components.homelife import air, feelings
from custom_components.homelife import apartment as apartment_module
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
)
from custom_components.homelife.const import SIGNAL_ROOM, TOGGLEABLE_ENTITY_DOMAINS
from custom_components.homelife.diagnostic_world import observe
from custom_components.homelife.hazards import LOOK
from custom_components.homelife.memo import (
    QUIET_SECONDS,
    TAKE,
    TAKE_SECONDS,
    TAKE_WAIT,
    pretend_notes,
)
from custom_components.homelife.plants import CHECK
from custom_components.homelife.room import PUBLISH_DEBOUNCE
from custom_components.homelife.routine import next_routine_wake

from .helpers import _advance, _set_state
from .test_air_quality import (
    CO2,
    CO2_B,
    meter,
    picking,
    pinned_person,
    pot,
    refresh,
    run,
    soil,
)

LIST = "todo.pantry_list"
NAME = "Very Private List Name"
ITEM = "very private item: oat milk"
MOMENT = datetime(2026, 11, 4, 20, 0, tzinfo=UTC)


@pytest.fixture
async def clock(hass, entry, freezer):
    freezer.move_to(MOMENT)
    await _set_state(hass, "on")  # a lit room: nobody is busy coping with the dark
    # No window bird or parcel: whether one comes depends on the random world ID.
    entry.runtime_data.events.offer = lambda *args, **kwargs: None
    return freezer


async def put(hass, value, entity=LIST, **extra):
    hass.states.async_set(
        entity,
        str(value),
        {"friendly_name": NAME, "items": [ITEM], "summary": ITEM, **extra},
    )
    await hass.async_block_till_done()


def person(runtime, name="Ana", kind="person_casual"):
    for item_id, item in list(runtime.apartment.furniture.items()):
        if item.kind != "memo_board" and (
            item.room_id != "home" or item.kind == "desk"
        ):
            del runtime.apartment.furniture[item_id]
    before = set(runtime.apartment.residents)
    runtime.async_add_resident(name, kind, "home")
    (who,) = set(runtime.apartment.residents) - before
    member = runtime.apartment.residents[who]
    member.energy = member.hunger = member.fun = 100
    return who


def board(runtime, item_id="board"):
    item = runtime.apartment.furniture[item_id] = Furniture(
        item_id, "home", "memo_board", 40, 10
    )
    return item


async def linked(hass, runtime, value=5, entity=LIST, item_id="board"):
    item = board(runtime, item_id)
    await put(hass, value, entity=entity)
    runtime.async_bind_object("furniture", item.id, entity)
    await hass.async_block_till_done()
    return item


def now():
    return dt_util.utcnow().timestamp()


def views(runtime):
    return {
        view["id"]: view
        for view in runtime._resident_members_snapshot(now(), runtime._lit_rooms())
    }


def doing(runtime, activity=TAKE):
    return [who for who, v in views(runtime).items() if v["activity"] == activity]


def snapshot(runtime):
    return runtime.snapshot(now())["apartment"]


def notes(runtime, item_id="board"):
    (piece,) = [p for p in snapshot(runtime)["furniture"] if p["id"] == item_id]
    return piece["memo_notes"]


@pytest.mark.parametrize(
    ("value", "shown"),
    [
        ("0", 0),
        ("1", 1),
        ("5", 5),
        ("37", 5),
        ("-1", 0),
        ("2.5", 0),
        ("3.0", 0),
        ("nan", 0),
        ("inf", 0),
        ("unknown", 0),
        ("unavailable", 0),
        ("", 0),
        (ITEM, 0),
        ("\u0662", 0),  # a digit that is not ASCII
        ("9" * 200, 0),
    ],
)
async def test_only_a_count_hangs_notes(hass, entry, clock, value, shown):
    runtime = entry.runtime_data
    await linked(hass, runtime, value)
    assert notes(runtime) == shown
    binding = snapshot(runtime)["bindings"]["furniture:board"]
    assert binding["memo_notes"] == shown
    assert binding["state"] in ("ok", "unknown", "unavailable")
    assert ITEM not in json.dumps(snapshot(runtime))


async def test_strange_attributes_do_not_leak_or_break(hass, entry, clock):
    runtime = entry.runtime_data
    await linked(hass, runtime, 12)
    await put(
        hass,
        12,
        unit_of_measurement=ITEM,
        device_class=ITEM,
        temperature={"a": ITEM},
        current_temperature=float("nan"),
        supported_features="x",
    )
    data = snapshot(runtime)
    text = json.dumps(data, allow_nan=False)
    assert ITEM not in text
    assert '"12"' not in text
    binding = data["bindings"]["furniture:board"]
    assert binding["state"] == "ok" and binding["memo_notes"] == 5
    assert "controls" not in binding
    assert "todo" not in TOGGLEABLE_ENTITY_DOMAINS


async def test_unlinked_board_is_pretend_and_quiet(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    board(runtime)
    day = dt_util.as_local(dt_util.utcnow()).date().toordinal()
    assert notes(runtime) == pretend_notes("board", day)
    assert {pretend_notes("board", day + n) for n in range(60)} == {1, 2, 3, 4}
    for _ in range(30):
        clock.tick(3600)
        assert views(runtime)[who]["activity"] != TAKE
    assert "memo_notes" not in json.dumps(runtime._storage_data())


async def test_one_drop_one_person_once(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    person(runtime, "Bo")
    await linked(hass, runtime, 7)
    assert doing(runtime) == []  # the first value after linking
    await put(hass, 4)  # three at once
    took = doing(runtime)
    assert len(took) == 1
    view = views(runtime)[took[0]]
    assert view["furniture_id"] == "board" and view["current_room_id"] == "home"
    await put(hass, 3)  # and another right after
    assert doing(runtime) == took
    clock.tick(TAKE_SECONDS + 1)
    assert doing(runtime) == []
    await put(hass, 2)  # still within the quiet time
    assert doing(runtime) == []
    clock.tick(QUIET_SECONDS + 1)
    await put(hass, 1)
    assert len(doing(runtime)) == 1
    assert who in runtime.apartment.residents


async def test_no_reaction_without_a_drop(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    board(runtime)
    await put(hass, "unavailable")
    runtime.async_bind_object("furniture", "board", LIST)
    hass.states.async_remove(LIST)
    await hass.async_block_till_done()
    await put(hass, 3)  # the first value there is
    assert doing(runtime) == []
    for value in (3, 4, 9, "unavailable", 2, "unknown", 1, "soon", 0):
        await put(hass, value)
        assert doing(runtime) == [], value
    await put(hass, 0, extra_attribute=1)
    assert doing(runtime) == []


async def test_a_new_link_or_a_reload_starts_over(hass, entry, clock):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 8)
    await put(hass, 2, entity="todo.other_list")
    runtime.async_bind_object("furniture", "board", "todo.other_list")
    assert doing(runtime) == []
    await put(hass, 1, entity=LIST)  # no longer watched
    assert doing(runtime) == []
    assert await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    runtime = entry.runtime_data
    runtime.events.offer = lambda *args, **kwargs: None
    assert doing(runtime) == []
    await put(hass, 0, entity="todo.other_list")
    assert len(doing(runtime)) == 1


@pytest.mark.parametrize("back", [5, "unavailable"])
async def test_a_drop_that_did_not_last_is_forgotten(hass, entry, clock, back):
    runtime = entry.runtime_data
    person(runtime)
    await linked(hass, runtime, 5)
    await put(hass, 4)
    await put(hass, back)  # before anybody was shown it
    assert doing(runtime) == []


async def test_nobody_free_in_time_drops_it(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 5)
    member = runtime.apartment.residents[who]
    member.energy = 5
    await put(hass, 4)
    assert doing(runtime) == []
    clock.tick(TAKE_WAIT + 1)
    member.energy = 100
    member.planned_activity = None
    assert doing(runtime) == []
    assert not any(w["due"] for w in runtime._memo_watch.values())


async def test_waits_a_little_for_somebody(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 5)
    member = runtime.apartment.residents[who]
    member.energy = 5
    await put(hass, 4)
    assert doing(runtime) == []
    clock.tick(TAKE_WAIT / 2)
    member.energy = 100
    member.planned_activity = None
    assert doing(runtime) == [who]


@pytest.mark.parametrize("kind", ["cat", "dog", "robot", "mori"])
async def test_only_people(hass, entry, clock, kind):
    runtime = entry.runtime_data
    person(runtime, "Pip", kind)
    await linked(hass, runtime, 5)
    await put(hass, 4)
    assert doing(runtime) == []


async def test_safety_and_plants_come_first_and_nobody_is_covered(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    runtime.apartment.furniture["pot"] = Furniture("pot", "home", "plant", 70, 40)
    runtime.apartment.furniture["sink"] = Furniture("sink", "home", "rug", 70, 70)
    hass.states.async_set(
        "sensor.soil",
        "50",
        {"device_class": "moisture", "unit_of_measurement": "%"},
    )
    hass.states.async_set("binary_sensor.leak", "off", {"device_class": "moisture"})
    runtime.async_bind_object("furniture", "pot", "sensor.soil")
    runtime.async_bind_object("furniture", "sink", "binary_sensor.leak")
    await linked(hass, runtime, 5)
    hass.states.async_set(
        "sensor.soil", "10", {"device_class": "moisture", "unit_of_measurement": "%"}
    )
    hass.states.async_set("binary_sensor.leak", "on", {"device_class": "moisture"})
    await hass.async_block_till_done()
    await put(hass, 4)
    assert views(runtime)[who]["activity"] == LOOK
    clock.tick(25)
    assert views(runtime)[who]["activity"] == CHECK
    clock.tick(31)
    assert views(runtime)[who]["activity"] == TAKE

    # A pot drying while they stand at the board waits for them.
    await put(hass, 4)
    runtime._soil_checks.clear()
    assert views(runtime)[who]["activity"] == TAKE


async def test_quiet_private_and_no_service_call(hass, entry, clock, caplog):
    caplog.set_level(logging.DEBUG)
    runtime = entry.runtime_data
    runtime.diagnostics_enabled = True
    person(runtime)
    await linked(hass, runtime, 41)
    plans = runtime._evaluate_residents(now(), runtime._lit_rooms(), update_plan=False)
    original = ServiceRegistry.async_call
    calls = []

    async def spy(self, *args, **kwargs):
        calls.append(args)
        return await original(self, *args, **kwargs)

    with patch.object(ServiceRegistry, "async_call", spy):
        await put(hass, 39)
        assert doing(runtime)
        runtime._tick(dt_util.utcnow())
        await hass.async_block_till_done()
        observe(runtime, now(), plans, {})
    assert calls == []
    stored = runtime._storage_data()
    bindings = stored["apartment"].pop("bindings")
    assert bindings["furniture:board"] == LIST
    for text in (
        json.dumps(stored),
        json.dumps(runtime.decision_history),
        json.dumps(runtime.memories),
        json.dumps(runtime.journal),
    ):
        for secret in (TAKE, NAME, ITEM, LIST, "memo_notes", '"41"', '"39"'):
            assert secret not in text, secret
    for member in runtime.apartment.residents.values():
        assert member.planned_activity != TAKE
    ours = [r.getMessage() for r in caplog.records if "homelife" in r.name]
    for secret in (TAKE, NAME, ITEM, LIST):
        assert not any(secret in message for message in ours), secret


async def test_look_goes_with_the_board_and_the_link(hass, entry, clock):
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 5)
    await put(hass, 4)
    assert doing(runtime) == [who]
    runtime.async_bind_object("furniture", "board", None)
    assert doing(runtime) == []
    runtime.async_bind_object("furniture", "board", LIST)
    assert doing(runtime) == []
    clock.tick(QUIET_SECONDS + 1)
    await put(hass, 3)
    assert doing(runtime) == [who]
    runtime.async_remove_furniture("board")
    assert doing(runtime) == []
    assert not runtime._memo_boards and not runtime._memo_watch


@pytest.mark.parametrize(
    ("rotation", "dx", "dy"), [(0, 0, 14), (90, -14, 0), (180, 0, -14), (270, 14, 0)]
)
async def test_stands_in_front_of_any_wall(hass, entry, clock, rotation, dx, dy):
    runtime = entry.runtime_data
    who = person(runtime)
    item = await linked(hass, runtime, 5)
    item.x = item.y = 50
    runtime.apartment.rotations[item.id] = rotation
    await put(hass, 4)
    view = views(runtime)[who]
    assert (view["x"], view["y"]) == (50 + dx, 50 + dy)


async def test_end_is_published_on_time(hass, entry, clock, hass_ws_client):
    runtime = entry.runtime_data
    who = person(runtime)
    await linked(hass, runtime, 5)
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "homelife/subscribe"})
    assert (await client.receive_json())["success"]
    await client.receive_json()
    seen = []
    unsubscribe = async_dispatcher_connect(
        hass,
        SIGNAL_ROOM,
        callback(
            lambda data: seen.extend(
                (now(), row["activity"])
                for row in data["apartment"]["residents"]
                if row["id"] == who
            )
        ),
    )
    await _advance(hass, clock, next_routine_wake(now()) - now() + 1)
    started = now()
    await put(hass, 4)
    await _advance(hass, clock, PUBLISH_DEBOUNCE)
    assert seen[-1][1] == TAKE
    await _advance(hass, clock, TAKE_SECONDS - PUBLISH_DEBOUNCE - 1)
    assert seen[-1][1] == TAKE
    await _advance(hass, clock, 2)
    assert seen[-1][1] != TAKE and seen[-1][0] <= started + TAKE_SECONDS + 2
    unsubscribe()
    await hass.async_block_till_done()


async def test_board_is_a_saved_wall_fixture(hass, entry, clock):
    runtime = entry.runtime_data
    assert FURNITURE_SIZES["memo_board"] == (16, 6)
    await linked(hass, runtime, 2)
    runtime.apartment.rotations["board"] = 90
    runtime.apartment.labels["furniture:board"] = "Fridge notes"
    restored = Apartment.restore(runtime.apartment.dump())
    assert restored.furniture["board"].kind == "memo_board"
    assert restored.rotations["board"] == 90
    assert restored.labels["furniture:board"] == "Fridge notes"
    assert restored.bindings["furniture:board"] == LIST


async def test_somebody_staying_in_fresher_air_is_still_shown(hass, entry, clock):
    runtime = entry.runtime_data
    who = pinned_person(runtime)
    with picking(air.MOVE_FRESH):
        await meter(hass, runtime, CO2_B, 600, room="kitchen")
        await meter(hass, runtime, CO2, 2000)
        await run(hass, clock, runtime, 300)
        assert views(runtime)[who]["coping"]["kind"] == air.MOVE_FRESH
        await linked(hass, runtime, 5)
        await put(hass, 4)
        view = views(runtime)[who]
    assert who in runtime._memo_looks
    assert view["activity"] == TAKE and view["furniture_id"] == "board"


async def test_every_chosen_look_is_on_screen(hass, entry, clock):
    runtime = entry.runtime_data
    ids = [uuid.UUID(int=n) for n in range(7, 11)]
    with patch.object(apartment_module, "uuid4", side_effect=ids):
        people = [person(runtime, name) for name in ("Ana", "Bo", "Cy", "Di")]
    choose = feelings.choose_coping

    def coping(level, traits, values, options, key):
        # Two of them leave for better air, the others fan themselves where they are.
        kind = air.MOVE_FRESH if key.split(":")[0] in people[:2] else air.REST
        return kind if kind in options else choose(level, traits, values, options, key)

    shown = set()
    with patch.object(feelings, "choose_coping", coping):
        await meter(hass, runtime, CO2_B, 600, room="kitchen")
        await meter(hass, runtime, CO2, 2000)
        await pot(hass, runtime, 50, room="kitchen")
        runtime.apartment.furniture["sink"] = Furniture("sink", "home", "rug", 70, 70)
        hass.states.async_set("binary_sensor.leak", "off", {"device_class": "moisture"})
        runtime.async_bind_object("furniture", "sink", "binary_sensor.leak")
        item = await linked(hass, runtime, 40)
        item.room_id = "kitchen"  # where the two who left are: they are asked first
        await run(hass, clock, runtime, 300)
        for turn in range(120):
            if turn % 20 == 0:
                await put(hass, 39 - turn // 20)
                await soil(hass, 50)
                await soil(hass, 10 if turn % 40 == 0 else 40)
                hass.states.async_set(
                    "binary_sensor.leak",
                    "on" if turn % 40 == 20 else "off",
                    {"device_class": "moisture"},
                )
                await hass.async_block_till_done()
            screen = views(runtime)
            for looks in (
                runtime._plant_looks,
                runtime._air_looks,
                runtime._memo_looks,
            ):
                for who, look in looks.items():
                    if now() >= look["until"] or who in runtime._looks:
                        continue
                    assert screen[who]["activity"] == look["activity"], (turn, who)
                    shown.add(look["activity"])
            shown.update(LOOK for who in runtime._looks if screen[who])
            await _advance(hass, clock, 20)
            refresh(runtime)
    assert {TAKE, LOOK, "stuffy"} <= shown and shown & {CHECK, "plant_cheer"}, shown
