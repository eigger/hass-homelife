"""O-07 uses existing hunger plans, reservations and two dining seats."""

import pytest

from custom_components.homelife.room_snapshot import COOKING_KINDS

from .test_pet_bed import TICK, _at, _evaluate, _home, _person, _runtime


def hungry(who):
    member = _person(who, energy=90)
    member.hunger = 12
    return member


def test_meal_rotation(hass):
    kinds = sorted(COOKING_KINDS)
    runtime = _runtime(hass, [hungry("a")], kinds=[*kinds, "dining_table"])
    dishes = set()
    for tick in range(0, 2 * len(kinds), 2):
        now = _at(10) + tick * TICK
        cook = _evaluate(runtime, now, update_plan=True)["a"]
        dish = cook["meal_kind"]
        assert cook["activity"] == "cook" and cook["furniture_kind"] == dish
        dishes.add(dish)
        assert _evaluate(runtime, now)["a"]["furniture_id"] == cook["furniture_id"]
        for update in (False, True, True, False):
            eat = _evaluate(runtime, now + TICK, update_plan=update)["a"]
            assert eat["meal_kind"] == dish and eat["activity"] == "snack"
            assert eat["furniture_kind"] == "dining_table" and eat["seat_index"] == 0
    assert dishes == COOKING_KINDS


def test_busy_kitchen(hass):
    runtime = _runtime(
        hass,
        [hungry(i) for i in "abcd"],
        kinds=["oven", "oven", "toaster", "dining_table"],
    )
    now = _at(10)
    cooks = _evaluate(runtime, now, update_plan=True)
    assert {cooks[i]["furniture_id"] for i in "abc"} == {"oven0", "oven1", "toaster2"}
    assert cooks["d"]["meal_kind"] is None
    del runtime.apartment.residents["d"]
    diners = _evaluate(runtime, now + TICK, update_plan=True)
    assert {v["seat_index"] for v in diners.values()} == {0, 1, None}
    assert all(v["activity"] == "snack" for v in diners.values())


@pytest.mark.parametrize("interrupt", ["delete", "sleep", "skip"])
def test_interrupt(hass, interrupt):
    a = hungry("a")
    runtime = _runtime(hass, [a], kinds=["oven", "dining_table"])
    now = _at(10)
    _evaluate(runtime, now, update_plan=True)
    if interrupt == "delete":
        del runtime.apartment.furniture["oven0"]
    elif interrupt == "sleep":
        a.energy = 5
    else:
        now += TICK
    view = _evaluate(runtime, now + TICK, update_plan=True)["a"]
    if interrupt == "skip":
        assert view["activity"] == "cook" and view["furniture_kind"] == "oven"
    else:
        assert view["meal_kind"] is None


def test_finish_visit(hass):
    runtime = _home(
        hass, [hungry("a")], {"home": [], "other": ["oven", "dining_table"]}
    )
    for tick in range(12):
        now = _at(10) + tick * TICK
        if _evaluate(runtime, now, update_plan=True)["a"]["meal_kind"]:
            assert (
                _evaluate(runtime, now + TICK, update_plan=True)["a"]["furniture_kind"]
                == "dining_table"
            )
            return
    pytest.fail("no kitchen visit")
