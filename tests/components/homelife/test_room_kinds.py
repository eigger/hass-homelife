"""What kind each room is, and changing it (SPACE-07)."""

from dataclasses import asdict

import pytest
from homeassistant.helpers import area_registry as ar
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import ROOM_SIZES, Apartment
from custom_components.homelife.event_props import BARRED_ROOMS
from custom_components.homelife.room_kinds import ROOM_KINDS, shown_kind
from custom_components.homelife.sunbathe import ROOMS as SUNNY

from .helpers import _command

INDOOR = [kind for kind in ROOM_KINDS if kind != "yard"]


async def _ok(client, action, **data):
    response = await _command(client, action, **data)
    assert response["success"], (action, response)
    return response["result"]


async def _history(client, history_id, direction):
    await _ok(
        client, "apply_layout_history", history_id=history_id, direction=direction
    )


def test_every_kind_has_every_property_decided():
    assert set(ROOM_KINDS) == set(ROOM_SIZES) == {*INDOOR, "yard"}
    for kind, row in ROOM_KINDS.items():
        assert all(value is not None for value in asdict(row).values()), kind
        assert len(row.names) == 2 and all(row.names), kind
    assert ROOM_SIZES["entrance"] == ROOM_SIZES["utility"] == (2, 2)
    assert ROOM_SIZES["study"] == (3, 3)


def test_new_kinds_behave_like_the_kind_they_start_from():
    """Entrance and utility are hallways, a study a bedroom; only size and name differ."""
    for new, base in (
        ("entrance", "hallway"),
        ("utility", "hallway"),
        ("study", "bedroom"),
    ):
        mine, theirs = asdict(ROOM_KINDS[new]), asdict(ROOM_KINDS[base])
        for key in mine.keys() - {"size", "names"}:
            assert mine[key] == theirs[key], (new, key)
    # The kinds there were before keep what they did.
    assert set(SUNNY) == {"bedroom", "living", "study"}
    assert {"bathroom", "yard"} == BARRED_ROOMS
    assert [k for k, row in ROOM_KINDS.items() if row.parcel] == ["living"]
    assert [k for k, row in ROOM_KINDS.items() if row.gathers] == ["living"]


@pytest.mark.parametrize("kind", INDOOR)
@pytest.mark.parametrize("language", [0, 1])
async def test_every_kind_is_added_changed_undone_and_linked_to_its_area(
    hass, entry, hass_ws_client, kind, language
):
    client = await hass_ws_client()
    apartment = entry.runtime_data.apartment
    area = ar.async_get(hass).async_create(ROOM_KINDS[kind].names[language])
    added = await _ok(client, "add_space", anchor="hall", kind=kind, side="north")
    room = apartment.spaces[added["room_id"]]
    assert (room.kind, room.width, room.height) == (kind, *ROOM_KINDS[kind].size)
    # A second room of a kind matches "name 2"; the first one has the plain name.
    taken = any(
        shown_kind(space.id, space.kind) == kind
        for space in apartment.spaces.values()
        if space is not room
    )
    assert room.area_id == (None if taken else area.id)
    await _history(client, added["history_id"], "undo")
    assert added["room_id"] not in apartment.spaces

    before = asdict(apartment.spaces["kitchen"])
    other = "bathroom" if kind == "kitchen" else kind
    ar.async_get(hass).async_update(area.id, name=ROOM_KINDS[other].names[language])
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    changed = await _ok(client, "set_space_kind", room_id="kitchen", kind=other)
    after = asdict(apartment.spaces["kitchen"])
    assert after["kind"] == other
    await _history(client, changed["history_id"], "undo")
    assert asdict(apartment.spaces["kitchen"]) == before
    await _history(client, changed["history_id"], "redo")
    assert asdict(apartment.spaces["kitchen"]) == after
    await hass.async_block_till_done()
    assert calls == []


async def test_changing_a_kind_links_the_matching_area_until_undone(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    apartment = entry.runtime_data.apartment
    kitchen = apartment.spaces["kitchen"]
    area = ar.async_get(hass).async_create("서재")
    changed = await _ok(client, "set_space_kind", room_id="kitchen", kind="study")
    assert kitchen.area_id == area.id
    await _history(client, changed["history_id"], "undo")
    assert apartment.spaces["kitchen"].area_id is None
    await _history(client, changed["history_id"], "redo")
    assert apartment.spaces["kitchen"].area_id == area.id


async def test_changing_one_room_links_no_other_whose_number_moved_up(
    hass, entry, hass_ws_client
):
    """The second unnamed bedroom becomes the first, and stays unlinked."""
    client = await hass_ws_client()
    apartment = entry.runtime_data.apartment
    first, second = [
        (await _ok(client, "add_space", anchor=anchor, kind="bedroom", side=side))[
            "room_id"
        ]
        for anchor, side in (("hall", "north"), ("home", "west"))
    ]
    ar.async_get(hass).async_create("침실")
    before = apartment.dump()
    changed = await _ok(client, "set_space_kind", room_id=first, kind="study")
    assert apartment.spaces[second].area_id is None
    await _history(client, changed["history_id"], "undo")
    assert apartment.dump() == before


async def test_the_first_room_is_told_apart_when_it_is_made_a_bedroom(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()

    def home():
        room = entry.runtime_data.apartment.spaces["home"]
        return room.kind, room.name

    assert home() == ("bedroom", "")
    bedroom = await _ok(
        client, "set_space_kind", room_id="home", kind="bedroom", name="침실"
    )
    assert home() == ("bedroom", "침실")
    # Only the name changed, and it still undoes and redoes with its kind.
    await _history(client, bedroom["history_id"], "undo")
    assert home() == ("bedroom", "")
    await _history(client, bedroom["history_id"], "redo")
    assert home() == ("bedroom", "침실")

    study = await _ok(client, "set_space_kind", room_id="home", kind="study")
    assert home() == ("study", "")
    await _history(client, study["history_id"], "undo")
    assert home() == ("bedroom", "침실")
    await _history(client, study["history_id"], "redo")
    assert home() == ("study", "")

    living = await _ok(client, "set_space_kind", room_id="home", kind="living")
    assert home() == ("living", "")
    await _history(client, living["history_id"], "undo")
    assert home() == ("study", "")


async def test_a_name_somebody_chose_stays(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    apartment = entry.runtime_data.apartment
    await _ok(client, "rename_space", room_id="home", name="거실 겸 주방")
    for kind in ("bedroom", "living", "study", "bedroom"):
        await _ok(client, "set_space_kind", room_id="home", kind=kind, name="침실")
        assert (apartment.spaces["home"].kind, apartment.spaces["home"].name) == (
            kind,
            "거실 겸 주방",
        )
    # Named after the edit: undo takes the kind back and leaves the new name.
    await _ok(client, "set_space_kind", room_id="home", kind="living")
    changed = await _ok(client, "set_space_kind", room_id="kitchen", kind="utility")
    await _ok(client, "rename_space", room_id="kitchen", name="세탁실")
    await _history(client, changed["history_id"], "undo")
    assert (apartment.spaces["kitchen"].kind, apartment.spaces["kitchen"].name) == (
        "kitchen",
        "세탁실",
    )


@pytest.mark.parametrize("language", ["en", "ko"])
async def test_an_unnamed_bedroom_is_named_in_the_server_language(
    hass, entry, hass_ws_client, language
):
    client = await hass_ws_client()
    hass.config.language = language
    await _ok(client, "set_space_kind", room_id="home", kind="bedroom")
    assert entry.runtime_data.apartment.spaces["home"].name == (
        "침실" if language == "ko" else "Bedroom"
    )


async def test_the_yard_and_rooms_do_not_change_places(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    apartment = entry.runtime_data.apartment
    yard = (await _ok(client, "add_space", anchor="hall", kind="yard", side="south"))[
        "room_id"
    ]
    before = apartment.dump()
    for room_id, kind in ((yard, "bedroom"), ("kitchen", "yard"), ("nope", "study")):
        response = await _command(client, "set_space_kind", room_id=room_id, kind=kind)
        assert response["error"]["message"] == "invalid_space"
    assert not (
        await _command(client, "set_space_kind", room_id="kitchen", kind="attic")
    )["success"]
    assert apartment.dump() == before
    # Choosing what a room already is records nothing.
    assert (
        await _ok(client, "set_space_kind", room_id="kitchen", kind="kitchen") is None
    )


async def test_a_saved_kind_nobody_knows_still_opens_and_runs(
    hass, entry, hass_ws_client
):
    apartment = entry.runtime_data.apartment
    data = apartment.dump()
    for space in data["spaces"]:
        space["kind"] = "observatory"
    restored = Apartment.restore(data)
    assert [space.kind for space in restored.spaces.values()] == ["observatory"] * len(
        data["spaces"]
    )
    assert restored.dump()["spaces"] == data["spaces"]
    for space in apartment.spaces.values():
        space.kind = "observatory"
    runtime = entry.runtime_data
    runtime._match_unlinked_room_areas()
    runtime._tick(dt_util.utcnow())
    await hass.async_block_till_done()
