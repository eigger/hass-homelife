"""Shared activities keep separate seats and yield to higher priorities."""

from zoneinfo import ZoneInfo

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import (
    SHARED_STEPS,
    SHARED_WINDOWS,
    SOLO_STEPS,
)

from .test_pet_bed import TICK, _at, _evaluate, _person, _runtime


def friends():
    a, b = _person("a", energy=90), _person("b", energy=90)
    a.affinity[b.id] = b.affinity[a.id] = 4000
    return [a, b]


@pytest.mark.parametrize(
    ("kinds", "steps"),
    [
        (("dining_table",), {"meal"}),
        (("tea_table",), {"tea", "clear"}),
        (("board_game",), {"move", "think", "win", "lose", "clear"}),
        (("game_console", "tv", "sofa"), {"console", "win", "lose"}),
        (
            ("photo_booth",),
            {"booth_pose", "booth_heart", "booth_print", "booth_look"},
        ),
        (("dartboard",), {"dart_throw", "dart_watch", "win", "lose"}),
        (
            ("karaoke",),
            {"karaoke_sing", "karaoke_clap", "karaoke_duet", "karaoke_bow"},
        ),
        (
            ("puzzle_table",),
            {"puzzle_sort", "puzzle_place", "puzzle_find", "puzzle_done"},
        ),
        (
            ("floor_table",),
            {"stew_cook", "stew_wait", "stew_eat", "floor_clear", "floor_wipe"}
            | {"pork_grill", "pork_wait", "pork_feed", "pork_taste"},
        ),
    ],
)
def test_pair(hass, kinds, steps):
    residents = friends()
    runtime = _runtime(hass, residents, kinds=kinds)
    seen = set()
    for tick in range(212):
        now = _at(10) + tick * TICK
        views = _evaluate(runtime, now, update_plan=True)
        a, b = views.values()
        if not a.get("shared_step"):
            continue
        assert a["shared_peer_id"] == "b" and b["shared_peer_id"] == "a"
        assert not a["social_peer_id"] and not b["social_peer_id"]
        if "win" in (pair := {a["shared_step"], b["shared_step"]}) or "lose" in pair:
            assert pair == {"win", "lose"}
        assert a["shared_id"] == b["shared_id"] == kinds[0] + "0"
        assert [a["seat_index"], b["seat_index"]] == [0, 1]
        assert a["furniture_id"] == b["furniture_id"] == kinds[-1] + str(len(kinds) - 1)
        assert a["tv_id"] == b["tv_id"] == ("tv1" if len(kinds) > 1 else None)
        for m in residents:
            activity = views[m.id]["activity"]
            assert m.planned_activity == {
                "snack": "shared_meal",
                "play": "shared_game",
            }.get(activity, activity)
        assert _evaluate(runtime, now)["a"].get("shared_step") == a["shared_step"]
        seen.update([a["shared_step"], b["shared_step"]])
    assert seen == steps


def test_players_put_the_board_game_away_after_the_result(hass):
    runtime = _runtime(hass, friends(), kinds=("board_game",))
    steps = []
    for tick in range(106):
        views = _evaluate(runtime, _at(10) + tick * TICK, update_plan=True)
        pair = [views[who] for who in "ab"]
        if not pair[0].get("shared_step"):
            continue
        steps.append((tick, *(v["shared_step"] for v in pair)))
        if pair[0]["shared_step"] == "clear":
            assert all(v["activity"] == "sit" for v in pair)
            assert all(v["furniture_kind"] == "board_game" for v in pair)
    # Two whole games, four ticks in a row each; the winner changes.
    assert len(steps) == 8
    winners = set()
    for game in (steps[:4], steps[4:]):
        start = game[0][0]
        assert [tick - start for tick, *_ in game] == [0, 1, 2, 3]
        moves = [tuple(pair) for _, *pair in game]
        assert moves[:2] == [("move", "think"), ("think", "move")]
        assert sorted(moves[2]) == ["lose", "win"]
        assert moves[3] == ("clear", "clear")
        winners.add(moves[2].index("win"))
    assert winners == {0, 1}


def _cinema(hass, residents, kinds, ticks=106):
    """Each film as a list of (resident to view) plans, one per tick."""
    runtime = _runtime(hass, residents, kinds=kinds)
    films, previous = [], None
    for tick in range(ticks):
        now = _at(10) + tick * TICK
        views = _evaluate(runtime, now, update_plan=True)
        watching = {who: v for who, v in views.items() if v.get("shared_step")}
        if watching:
            assert {v["tv_id"] for v in watching.values()} == {"home_theater0"}
            assert {v["shared_id"] for v in watching.values()} == {"home_theater0"}
            assert all(v["furniture_id"] != "home_theater0" for v in watching.values())
            read = _evaluate(runtime, now)
            assert all(
                read[who].get("shared_step") == v.get("shared_step")
                for who, v in views.items()
            )
            if previous != tick - 1:
                films.append([])
            films[-1].append({who: v["shared_step"] for who, v in watching.items()})
            previous = tick
    return films


def test_friends_on_one_sofa_share_popcorn_and_react_to_the_film(hass):
    films = _cinema(hass, friends(), ("home_theater", "sofa"))
    assert len(films) == 2
    reactions = set()
    for snack, film, reaction, end in films:
        assert snack == {"a": "popcorn_share", "b": "popcorn_take"}
        assert film == {"a": "movie", "b": "movie"}
        assert reaction["a"] == reaction["b"]
        reactions.add(reaction["a"])
        assert end == {"a": "movie_clap", "b": "movie_clap"}
    assert reactions == {"movie_laugh", "movie_scare"}


@pytest.mark.parametrize(
    "kinds", [("home_theater", "chair", "armchair"), ("home_theater", "chair")]
)
def test_popcorn_is_not_shared_across_separate_seats(hass, kinds):
    films = _cinema(hass, friends(), kinds)
    assert films
    for film in films:
        assert set(film[0].values()) == {"popcorn"}
    # Two seats for two people; the only chair goes to one of them.
    assert max(len(step) for film in films for step in film) == len(kinds) - 1


def test_no_film_without_a_seat(hass):
    assert not _cinema(hass, friends(), ("home_theater",))


def test_shared_scripts_fill_their_windows():
    used = []
    for kind, (start, ticks) in SHARED_WINDOWS.items():
        used += range(start, start + ticks)
        if kind in SHARED_STEPS:
            assert len(SHARED_STEPS[kind]) == len(SOLO_STEPS[kind]) == ticks
            assert SEAT_COUNTS[kind] == 2
    assert len(used) == len(set(used)) and max(used) < 53


@pytest.mark.parametrize("kind", SOLO_STEPS)
def test_one_person_uses_a_shared_object_alone(hass, kind):
    runtime = _runtime(hass, [_person("a", energy=90)], kinds=(kind,))
    steps = []
    for tick in range(53):
        view = _evaluate(runtime, _at(10) + tick * TICK, update_plan=True)["a"]
        if view.get("shared_step"):
            assert view["shared_peer_id"] is None and view["tv_id"] is None
            steps.append(view["shared_step"])
    assert steps == list(SOLO_STEPS[kind])


@pytest.mark.parametrize(
    "kinds",
    [
        ("photo_booth",),
        ("home_theater", "sofa", "chair"),
        ("dartboard",),
        ("puzzle_table",),
        ("karaoke",),
        ("floor_table",),
    ],
)
def test_leaving_or_removal_ends_the_shared_activity(hass, kinds):
    a, b = friends()
    runtime = _runtime(hass, [a, b], kinds=kinds)
    now = next(
        t
        for t in (_at(10) + i * TICK for i in range(212))
        if _evaluate(runtime, t)["a"].get("shared_peer_id")
    )
    b.energy = 5
    views = _evaluate(runtime, now)
    assert not views["b"].get("shared_step")
    assert views["a"]["shared_step"] and views["a"]["shared_peer_id"] is None
    b.energy = 90
    del runtime.apartment.furniture[kinds[0] + "0"]
    views = _evaluate(runtime, now)
    assert all(not v.get("shared_step") and not v["tv_id"] for v in views.values())


def test_decline_and_departure(hass):
    a, b = friends()
    runtime = _runtime(hass, [a, b], kinds=("board_game",))
    now = next(
        t
        for t in (_at(10) + i * TICK for i in range(212))
        if _evaluate(runtime, t)["a"].get("shared_step") == "move"
    )
    b.energy = 5
    views = _evaluate(runtime, now, update_plan=True)
    assert views["b"]["activity"] in ("sleep", "nap", "tired_rest")
    assert all(not v.get("shared_step") for v in views.values())
    b.energy = 90
    b.affinity.clear()
    assert not _evaluate(runtime, now)["a"].get("shared_step")
    b.affinity["a"] = 4000
    runtime.apartment.furniture.clear()
    assert not _evaluate(runtime, now)["a"].get("shared_step")


def test_console_solo_needs_both_tv_and_a_place(hass):
    runtime = _runtime(hass, friends(), kinds=("game_console", "tv", "chair"))
    for i in range(212):
        now = _at(10) + i * TICK
        views = _evaluate(runtime, now)
        playing = [v for v in views.values() if v.get("shared_step")]
        if playing:
            assert len(playing) == 1 and playing[0]["shared_peer_id"] is None
            assert sum(v["furniture_id"] == "chair2" for v in views.values()) == 1
            del runtime.apartment.furniture["tv1"]
            assert not any(
                v.get("shared_step") for v in _evaluate(runtime, now).values()
            )
            return
    pytest.fail("No solo game")


@pytest.mark.parametrize(
    ("kind", "need", "value"),
    [("board_game", "fun", 40), ("dining_table", "hunger", 50)],
)
def test_optional_sharing_does_not_start_urgent_recovery(hass, kind, need, value):
    a, b = friends()
    runtime = _runtime(hass, [a, b], kinds=(kind,))
    setattr(a, need, value)
    for tick in range(212):
        a.planned_activity = b.planned_activity = "sit"
        now = _at(10) + tick * TICK
        planned = _evaluate(runtime, now, update_plan=True)
        if planned["a"].get("shared_step"):
            assert (
                _evaluate(runtime, now)["a"].get("shared_step")
                == planned["a"]["shared_step"]
            )
            return
    pytest.fail("no shared activity")


@pytest.fixture
def utc_clock(hass):
    previous = dt_util.get_default_time_zone()
    dt_util.set_default_time_zone(ZoneInfo("UTC"))
    try:
        yield
    finally:
        dt_util.set_default_time_zone(previous)


@pytest.mark.usefixtures("utc_clock")
def test_console_does_not_displace_third_resident_or_change_pair_on_read(hass):
    runtime = _runtime(
        hass,
        [*friends(), _person("c", energy=90)],
        kinds=("game_console", "tv", "sofa", "armchair"),
    )
    for tick in range(212):
        now = _at(10) + tick * TICK
        plans = _evaluate(runtime, now, update_plan=True)
        if not plans["a"].get("shared_step"):
            assert plans["b"].get("shared_peer_id") in (None, "c")
        if not any(v.get("shared_step") for v in plans.values()):
            continue
        seats = [
            (v["furniture_id"], v["seat_index"])
            for v in plans.values()
            if v["furniture_kind"] in ("armchair", "sofa")
        ]
        assert len(seats) == len(set(seats))
        read = _evaluate(runtime, now)
        for who, plan in plans.items():
            assert read[who].get("shared_step") == plan.get("shared_step")


@pytest.mark.parametrize("kind", ["mori", "robot", "cat"])
def test_only_people_join_and_console_can_be_played_alone(hass, kind):
    a, b = friends()
    b.kind = kind
    runtime = _runtime(hass, [a, b], kinds=("game_console", "tv", "sofa", "board_game"))
    solo = False
    for tick in range(106):
        views = _evaluate(runtime, _at(10) + tick * TICK, update_plan=True)
        assert not views["b"].get("shared_step")
        if views["a"].get("shared_step"):
            assert views["a"]["shared_peer_id"] is None
            assert views["a"]["shared_id"] == "game_console0"
            solo = True
    assert solo
