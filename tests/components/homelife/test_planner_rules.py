"""The planner rules on their own, and the order they are asked in."""

from dataclasses import replace
from types import SimpleNamespace

import pytest

from custom_components.homelife import feelings, outings
from custom_components.homelife.planner import decide
from custom_components.homelife.planner.proposal import Proposal, Who
from custom_components.homelife.planner.rules import fixed, leisure, meals, urgent

NOBODY_SITS = SimpleNamespace(full=lambda item, who=None: False)
ALL_TAKEN = SimpleNamespace(full=lambda item, who=None: True)


def _item(item_id, kind):
    return SimpleNamespace(id=item_id, kind=kind)


def _who(items=(), **given):
    who = Who(
        member=SimpleNamespace(
            id="anna", kind="person_casual", personality="", family=None
        ),
        room_id="home",
        items=list(items),
        pinned=False,
        reaction=None,
        outing=None,
        urgent_sleep=False,
        urgent_food=False,
        urgent_fun=False,
        slot=0,
    )
    return replace(who, **given)


def _tick(items=(), door=True):
    return SimpleNamespace(
        now=0.0,
        entry_door=SimpleNamespace(id="front", room_id="hall") if door else None,
        entry_items=list(items),
    )


def test_somebody_with_nothing_pressing_is_left_to_the_rest():
    assert decide.first(_tick(), _who(), NOBODY_SITS) is None


def test_the_first_rule_with_an_answer_wins():
    who = _who(
        pinned=True,
        reaction={"activity": "greet"},
        urgent_sleep=True,
        urgent_food=True,
    )
    order = []
    for field in ("pinned", "reaction", "urgent_sleep", "urgent_food"):
        order.append(decide.first(_tick(), who, NOBODY_SITS).rule)
        who = replace(who, **{field: None})
    assert order == ["onboarding", "reaction", "urgent_sleep", "urgent_food"]


@pytest.mark.parametrize(
    ("items", "expected"),
    [([_item("b", "bookcase")], ("read", "b")), ([], ("rest", None))],
)
def test_onboarding_reads_where_there_is_a_book(items, expected):
    found = fixed.onboarding(_tick(), _who(items, pinned=True), NOBODY_SITS)
    assert (found.activity, found.target_id) == expected


def test_a_reaction_points_only_at_furniture_of_the_room():
    reaction = {"activity": "play", "furniture_id": "r"}
    here = _who([_item("r", "rug")], reaction=reaction)
    assert fixed.reaction(_tick(), here, NOBODY_SITS).target_id == "r"
    assert fixed.reaction(_tick(), _who(reaction=reaction), NOBODY_SITS).target_id is (
        None
    )


def test_leaving_stops_at_a_free_shoe_cabinet():
    who = _who(outing="prepare")
    tick = _tick([_item("c", "shoe_cabinet")])
    assert fixed.outing(tick, who, NOBODY_SITS) == Proposal(
        rule="outing",
        activity=outings.PREPARE,
        room_id="hall",
        target_id="c",
        step="shoes",
    )
    assert fixed.outing(tick, who, ALL_TAKEN).opening_id == "front"
    back = fixed.outing(tick, _who(outing="return"), NOBODY_SITS)
    assert (back.activity, back.opening_id) == (outings.RETURN, "front")


def test_a_home_without_a_front_door_has_no_trips():
    who = _who(outing="prepare")
    assert fixed.outing(_tick(door=False), who, NOBODY_SITS) is None


def test_bored_at_once_takes_what_is_free():
    who = _who([_item("r", "rug")], urgent_fun=True)
    found = urgent.fun(_tick(), who, NOBODY_SITS)
    assert (found.target_id, found.leisure) == ("r", True)
    idle = urgent.fun(_tick(), who, ALL_TAKEN)
    assert (idle.activity, idle.target_id) == ("play", None)


def test_coffee_follows_routine_but_never_claims_a_busy_machine():
    machine = _item("maker", "coffee_machine")
    who = _who([machine], machine=machine, slot=1)
    assert decide.first(_tick(), who, ALL_TAKEN).rule == "continue_coffee"
    routine = replace(who, routine="cook")
    assert decide.first(_tick(), routine, ALL_TAKEN) == Proposal(
        "routine", "cook", "home"
    )
    assert (
        decide.first(_tick(), replace(routine, urgent_food=True), ALL_TAKEN).rule
        == "urgent_food"
    )
    cup = meals.coffee(_tick(), who, ALL_TAKEN)
    assert (cup.activity, cup.target_id, cup.step, cup.record) == (
        "coffee",
        None,
        "sip",
        machine,
    )
    cup = meals.coffee(_tick(), replace(who, slot=2), ALL_TAKEN)
    assert (cup.activity, cup.target_id, cup.step) == (
        feelings.DRINK_ACTIVITY,
        None,
        None,
    )


def test_a_bowl_taken_before_the_pour_and_a_bowl_just_filled():
    bowl = _item("bowl", "pet_bowl")
    assert meals.refill(_who(), ALL_TAKEN, bowl) == Proposal("refill", "rest", "home")
    food = meals.Bowls({"bowl": 15}, {"bowl": "anna"}, {}, 5)
    assert not food.bowl_has_food(bowl, "cat")
    cat = SimpleNamespace(id="cat", kind="cat")
    who = _who([bowl], member=cat)
    tick = SimpleNamespace(feeding=None)
    assert meals.pet_meal(tick, who, NOBODY_SITS, food, "cook", None) is None
    food = replace(food, pours={}, slot=6)
    result = meals.pet_meal(tick, who, NOBODY_SITS, food, "cook", None)
    assert (result.activity, result.target_id, result.record) == ("eat_bowl", "bowl", 5)
    assert food.levels["bowl"] == 15

    feeder = _item("auto", "pet_feeder")
    tick.feeding = "feed"
    who = replace(who, items=[bowl, feeder])
    result = meals.pet_meal(tick, who, NOBODY_SITS, food, "cook", None)
    assert result == Proposal("pet_meal", "eat_bowl", "home", "auto", step="feed")
    assert food.levels["bowl"] == 15


def test_cooking_at_the_table_becomes_a_snack_unless_for_a_reaction():
    table = _item("table", "dining_table")
    who = _who([table])
    assert meals.reserve_cook(who, NOBODY_SITS, None, None) == Proposal(
        "reservation", "snack", "home", "table"
    )
    reacting = replace(who, reaction={"activity": "cook"})
    assert meals.reserve_cook(reacting, NOBODY_SITS, table, None).activity == "cook"
    assert meals.reserve_cook(who, ALL_TAKEN, table, None) == Proposal(
        "reservation", "snack", "home"
    )


def test_a_new_meal_in_another_room_keeps_its_table_and_turn():
    table = _item("table", "dining_table")
    home = _who()
    home.member.hunger = 20
    home.member.refuge = None
    tick = SimpleNamespace(
        previous_meals={},
        furniture={"table": table},
        rooms={"home", "kitchen"},
        room_items={"kitchen": [table]},
        space_ids=["home", "kitchen"],
        slot_base=5,
    )

    def step(turn):
        return meals.meal_step(
            tick,
            home,
            NOBODY_SITS,
            activity="cook",
            target_item=None,
            slept_tonight=False,
            seed=0,
            human=True,
            kimchi=False,
            turn=turn,
        )

    start = step(3)
    assert (start.activity, start.room_id, start.target_id) == (
        "snack",
        "kitchen",
        "table",
    )
    assert start.record.next_turn == 4
    assert tick.previous_meals == {}
    tick.previous_meals["anna"] = start.record.meal
    tick.slot_base += 1
    following = step(4)
    assert (following.room_id, following.target_id) == ("kitchen", "table")
    assert following.record.next_turn is None
    assert following.record.meal.done == 2
    assert start.record.meal.done == 1


def test_leisure_uses_only_choices_and_jobs_in_the_final_room():
    table = _item("table", "dining_table")
    tick = _tick()
    tick.furniture = {"table": table}
    job = Proposal("leisure", "snack", "home", "table", leisure=True)
    pick = SimpleNamespace(
        kept=True,
        choice=SimpleNamespace(room_id="home", activity="read", furniture_id="desk"),
    )
    who = _who(leisure_turn=leisure.Turn(job, pick, True))
    assert decide.first(tick, replace(who, items=[table]), NOBODY_SITS) == job
    assert leisure.propose(tick, who, NOBODY_SITS) == Proposal(
        "keep_choice", "read", "home", "desk", leisure=True
    )
    assert decide.first(tick, replace(who, room_id="other"), NOBODY_SITS) == Proposal(
        "leisure", "play", "other", leisure=True
    )
