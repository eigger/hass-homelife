"""Pet supplies: a dog chew, feeder, brush, litter box and leash stand (O-10)."""

from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import pet_care
from custom_components.homelife.diagnostic_occupancy import _shared_pair

from .test_pet_bed import TICK, _at, _evaluate, _home, _person, _pet, _runtime

KINDS = (*pet_care.SUPPLIES, "chair")


def _level(residents):
    for resident in residents:
        resident.energy = resident.hunger = resident.fun = 90


def _watch(hass, residents, kinds=KINDS, hour=12, ticks=480):
    """Every (now, views) of a run in which nobody gets tired or hungry."""
    runtime = _runtime(hass, residents, kinds=kinds)
    for tick in range(ticks):
        _level(residents)
        now = _at(hour) + TICK * tick
        yield runtime, now, _evaluate(runtime, now, update_plan=True)


def test_solo_supplies_follow_the_kind_of_pet(hass):
    pets = [_pet("dog", "dog", 90), _pet("cat", "cat", 90), _pet("fox", "fox", 90)]
    seen = {}
    for runtime, now, views in _watch(hass, pets):
        read = _evaluate(runtime, now)
        for view in views.values():
            step = view["pet_care_step"]
            assert read[view["id"]]["pet_care_step"] == step
            if step and view["furniture_kind"] != "pet_feeder":
                assert view["activity"] in ("play", "rest", "groom")
                assert view["social_peer_id"] is None
                seen.setdefault(view["id"], []).append((view["furniture_kind"], step))
    assert set(seen) == {"dog", "cat"}
    assert set(seen["dog"]) == {("dog_chew", "gnaw"), ("dog_chew", "toss")}
    assert set(seen["cat"]) == {("litter_box", "dig"), ("litter_box", "cover")}
    for run, first in (("dog", "gnaw"), ("cat", "dig")):
        steps = [step for _, step in seen[run]]
        assert (first, steps[steps.index(first) + 1]) in (
            ("gnaw", "toss"),
            ("dig", "cover"),
        )


def test_one_pet_at_a_time_uses_a_supply(hass):
    dogs = [_pet(name, "dog_shiba", 90) for name in ("a", "b", "x")]
    # "a" and "x" are 23 apart: their cycles are the same.
    used = 0
    for _, _, views in _watch(hass, dogs):
        chewing = [v for v in views.values() if v["furniture_kind"] == "dog_chew"]
        assert len(chewing) <= 1
        used += len(chewing)
    assert used


def test_a_person_brushes_pets_and_readies_dogs_for_a_walk(hass):
    residents = [
        _person("owner", energy=90),
        _pet("cat", "cat", 90),
        _pet("dog", "dog_husky", 90),
        _pet("fox", "fox", 90),
    ]
    seen = set()
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    for runtime, now, views in _watch(hass, residents, ticks=960):
        pair = [view for view in views.values() if view.get("pet_step")]
        assert len(pair) in (0, 2)
        if not pair:
            continue
        read = _evaluate(runtime, now)
        assert all(read[v["id"]].get("pet_step") == v["pet_step"] for v in pair)
        owner = views["owner"]
        pet = views[owner["pet_partner_id"]]
        assert pet["pet_partner_id"] == "owner"
        assert owner["furniture_id"] == pet["furniture_id"]
        assert pet["pet_care_step"] is None and owner["household_step"] is None
        claims = [
            {
                "resident_id": view["id"],
                "partner_id": view["pet_partner_id"],
                "step": view["pet_step"],
            }
            for view in pair
        ]
        assert _shared_pair(claims, owner["furniture_kind"])
        seen.add(
            (pet["kind"], owner["furniture_kind"], owner["pet_step"], pet["pet_step"])
        )
    assert seen == {
        ("cat", "pet_brush", "brush", "brushed"),
        ("fox", "pet_brush", "brush", "brushed"),
        ("dog_husky", "pet_brush", "brush", "brushed"),
        ("dog_husky", "leash_stand", "show_leash", "leash_wag"),
        ("dog_husky", "leash_stand", "clip_leash", "leash_sit"),
    }
    assert not calls


def test_a_cat_has_both_the_wand_and_the_brush(hass):
    residents = [_person("owner", energy=90), _pet("cat", "cat", 90)]
    seen = {
        views["owner"]["pet_step"]
        for _, _, views in _watch(hass, residents, ("cat_wand", "pet_brush"))
        if views["owner"].get("pet_step")
    }
    assert seen == {"wave", "brush"}


def test_the_brush_waits_for_company_and_calm(hass):
    owner, cat = _person("owner", energy=90), _pet("cat", "cat", 90)
    runtime = _home(hass, [owner, cat], {"home": ("pet_brush", "rug"), "away": ()})
    for tick in range(200):
        _level([owner, cat])
        now = _at(12) + TICK * tick
        if not _evaluate(runtime, now)["cat"].get("pet_step"):
            continue
        owner.room_id = "away"
        views = _evaluate(runtime, now)
        owner.room_id = "home"
        if views["owner"]["current_room_id"] == "home":
            # They came over to play on the rug: that is no other room.
            continue
        assert not views["cat"].get("pet_step")
        owner.hunger = 10
        assert not _evaluate(runtime, now)["cat"].get("pet_step")
        owner.hunger = 90
        cat.hunger = 10
        assert not _evaluate(runtime, now)["cat"].get("pet_step")
        cat.hunger = 90
        brush = next(
            i for i in runtime.apartment.furniture.values() if i.kind == "pet_brush"
        )
        del runtime.apartment.furniture[brush.id]
        assert not _evaluate(runtime, now)["cat"].get("pet_step")
        return
    raise AssertionError("nobody brushed the cat")


@pytest.mark.parametrize(
    ("clock", "step"),
    [
        ((7, 59, 59), None),
        ((8, 0, 0), "wait_meal"),
        ((8, 0, 54), "wait_meal"),
        ((8, 0, 55), "feed"),
        ((18, 2, 44), "feed"),
        ((18, 2, 45), None),
        ((12, 0, 0), None),
    ],
)
def test_the_feeder_pours_twice_a_day(clock, step):
    assert pet_care.feeding_step(datetime(2026, 5, 4, *clock)) == step


def _meal(hass, pets, kinds=("pet_feeder", "chair"), hour=8):
    runtime = _runtime(hass, pets, kinds=kinds)
    # The first tick that starts within the hour.
    return runtime, _at(hour) + TICK


def test_pets_gather_at_the_feeder(hass):
    pets = [_pet(name, kind, 90) for name, kind in (("a", "cat"), ("b", "dog"))]
    pets += [_pet("c", "fox", 90), _pet("d", "cat", 90)]
    runtime, first = _meal(hass, pets)
    steps = []
    for tick in range(-1, 4):
        _level(pets)
        views = _evaluate(runtime, first + tick * TICK, update_plan=True)
        at_feeder = [v for v in views.values() if v["pet_care_step"]]
        # Three places; the fourth pet does something else.
        assert len({v["seat_index"] for v in at_feeder}) == len(at_feeder) <= 3
        assert all(v["activity"] != "eat_bowl" for v in at_feeder)
        steps.append({v["pet_care_step"] for v in at_feeder})
        if steps[-1]:
            assert len(at_feeder) >= 2
    assert steps == [set(), {"wait_meal"}, {"feed"}, {"feed"}, set()]


def test_a_hungry_pet_really_eats_at_the_feeder(hass):
    cat = _pet("cat", "cat", 90)
    runtime, first = _meal(hass, [cat], ("pet_feeder", "pet_bowl"))
    bowl = next(i for i in runtime.apartment.furniture.values() if i.kind == "pet_bowl")
    before = runtime.apartment.bowl_level(bowl.id)
    cat.hunger, cat.fun = 20, 90
    view = _evaluate(runtime, first + TICK, update_plan=True)["cat"]
    assert (view["activity"], view["furniture_kind"], view["pet_care_step"]) == (
        "eat_bowl",
        "pet_feeder",
        "feed",
    )
    assert view["seat_index"] is not None
    assert runtime.apartment.bowl_level(bowl.id) == before
    # After the meal it goes on at its bowl.
    view = _evaluate(runtime, first + 3 * TICK, update_plan=True)["cat"]
    assert (view["activity"], view["furniture_kind"]) == ("eat_bowl", "pet_bowl")
    assert view["pet_care_step"] is None


def test_a_person_cleans_the_litter_box_when_the_cat_is_out(hass):
    residents = [_person("owner", energy=90), _pet("cat", "cat", 90)]
    scooped = 0
    for _, _, views in _watch(hass, residents, ("litter_box", "chair")):
        users = [v for v in views.values() if v["furniture_kind"] == "litter_box"]
        assert len(users) <= 1
        if users and users[0]["id"] == "owner":
            assert users[0]["household_step"] == "scoop_litter"
            assert users[0]["activity"] == "rest"
            scooped += 1
    assert scooped


def test_a_step_ends_when_its_supply_is_removed(hass):
    dog = _pet("dog", "dog", 90)
    for runtime, now, views in _watch(hass, [dog], ("dog_chew", "chair")):
        if views["dog"]["pet_care_step"] == "gnaw":
            del runtime.apartment.furniture[views["dog"]["furniture_id"]]
            after = _evaluate(runtime, now + TICK, update_plan=True)["dog"]
            assert after["pet_care_step"] is None
            assert after["furniture_id"] is None or (
                after["furniture_kind"] != "dog_chew"
            )
            return
    raise AssertionError("the dog never chewed")


def test_supplies_stay_for_the_whole_tick_when_fun_is_middling(hass):
    """Play with an object is not the start of an urgent recovery of fun."""
    pets = [_pet("dog", "dog", 90), _pet("cat", "cat", 90)]
    kinds = (*KINDS, "scratching_post", "cardboard_box")
    runtime = _runtime(hass, pets, kinds=kinds)
    seen = set()
    for tick in range(960):
        for pet in pets:
            pet.energy = pet.hunger = 90
            pet.fun = 50
            # Whatever it did before was not play.
            pet.planned_activity = "rest"
        now = _at(8) + TICK * tick
        planned = _evaluate(runtime, now, update_plan=True)
        read = _evaluate(runtime, now)
        for who, view in planned.items():
            step = view["pet_care_step"] or view["cat_prop_step"]
            if step is None or view["activity"] != "play":
                continue
            for key in ("activity", "furniture_id", "pet_care_step", "cat_prop_step"):
                assert read[who][key] == view[key], (who, step)
            seen.add(step)
    assert {"gnaw", "toss", "dig", "cover", "scratch"} <= seen


@pytest.mark.parametrize("tick", range(3))
def test_a_pet_that_wakes_at_feeding_time_stretches_first(hass, tick):
    pet = _pet("a", energy=20)
    runtime = _runtime(hass, [pet], kinds=("pet_bed", "pet_feeder"))
    # The first plan tick of the hour, then the one the pet wakes in.
    wakes = next(
        t
        for t in (_at(8) + TICK * n for n in range(5))
        if pet_care.feeding_step(_clock(t)) == "wait_meal"
    )
    wakes += TICK * tick
    for before in (3, 2, 1):
        view = _evaluate(runtime, wakes - TICK * before, update_plan=True)["a"]
    assert view["furniture_kind"] == "pet_bed"
    pet.energy = pet.fun = pet.hunger = 90
    view = _evaluate(runtime, wakes, update_plan=True)["a"]
    assert (view["pet_bed_step"], view["pet_care_step"]) == ("stretch", None)
    assert _evaluate(runtime, wakes)["a"]["pet_bed_step"] == "stretch"
    if tick < 2:
        after = _evaluate(runtime, wakes + TICK, update_plan=True)["a"]
        assert after["pet_care_step"] == "feed"


def _clock(stamp):
    return datetime.fromtimestamp(stamp, dt_util.get_default_time_zone())
