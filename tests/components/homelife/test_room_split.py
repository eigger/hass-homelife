"""Splitting a room in two (SPACE-06).

The record table in SPACE-DESIGN lists what stores a room ID or a spot in a room;
each of its rows has a test here.
"""

from math import hypot

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife import activity, choice, creativity, meals, snowman
from custom_components.homelife.apartment import (
    ROOM_SIZES,
    Apartment,
    CeilingLight,
    Door,
    Furniture,
    Opening,
)
from custom_components.homelife.connections import connections
from custom_components.homelife.conversations import Fact, Talk
from custom_components.homelife.room_merge import merge_spaces
from custom_components.homelife.room_split import plan_split
from custom_components.homelife.world_events import Scene

from .helpers import _command

# Pieces by (x, y) percentages in a 5 x 8 living room with its kitchen in the south.
LIVING = (
    ("sofa", "sofa", 50, 8),
    ("tv", "tv", 8, 20),
    ("rug", "rug", 50, 26),
    ("fish", "aquarium", 90, 30),
    ("tree", "cat_tree", 90, 8),
    ("table", "side_table", 20, 8),
    ("shelf", "bookcase", 8, 40),
    ("plant", "plant", 92, 42),
    ("lounge", "floor_lamp", 80, 20),
    ("bed", "pet_bed", 30, 38),
)
KITCHEN = (
    ("sink", "kitchen_counter", 12, 93),
    ("washer", "dishwasher", 36, 93),
    ("fridge", "fridge", 90, 93),
    ("kimchi", "kimchi_fridge", 70, 93),
    ("dining", "dining_table", 50, 72),
    ("micro", "microwave", 8, 80),
    ("purifier", "water_purifier", 90, 80),
    ("coffee", "coffee_machine", 8, 68),
    ("cooker", "rice_cooker", 90, 68),
    ("oven", "oven", 8, 57),
    ("bowl", "pet_bowl", 90, 57),
    ("jar", "plant", 30, 60),
    ("chair", "side_table", 70, 60),
)
WALL = (("thermostat", "thermostat", 2, 30), ("panel", "smart_panel", 2, 70))
EAST = 4  # the row the kitchen starts at


def _sample(entry=None, pieces=(*LIVING, *KITCHEN, *WALL)) -> Apartment:
    """The plan check home of SPACE-AGENT, with 25 pieces in the big room."""
    rooms = [
        ("home", "bedroom", 0, 0, 5, 8),
        ("one", "bedroom", -3, 0, 3, 4),
        ("bath", "bathroom", 5, 5, 2, 3),
    ]
    home = Apartment.restore(
        {
            "theme": "korean-apartment",
            "spaces": [
                {"id": i, "kind": k, "x": x, "y": y, "width": w, "height": h}
                for i, k, x, y, w, h in rooms
            ],
            "doors": [
                {"rooms": ["home", "one"], "x": 0, "y": 1.5, "axis": "vertical"},
                {"rooms": ["home", "bath"], "x": 5, "y": 6.5, "axis": "vertical"},
            ],
            "lights": [{"id": "ceiling", "room_id": "home", "x": 50, "y": 80}],
            "furniture": [
                {"id": i, "kind": k, "room_id": "home", "x": x, "y": y}
                for i, k, x, y in pieces
            ],
            "openings": [
                {
                    "id": "north",
                    "room_id": "home",
                    "side": "north",
                    "offset": 2,
                    "kind": "window",
                },
                {
                    "id": "east",
                    "room_id": "home",
                    "side": "east",
                    "offset": 2,
                    "kind": "window",
                },
                {
                    "id": "front",
                    "room_id": "home",
                    "side": "west",
                    "offset": 7,
                    "kind": "entry_door",
                },
            ],
        }
    )
    for who, kind in (("mori", "mori"), ("anna", "person_casual")):
        home.add_resident(who.title(), kind, "home")
    if "fridge" in home.furniture:
        home.set_binding("furniture", "fridge", "switch.fridge")
    home.set_binding("opening", "east", "cover.window")
    home.labels["furniture:sofa"] = "Big sofa"
    home.requestable["opening:east"] = ["open"]
    home.bowls["bowl"] = 40
    return home


def _world(home, item):
    space = home.spaces[item.room_id]
    return (
        space.x + item.x * space.width / 100,
        space.y + item.y * space.height / 100,
    )


def _split(home, **changes):
    args = {
        "room_id": "home",
        "axis": "horizontal",
        "at": EAST,
        "new_side": "south",
        "kind": "kitchen",
        "opened": True,
        **changes,
    }
    return home.split_space(**args)


@pytest.mark.parametrize("opened", [True, False])
@pytest.mark.parametrize("new_side", ["north", "south"])
def test_a_split_keeps_everything_in_its_place(opened, new_side):
    home = _sample()
    assert len(home.furniture) == 25
    before = {key: _world(home, item) for key, item in home.furniture.items()}
    facts = (dict(home.bindings), dict(home.labels), dict(home.bowls))

    new = _split(home, new_side=new_side, opened=opened)

    kept, added = home.spaces["home"], home.spaces[new]
    assert {(kept.y, kept.height), (added.y, added.height)} == {(0, 4), (4, 4)}
    assert added.kind == "kitchen"
    assert (home.bindings, home.labels, home.bowls) == facts
    assert len(home.furniture) == 25
    for key, item in home.furniture.items():
        # The half that holds the middle of the piece.
        south = before[key][1] > EAST
        assert item.room_id == (new if south == (new_side == "south") else "home"), key
        now = _world(home, item)
        assert hypot(now[0] - before[key][0], now[1] - before[key][1]) <= 0.5, key
    assert not home._doors_connected([]) and home._doors_connected(home.doors)
    between = [link for link in connections(home) if set(link.rooms) == {"home", new}]
    assert between and {link.via for link in between} == {
        "open" if opened else "structural"
    }
    assert home.lights["ceiling"].room_id == home.furniture["sink"].room_id


@pytest.mark.parametrize(
    ("opening", "half", "offset"),
    [
        ("north", "home", 2),
        ("east", "home", 2),
        ("front", "new", 3),
    ],
)
def test_windows_and_doorways_stay_on_their_wall_cell(opening, half, offset):
    home = _sample()
    new = _split(home)
    op = home.openings[opening]
    assert op.room_id == (new if half == "new" else "home")
    assert op.offset == offset


def test_doors_follow_the_wall_they_stand_on_and_keep_their_identity():
    home = _sample()
    ids = [door.uid for door in home.doors]
    home.set_door_finish(5, 6.5, "vertical", "oak")
    new = _split(home)
    by_other = {door.rooms[1]: door for door in home.doors if len(door.rooms) == 2}
    assert by_other["one"].rooms == ("home", "one")
    assert by_other["bath"].rooms == (new, "bath") and by_other["bath"].color == "oak"
    assert [door.uid for door in home.doors[:2]] == ids


def test_a_door_on_the_cut_moves_to_one_side():
    home = _sample(pieces=())
    home.doors[0] = Door(("home", "one"), 0, 2.0, "vertical").moved_from(home.doors[0])
    home.split_space("home", "horizontal", 2, "south", "kitchen", False)
    door = home.doors[0]
    assert door.y == 1.5 and door.rooms == ("home", "one")


def test_a_piece_on_the_cut_is_pushed_into_the_room_of_its_middle():
    home = _sample(pieces=(("table", "side_table", 50, 48),))
    plan = plan_split(home, "home", "horizontal", EAST, "south", "kitchen", True)
    assert plan.pushed == ("table",) and not plan.blocked
    moved = plan.home.furniture["table"]
    assert moved.room_id == "home" and moved.y < 96


@pytest.mark.parametrize(
    "pieces",
    [
        # Wider than half a cell beyond the cut.
        (("bed", "bed", 50, 49),),
        # No free spot within reach: another piece stands where it has to go.
        (("one", "side_table", 50, 49), ("two", "side_table", 50, 43)),
    ],
)
def test_a_refused_split_names_the_piece_and_changes_nothing(pieces):
    home = _sample(pieces=pieces)
    before = home.dump()
    plan = plan_split(home, "home", "horizontal", EAST, "south", "kitchen", True)
    assert plan.blocked
    with pytest.raises(HomeAssistantError, match="furniture_blocks_split"):
        _split(home)
    assert home.dump() == before


@pytest.mark.parametrize(
    "changes",
    [
        {"at": 0},
        {"at": 8},
        {"new_side": "east"},
        {"room_id": "gone"},
        {"kind": "yard"},
    ],
)
def test_a_split_that_makes_no_sense_is_refused(changes):
    home = _sample()
    before = home.dump()
    with pytest.raises(HomeAssistantError):
        _split(home, **changes)
    assert home.dump() == before


@pytest.mark.parametrize("width", [2, 1])
def test_a_narrow_half_shrinks_its_pieces(width):
    home = _sample(pieces=(("plant", "plant", 5 + (width - 1) * 5, 20),))
    new = home.split_space("home", "vertical", width, "east", "bathroom", True)
    assert home.furniture["plant"].room_id == "home"
    assert home.spaces[new].width == 5 - width


def test_every_kind_can_be_the_new_room():
    for kind in ROOM_SIZES:
        if kind == "yard":
            continue
        home = _sample(pieces=())
        new = _split(home, kind=kind)
        assert home.spaces[new].kind == kind


def test_the_new_room_takes_the_finishes():
    home = _sample()
    home.set_room_finishes("home", "cream", "oak")
    new = _split(home)
    assert (home.spaces[new].wallpaper, home.spaces[new].floor) == ("cream", "oak")


def test_open_cells_of_a_neighbour_keep_their_place():
    home = _sample(pieces=())
    home.openings["gap"] = Opening("gap", "one", "east", 2, "open")
    _split(home, at=2)
    assert home.openings["gap"].room_id == "one"
    assert any(link.via == "open" and "one" in link.rooms for link in connections(home))


def test_wall_fixtures_stay_on_the_walls():
    home = _sample()
    before = {key: _world(home, home.furniture[key]) for key in ("thermostat", "panel")}
    _split(home, opened=False)
    for key, old in before.items():
        now = _world(home, home.furniture[key])
        assert hypot(now[0] - old[0], now[1] - old[1]) <= 0.5


def test_a_resize_keeps_props_on_their_spot_and_is_not_stopped_by_them():
    home = _sample(pieces=())
    home.props["mat"] = Furniture("mat", "home", "yut_mat", 50, 80)
    before = _world(home, home.props["mat"])
    home.resize_space("home", 5, 10, sides=["south"])
    assert (
        hypot(
            *(
                a - b
                for a, b in zip(_world(home, home.props["mat"]), before, strict=True)
            )
        )
        < 0.1
    )
    # Too small for it: it is pulled inside, and the edit goes through.
    home.resize_space("home", 5, 8, sides=["south"])
    home.resize_space("home", 5, 7, sides=["south"])
    assert 0 <= home.props["mat"].y <= 100


# -- The running home --------------------------------------------------------------


def _saved(runtime):
    return (
        runtime.apartment.dump(),
        {k: (v.room_id, v.x, v.y) for k, v in runtime.apartment.props.items()},
        runtime.lamp_room_id,
        runtime.lamp_position,
        runtime.lamp_hidden,
    )


async def _ok(client, action, **data):
    response = await _command(client, action, **data)
    assert response["success"], (action, response)
    return response["result"]


SPLIT = {
    "room_id": "home",
    "axis": "horizontal",
    "at": EAST,
    "new_side": "south",
    "kind": "kitchen",
}


async def _running(hass, entry, client):
    hass.states.async_set("switch.fridge", "off")
    hass.states.async_set("cover.window", "closed", {"supported_features": 3})
    runtime = entry.runtime_data
    runtime.apartment = _sample()
    # What a cover may be asked is the consent policy's, not this test's.
    runtime.apartment.requestable.clear()
    runtime.lamp_room_id, runtime.lamp_position = "home", (30, 85)
    runtime.lamp_hidden = False
    runtime._changed(dt_util.utcnow().timestamp())
    await hass.async_block_till_done()
    return runtime


async def test_split_undo_and_redo_restore_the_saved_plan(
    hass, entry, hass_ws_client, service_calls
):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    before = _saved(runtime)
    calls = len(service_calls)

    preview = await _ok(client, "split_space", dry_run=True, **SPLIT)
    assert preview["error"] is None and not preview["blocked"]
    assert [room["height"] for room in preview["rooms"]] == [4, 4]
    assert _saved(runtime) == before

    result = await _ok(client, "split_space", **SPLIT)
    new = result["room_id"]
    after = _saved(runtime)
    assert runtime.lamp_room_id == new
    assert new in runtime.apartment.spaces

    await _ok(
        client,
        "apply_layout_history",
        history_id=result["history_id"],
        direction="undo",
    )
    assert _saved(runtime) == before
    await _ok(
        client,
        "apply_layout_history",
        history_id=result["history_id"],
        direction="redo",
    )
    assert _saved(runtime) == after
    assert len(service_calls) == calls


async def test_a_refused_split_changes_nothing_and_leaves_no_record(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    runtime.apartment.furniture["big"] = Furniture("big", "home", "bed", 50, 49)
    before = _saved(runtime)
    response = await _command(client, "split_space", **SPLIT)
    assert response["error"]["translation_key"] == "furniture_blocks_split"
    assert "big" in response["error"]["translation_placeholders"]["items"]
    assert _saved(runtime) == before


def _records(runtime, now):
    """One of everything that stores a room ID, all about the kitchen."""
    home = runtime.apartment
    member = next(iter(home.residents.values()))
    runtime._choices[member.id] = choice.Choice(
        "cook", "home", "sink", "kitchen", now, now + 600, now, now
    )
    member.reaction = {
        "activity": "rest",
        "furniture_id": "dining",
        "room_id": "home",
        "until": now + 600,
    }
    member.refuge = {"room_id": "one", "origin": "home", "axis": "cold", "at": now}
    runtime.notice_state["hazards"]["binary_sensor.smoke"] = {
        "id": "h",
        "hazard": "smoke",
        "room_id": "home",
        "dismissed": False,
        "unknown": False,
    }
    home.bindings["furniture:sink"] = "binary_sensor.smoke"
    runtime.requests = [
        {
            "object_key": key,
            "entity_id": entity,
            "room_id": "home",
            "resident_id": member.id,
            "kind": "turn_on",
            "state": "done",
            "created_at": now,
        }
        for key, entity in (("furniture:fridge", None), (None, "switch.fridge"))
    ]
    runtime.events.active = [
        Scene("a", "bird", "home", "front", (0, 0), now, now + 60, 1)
    ]
    runtime.events.traces = [{"room": "home", "target": "fridge", "expires": now + 60}]
    runtime._cooking = {member.id: meals.Meal(1, 1, 0, "home", source="micro")}
    runtime.yard_history = [{"room_id": "home"}]
    runtime.journal = [{"room_id": "home"}]
    runtime.memories = [{"room_id": "home"}]
    return member


async def test_records_about_a_thing_follow_it(hass, entry, hass_ws_client):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    member = _records(runtime, dt_util.utcnow().timestamp())
    runtime._changed = lambda now: None
    new = (await _ok(client, "split_space", **SPLIT))["room_id"]
    assert runtime._choices[member.id].room_id == new
    assert member.reaction["room_id"] == new
    # A room somebody fled to or from is a room, not a thing: the old one keeps it.
    assert member.refuge["origin"] == "home" and member.room_id == "home"
    assert runtime.notice_state["hazards"]["binary_sensor.smoke"]["room_id"] == new
    assert [row["room_id"] for row in runtime.requests] == [new, new]
    assert runtime.events.active[0].room == new
    assert runtime.events.traces[0]["room"] == new
    assert runtime._cooking[member.id].room == new
    # What has happened keeps the room it happened in.
    past = (runtime.yard_history, runtime.journal, runtime.memories)
    assert [rows[0]["room_id"] for rows in past] == ["home"] * 3
    # These stand-ins are too bare to be saved when the home unloads.
    runtime.yard_history, runtime.journal, runtime.memories = [], [], []
    assert runtime._plan is None


async def test_props_and_the_snowman_keep_their_spot(hass, entry, hass_ws_client):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    runtime._changed = lambda now: None
    home = runtime.apartment
    home.props["mat"] = Furniture("mat", "home", "yut_mat", 40, 75)
    before = _world(home, home.props["mat"])
    result = await _ok(client, "split_space", **SPLIT)
    mat = home.props["mat"]
    assert mat.room_id == result["room_id"]
    assert hypot(*(a - b for a, b in zip(_world(home, mat), before, strict=True))) < 0.1
    await _ok(
        client,
        "apply_layout_history",
        history_id=result["history_id"],
        direction="undo",
    )
    mat = runtime.apartment.props["mat"]
    assert (mat.room_id, mat.x, mat.y) == ("home", 40, 75)

    runtime.apartment.props[snowman.PROP] = Furniture(
        snowman.PROP, "home", "snowman", 60, 20
    )
    now = dt_util.utcnow().timestamp()
    runtime._snow["figure"] = {
        "room": "home",
        "x": 60,
        "y": 20,
        "melt": 0.0,
        "melt_at": now,
        "who": [],
        "built": 0,
        "gone": None,
    }
    await _ok(
        client, "resize_space", room_id="home", width=5, height=10, sides=["south"]
    )
    prop = runtime.apartment.props[snowman.PROP]
    figure = runtime._snow["figure"]
    assert (figure["room"], figure["x"], figure["y"]) == ("home", prop.x, prop.y)
    assert prop.y == 16


async def test_splitting_amid_use_talk_and_creation_runs_a_day(
    hass, entry, hass_ws_client, freezer
):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    home = runtime.apartment
    now = dt_util.utcnow().timestamp()
    member = _records(runtime, now)
    runtime.events.active, runtime.events.traces, runtime.requests = [], [], []
    runtime.yard_history, runtime.journal, runtime.memories = [], [], []
    member.creative.goal = creativity.Goal(
        "goal", "art", "sketch", "plant", "test", now, 600_000_000, desk="table"
    )
    others = [key for key in home.residents if key != member.id]
    if others:
        fact = Fact("cause", "bird", member.id, "east", now)
        runtime.conversations.active = Talk(fact, others[0], "home", "bird", now)

    new = (await _ok(client, "split_space", **SPLIT))["room_id"]

    seen = set()
    for _ in range(24 * 12):
        freezer.tick(300)
        now = dt_util.utcnow().timestamp()
        runtime._advance_world(now)
        for view in runtime._planned(now):
            assert view["current_room_id"] in runtime.apartment.spaces
            seen.add(view["current_room_id"])
    assert seen <= set(runtime.apartment.spaces)
    assert runtime.apartment._doors_connected(runtime.apartment.doors)
    assert new in runtime.apartment.spaces
    runtime._storage_data()


async def test_residents_go_with_the_piece_they_are_using(hass, entry, hass_ws_client):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    runtime._changed = lambda now: None
    now = dt_util.utcnow().timestamp()
    user, other = runtime.apartment.residents.values()
    runtime._activity_turns = {
        user.id: activity.Turn(("rest", "home", "dining", None, 0), now),
        other.id: activity.Turn(("rest", "home", "sofa", None, 0), now),
    }
    result = await _ok(client, "split_space", **SPLIT)
    new = result["room_id"]
    assert (user.room_id, other.room_id) == (new, "home")
    assert runtime._activity_turns[user.id].key[1] == new
    assert runtime._activity_turns[other.id].key[1] == "home"
    for direction, room in (("undo", "home"), ("redo", new)):
        await _ok(
            client,
            "apply_layout_history",
            history_id=result["history_id"],
            direction=direction,
        )
        assert runtime.apartment.residents[user.id].room_id == room
        assert runtime.apartment.residents[other.id].room_id == "home"


@pytest.mark.parametrize("desk", [True, False])
async def test_a_lamp_nobody_placed_stays_where_it_is_drawn(
    hass, entry, hass_ws_client, desk
):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    runtime.lamp_room_id = runtime.lamp_position = None
    runtime.onboarding.light_id = "light.lamp"
    if desk:
        runtime.apartment.furniture["desk"] = Furniture("desk", "home", "desk", 75, 16)
    before = _saved(runtime)

    # The north half, where the lamp is drawn, becomes the new room.
    result = await _ok(client, "split_space", **{**SPLIT, "new_side": "north"})

    assert runtime.lamp_room_id == result["room_id"]
    if desk:
        assert runtime.lamp_position is None
    else:
        space = runtime.apartment.spaces[runtime.lamp_room_id]
        x, y = runtime.lamp_position
        assert hypot(x * space.width / 100 - 1.2, y * space.height / 100 - 1.6) < 0.1
    await _ok(
        client,
        "apply_layout_history",
        history_id=result["history_id"],
        direction="undo",
    )
    assert _saved(runtime) == before


@pytest.mark.parametrize("opened", [False, True])
async def test_merge_rooms(hass, entry, hass_ws_client, service_calls, opened):
    """The shared wall goes, external links and all live contents survive."""
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    home = runtime.apartment
    calls = len(service_calls)
    other = (await _ok(client, "split_space", **SPLIT, open=opened))["room_id"]
    member = next(iter(home.residents.values()))
    member.room_id = other
    before = _saved(runtime)
    for first, second in [
        (other, "home"),
        ("home", "bath"),
        ("home", "home"),
        ("home", "missing"),
    ]:
        assert not (
            await _command(client, "merge_spaces", room_id=first, other_id=second)
        )["success"]
        assert _saved(runtime) == before
    result = await _ok(client, "merge_spaces", room_id="home", other_id=other)
    assert member.room_id == runtime.lamp_room_id == "home"
    assert home.spaces["home"].height == 8
    assert home.lights["ceiling"].room_id == home.furniture["fridge"].room_id == "home"
    assert all(other not in door.rooms for door in home.doors)
    assert len(home.doors) == 2
    assert not any(
        op.side == "south" and op.room_id == "home" and op.kind == "open"
        for op in home.openings.values()
    )
    after = _saved(runtime)
    assert Apartment.restore(home.dump()).dump() == home.dump()
    for direction, expected in [("undo", before), ("redo", after)]:
        await _ok(
            client,
            "apply_layout_history",
            history_id=result["history_id"],
            direction=direction,
        )
        assert _saved(runtime) == expected
    assert len(service_calls) == calls


def test_merge_protects_devices_and_rejects_oversized_rooms():
    home = _sample()
    other = _split(home)
    door = next(
        op for op in home.openings.values() if op.kind == "open" and op.side == "south"
    )
    home.openings[door.id] = Opening(door.id, "home", "south", door.offset, "door")
    home.bindings[f"opening:{door.id}"] = "binary_sensor.door"
    before = home.dump()
    with pytest.raises(HomeAssistantError, match="merge_bound_door"):
        merge_spaces(home, "home", other)
    assert home.dump() == before
    del home.bindings[f"opening:{door.id}"]
    home.lights["ceiling"].entity_id = "light.shared"
    home.lights["second"] = CeilingLight("second", "home", entity_id="light.shared")
    before = home.dump()
    with pytest.raises(HomeAssistantError, match="duplicate_room_light"):
        merge_spaces(home, "home", other)
    assert home.dump() == before
    home.spaces[other].height = 17
    with pytest.raises(HomeAssistantError, match="invalid_merge"):
        merge_spaces(home, "home", other)


async def test_merge_to_the_west_keeps_automatic_lamp(hass, entry, hass_ws_client):
    client = await hass_ws_client(hass)
    runtime = await _running(hass, entry, client)
    home = runtime.apartment
    await _ok(client, "split_space", **SPLIT)
    runtime.lamp_room_id = runtime.lamp_position = None
    runtime.onboarding.light_id = "light.lamp"
    await _ok(client, "merge_spaces", room_id="home", other_id="one")
    assert home.spaces["home"].x == -3
    assert home.openings["north"].offset == 5
    assert _world(home, runtime._placed_lamp()) == pytest.approx((1.2, 0.8), abs=0.05)
