"""Gardening and cooking: harvests and dishes are consumables with provenance."""

from collections import Counter
from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import creativity as art
from custom_components.homelife.apartment import (
    Apartment,
    CeilingLight,
    Furniture,
    ResidentMember,
)
from custom_components.homelife.room import RoomRuntime

PLANTER = "planter"
STOVE = "stove"
OVEN = "oven"
NEW = [kind for kind, task in art.TASKS.items() if task.field not in art.GALLERY]


def equipped():
    home = Apartment.starter()
    home.furniture[PLANTER] = Furniture(PLANTER, "home", "planter_box", 20, 70)
    home.furniture[STOVE] = Furniture(STOVE, "kitchen", "induction", 20, 30)
    home.furniture[OVEN] = Furniture(OVEN, "kitchen", "oven", 70, 40)
    return home


def begin(home, member, kind, now=100):
    """Put one particular project in the resident's hands."""
    state = member.creative
    task = art.TASKS[kind]
    state.skill[task.field] = max(state.skill[task.field], task.minimum)
    state.sequence += 1
    goal = art.Goal(
        f"{member.id}:{state.sequence}",
        task.field,
        kind,
        "daily",
        "daily",
        now,
        task.minutes * 60 * art.SECOND,
    )
    if task.field == "cooking" and (row := art._free_harvest(home)):
        goal.ingredient = {k: row[k] for k in ("id", "crop", "grower", "grower_name")}
    state.goal = goal
    return goal


def place(home, kind):
    return next(
        i.id for i in home.furniture.values() if i.kind in art.TASKS[kind].furniture
    )


def finish(home, member, kind, now=100):
    goal = begin(home, member, kind, now)
    art.commit(home, member, now, goal.id, place(home, kind))
    art.commit(home, member, now + goal.required_us / art.SECOND)
    assert member.creative.goal is None
    return home.pantry[goal.id]


def morning():
    return int(
        datetime(2026, 1, 5, 7, tzinfo=dt_util.get_default_time_zone()).timestamp()
    )


def unlit_kitchen(home):
    """A kitchen lamp that is off: a room with no lamp at all has daylight."""
    home.lights["kitchen_lamp"] = CeilingLight("kitchen_lamp", "kitchen")


def household(hass, people=1):
    runtime = RoomRuntime(hass)
    home = runtime.apartment = equipped()
    runtime.light = "unavailable"
    # Fixed IDs: personality and every draw derive from them.
    for n in range(people):
        home.residents[f"person{n}"] = ResidentMember(
            f"person{n}", f"P{n}", "person_maker", "home", "#6c92b8"
        )
    return runtime, home


def test_grow_cook_serve():
    home = equipped()
    mori = home.residents["mori"]
    ada = home.add_resident("Ada", "person_maker", "home")
    crop = finish(home, mori, "tomatoes")
    assert crop["result"] == "harvest" and crop["grower_name"] == "Mori"
    assert mori.creative.harvest["id"] == crop["id"]
    assert not home.works
    dish = finish(home, ada, "simple_meal", 50000)
    assert crop["id"] not in home.pantry
    assert (dish["crop"], dish["grower"], dish["name"]) == ("tomatoes", "mori", "Ada")
    served = art.serve(home)
    assert served == {
        "kind": "simple_meal",
        "cook": ada.id,
        "cook_name": "Ada",
        "crop": "tomatoes",
        "grower": "mori",
        "grower_name": "Mori",
    }
    assert art.serve(home) is None and not home.pantry
    plain = finish(home, ada, "simple_meal", 90000)
    assert plain["crop"] is None and plain["grower_name"] is None


def test_one_harvest_for_two_cooks():
    home = equipped()
    mori = home.residents["mori"]
    ada = home.add_resident("Ada", "person_maker", "home")
    crop = finish(home, mori, "sprouts")
    for member in (mori, ada):
        member.creative.skill.update(writing=0, art=0)
    first = begin(home, mori, "simple_meal", 5000)
    second = begin(home, ada, "simple_meal", 5000)
    assert first.ingredient["id"] == crop["id"] and second.ingredient is None
    saved = home.dump()
    # A hand-edited double claim is repaired: only one keeps it.
    saved["residents"][1]["creative"]["goal"]["ingredient"] = first.ingredient
    again = Apartment.restore(saved)
    claims = [m.creative.goal.ingredient for m in again.residents.values()]
    assert sum(bool(c) for c in claims) == 1
    home.remove_resident(mori.id)
    assert art._free_harvest(home)["id"] == crop["id"]


def test_reservation_is_atomic_with_the_draw():
    home = equipped()
    mori = home.residents["mori"]
    ada = home.add_resident("Ada", "person_maker", "home")
    finish(home, mori, "sprouts")
    places = {"induction"}
    preview = art.draw(home, ada, 5000, places=places)
    assert preview.field == "cooking" and preview.ingredient
    assert ada.creative.goal is None and art._free_harvest(home)
    art.start(ada, preview)
    assert art._free_harvest(home) is None
    assert art.draw(home, mori, 5000, places=places).ingredient is None


def test_legacy_and_double_load():
    data = equipped().dump()
    data.pop("pantry")
    raw = data["residents"][0]["creative"]
    for key in ("authored", "finished_at", "harvest"):
        raw.pop(key)
    raw["interest"] = {"writing": 71, "art": 72}
    raw["skill"] = {"writing": 3, "art": 4}
    raw["completed"] = raw["sequence"] = 2
    home = Apartment.restore(data)
    state = home.residents["mori"].creative
    assert state.interest["writing"] == 71 and state.skill["gardening"] == 0
    assert state.authored and state.interest["cooking"] >= 40
    home.residents["mori"].habits["cook"] = 500
    again = Apartment.restore(home.dump())
    assert again.residents["mori"].creative == state
    assert again.dump() == Apartment.restore(again.dump()).dump()


def test_bad_pantry_is_repaired():
    home = equipped()
    mori = home.residents["mori"]
    crop = finish(home, mori, "herbs")
    goal = begin(home, mori, "new_menu", 50000)
    data = home.dump()
    data["pantry"].update(
        {
            "x": 2,
            "mori:90": {**crop, "kind": "memo"},
            "mori:91": {**crop, "id": "mori:91"},
            "mori:92": {**crop, "sequence": 92, "created_at": float("nan")},
            "mori:93": {**crop, "sequence": 93, "kind": []},
        }
    )
    state = data["residents"][0]["creative"]
    state["harvest"] = {"crop": "rocks", "at": -1}
    again = Apartment.restore(data)
    assert set(again.pantry) == {crop["id"]}
    assert again.residents["mori"].creative.goal.ingredient == goal.ingredient
    assert again.furniture == home.furniture
    data["pantry"] = "junk"
    again = Apartment.restore(data)
    assert not again.pantry
    assert again.residents["mori"].creative.goal.ingredient is None


def test_restart_before_completion(hass):
    runtime, home = household(hass, 0)
    mori = home.residents["mori"]
    finish(home, mori, "sprouts")
    goal = begin(home, mori, "simple_meal", 5000)
    art.commit(home, mori, 5000, goal.id, STOVE)
    end = 5000 + goal.required_us / art.SECOND
    art.commit(home, mori, end - 1, goal.id, STOVE)
    saved = runtime._storage_data()
    later = end + 86400
    again = RoomRuntime(hass)
    again._restore_world(saved, later)
    home = again.apartment
    mori = home.residents["mori"]
    art.commit(home, mori, later, goal.id, STOVE)
    assert mori.creative.goal.progress_us == goal.required_us - art.SECOND
    assert [r["result"] for r in home.pantry.values()] == ["harvest"]
    art.commit(home, mori, later + 10)
    skill = mori.creative.skill["cooking"]
    assert [r["result"] for r in home.pantry.values()] == ["dish"]
    # The old goal and harvest saved beside the finished dish never pay twice.
    data = home.dump()
    data["residents"][0]["creative"] = saved["apartment"]["residents"][0]["creative"]
    data["pantry"] |= saved["apartment"]["pantry"]
    replay = Apartment.restore(data)
    state = replay.residents["mori"].creative
    assert state.goal is None and state.skill["cooking"] == skill
    assert [r["result"] for r in replay.pantry.values()] == ["dish"]


def test_removed_workplace(hass):
    home = equipped()
    mori = home.residents["mori"]
    finish(home, mori, "sprouts")
    goal = begin(home, mori, "baking", 5000)
    art.commit(home, mori, 5000, goal.id, OVEN)
    art.commit(home, mori, 5060, goal.id, OVEN)
    oven = home.furniture.pop(OVEN)
    art.commit(home, mori, 5070, reason="rest")
    assert goal.reason == "missing_oven" and goal.desk is None
    assert art.expire(home, mori, 6000) and mori.creative.goal is goal
    home.furniture[OVEN] = oven
    assert art.expire(home, mori, 7000) and goal.lost_at is None
    del home.furniture[OVEN]
    art.expire(home, mori, 8000)
    assert not art.expire(home, mori, 8000 + art.LOST_AFTER - 1)
    assert art.expire(home, mori, 8000 + art.LOST_AFTER)
    assert mori.creative.goal is None and art._free_harvest(home)
    # A desk project keeps waiting for its desk, as before.
    goal = art.choose(Apartment.starter(), home.add_resident("B", "mori", "home"), 100)
    assert goal.field in art.GALLERY
    home.furniture.clear()
    other = next(m for m in home.residents.values() if m.creative.goal is goal)
    assert not art.expire(home, other, 10**9) and other.creative.goal is goal


def test_cap_keeps_reserved_harvest():
    home = equipped()
    mori = home.residents["mori"]
    ada = home.add_resident("Ada", "person_maker", "home")
    first = finish(home, mori, "sprouts")
    begin(home, ada, "simple_meal", 2000)
    for n in range(art.PANTRY_LIMIT + 3):
        finish(home, mori, "sprouts", 10000 + n * 5000)
    harvests = [r for r in home.pantry.values() if r["result"] == "harvest"]
    assert len(harvests) == art.PANTRY_LIMIT and first["id"] in home.pantry
    assert not home.works
    assert Apartment.restore(home.dump()).pantry == home.pantry


def test_homes_without_new_furniture_are_unchanged():
    home = Apartment.starter()
    mori = home.residents["mori"]
    options = art.candidates(home, mori, 100)
    assert {row[0] for row in options} == {"memo", "sketch"}
    assert options == art.candidates(home, mori, 100, places={"desk"})
    plain = art.draw(home, mori, 100)
    seasonal = art.draw(home, mori, 100, season="winter", weather="rainy")
    assert (plain.id, plain.kind) == (seasonal.id, seasonal.kind)


def test_experienced_subjects():
    home = equipped()
    mori = home.residents["mori"]
    finish(home, mori, "tomatoes")
    state = mori.creative
    now = state.harvest["at"] + 100
    found = {}
    for n in range(200):
        picked = art._subject(state, f"mori:{n}", now, "winter", "pouring")
        if picked:
            found[picked[1]] = picked[0]
    assert found == {
        state.harvest["id"]: "harvest",
        "weather": "rain",
        "season": "winter",
    }
    later = now + art.HARVEST_MEMORY
    picked = {art._subject(state, f"mori:{n}", later, None, None) for n in range(200)}
    assert picked == {None}
    goal = art.Goal("mori:2", "art", "sketch", "harvest", "mori:1", now, 1800000000)
    state.sequence, state.goal = 2, goal
    assert Apartment.restore(home.dump()).residents["mori"].creative.goal == goal


def test_project_is_not_a_meal(hass):
    runtime, home = household(hass, 0)
    del home.furniture["starter_desk"]
    mori = home.residents["mori"]
    begin(home, mori, "baking", morning())
    now = morning()
    while mori.creative.goal.since_us is None:
        runtime._advance_world(now, schedule_save=False)
        now += 55
        assert now < morning() + 86400
    assert mori.planned_activity == "create"
    view = next(
        p
        for p in runtime._resident_members_snapshot(now - 54, set())
        if p["id"] == "mori"
    )
    assert (view["activity"], view["meal_kind"]) == ("cook", "oven")
    assert view["furniture_id"] == OVEN and view["current_room_id"] == "kitchen"
    assert view["project"]["goal"]["kind"] == "baking"
    assert mori.planned_activity == "create"
    hunger, habit = mori.hunger, mori.habits.get("cook", 0)
    runtime._advance_world(now, schedule_save=False)
    assert mori.hunger < hunger
    assert mori.habits.get("cook", 0) == habit


def test_a_dark_kitchen_does_not_hold_back_the_desk(hass):
    runtime, home = household(hass, 0)
    del home.furniture[PLANTER]
    mori = home.residents["mori"]
    mori.creative.skill.update(writing=0, art=0)
    # The bedroom lamp is on and the kitchen lamp is off.
    unlit_kitchen(home)
    runtime.light = "on"
    for now in range(morning(), morning() + 86400, 55):
        runtime._plan_residents(now)
        if mori.creative.goal:
            assert mori.creative.goal.field in art.GALLERY
    assert home.works


def run_days(hass, days, reads=0, people=1, on_view=None, on_day=None):
    """Live ``days`` days; ``on_day(n, home)`` sees the home after each full day."""
    runtime, home = household(hass, people)
    start, day = morning(), 0
    for now in range(start, start + int(days * 86400), 55):
        if on_day and (now - start) // 86400 > day:
            day += 1
            on_day(day, home)
        plans = runtime._advance_world(now, schedule_save=False)
        for kind in (PLANTER, STOVE, OVEN):
            assert sum(p["furniture_id"] == kind for p in plans) <= 1
        for n in range(reads):
            views = runtime._resident_members_snapshot(now + n, runtime._lit_rooms())
            if on_view:
                on_view(views)
    if on_day:
        on_day(day + 1, home)
    return runtime, home


def test_chain_through_the_live_planner(hass):
    seen = set()

    def watch(views):
        for view in views:
            if view.get("household_step") and view["furniture_id"] == PLANTER:
                seen.add(view["household_step"])
            if view["activity"] == "cook" and view["project"].get("goal"):
                seen.add("cooking")
            if (dish := view.get("dish")) and dish["crop"]:
                assert view["activity"] == "snack" and view["meal_kind"]
                assert dish["grower_name"] and dish["cook_name"]
                seen.add("ate")

    runtime, home = run_days(hass, 3, reads=1, on_view=watch)
    assert {"sow", "water", "harvest", "cooking", "ate"} <= seen
    events = Counter(row["event"] for row in runtime.journal)
    assert events["resident_harvested"]
    ate = next(r for r in runtime.journal if r["event"] == "resident_ate_homegrown")
    assert ate["crop"] and ate["grower_name"] and ate["cook_name"]
    assert "pantry" not in runtime.snapshot(morning() + 3 * 86400)["apartment"]


def test_reads_do_not_change_outcomes(hass):
    """Pure reads never draw, reserve, finish or serve, with several residents."""
    results = []
    for reads in (0, 1, 2):
        runtime, home = household(hass, 2)
        for now in range(morning(), morning() + int(1.5 * 86400), 55):
            runtime._advance_world(now, schedule_save=False)
            for _ in range(reads):
                runtime._evaluate_residents(now, set(), update_plan=False)
        results.append(
            (
                home.pantry,
                [(w["author"], w["kind"]) for w in home.works.values()],
                runtime.journal,
            )
        )
    assert results[0] == results[1] == results[2]
    assert any(r["event"] == "resident_ate_homegrown" for r in results[0][2])


def test_single_resident_with_panel_reads(hass):
    def outcome(reads):
        runtime, home = run_days(hass, 2, reads=reads, people=0)
        state = home.residents["mori"].creative
        return (
            [(r["kind"], r["crop"]) for r in home.pantry.values()],
            [w["kind"] for w in home.works.values()],
            state.sequence,
        )

    assert outcome(0) == outcome(1) == outcome(2)


def test_gallery_is_not_starved(hass):
    """The first day; test_pacing_with_two_friends follows the same home for 120 days."""
    _, home = run_days(hass, 1)
    members = home.residents.values()
    assert home.works
    for field in ("writing", "art", "gardening", "cooking"):
        assert any(m.creative.skill[field] for m in members), field


def plan_until(runtime, start, done, limit=3 * 86400):
    """Run committed plan ticks until ``done``; return the time it happened."""
    for now in range(start, start + limit, 55):
        runtime._advance_world(now, schedule_save=False)
        if done():
            return now
    pytest.fail("never happened")


def test_a_lit_stove_replaces_a_dark_one_at_once(hass):
    runtime, home = household(hass, 0)
    del home.furniture["starter_desk"]
    del home.furniture[OVEN]
    mori = home.residents["mori"]
    goal = begin(home, mori, "simple_meal", morning())
    now = plan_until(runtime, morning(), lambda: goal.since_us is not None)
    assert goal.desk == STOVE
    # The kitchen lamp goes off, and a second stove stands in the lit bedroom.
    unlit_kitchen(home)
    runtime.light = "on"
    home.furniture["near"] = Furniture("near", "home", "induction", 60, 70)
    plan_until(runtime, now + 55, lambda: goal.desk == "near", 6 * 3600)
    assert mori.creative.goal is goal and goal.since_us is not None
    assert goal.dark_at is None
    state = mori.creative.goal
    view = runtime._evaluate_residents(
        goal.since_us // art.SECOND + 1, {"home"}, update_plan=False
    )[0]
    assert view["furniture_id"] == "near" and mori.creative.goal is state


def test_a_goal_held_by_darkness_is_given_up_after_a_day(hass):
    runtime, home = household(hass, 0)
    mori = home.residents["mori"]
    mori.creative.skill.update(writing=0, art=0)
    crop = finish(home, mori, "sprouts", morning() - 7200)
    del home.furniture[PLANTER]
    del home.furniture[OVEN]
    goal = begin(home, mori, "simple_meal", morning())
    assert goal.ingredient["id"] == crop["id"]
    now = plan_until(runtime, morning(), lambda: goal.since_us is not None)
    # The kitchen goes dark for good; the lamp by the desk stays on.
    unlit_kitchen(home)
    runtime.light = "on"
    paused = plan_until(runtime, now + 55, lambda: goal.dark_at is not None)
    assert goal.reason == "dark" and art._free_harvest(home) is None
    saved = Apartment.restore(home.dump()).residents["mori"].creative.goal
    assert saved.dark_at == goal.dark_at
    dropped = plan_until(runtime, paused + 55, lambda: mori.creative.goal is not goal)
    assert dropped - goal.dark_at >= art.LOST_AFTER
    assert art._free_harvest(home)["id"] == crop["id"]
    plan_until(
        runtime,
        dropped + 55,
        lambda: any(w["author"] == "mori" for w in home.works.values()),
    )


def test_a_dark_desk_goal_keeps_waiting(hass):
    runtime, home = household(hass, 0)
    mori = home.residents["mori"]
    for kind in (PLANTER, STOVE, OVEN):
        del home.furniture[kind]
    goal = art.choose(home, mori, morning())
    # Asleep in the dark all along.
    mori.energy = 60
    runtime.light = "off"
    for now in range(morning(), morning() + 3 * 86400, 55):
        runtime._plan_residents(now)
    assert mori.creative.goal is goal and goal.dark_at is None
    # Darkness never counts against work at a desk.
    assert not art.shade(mori, morning() + 3 * 86400, True)
    assert mori.creative.goal is goal


@pytest.mark.parametrize(
    ("appliance", "served"), [("fruit_basket", False), ("toaster", True)]
)
def test_only_a_cooked_meal_takes_a_dish(hass, appliance, served):
    runtime, home = household(hass, 1)
    del home.furniture[PLANTER]
    del home.furniture[STOVE]
    del home.furniture[OVEN]
    home.furniture["food"] = Furniture("food", "kitchen", appliance, 30, 40)
    home.pantry["mori:1"] = {
        "id": "mori:1",
        "author": "mori",
        "name": "Mori",
        "sequence": 1,
        "kind": "simple_meal",
        "result": "dish",
        "created_at": 100,
        "skill_after": 4,
        "crop": None,
        "grower": None,
        "grower_name": None,
        "ingredient": None,
    }
    eater = home.residents["person0"]
    eater.room_id = "kitchen"
    ate = set()
    for now in range(morning(), morning() + 86400, 55):
        eater.hunger = 1
        for plan in runtime._plan_residents(now):
            if plan["meal_kind"] and plan["activity"] == "snack":
                ate.add(plan["meal_kind"])
        if ate:
            break
    assert ate == {appliance}
    assert ("mori:1" not in home.pantry) is served


def test_the_screen_never_gets_the_creative_internals(hass):
    runtime, home = household(hass, 1)
    begin(home, home.residents["mori"], "simple_meal", morning())
    snapshot = runtime.snapshot(morning())
    for member in snapshot["apartment"]["residents"]:
        assert "creative" not in member
    assert "pantry" not in snapshot["apartment"]
    assert all("creative" in m for m in home.dump()["residents"])
