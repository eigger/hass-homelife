"""Books, presents, lessons and ambitions between residents (P5)."""

from copy import deepcopy

import pytest

from custom_components.homelife import creativity as art
from custom_components.homelife import together
from custom_components.homelife.apartment import Apartment, ResidentMember

from .test_produce import finish, household, morning, run_days, unlit_kitchen

DESK = "starter_desk"
ADA = "person0"
BEA = "person1"


def befriend(*members):
    for first in members:
        for second in members:
            if first is not second:
                first.affinity[second.id] = 4000


def village(people=1, friends=True):
    home = Apartment.starter()
    for n, name in enumerate(("Ada", "Bea")[:people]):
        home.residents[f"person{n}"] = ResidentMember(
            f"person{n}", name, "person_maker", "home", "#6c92b8"
        )
    if friends:
        befriend(*home.residents.values())
    return home


def make(home, member, kind, now):
    """Finish one gallery project with the real commit path."""
    state = member.creative
    task = art.TASKS[kind]
    state.skill[task.field] = max(state.skill[task.field], task.minimum)
    state.goal = None
    state.sequence += 1
    goal = art.Goal(
        f"{member.id}:{state.sequence}",
        task.field,
        kind,
        "home",
        "daily",
        now,
        task.minutes * 60 * art.SECOND,
    )
    if kind == "picture_book":
        goal.sources = together.book_sources(home, member)
    state.goal = goal
    art.commit(home, member, now, goal.id, DESK)
    art.commit(home, member, now + goal.required_us / art.SECOND)
    assert state.goal is None
    return home.works[goal.id]


def begin_book(home, member, now=1000):
    state = member.creative
    state.skill["writing"] = max(state.skill["writing"], 30)
    for _ in range(400):
        goal = art.draw(home, member, now)
        if goal.kind == "picture_book":
            return art.start(member, goal)
        state.sequence += 1
    pytest.fail("no picture book drawn")


def finish_goal(home, member, now):
    goal = member.creative.goal
    art.commit(home, member, now, goal.id, DESK)
    art.commit(home, member, now + goal.required_us / art.SECOND)
    return home.works[goal.id]


def sources(home, writer="mori", painter=ADA):
    story = make(home, home.residents[writer], "memo", 100)
    picture = make(home, home.residents[painter], "sketch", 200)
    return story, picture


def test_a_story_and_a_friends_picture_become_one_book():
    home = village()
    mori, ada = home.residents["mori"], home.residents[ADA]
    story, picture = sources(home)
    goal = begin_book(home, mori)
    assert goal.sources["text"] == story["id"]
    assert goal.sources["picture"] == picture["id"]
    before = ada.creative.skill["art"]
    writing = mori.creative.skill["writing"]
    book = finish_goal(home, mori, 2000)
    assert (book["author"], book["coauthor"], book["coauthor_name"]) == (
        "mori",
        ADA,
        "Ada",
    )
    assert book["kind"] == "picture_book" and book["result"] == "text"
    assert mori.creative.skill["writing"] == writing + 4
    assert ada.creative.skill["art"] == before + 1
    # The sources stay where they are and are never used again.
    assert story["id"] in home.works and picture["id"] in home.works
    assert together.book_sources(home, mori) is None
    again = Apartment.restore(home.dump())
    twice = Apartment.restore(again.dump())
    assert again.dump() == twice.dump()
    assert twice.residents[ADA].creative.skill["art"] == before + 1
    assert together.book_sources(twice, twice.residents["mori"]) is None


def test_two_writers_cannot_share_one_picture():
    home = village(2)
    mori, bea = home.residents["mori"], home.residents[BEA]
    make(home, mori, "memo", 100)
    make(home, bea, "memo", 150)
    picture = make(home, home.residents[ADA], "sketch", 200)
    begin_book(home, mori)
    assert together.book_sources(home, bea) is None
    assert picture["id"] in together.reserved_sources(home)
    bea.creative.skill["writing"] = 40
    assert "picture_book" not in {row[0] for row in art.candidates(home, bea, 1000)}


def test_no_book_without_a_mutual_friend():
    home = village(friends=False)
    mori = home.residents["mori"]
    sources(home)
    assert together.book_sources(home, mori) is None
    mori.affinity[ADA] = 9000
    assert together.book_sources(home, mori) is None


@pytest.mark.parametrize("gone", ["friend", "picture"])
def test_a_book_outlives_its_friend_and_sources(gone):
    home = village()
    mori = home.residents["mori"]
    story, picture = sources(home)
    begin_book(home, mori)
    if gone == "friend":
        home.remove_resident(ADA)
    else:
        del home.works[picture["id"]]
    book = finish_goal(home, mori, 2000)
    assert book["coauthor_name"] == "Ada"


def test_reserved_sources_are_not_archived():
    home = village()
    mori = home.residents["mori"]
    make(home, home.residents[ADA], "sketch", 50)
    story = make(home, mori, "memo", 60)
    begin_book(home, mori)
    reserved = together.reserved_sources(home)
    home.works[story["id"]]["display"] = None
    for n in range(60):
        key = f"ghost:{n + 1}"
        home.works[key] = dict(
            home.works[story["id"]],
            id=key,
            author="ghost",
            created_at=1000 + n,
            display=None,
            first=False,
        )
    art.tidy_works(home)
    assert reserved <= set(home.works)


def test_a_book_restarted_a_second_before_the_end():
    home = village()
    mori = home.residents["mori"]
    sources(home)
    goal = begin_book(home, mori)
    art.commit(home, mori, 2000, goal.id, DESK)
    art.commit(home, mori, 2000 + goal.required_us / 1e6 - 1, goal.id, DESK)
    again = Apartment.restore(home.dump())
    mori = again.residents["mori"]
    assert mori.creative.goal.sources == goal.sources
    before = again.residents[ADA].creative.skill["art"]
    art.commit(again, mori, 90000, goal.id, DESK)
    art.commit(again, mori, 90001)
    art.commit(again, mori, 90002)
    assert sum(w["kind"] == "picture_book" for w in again.works.values()) == 1
    assert again.residents[ADA].creative.skill["art"] == before + 1


def test_combined_hobbies_need_both_skills_and_reward_both():
    home = village(0)
    mori = home.residents["mori"]
    mori.creative.skill.update(writing=10, art=10, cooking=10, gardening=10)
    kinds = {row[0] for row in art.candidates(home, mori, 0)}
    assert not {"recipe_book", "plant_study"} & kinds
    mori.creative.learned += ["simple_meal", "new_menu", "herbs"]
    kinds = {row[0] for row in art.candidates(home, mori, 0)}
    assert {"recipe_book", "plant_study"} <= kinds
    for kind, area, other in (
        ("recipe_book", "writing", "cooking"),
        ("plant_study", "art", "gardening"),
    ):
        before = dict(mori.creative.skill)
        work = make(home, mori, kind, 100)
        assert mori.creative.skill[area] == before[area] + 4
        assert mori.creative.skill[other] == before[other] + 2
        assert work["extra_skill"] == {other: before[other] + 2}
        # The same book is not offered again straight away.
        assert kind not in {row[0] for row in art.candidates(home, mori, 0)}
    assert Apartment.restore(home.dump()).residents["mori"].creative == mori.creative


def test_books_are_not_announced_as_skills():
    home = village(0)
    mori = home.residents["mori"]
    mori.creative.skill.update(writing=40, art=40)
    assert not set(together.BOOKS) & set(art.project_view(mori)["unlocked"])


def pairs_of(home):
    members = list(home.residents.values())
    return [
        (first, second)
        for n, first in enumerate(members)
        for second in members[n + 1 :]
    ]


def gift_day(home, start=1):
    for day in range(start, start + 60):
        if given := together.give(home, pairs_of(home), day * 86400, day):
            return day, given
    pytest.fail("no present in sixty days")


def test_presents_keep_author_and_display_and_wait_a_week():
    home = village()
    mori, ada = home.residents["mori"], home.residents[ADA]
    first = make(home, mori, "memo", 100)
    assert together.give(home, pairs_of(home), 86400, 1) == []
    for n in range(8):
        make(home, mori, "memo", 200 + n * 2000)
    desk_work = next(w for w in home.works.values() if w["display"])
    shown = desk_work["display"]
    day, [(giver, friend, work)] = gift_day(home)
    assert (giver, friend) == (mori, ada)
    assert work["author"] == "mori" and work["owner"] == ADA
    assert work["given"]["from_name"] == "Mori" and work["id"] != first["id"]
    assert desk_work["display"] == shown
    for later in range(day, day + together.GIFT_WAIT):
        assert together.give(home, pairs_of(home), later * 86400, later) == []
    second_day, [(_, _, other)] = gift_day(home, day + together.GIFT_WAIT)
    assert second_day - day >= 7 and other["id"] != work["id"]
    again = Apartment.restore(home.dump())
    assert again.works[work["id"]]["owner_name"] == "Ada"
    assert again.residents["mori"].creative.gave_day == second_day
    assert again.residents[ADA].creative.got_day == second_day


def test_a_damaged_future_day_does_not_stop_presents():
    home = village()
    mori = home.residents["mori"]
    for n in range(3):
        make(home, mori, "memo", 100 + n * 2000)
    mori.creative.gave_day = 3_999_999
    assert gift_day(home)[1][0][0] is mori


def test_presents_are_kept_up_to_a_cap_until_the_owner_leaves():
    home = village()
    mori = home.residents["mori"]
    for n in range(8):
        make(home, mori, "memo", 100 + n * 2000)
    for n, work in enumerate(list(home.works.values())[1:6]):
        work.update(
            owner=ADA,
            owner_name="Ada",
            display=None,
            given={
                "at": 100 + n,
                "from": "mori",
                "from_name": "Mori",
                "to": ADA,
                "to_name": "Ada",
            },
        )
    kept = together.protected_works(home)
    assert len(kept) == together.GIFT_PROTECTED
    home.remove_resident(ADA)
    assert together.protected_works(home) == set()
    assert len(home.works) == 8


def pupils(teacher=40, learner=0):
    home = village()
    mori, ada = home.residents["mori"], home.residents[ADA]
    mori.creative.skill.update(writing=teacher)
    ada.creative.skill.update(writing=learner)
    return home, mori, ada


def teach(lessons, home, now, day=10, pairs=None):
    pairs = pairs_of(home) if pairs is None else pairs
    return together.teach(lessons, pairs, now, day, art.FIELDS)


def test_a_lesson_pays_only_after_its_time_and_once_a_day():
    home, mori, ada = pupils()
    lessons = {}
    for now in (0, 55):
        assert teach(lessons, home, now) == [] and ada.creative.skill["writing"] == 0
    [(teacher, learner, area, before)] = teach(lessons, home, 110)
    assert (teacher, learner, area, before) == (mori, ada, "writing", 0)
    assert ada.creative.skill["writing"] == 2 and mori.creative.skill["writing"] == 40
    for now in range(165, 1200, 55):
        assert teach(lessons, home, now) == []
    assert not lessons
    teach(lessons, home, 2000, day=11)
    assert lessons


def test_interrupted_lessons_give_nothing():
    home, mori, ada = pupils()
    lessons = {}
    teach(lessons, home, 0)
    teach(lessons, home, 55, pairs=[])
    assert not lessons
    teach(lessons, home, 100)
    # A silence longer than the gap, such as Home Assistant being down.
    teach(lessons, home, 100 + 86400)
    assert ada.creative.skill["writing"] == 0
    assert lessons[ADA]["since"] == 100 + 86400


def test_a_lesson_stops_short_of_the_teacher_and_needs_a_lead():
    home, mori, ada = pupils(30, 10)
    lessons = {}
    for now in (0, 55, 110):
        teach(lessons, home, now)
    assert ada.creative.skill["writing"] == 12
    ada.creative.lesson_day = None
    ada.creative.skill["writing"] = 11
    teach(lessons, home, 500)
    assert not lessons
    for teacher, learner in ((29, 0), (40, 21)):
        home, mori, ada = pupils(teacher, learner)
        teach(lessons := {}, home, 0)
        assert not lessons


def test_ambition_is_chosen_counted_and_fulfilled_once():
    home = village(0)
    mori = home.residents["mori"]
    mori.creative.skill.update(writing=0, art=0)
    assert not together.hope(mori)
    mori.creative.skill["writing"] = 10
    assert together.hope(mori)
    assert mori.creative.ambition["kind"] == "author"
    assert not together.hope(mori)
    target = together.AMBITIONS["author"][1]
    for n in range(target):
        make(home, mori, "memo", 100 + n * 2000)
        assert together.fulfil(mori) is None
    share = target * 2 // 3
    assert art.project_view(mori)["ambition"]["progress"] == share
    for n in range(target - share):
        make(home, mori, "diary", 200_000 + n * 9000)
    # Archived works keep counting.
    home.works.clear()
    restored = Apartment.restore(home.dump()).residents["mori"]
    assert restored.creative.ambition == mori.creative.ambition
    assert together.fulfil(mori) == "author"
    assert together.fulfil(mori) is None
    assert not together.hope(mori)
    mori.creative.skill["art"] = 10
    assert together.hope(mori) and mori.creative.ambition["kind"] == "exhibition"


def test_eaten_dishes_and_used_harvests_still_count():
    home = village()
    mori = home.residents["mori"]
    mori.creative.skill["cooking"] = 10
    mori.creative.interest["cooking"] = 100
    mori.creative.skill.update(writing=0, art=0, gardening=0)
    together.hope(mori)
    assert mori.creative.ambition["kind"] == "chef"
    from .test_produce import equipped

    home.furniture.update(equipped().furniture)
    finish(home, mori, "simple_meal")
    art.serve(home)
    assert not home.pantry
    assert art.project_view(mori)["ambition"]["progress"] == 1


def test_an_ambition_only_nudges():
    home = village(0)
    mori = home.residents["mori"]
    mori.creative.skill.update(writing=10, art=10)
    plain = {row[:2]: row[3] for row in art.candidates(home, mori, 0)}
    together.hope(mori)
    field = together.AMBITIONS[mori.creative.ambition["kind"]][0]
    for (kind, topic), weight in plain.items():
        nudged = {row[:2]: row[3] for row in art.candidates(home, mori, 0)}
        factor = 1.2 if art.TASKS[kind].field == field else 1
        assert nudged[kind, topic] == pytest.approx(weight * factor)


@pytest.mark.parametrize(
    "corrupt",
    [
        {"ambition": {"kind": "nope"}},
        {"ambition": {"kind": "author", "target": -1, "made": {"memo": "x", "a": 3}}},
        {"ambition": [], "dreamed": "author", "gave_day": True, "got_day": -4},
        {"dreamed": [{}, "chef"], "lesson_day": 10**30},
    ],
)
def test_corrupt_fields_are_repaired(corrupt):
    home = village()
    saved = home.dump()
    saved["residents"][0]["creative"].update(corrupt)
    state = Apartment.restore(saved).residents["mori"].creative
    assert state.gave_day is None and state.got_day is None and state.lesson_day is None
    assert state.dreamed in ([], ["chef"])
    if state.ambition:
        assert state.ambition == {"kind": "author", "target": 30, "made": {}}


def test_corrupt_book_fields_are_repaired():
    home = village()
    mori = home.residents["mori"]
    sources(home)
    begin_book(home, mori)
    saved = home.dump()
    saved["residents"][0]["creative"]["goal"]["sources"] = {"text": 4}
    for row in saved["works"].values():
        row.update(
            sources=["x"],
            given={"to": 3},
            extra_skill={"art": 900},
            coauthor=7,
            booked="yes",
        )
    again = Apartment.restore(saved)
    assert again.residents["mori"].creative.goal is None
    assert not {"sources", "given", "owner", "coauthor", "booked", "extra_skill"} & {
        key for work in again.works.values() for key in work
    }


def test_saves_from_before_p5_load_unchanged():
    home = village()
    make(home, home.residents["mori"], "memo", 100)
    saved = home.dump()
    for resident in saved["residents"]:
        for key in ("ambition", "dreamed", "gave_day", "got_day", "lesson_day"):
            resident["creative"].pop(key)
    again = Apartment.restore(saved)
    assert again.residents["mori"].creative == home.residents["mori"].creative
    assert again.works == home.works


def meet(hass, people=1):
    """A lit home where friends stay near each other."""
    runtime, home = household(hass, people)
    unlit_kitchen(home)
    runtime.light = "on"
    befriend(*home.residents.values())
    mori = home.residents["mori"]
    mori.creative.skill["writing"] = 60
    return runtime, home


def live(runtime, start, until, limit=3 * 86400):
    home = runtime.apartment
    for now in range(start, start + limit, 55):
        for member in home.residents.values():
            member.energy = member.hunger = 100
            member.fun = 100
            befriend(*home.residents.values())
        runtime._advance_world(now, schedule_save=False)
        if until():
            return now
    pytest.fail("never happened")


def journal(runtime, event):
    return [entry for entry in runtime.journal if entry["event"] == event]


def test_the_live_planner_teaches_gives_and_hopes(hass):
    runtime, home = meet(hass)
    mori, ada = home.residents["mori"], home.residents[ADA]
    seen = []

    def lesson():
        seen.append(len(journal(runtime, "resident_lesson")))
        return seen[-1]

    now = live(runtime, morning(), lesson)
    entry = journal(runtime, "resident_lesson")[0]
    assert (entry["resident_id"], entry["peer_id"], entry["detail"]) == (
        ADA,
        "mori",
        "writing",
    )
    assert ada.creative.lesson_day is not None
    assert mori.creative.ambition and ada.creative.skill["writing"] >= 2
    for n in range(4):
        make(home, mori, "memo", 100 + n * 2000)
    now = live(runtime, now + 55, lambda: journal(runtime, "resident_gift"), 9 * 86400)
    gift = journal(runtime, "resident_gift")[0]
    assert home.works[gift["work_id"]]["owner"] == gift["peer_id"]
    assert any(m.get("kind") == "gift" for m in runtime.memories)
    # However long the gift took, writing is the only hobby.
    writing = mori.creative.skill["writing"]
    mori.creative.skill.update(dict.fromkeys(mori.creative.skill, 0), writing=writing)
    mori.creative.ambition = {
        "kind": "author",
        "target": 2,
        "made": {"memo": 1, "diary": 1},
    }
    runtime._advance_world(now + 55, schedule_save=False)
    runtime._advance_world(now + 110, schedule_save=False)
    assert len(journal(runtime, "resident_ambition")) == 1
    assert sum(m.get("kind") == "ambition_author" for m in runtime.memories) == 1
    # So nothing new and different is chosen yet.
    assert mori.creative.ambition is None
    assert mori.creative.dreamed == ["author"]


def test_views_show_a_lesson_and_change_nothing(hass):
    runtime, home = meet(hass)
    now = live(runtime, morning(), lambda: getattr(runtime, "_lessons", None))
    state = deepcopy(home.dump())
    running = deepcopy(runtime._lessons)
    views = runtime._evaluate_residents(now, runtime._lit_rooms(), update_plan=False)
    roles = {v["id"]: v["lesson"]["role"] for v in views if "lesson" in v}
    assert roles == {"mori": "teacher", ADA: "learner"}
    peers = {v["id"]: v["social_peer_id"] for v in views}
    assert peers == {"mori": ADA, ADA: "mori"}
    for _ in range(3):
        runtime._evaluate_residents(now + 500, runtime._lit_rooms(), update_plan=False)
    assert home.dump() == state and runtime._lessons == running


def test_a_lone_resident_or_strangers_get_no_shared_events(hass):
    for people in (0, 1):
        runtime, home = household(hass, people)
        runtime.light = "on"
        home.residents["mori"].creative.skill["writing"] = 60
        for n in range(5):
            make(home, home.residents["mori"], "memo", 100 + n * 2000)
        for now in range(morning(), morning() + 86400, 55):
            for member in home.residents.values():
                member.affinity = {}
            runtime._advance_world(now, schedule_save=False)
        assert not journal(runtime, "resident_lesson")
        assert not journal(runtime, "resident_gift")
        assert not any("sources" in w or "given" in w for w in home.works.values())


def test_the_screen_never_gets_bookkeeping(hass):
    runtime, home = meet(hass)
    sources(home)
    mori = home.residents["mori"]
    begin_book(home, mori)
    finish_goal(home, mori, 5000)
    make(home, mori, "memo", 9000)
    together.hope(mori)
    snapshot = runtime.snapshot(morning())["apartment"]
    hidden = {"sources", "booked", "coauthor_skill_after", "extra_skill", "sequence"}
    assert not hidden & {key for work in snapshot["works"] for key in work}
    for member in snapshot["residents"]:
        assert "creative" not in member
        if ambition := member["project"].get("ambition"):
            assert set(ambition) == {"kind", "progress", "target"}


@pytest.mark.timeout(600)
def test_pacing_with_two_friends(hass):
    """Shared events appear over weeks and leave room for ordinary hobbies."""
    checked = []

    def check(day, home):
        if day not in (7, 30, 120):
            return
        skills = [member.creative.skill for member in home.residents.values()]
        # This home has no instrument, so nobody takes up music.
        for field in (*art.DESK, "gardening", "cooking"):
            assert any(skill[field] for skill in skills), (day, field)
        works = home.works.values()
        assert {w["result"] for w in works} >= {"text", "picture"}, day
        books = [w for w in works if art.TASKS[w["kind"]].book]
        assert len(books) < len(home.works) / 2, day
        dreamed = [name for m in home.residents.values() for name in m.creative.dreamed]
        if day == 7:
            assert not dreamed
        if day == 120:
            assert dreamed
            assert any(w["kind"] == "picture_book" for w in works)
            assert any(w.get("given") for w in works)
        checked.append(day)

    run_days(hass, 120, people=1, on_day=check)
    assert checked == [7, 30, 120]
