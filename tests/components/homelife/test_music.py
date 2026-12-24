"""Music growth: practice on an instrument, a song sheet and one recital."""

from custom_components.homelife import creativity as art
from custom_components.homelife.apartment import Apartment, Furniture, ResidentMember
from custom_components.homelife.room import RoomRuntime

from .test_produce import household

PIANO = "piano_1"
NOON = 1_767_582_000  # 2026-01-05 12:00 +09:00


def music_home(kind="piano"):
    home = Apartment.starter()
    home.furniture[PIANO] = Furniture(PIANO, "home", kind, 30, 60)
    return home


def housemate(home):
    """A second person with a fixed ID, so every draw is the same on each run."""
    home.residents["ari"] = ResidentMember(
        "ari", "Ari", "person_maker", "home", "#6c92b8"
    )
    return home.residents["ari"]


def practise(home, member, now, kind="little_tune"):
    """Start a song of this kind and finish it."""
    member.creative.skill["music"] = art.TASKS[kind].minimum
    member.creative.sequence += 1
    key = f"{member.id}:{member.creative.sequence}"
    member.creative.goal = art.Goal(
        key, "music", kind, "home", "daily", now, art.TASKS[kind].minutes * 60_000_000
    )
    art.commit(home, member, now, key, PIANO)
    art.commit(home, member, now + art.TASKS[kind].minutes * 60)
    return home.works[key]


def test_without_an_instrument_nothing_changes():
    home = Apartment.starter()
    member = home.residents["mori"]
    fields = {art.TASKS[row[0]].field for row in art.candidates(home, member, 100)}
    assert "music" not in fields


def test_tiers_open_with_skill():
    home = music_home()
    member = home.residents["mori"]

    def songs():
        return [
            row[0]
            for row in art.candidates(home, member, 100)
            if art.TASKS[row[0]].field == "music"
        ]

    assert songs() == ["little_tune"]
    member.creative.skill["music"] = 30
    assert songs() == ["little_tune", "waltz", "nocturne"]


def test_song_is_a_stored_sheet_and_restores():
    home = music_home()
    member = home.residents["mori"]
    work = practise(home, member, 100)
    assert work["result"] == "score" and work["display"] is None
    assert work["first"] and member.creative.skill["music"] == 4
    assert member.creative.recital["work"] == work["id"]
    again = Apartment.restore(home.dump())
    assert again.works == Apartment.restore(again.dump()).works
    assert again.works[work["id"]]["seed"] == work["seed"]
    assert again.residents["mori"].creative == member.creative
    # The instrument can go; the sheet and the skill stay.
    del home.furniture[PIANO]
    without = Apartment.restore(home.dump())
    assert work["id"] in without.works
    assert without.residents["mori"].creative.skill["music"] == 4


def test_a_sheet_can_be_shown_on_a_desk():
    home = music_home()
    work = practise(home, home.residents["mori"], 100)
    work["display"] = "starter_desk"
    art.tidy_works(home)
    assert work["display"] == "starter_desk"
    assert Apartment.restore(home.dump()).works[work["id"]]["display"] == "starter_desk"


def test_songs_have_their_own_limit():
    home = music_home()
    member = home.residents["mori"]
    for n in range(art.SONG_LIMIT + 4):
        practise(home, member, 100 + n * 86400)
    home.works["mori:999"] = {
        **next(iter(home.works.values())),
        "id": "mori:999",
        "result": "text",
        "kind": "memo",
        "first": False,
    }
    dropped = art.tidy_works(home)
    assert {work["result"] for work in dropped} == {"score"}
    assert "mori:999" in home.works


def test_goal_is_given_up_a_day_after_the_instrument_leaves():
    home = music_home()
    member = home.residents["mori"]
    member.creative.sequence = 1
    member.creative.goal = art.Goal(
        "mori:1", "music", "little_tune", "home", "daily", 100, 1_800_000_000
    )
    del home.furniture[PIANO]
    art.commit(home, member, 200)
    assert member.creative.goal.reason == "missing_instrument"
    assert art.expire(home, member, 200)
    assert member.creative.goal
    assert art.expire(home, member, 200 + art.LOST_AFTER)
    assert member.creative.goal is None


def test_damaged_music_values_are_dropped_alone():
    home = music_home()
    member = home.residents["mori"]
    practise(home, member, 100)
    data = home.dump()
    state = data["residents"][0]["creative"]
    state["recital"] = {"kind": ["x"]}
    state["heard"] = {"at": "soon"}
    restored = Apartment.restore(data).residents["mori"].creative
    assert restored.recital is None and restored.heard is None
    assert restored.skill["music"] == 4 and restored.completed == 1


def test_listening_adds_interest_once_a_day():
    member = music_home().residents["mori"]
    before = member.creative.interest["music"]
    assert art.listen(member, 100, 1)
    assert not art.listen(member, 200, 1)
    assert member.creative.interest["music"] == before + 1
    assert set(member.creative.heard) == {"at", "day"}


def runtime_with(hass, kind):
    runtime = RoomRuntime(hass)
    home = runtime.apartment = music_home(kind)
    home.furniture = {
        key: item
        for key, item in home.furniture.items()
        if key in (PIANO, "starter_desk")
    }
    runtime.light = "on"
    return runtime, home


def run(runtime, until, start=NOON):
    for stamp in range(start, until, 55):
        plans = runtime._plan_residents(stamp)
        if found := next((p for p in plans if p.get("music")), None):
            yield stamp, found


def test_practice_then_one_recital(hass):
    runtime, home = runtime_with(hass, "guitar")
    member = home.residents["mori"]
    member.creative.sequence = 1
    member.creative.goal = art.Goal(
        "mori:1", "music", "little_tune", "home", "daily", NOON, 60_000_000
    )
    seen = []
    for stamp, plan in run(runtime, NOON + 3600 * 2):
        member.hunger = member.energy = member.fun = member.comfort = 100
        seen.append(plan["music"]["step"])
        if plan["music"]["step"] != "recital":
            continue
        state = member.creative
        view = runtime.snapshot(stamp + 1)["apartment"]["residents"][0]
        assert view["activity"] == "play" and view["household_step"] == "guitar"
        assert view["music"]["seed"] == home.works["mori:1"]["seed"]
        assert state.recital["turn"] is not None
        break
    assert seen[0] == "practice" and seen[-1] == "recital"
    events = [row["event"] for row in runtime.journal]
    assert events.count("resident_recital") == 1
    for _ in run(runtime, stamp + 600, stamp + 220):
        assert _[1]["music"]["step"] != "recital"
    assert member.creative.recital is None


def test_a_resting_housemate_listens_without_changing_plan(hass):
    runtime, home = runtime_with(hass, "piano")
    home.furniture["sofa_1"] = Furniture("sofa_1", "home", "sofa", 70, 60)
    mori = home.residents["mori"]
    friend = housemate(home)
    practise(home, mori, NOON - 3600)
    heard = False
    for stamp in range(NOON, NOON + 7200, 55):
        for member in (mori, friend):
            member.hunger = member.energy = member.fun = member.comfort = 100
        plans = {p["id"]: p for p in runtime._plan_residents(stamp)}
        listener = plans[friend.id]
        if listener.get("listening_to"):
            assert listener["listening_to"] == "mori"
            assert listener["activity"] in ("rest", "sit", "window", "play")
            assert listener["current_room_id"] == plans["mori"]["current_room_id"]
            heard = True
        if mori.creative.recital is None:
            # Offer the song again until the housemate happens to be free.
            if heard:
                break
            practise(home, mori, stamp - 2500)
    assert heard


def test_a_record_on_the_turntable_is_heard(hass):
    # A furnished home, where people do get to their leisure.
    runtime, home = household(hass, 0)
    friend = housemate(home)
    home.furniture["deck"] = Furniture("deck", "home", "turntable", 60, 40)
    for stamp in range(NOON, NOON + 3 * 86400, 55):
        runtime._advance_world(stamp, schedule_save=False)
        if friend.creative.heard:
            break
    assert friend.creative.heard
