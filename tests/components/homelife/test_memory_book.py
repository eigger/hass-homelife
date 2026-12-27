"""The memory book (MEM-01): a lasting card per kind of moment, and a scene to replay."""

import json

from homeassistant.util import dt as dt_util

from custom_components.homelife import birthday, christmas, comforts, memory_book
from custom_components.homelife.const import MOVEMENT_SECONDS
from custom_components.homelife.memory_book import MemoryBook, clean_scene

from .helpers import _command, _room
from .test_kimjang import FRIDGE, KINDS, MAT, at, friends, hold
from .test_pet_bed import _runtime
from .test_storage import _seed_world, _setup
from .test_yard_life import Home, fixed_ids  # noqa: F401  (who does what hangs on ids)


def row(event, at=100.0, who="a", name="Ann", **more):
    return {
        "event": event,
        "at": at,
        "resident_id": who,
        "resident_name": name,
        **more,
    }


def held(hass):
    """A runtime that has just finished a kimjang."""
    runtime = _runtime(hass, friends(), kinds=KINDS)
    hold(runtime, at())
    return runtime


def test_variants_share_a_card_and_every_scene_card_is_a_card():
    book = MemoryBook()
    book.add(row("resident_kimjang", 10, peer_id="b", peer_name="Bo"))
    book.add(row("resident_kimjang_homegrown", 20))
    card = book.cards["kimjang"]
    assert (card["count"], card["first"], card["last"]) == (2, 10, 20)
    assert card["who"] == [{"id": "a", "name": "Ann"}, {"id": "b", "name": "Bo"}]
    assert set(memory_book.CARDS) >= memory_book.SCENE_CARDS
    events = [event for events in memory_book.CARDS.values() for event in events]
    assert len(events) == len(set(events))
    for comfort in comforts.COMFORTS:
        assert f"resident_{comfort.name}" in memory_book.CARDS[comfort.name]
    for party in (*birthday.PARTIES, *christmas.CHRISTMAS):
        assert party.name in memory_book.SCENE_CARDS


def test_unknown_and_broken_records_make_no_card():
    book = MemoryBook()
    for entry in (
        row("resident_left"),
        row("resident_kimjang", at=None),
        row("resident_kimjang", at=float("nan")),
        {"event": 5, "at": 1},
    ):
        assert not book.add(entry)
    assert not book.cards


def test_one_moment_is_counted_once_and_a_clock_set_back_is_kept():
    book = MemoryBook()
    book.add(row("friend_memory", 500))
    book.add(row("friend_memory", 500))
    assert book.cards["best_friends"]["count"] == 1
    book.add(row("friend_memory", 100, who="c", name="Cy"))
    card = book.cards["best_friends"]
    assert (card["count"], card["first"], card["last"]) == (2, 100, 500)
    assert [p["id"] for p in card["who"]] == ["a", "c"]


def test_cards_stay_small():
    book = MemoryBook()
    for n in range(50):
        book.add(row("interaction", n + 1, who=f"r{n}", name="x" * 500))
    card = book.cards["greeting"]
    assert len(card["who"]) == memory_book.MAX_WHO
    assert card["who"][0]["id"] == "r49"
    assert len(card["who"][0]["name"]) == 64


def test_backfill_counts_each_moment_once():
    journal = [
        row("friend_memory", 10, peer_id="b", peer_name="Bo"),
        row("interaction", 20),
        row("resident_kimjang", 30),
    ]
    memories = [
        # The milestone copied from the journal, and the first greeting's memory.
        row("friend_memory", 10),
        row("memory_first_interaction", 20, kind="first_interaction"),
        {
            "event": "memory_rain_window",
            "kind": "rain_window",
            "at": 40,
            "last_at": 90,
            "count": 4,
            "resident_id": "a",
            "resident_ids": ["a", "b"],
        },
    ]
    book = MemoryBook()
    book.backfill(journal, memories, {"a": "Ann", "b": "Bo"})
    assert {card: row["count"] for card, row in book.cards.items()} == {
        "best_friends": 1,
        "greeting": 1,
        "kimjang": 1,
        "rain_window": 4,
    }
    assert book.cards["rain_window"]["last"] == 90
    assert [p["name"] for p in book.cards["rain_window"]["who"]] == ["Ann", "Bo"]
    assert not any("scene" in card for card in book.cards.values())
    # Reading a saved book never counts again.
    again = MemoryBook.restore(json.loads(json.dumps(book.dump())))
    assert again.dump() == book.dump()


def test_restore_drops_what_cannot_be_read():
    saved = {
        "cards": {
            "kimjang": {"count": "many", "first": "x", "last": 50, "who": 7},
            "dol": {"count": 1},
            "seollal": 5,
            "nothing": {"count": 1, "first": 1, "last": 1},
            "greeting": {"count": 10**12, "first": 9, "last": 3, "scene": {}},
        }
    }
    book = MemoryBook.restore(saved)
    assert book.cards == {
        "kimjang": {"count": 1, "first": 50, "last": 50, "who": []},
        "greeting": {"count": memory_book.MAX_COUNT, "first": 3, "last": 9, "who": []},
    }
    assert not MemoryBook.restore({"cards": "no"}).cards


def test_wallpapers_open_with_the_number_of_cards():
    book = MemoryBook()
    got = []
    for n, card in enumerate(memory_book.CARDS):
        book.add(row(memory_book.CARDS[card][0], n + 1))
        got.append(book.rewards())
    assert got[3] == set() and got[4] == {"blush"}
    assert got[11] == {"blush", "lavender"}
    assert got[19] == {"blush", "lavender", "gold"}


def test_a_finished_event_keeps_its_scene(hass):
    runtime = held(hass)
    scene = runtime.memory_book.scene("kimjang")
    assert scene["event"] == "resident_kimjang"
    assert scene["room"]["kind"] == runtime.apartment.spaces["home"].kind
    assert scene["step_seconds"] == MOVEMENT_SECONDS
    assert [p["id"] for p in scene["actors"]] == ["a", "b"]
    assert {p["id"] for p in scene["furniture"]} == {MAT, FRIDGE}
    assert [[c["step"] for c in s["cast"]] for s in scene["steps"]] == [
        ["kimjang_salt", "kimjang_season"],
        ["kimjang_rub", "kimjang_rub"],
        ["kimjang_feed", "kimjang_taste"],
        ["kimjang_pack", "kimjang_pack"],
        ["kimjang_store", "kimjang_tidy"],
    ]
    assert scene["steps"][-1]["cast"][0]["furniture_id"] == FRIDGE
    # Removing what was used takes nothing from it.
    runtime.apartment.furniture.clear()
    runtime.apartment.residents.clear()
    restored = MemoryBook.restore(json.loads(json.dumps(runtime.memory_book.dump())))
    assert restored.scene("kimjang") == scene
    view = runtime.memory_book.view()["cards"]["kimjang"]
    assert view["scene"] is True and "steps" not in view


def test_a_scene_holds_nothing_of_home_assistant(hass):
    runtime = held(hass)
    home = runtime.apartment
    saved = json.dumps(runtime.memory_book.dump())
    for space in home.spaces.values():
        assert not space.area_id or space.area_id not in saved
    assert "entity" not in saved and "person." not in saved


def test_damaged_scenes_are_dropped():
    good = {
        "version": 1,
        "at": 5,
        "event": "resident_gifts",
        "room": {"id": "home"},
        "actors": [{"id": "a", "name": "Ann", "kind": "person_casual"}],
        "furniture": [{"id": "g", "kind": "gift_boxes"}],
        "steps": [{"cast": [{"actor": "a", "step": "gift_open", "furniture_id": "g"}]}],
    }
    assert clean_scene(good)["steps"][0]["cast"][0]["actor"] == "a"
    for key, value in (
        ("version", 2),
        ("at", "soon"),
        ("actors", []),
        ("room", None),
        ("steps", [{"cast": [{"actor": "z", "step": "x", "furniture_id": "g"}]}]),
    ):
        assert clean_scene(good | {key: value}) is None, key


def test_the_latest_scene_replaces_the_last(hass):
    runtime = held(hass)
    first = runtime.memory_book.scene("kimjang")
    hold(runtime, at(year=2027))
    assert runtime.memory_book.scene("kimjang")["at"] > first["at"]
    assert runtime.memory_book.cards["kimjang"]["count"] == 2


async def test_an_event_in_the_yard_keeps_its_scene(hass, monkeypatch):
    home = Home(
        hass,
        monkeypatch,
        "pyeongsang",
        month=7,
        hour=11,
        more=(("Bori", "dog"), ("Cleo", "cat")),
    )
    home.seen(30)
    scene = home.runtime.memory_book.scene("pyeongsang")
    assert scene["room"]["yard"] is True
    assert len(scene["actors"]) == 2 and len(scene["steps"]) == 5
    assert [c["step"] for c in scene["steps"][0]["cast"]] == [
        "pyeongsang_slice",
        "pyeongsang_wait",
    ]


async def test_the_scene_is_read_on_its_own_and_reads_change_nothing(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    runtime = entry.runtime_data
    reply = await _command(client, "memory_scene", card="kimjang")
    assert reply["success"] and reply["result"] is None
    assert (await _command(client, "memory_scene", card="greeting"))["result"] is None
    assert not (await _command(client, "memory_scene", card="nothing"))["success"]
    runtime.memory_book.add(row("resident_kimjang", dt_util.utcnow().timestamp()))
    before = runtime.memory_book.dump()
    assert (await _command(client, "memory_scene", card="kimjang"))["result"] is None
    assert runtime.memory_book.dump() == before
    room = await _room(client)
    assert room["memory_book"]["cards"]["kimjang"]["scene"] is False
    assert room["memory_book"]["rewards"] == memory_book.REWARDS


async def test_an_upgraded_world_fills_its_book_once_and_keeps_its_wallpapers(
    hass, hass_storage, hass_ws_client
):
    data = _seed_world(
        hass_storage,
        journal=[row("friend_memory", 10, who="mori", name="Mori")],
        unlocks=["gold"],
    )
    assert "memory_book" not in data
    entry, room = await _setup(hass, hass_ws_client)
    assert room["memory_book"]["cards"]["best_friends"]["count"] == 1
    assert room["unlocks"] == ["gold"]
    await entry.runtime_data.async_save()
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    again = await _room(await hass_ws_client())
    assert again["memory_book"]["cards"]["best_friends"]["count"] == 1


async def test_a_new_world_starts_an_empty_book(hass, entry, hass_ws_client):
    client = await hass_ws_client()
    entry.runtime_data.memory_book.add(row("resident_dol", 10))
    entry.runtime_data.unlocks.add("gold")
    assert (await _command(client, "reset_world", preset="minimal"))["success"]
    assert "dol" not in entry.runtime_data.memory_book.cards
    assert not entry.runtime_data.unlocks


def test_those_who_were_there_before_are_not_pushed_out_by_repeats():
    book = MemoryBook()
    for n, who in enumerate("abcdefefef"):
        book.add(row("interaction", n + 1, who=who, name=who))
    assert [p["id"] for p in book.cards["greeting"]["who"]] == list("fedcba")


def test_backfill_does_not_count_a_repeated_memory_twice():
    def memory(kind, who, count):
        return {
            "event": f"memory_{kind}",
            "kind": kind,
            "at": 10,
            "last_at": 40,
            "count": count,
            "resident_id": who,
        }

    book = MemoryBook()
    journal = [row("resident_gift", at) for at in (10, 20, 40)]
    book.backfill(journal, [memory("gift", "b", 3)], {})
    assert book.cards["present"]["count"] == 3
    # Two who saw the same four rains.
    book = MemoryBook()
    book.backfill([], [memory("rain_window", who, 4) for who in "ab"], {})
    assert book.cards["rain_window"]["count"] == 4
    assert book.cards["rain_window"]["last"] == 40


def test_one_sighting_is_counted_once():
    book = MemoryBook()
    book.add(row("memory_first_flight", 10, detail="scene1"))
    book.add(row("resident_saw_fledge", 70, detail="scene1"))
    card = book.cards["fledge"]
    assert (card["count"], card["last"]) == (1, 70)
    book = MemoryBook.restore(json.loads(json.dumps(book.dump())))
    book.add(row("resident_saw_fledge", 90, detail="scene1"))
    book.add(row("resident_saw_fledge", 900, detail="scene2"))
    assert book.cards["fledge"]["count"] == 2
    assert "refs" not in book.view()["cards"]["fledge"]


def test_backfill_knows_a_sighting_that_ended_after_it_was_remembered():
    memory = {
        "event": "memory_first_flight",
        "kind": "first_flight",
        "at": 1000,
        "last_at": 90000,
        "count": 2,
        "detail": "s1",
        "resident_id": "a",
    }
    journal = [
        row("resident_saw_fledge", 1060, detail="s1"),
        row("resident_saw_fledge", 90060, detail="s2"),
    ]
    book = MemoryBook()
    book.backfill(journal, [memory], {})
    assert book.cards["fledge"]["count"] == 2


async def test_a_card_without_a_scene_keeps_where_it_happened(
    hass, entry, hass_ws_client
):
    client = await hass_ws_client()
    runtime = entry.runtime_data
    now = dt_util.utcnow().timestamp()
    mori = runtime.apartment.residents["mori"]
    runtime._log_journal(
        now,
        resident_id="mori",
        resident_name=mori.name,
        room_id=mori.room_id,
        event="resident_saw_bird",
    )
    moment = (await _command(client, "memory_scene", card="bird"))["result"]
    assert moment["event"] == "resident_saw_bird" and "steps" not in moment
    assert moment["room"]["id"] == mori.room_id
    assert [actor["kind"] for actor in moment["actors"]] == [mori.kind]
    # Kept through a restart, and not sent with every snapshot.
    saved = runtime.memory_book.dump()
    assert memory_book.MemoryBook.restore(saved).scene("bird") == moment
    assert "moment" not in (await _room(client))["memory_book"]["cards"]["bird"]


def test_a_damaged_moment_is_dropped():
    saved = {"cards": {"bird": {"first": 5, "last": 5, "moment": {"version": 99}}}}
    assert "moment" not in memory_book.MemoryBook.restore(saved).cards["bird"]


def test_a_moment_keeps_the_whole_room():
    pieces = [{"id": f"plant{n:02}", "kind": "plant"} for n in range(40)]
    moment = memory_book.clean_moment(
        {
            "version": memory_book.SCENE_VERSION,
            "at": 5,
            "event": "resident_noticed_bird",
            "room": {"id": "home"},
            "actors": [{"id": "mori", "name": "Mori", "kind": "mori"}],
            "furniture": pieces,
        }
    )
    assert len(moment["furniture"]) == memory_book.MAX_ROOM_PIECES
