"""Undo and redo floor plan edits (SPACE-04)."""

import pytest
from homeassistant.const import STATE_OFF

from custom_components.homelife.apartment import Furniture
from custom_components.homelife.layout_history import LIMIT
from custom_components.homelife.wall_move import wall_segment

from .helpers import LIGHT, _command, _room


def _plan(entry):
    """What is saved of the plan. The lamp stands outside the apartment's dump."""
    runtime = entry.runtime_data
    return (
        runtime.apartment.dump(),
        runtime.lamp_room_id,
        runtime.lamp_position,
        runtime.lamp_hidden,
        runtime.onboarding.light_id,
        runtime.onboarding.state,
    )


async def _ok(client, action, **data):
    response = await _command(client, action, **data)
    assert response["success"], (action, response)
    return response["result"]


async def _error(client, action, **data):
    response = await _command(client, action, **data)
    assert not response["success"], (action, response)
    return response["error"]["message"]


async def _history(client, history_id, direction):
    await _ok(
        client, "apply_layout_history", history_id=history_id, direction=direction
    )


def _make_room(entry):
    """The starter bed and desk stand where these edits want to put things."""
    for item_id in ("starter_bed", "starter_desk"):
        del entry.runtime_data.apartment.furniture[item_id]


async def _prepare(hass, entry, client):
    """A home with something of every recorded kind for the commands to touch."""
    _make_room(entry)
    hass.states.async_set("switch.sofa", STATE_OFF)
    window = (
        await _ok(
            client,
            "add_opening",
            room_id="home",
            side="west",
            offset=1,
            kind="window",
        )
    )["opening_id"]
    await _ok(client, "set_window_shade", opening_id=window, shade="curtain")
    sofa = (
        await _ok(
            client, "add_furniture", room_id="home", kind="side_table", x=20, y=20
        )
    )["item_id"]
    apartment = entry.runtime_data.apartment
    apartment.set_binding("opening", window, "cover.window")
    apartment.set_binding("shade", f"{window}:curtain", "cover.curtain")
    apartment.set_binding("furniture", sofa, "switch.sofa")
    apartment.requestable[f"opening:{window}"] = ["open"]
    apartment.labels[f"opening:{window}"] = "Sunny"
    light = (
        await _ok(client, "add_fixture", room_id="home", x=35, y=40, entity_id=LIGHT)
    )["light_id"]
    apartment.labels[f"fixture:{light}"] = "Ceiling"
    await _ok(client, "move_lamp", room_id="home", x=70, y=30)
    end = (await _ok(client, "add_space", anchor="hall", kind="living", side="north"))[
        "room_id"
    ]
    return {"window": window, "light": light, "end": end}


def _end_room(entry, made):
    spaces = entry.runtime_data.apartment.spaces
    space, kitchen = spaces[made["end"]], spaces["kitchen"]
    return {
        "room_id": made["end"],
        "anchor": "kitchen",
        "side": "east",
        "offset": 0,
        "expected_x": space.x,
        "expected_y": space.y,
        "target_x": kitchen.x + kitchen.width,
        "target_y": kitchen.y,
    }


def _kitchen_wall(entry, made):
    spaces = entry.runtime_data.apartment.spaces
    return {
        "room_id": "home",
        "side": "east",
        "delta": -1,
        "expected": {
            key: [room.x, room.y, room.width, room.height]
            for key in wall_segment(spaces, "home", "east")
            for room in (spaces[key],)
        },
    }


def _wall_door(entry):
    door = entry.runtime_data.apartment.doors[0]
    return {"x": door.x, "y": door.y, "axis": door.axis}


COMMANDS = {
    "add_space": lambda entry, made: {
        "anchor": "home",
        "kind": "bathroom",
        "side": "south",
    },
    "resize_space": lambda entry, made: {
        "room_id": "home",
        "width": 5,
        "height": 4,
        "sides": ["west", "south"],
    },
    "move_space": _end_room,
    "move_wall": _kitchen_wall,
    "add_opening": lambda entry, made: {
        "room_id": "home",
        "side": "south",
        "offset": 1,
        "kind": "window",
    },
    "move_opening": lambda entry, made: {
        "opening_id": made["window"],
        "room_id": "home",
        "side": "south",
        "offset": 0,
    },
    "remove_opening": lambda entry, made: {"opening_id": made["window"]},
    "set_window_shade": lambda entry, made: {
        "opening_id": made["window"],
        "shade": None,
    },
    "move_door": lambda entry, made: {
        **_wall_door(entry),
        "room_id": "home",
        "side": "east",
        "offset": 0,
    },
    "add_fixture": lambda entry, made: {"room_id": "kitchen", "x": 50, "y": 50},
    "move_fixture": lambda entry, made: {
        "light_id": made["light"],
        "room_id": "kitchen",
        "x": 60,
        "y": 70,
    },
    "remove_fixture": lambda entry, made: {"light_id": made["light"]},
    "move_lamp": lambda entry, made: {"room_id": "home", "x": 60, "y": 80},
    "remove_lamp": lambda entry, made: {},
    "set_space_kind": lambda entry, made: {"room_id": "kitchen", "kind": "study"},
}


@pytest.mark.parametrize("command", COMMANDS)
async def test_undo_and_redo_restore_the_saved_plan(
    hass, entry, hass_ws_client, command
):
    """Every recorded command, there and back and there again."""
    client = await hass_ws_client()
    made = await _prepare(hass, entry, client)
    before = _plan(entry)
    result = await _ok(client, command, **COMMANDS[command](entry, made))
    after = _plan(entry)
    assert after != before
    history_id = result["history_id"]

    calls = []
    hass.bus.async_listen("call_service", calls.append)
    await _history(client, history_id, "undo")
    assert _plan(entry) == before
    await _history(client, history_id, "redo")
    assert _plan(entry) == after
    await _history(client, history_id, "undo")
    assert _plan(entry) == before
    await hass.async_block_till_done()
    assert calls == []


async def test_opening_a_wall_undoes_the_door_color_and_the_wall_fixture(
    hass, entry, hass_ws_client
):
    """The door that gave way keeps its color and the moved fixture goes back."""
    client = await hass_ws_client()
    _make_room(entry)
    apartment = entry.runtime_data.apartment
    door = next(d for d in apartment.doors if set(d.rooms) == {"home", "hall"})
    apartment.set_door_finish(door.x, door.y, door.axis, "oak")
    apartment.furniture["t"] = Furniture("t", "home", "thermostat", 97, 30)
    apartment.rotations["t"] = 90
    before = _plan(entry)

    def doors():
        return [d for d in apartment.doors if set(d.rooms) == {"home", "hall"}]

    def fixture():
        item = apartment.furniture["t"]
        return (item.x, item.y, apartment.rotations.get("t", 0))

    calls = []
    hass.bus.async_listen("call_service", calls.append)
    result = await _ok(
        client,
        "set_wall_open",
        room_id="home",
        side="east",
        offsets=[0, 1, 2],
        open=True,
    )
    after = _plan(entry)
    assert doors() == []
    assert fixture() != (97, 30, 90)

    await _history(client, result["history_id"], "undo")
    assert _plan(entry) == before
    assert [d.color for d in doors()] == ["oak"]
    assert fixture() == (97, 30, 90)
    await _history(client, result["history_id"], "redo")
    assert _plan(entry) == after
    await hass.async_block_till_done()
    assert calls == []


async def test_remove_door_undo_and_redo(hass, entry, hass_ws_client):
    """A doorway can only go where another way remains."""
    client = await hass_ws_client()
    await _ok(client, "add_space", anchor="home", kind="living", side="north")
    living = list(entry.runtime_data.apartment.spaces)[-1]
    await _ok(client, "add_space", anchor=living, kind="bathroom", side="east")
    apartment = entry.runtime_data.apartment
    apartment.add_opening("home", "north", 0, "door")
    await hass.async_block_till_done()
    door = next(d for d in apartment.doors if set(d.rooms) == {"home", living})
    before = _plan(entry)
    result = await _ok(client, "remove_door", x=door.x, y=door.y, axis=door.axis)
    after = _plan(entry)
    await _history(client, result["history_id"], "undo")
    assert _plan(entry) == before
    await _history(client, result["history_id"], "redo")
    assert _plan(entry) == after


async def test_resize_brings_the_lamp_and_ceiling_light_back(
    hass, entry, hass_ws_client
):
    """The lamp is not in the apartment, yet moves with a resize and with its undo."""
    client = await hass_ws_client()
    _make_room(entry)
    light = (await _ok(client, "add_fixture", room_id="home", x=80, y=80))["light_id"]
    await _ok(client, "move_lamp", room_id="home", x=80, y=60)
    runtime = entry.runtime_data
    result = await _ok(
        client,
        "resize_space",
        room_id="home",
        width=5,
        height=3,
        sides=["west", "south"],
    )
    moved = runtime.lamp_position
    assert moved != (80, 60)
    assert (runtime.apartment.lights[light].x,) != (80,)
    await _history(client, result["history_id"], "undo")
    assert runtime.lamp_position == (80, 60)
    assert (runtime.apartment.lights[light].x, runtime.apartment.lights[light].y) == (
        80,
        80,
    )
    await _history(client, result["history_id"], "redo")
    assert runtime.lamp_position == moved


@pytest.mark.parametrize(
    "change",
    [
        lambda runtime: setattr(runtime, "lamp_position", (30, 30)),
        lambda runtime: setattr(runtime.apartment.furniture["starter_chair"], "x", 33),
        lambda runtime: runtime.apartment.labels.update(
            {"furniture:starter_chair": "Mine"}
        ),
    ],
    ids=["lamp", "furniture", "name"],
)
async def test_a_change_from_another_screen_refuses_and_changes_nothing(
    hass, entry, hass_ws_client, change
):
    client = await hass_ws_client()
    _make_room(entry)
    await _ok(client, "move_lamp", room_id="home", x=70, y=30)
    result = await _ok(
        client, "resize_space", room_id="home", width=4, height=3, sides=["west"]
    )
    change(entry.runtime_data)
    before = _plan(entry)
    for direction in ("undo", "redo"):
        assert (
            await _error(
                client,
                "apply_layout_history",
                history_id=result["history_id"],
                direction=direction,
            )
            == "layout_changed"
        )
        assert _plan(entry) == before


async def test_names_finishes_and_self_changing_values_are_kept(
    hass, entry, hass_ws_client
):
    """What is not recorded neither blocks an undo nor is taken back by it."""
    client = await hass_ws_client()
    light = (await _ok(client, "add_fixture", room_id="home", x=35, y=40))["light_id"]
    added = await _ok(client, "add_space", anchor="hall", kind="living", side="north")
    room_id = added["room_id"]
    runtime = entry.runtime_data
    apartment = runtime.apartment
    result = await _ok(
        client, "resize_space", room_id="home", width=4, height=3, sides=["west"]
    )
    apartment.rename_space("home", "Den")
    apartment.set_room_finishes("home", "sage", "oak")
    apartment.set_furniture_finish("starter_chair", "navy", "satin")
    apartment.lights[light].on = True
    apartment.bowls["starter_chair"] = 10
    await _history(client, result["history_id"], "undo")
    home = apartment.spaces["home"]
    assert (home.width, home.name, home.wallpaper) == (3, "Den", "sage")
    assert apartment.furniture["starter_chair"].color == "navy"
    assert apartment.lights[light].on is True
    assert apartment.bowls["starter_chair"] == 10

    # A room recreated by redo has the name it had when the undo took it away.
    apartment.rename_space(room_id, "Studio")
    await _history(client, added["history_id"], "undo")
    assert room_id not in apartment.spaces
    await _history(client, added["history_id"], "redo")
    assert apartment.spaces[room_id].name == "Studio"


async def test_undoing_a_new_room_sends_its_resident_home(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    result = await _ok(client, "add_space", anchor="hall", kind="living", side="north")
    apartment = entry.runtime_data.apartment
    member = apartment.residents["mori"]
    member.room_id = result["room_id"]
    member.refuge = None
    await _history(client, result["history_id"], "undo")
    assert member.room_id == "home"
    assert result["room_id"] not in apartment.spaces


async def test_undoing_a_new_room_with_furniture_is_refused(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    result = await _ok(client, "add_space", anchor="hall", kind="living", side="north")
    await _ok(
        client,
        "add_furniture",
        room_id=result["room_id"],
        kind="side_table",
        x=50,
        y=50,
    )
    before = _plan(entry)
    assert (
        await _error(
            client,
            "apply_layout_history",
            history_id=result["history_id"],
            direction="undo",
        )
        == "layout_changed"
    )
    assert _plan(entry) == before


async def test_furniture_edits_and_layout_edits_undo_in_turn(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    start = _plan(entry)
    resized = await _ok(
        client, "resize_space", room_id="home", width=4, height=3, sides=["west"]
    )
    room = await _room(await hass_ws_client())
    item = next(
        piece
        for piece in room["apartment"]["furniture"]
        if piece["id"] == "starter_chair"
    )
    before = {
        "color": "default",
        "material": "default",
        **item,
        "rotation": 0,
        "label": "",
        "entity_id": None,
    }
    for desired in ({**before, "x": before["x"] - 10}, None):
        current = before if desired else {**before, "x": before["x"] - 10}
        await _ok(
            client,
            "apply_furniture_history",
            item_id=item["id"],
            expected=current,
            desired=desired,
        )
    moved = {**before, "x": before["x"] - 10}
    for expected, desired in ((None, moved), (moved, before)):
        await _ok(
            client,
            "apply_furniture_history",
            item_id=item["id"],
            expected=expected,
            desired=desired,
        )
    await _history(client, resized["history_id"], "undo")
    assert _plan(entry) == start


async def test_a_removed_link_returns_even_if_its_entity_is_gone(
    hass, entry, hass_ws_client
):
    """As with deleted furniture, a recreated link does not need the entity."""
    client = await hass_ws_client()
    hass.states.async_set("switch.lamp", STATE_OFF)
    made = await _prepare(hass, entry, client)
    apartment = entry.runtime_data.apartment
    result = await _ok(client, "remove_opening", opening_id=made["window"])
    hass.states.async_remove("cover.window")
    await _history(client, result["history_id"], "undo")
    assert apartment.bindings[f"opening:{made['window']}"] == "cover.window"
    await _history(client, result["history_id"], "redo")
    assert f"opening:{made['window']}" not in apartment.bindings


async def test_a_refused_or_idle_command_leaves_no_record(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    home = entry.runtime_data.apartment.spaces["home"]
    before = _plan(entry)
    assert (
        await _ok(
            client, "resize_space", room_id="home", width=home.width, height=home.height
        )
        is None
    )
    assert (
        await _error(client, "add_space", anchor="home", kind="living", side="east")
        == "room_overlap"
    )
    assert _plan(entry) == before


async def test_a_busy_light_refuses_undoing_a_light(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    result = await _ok(client, "add_fixture", room_id="home", x=35, y=40)
    before = _plan(entry)
    entry.runtime_data._command_running = True
    assert (
        await _error(
            client,
            "apply_layout_history",
            history_id=result["history_id"],
            direction="undo",
        )
        == "light_busy"
    )
    assert _plan(entry) == before


async def test_records_are_capped_cleared_and_not_saved(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    _make_room(entry)
    ids = [
        (await _ok(client, "move_lamp", room_id="home", x=20 + step, y=30))[
            "history_id"
        ]
        for step in range(LIMIT + 1)
    ]
    assert (
        await _error(
            client, "apply_layout_history", history_id=ids[0], direction="undo"
        )
        == "layout_history_gone"
    )
    await _history(client, ids[-1], "undo")

    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    client = await hass_ws_client()
    assert (
        await _error(
            client, "apply_layout_history", history_id=ids[-2], direction="undo"
        )
        == "layout_history_gone"
    )

    kept = await _ok(client, "add_fixture", room_id="home", x=35, y=40)
    room = await _ok(client, "add_space", anchor="hall", kind="living", side="north")
    await _ok(client, "remove_space", room_id=room["room_id"])
    assert (
        await _error(
            client,
            "apply_layout_history",
            history_id=kept["history_id"],
            direction="undo",
        )
        == "layout_history_gone"
    )


async def _two_colored_doors(entry, client):
    """Two doorways between the bedroom and the hallway, painted differently."""
    apartment = entry.runtime_data.apartment
    first, second = apartment.doors
    await _ok(client, "add_opening", room_id="hall", side="east", offset=0, kind="door")
    for door, color in ((first, "navy"), (second, "sage")):
        await _ok(
            client, "set_door_finish", x=door.x, y=door.y, axis=door.axis, color=color
        )
    second = apartment.doors[1]
    await _ok(
        client,
        "move_door",
        x=second.x,
        y=second.y,
        axis=second.axis,
        room_id="home",
        side="east",
        offset=0,
    )
    assert [set(door.rooms) for door in apartment.doors] == [{"home", "hall"}] * 2


def _spot(door):
    return {"x": door.x, "y": door.y, "axis": door.axis}


DOOR_EDITS = {
    "move_first": lambda doors: (
        "move_door",
        {**_spot(doors[0]), "room_id": "home", "side": "east", "offset": 1},
    ),
    "move_second": lambda doors: (
        "move_door",
        {**_spot(doors[1]), "room_id": "home", "side": "east", "offset": 1},
    ),
    "remove_first": lambda doors: ("remove_door", _spot(doors[0])),
    "remove_second": lambda doors: ("remove_door", _spot(doors[1])),
    "resize": lambda doors: (
        "resize_space",
        {"room_id": "home", "width": 3, "height": 5, "sides": ["north"]},
    ),
    # So narrow that both doors end up in one spot.
    "collapse": lambda doors: (
        "resize_space",
        {"room_id": "home", "width": 3, "height": 1, "sides": ["south"]},
    ),
}


@pytest.mark.parametrize("edit", DOOR_EDITS)
async def test_doors_between_the_same_rooms_keep_their_own_color(
    hass, entry, hass_ws_client, edit
):
    client = await hass_ws_client()
    await _two_colored_doors(entry, client)
    apartment = entry.runtime_data.apartment
    apartment.furniture.clear()
    command, data = DOOR_EDITS[edit](apartment.doors)
    before = _plan(entry)
    result = await _ok(client, command, **data)
    after = _plan(entry)
    await _history(client, result["history_id"], "undo")
    assert _plan(entry) == before
    await _history(client, result["history_id"], "redo")
    assert _plan(entry) == after


async def _new_room_setup(entry, client):
    """A room hung on the bedroom, so two doors stand on different walls."""
    room = (await _ok(client, "add_space", anchor="home", kind="living", side="north"))[
        "room_id"
    ]
    return {"room": room}


async def _twin_setup(entry, client):
    await _two_colored_doors(entry, client)
    return {}


async def _yard_setup(entry, client):
    """A yard with two ways in, which moving it brings down to one."""
    await _ok(client, "remove_opening", opening_id="starter_entry_hall")
    await _ok(
        client,
        "add_space",
        anchor="home",
        kind="yard",
        side="south",
        width=4,
        height=2,
        offset=0,
    )
    await _ok(client, "add_opening", room_id="hall", side="east", offset=0, kind="door")
    kitchen_door = entry.runtime_data.apartment.doors[1]
    await _ok(
        client,
        "move_door",
        **_spot(kitchen_door),
        room_id="hall",
        side="south",
        offset=0,
    )
    assert len(entry.runtime_data.apartment.doors) == 3
    return {"room": entry.runtime_data.apartment.yard.id}


def _room_move(entry, made, anchor, side):
    apartment = entry.runtime_data.apartment
    space, other = apartment.spaces[made["room"]], apartment.spaces[anchor]
    placed, _door = apartment._placement(space, other, side, 0)
    return {
        "room_id": space.id,
        "anchor": anchor,
        "side": side,
        "offset": 0,
        "expected_x": space.x,
        "expected_y": space.y,
        "target_x": placed.x,
        "target_y": placed.y,
    }


def _nudge(entry, made):
    """Along the same wall: the two rooms come back in the other order."""
    door = next(
        d for d in entry.runtime_data.apartment.doors if made["room"] in d.rooms
    )
    return "move_door", {**_spot(door), "room_id": "home", "side": "north", "offset": 0}


DOOR_CASES = {
    "nudge_door": (_new_room_setup, _nudge),
    "move_room": (
        _new_room_setup,
        lambda entry, made: ("move_space", _room_move(entry, made, "hall", "north")),
    ),
    "move_yard": (
        _yard_setup,
        lambda entry, made: ("move_space", _room_move(entry, made, "kitchen", "south")),
    ),
    **{
        name: (
            _twin_setup,
            lambda entry, made, edit=edit: edit(entry.runtime_data.apartment.doors),
        )
        for name, edit in DOOR_EDITS.items()
        # Two doors in one spot cannot be painted apart; the test above covers it.
        if name != "collapse"
    },
}

PAINTS = ("navy", "sage", "oak", "walnut")


def _colors(entry):
    return {(d.x, d.y, d.axis): d.color for d in entry.runtime_data.apartment.doors}


async def _paint(client, spot, color):
    x, y, axis = spot
    await _ok(client, "set_door_finish", x=x, y=y, axis=axis, color=color)


@pytest.mark.parametrize("painted", ["after_the_edit", "after_the_undo"])
@pytest.mark.parametrize("case", DOOR_CASES)
async def test_paint_on_a_door_follows_that_door(
    hass, entry, hass_ws_client, case, painted
):
    """A door has no ID; every door here is told apart by its own color.

    Whatever is painted, the same door has that color on both sides of the edit.
    """
    setup, edit = DOOR_CASES[case]
    client = await hass_ws_client()
    made = await setup(entry, client)
    for spot, color in zip(list(_colors(entry)), PAINTS, strict=False):
        await _paint(client, spot, color)
    command, data = edit(entry, made)
    before = _colors(entry)
    history_id = (await _ok(client, command, **data))["history_id"]
    after = _colors(entry)
    old = {color: spot for spot, color in before.items()}
    new = {color: spot for spot, color in after.items()}
    assert len(old) == len(before) and len(new) == len(after)

    for color in new:
        if color not in old:
            continue
        if painted == "after_the_edit":
            await _paint(client, new[color], "white")
            await _history(client, history_id, "undo")
        else:
            await _history(client, history_id, "undo")
            await _paint(client, old[color], "white")
        assert _colors(entry)[old[color]] == "white"
        assert _colors(entry) == {**before, old[color]: "white"}
        await _history(client, history_id, "redo")
        assert _colors(entry) == {**after, new[color]: "white"}
        await _paint(client, new[color], color)


@pytest.mark.parametrize("offset", [-1, 0, 1])
async def test_a_yard_door_landing_where_another_stood(
    hass, entry, hass_ws_client, offset
):
    """Moving the yard drops one of its two doors; the other may take its spot."""
    client = await hass_ws_client()
    apartment = entry.runtime_data.apartment
    apartment.furniture.clear()
    await _ok(
        client, "add_space", anchor="home", kind="yard", side="south", width=3, height=2
    )
    await _ok(client, "add_opening", room_id="hall", side="east", offset=0, kind="door")
    for cell in range(3):
        kitchen = apartment.doors[1]
        response = await _command(
            client,
            "move_door",
            **_spot(kitchen),
            room_id="home",
            side="south",
            offset=cell,
        )
        if response["success"]:
            break
    yard = apartment.yard
    twins = [door for door in apartment.doors if yard.id in door.rooms]
    assert len(twins) == 2
    for door, color in zip(twins, ("sage", "oak"), strict=True):
        await _ok(client, "set_door_finish", **_spot(door), color=color)
    placed, _door = apartment._placement(
        yard, apartment.spaces["home"], "south", offset
    )
    before = _plan(entry)
    result = await _ok(
        client,
        "move_space",
        room_id=yard.id,
        anchor="home",
        side="south",
        offset=offset,
        expected_x=yard.x,
        expected_y=yard.y,
        target_x=placed.x,
        target_y=placed.y,
    )
    if result is None:
        return
    after = _plan(entry)
    await _history(client, result["history_id"], "undo")
    assert _plan(entry) == before
    await _history(client, result["history_id"], "redo")
    assert _plan(entry) == after
