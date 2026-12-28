"""Birthdays (O-12): soup, a cake in the evening and a doljabi on the first one."""

from datetime import date, datetime, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import (
    birthday,
    holidays,
    kimjang,
    pyeongsang,
    yutnori,
)
from custom_components.homelife.planner.rules.hobbies import HUMAN_LEISURE_SCHEDULE
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import (
    SHARED_WINDOWS,
)
from custom_components.homelife.room_perception import Reading

from .test_kimjang import assert_no_second_thoughts, friends, signal
from .test_pet_bed import TICK, _evaluate, _home, _person, _runtime

TABLE = "dol_table0"
KINDS = (birthday.MAT,)
JOINED, FIRST, THIRD = date(2026, 3, 10), date(2027, 3, 10), date(2029, 3, 10)
SOUP, DOL, CAKE = birthday.PARTIES
BOTH = pytest.mark.parametrize("party", birthday.PARTIES, ids=lambda p: p.name)


def stamp(day, hour=15):
    zone = dt_util.get_default_time_zone()
    return datetime(day.year, day.month, day.day, hour, tzinfo=zone).timestamp()


def at(party=SOUP, day=FIRST, hour=None):
    """The first tick of a birthday window from this local time on."""
    slot = int(stamp(day, party.HOURS[0] if hour is None else hour) // TICK) + 1
    while slot % 53 != party.START:
        slot += 1
    return slot * TICK


def guests(*names, hosts="a", joined=JOINED):
    """Friends, some of whom moved in on the day before their birthday."""
    people = friends(*names)
    for one in people:
        one.joined_at = stamp(joined if one.id in hosts else date(2026, 7, 1))
    return people


def look(runtime, now, update_plan=False):
    """With the light on in every room."""
    return _evaluate(runtime, now, tuple(runtime.apartment.spaces), update_plan)


def hold(runtime, now, count):
    return [look(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def steps(views):
    return {who: v["shared_step"] for who, v in views.items() if v.get("shared_step")}


def events(runtime):
    names = ("resident_birthday", "resident_dol")
    return [e for e in runtime.journal if e["event"].startswith(names)]


def test_windows():
    """The ticks are the tea table's at the most, and no two parties ever meet."""
    for party in birthday.PARTIES:
        ours = set(range(party.START, party.START + len(party.STEPS)))
        assert len(party.ALONE) == len(party.STEPS)
        for kind, (start, ticks) in SHARED_WINDOWS.items():
            theirs = set(range(start, start + ticks))
            # Nobody is in the middle of something there when it starts.
            assert kind == "tea_table" or not ours & theirs
            assert party.START not in theirs
        for one in (kimjang, pyeongsang, yutnori, *holidays.HOLIDAYS):
            assert not ours & set(range(one.START, one.START + len(one.STEPS)))
    assert DOL.HOURS[0] - SOUP.HOURS[-1] > 1
    assert CAKE.HOURS[0] - DOL.HOURS[-1] > 1
    assert SEAT_COUNTS[birthday.MAT] == 2


def test_age():
    who = _person("a")
    for joined, day, age in (
        (JOINED, JOINED, None),
        (JOINED, FIRST, 1),
        (JOINED, FIRST + timedelta(days=1), None),
        (JOINED, THIRD, 3),
        (date(2024, 2, 29), date(2025, 2, 28), 1),
        (date(2024, 2, 29), date(2025, 3, 1), None),
        (date(2024, 2, 29), date(2028, 2, 28), None),
        (date(2024, 2, 29), date(2028, 2, 29), 4),
    ):
        who.joined_at = stamp(joined)
        assert birthday.age_on(who, day) == age, (joined, day)
    for broken in (None, "x", True, float("nan"), float("inf"), 1e30, -1e30):
        who.joined_at = broken
        assert birthday.age_on(who, FIRST) is None


@BOTH
def test_whole_party(hass, party):
    runtime = _runtime(hass, guests(), kinds=KINDS)
    now = at(party)
    count = len(party.STEPS)
    for n, views in enumerate(hold(runtime, now, count)):
        for seat, who in enumerate("ab"):
            view = views[who]
            assert view["shared_step"] == party.STEPS[n][seat]
            assert (view["furniture_id"], view["seat_index"]) == (TABLE, seat)
            assert view["shared_peer_id"] == "ba"[seat]
            meal = view["shared_step"] in birthday.MEALS
            assert view["activity"] == ("snack" if meal else "play")
            pick = birthday.pick_of("a") if party is DOL else None
            assert view.get("dol_pick") == pick
    # The last step stays for its tick, and is told only once.
    for m in range(4):
        views = look(runtime, now + (count - 1) * TICK + m, update_plan=m % 2 == 0)
        assert steps(views) == dict(zip("ab", party.STEPS[-1], strict=True))
    [entry] = events(runtime)
    assert runtime._world_dirty
    assert (
        entry["event"],
        entry["resident_id"],
        entry["peer_id"],
        entry["detail"],
    ) == (
        f"resident_{party.name}",
        "a",
        "b",
        pick,
    )
    assert not steps(look(runtime, now + count * TICK, update_plan=True))
    assert not steps(hold(runtime, now + 53 * TICK, 1)[0])
    assert len(events(runtime)) == 1


@pytest.mark.parametrize(("party", "meal"), [(SOUP, 1), (CAKE, 2)])
def test_what_is_eaten_is_a_meal(hass, party, meal):
    """The tick at the soup or cake counts as one, the others as a game."""
    people = guests()
    runtime = _runtime(hass, people, kinds=KINDS)
    for step in range(len(party.STEPS)):
        look(runtime, at(party) + step * TICK, update_plan=True)
        plan = "shared_meal" if step == meal else "shared_game"
        assert {one.planned_activity for one in people} == {plan}


@pytest.mark.parametrize(
    ("party", "day", "hour", "held"),
    [
        (SOUP, FIRST, 6, False),
        (SOUP, FIRST, 7, True),
        (SOUP, FIRST, 9, True),
        (SOUP, FIRST, 10, False),
        (SOUP, THIRD, 7, True),
        (SOUP, FIRST - timedelta(days=1), 8, False),
        (SOUP, FIRST + timedelta(days=1), 8, False),
        (DOL, FIRST, 11, True),
        (DOL, FIRST, 17, True),
        (DOL, FIRST, 18, False),
        (CAKE, FIRST, 18, False),
        (CAKE, FIRST, 19, True),
        (CAKE, FIRST, 21, True),
        (CAKE, FIRST, 22, False),
        (CAKE, THIRD, 20, True),
        # A doljabi is for the first birthday only, and nobody is born on moving in.
        (DOL, THIRD, 12, False),
        (DOL, JOINED, 12, False),
    ],
)
def test_when(hass, party, day, hour, held):
    # The start may fall behind the hour: look from its first minute on.
    runtime = _runtime(hass, guests(), kinds=KINDS)
    now = at(party, day, hour)
    if dt_util.as_local(dt_util.utc_from_timestamp(now)).hour != hour:
        pytest.skip("no window starts in this hour")
    assert bool(steps(hold(runtime, now, 1)[0])) is held


def test_every_hour_has_a_start():
    """So the last one is always a last chance."""
    assert 53 * TICK < 3600


@BOTH
def test_alone(hass, party):
    """Without any friend at home nobody waits for one."""
    loner = guests("a")
    stranger = _person("s", energy=90)
    pet = _person("p", kind="cat", energy=90)
    pet.affinity["a"] = loner[0].affinity["p"] = 4000
    runtime = _runtime(hass, [*loner, stranger, pet], kinds=KINDS)
    for n, views in enumerate(hold(runtime, at(party), len(party.ALONE))):
        assert steps(views) == {"a": party.ALONE[n]}
        assert views["a"]["shared_peer_id"] is None and views["a"]["seat_index"] == 0
    [entry] = events(runtime)
    assert entry["event"] == f"resident_{party.name}_alone"
    assert "peer_id" not in entry


@BOTH
def test_a_friend_is_waited_for_until_the_last_hour(hass, party):
    people = guests()
    runtime = _runtime(hass, people, kinds=KINDS)
    people[1].energy = 5
    first = at(party)
    for cycle in range(12):
        now = first + cycle * 53 * TICK
        hour = dt_util.as_local(dt_util.utc_from_timestamp(now)).hour
        shown = steps(hold(runtime, now, 1)[0])
        people[1].energy, people[1].planned_activity = 5, None
        assert bool(shown) is (hour == party.HOURS[-1]), hour
        if shown:
            assert shown == {"a": party.ALONE[0]}
            return
    pytest.fail("never held")


@BOTH
def test_two_birthdays(hass, party):
    """Each has their own, one after the other."""
    runtime = _runtime(hass, guests(hosts="ab"), kinds=KINDS)
    for cycle in range(3):
        hold(runtime, at(party) + cycle * 53 * TICK, len(party.STEPS) + 1)
    assert [(e["resident_id"], e["peer_id"]) for e in events(runtime)] == [
        ("a", "b"),
        ("b", "a"),
    ]


@BOTH
def test_they_come_from_other_rooms(hass, party):
    finished = 0
    for names in ("ab", "cd", "ej", "km", "xy"):
        people = guests(*names, hosts=names[0])
        runtime = _home(hass, people, {"bedroom": ("sofa",), "living": KINDS})
        for n, views in enumerate(hold(runtime, at(party), len(party.STEPS))):
            if not steps(views):
                break
            assert {v["current_room_id"] for v in views.values()} == {"living"}
            assert tuple(steps(views).values()) == party.STEPS[n]
        else:
            finished += 1
            assert events(runtime)[0]["room_id"] == "living"
    assert finished >= 4


@BOTH
@pytest.mark.parametrize(
    ("kind", "activity"),
    [("robot_vacuum", "vacuum_help"), ("doorbell", "answer_door"), ("tv", "tv")],
)
@pytest.mark.parametrize("step", [0, 1])
@pytest.mark.parametrize("away", [False, True])
def test_the_home_goes_first(hass, party, kind, activity, step, away):
    """Also when it is the table's room that calls and they are still elsewhere."""
    rooms = {"home": (*KINDS, kind)}
    if away:
        rooms = {"bedroom": ("sofa",), "living": (*KINDS, kind)}
    runtime = _home(hass, guests(), rooms)
    assert bool(steps((hold(runtime, at(party), step) or [{}])[-1])) is bool(step)
    now = at(party) + step * TICK
    signal(hass, runtime, kind, now)
    seen = []
    for update in (False, True, False, True):
        views = look(runtime, now, update_plan=update)
        if kind == "tv":
            # Passive viewing yields to the shared event, even on the first step.
            assert steps(views)
            seen.append(steps(views))
            continue
        if not away or kind != "robot_vacuum":
            # Nobody is there to help a robot in an empty room.
            assert not steps(views)
        if not away:
            assert activity in {v["activity"] for v in views.values()}
        seen.append(steps(views))
    assert all(one == seen[0] for one in seen)


@BOTH
@pytest.mark.parametrize(
    "why", ["table", "hungry", "tired", "leave", "restart", "asked"]
)
@pytest.mark.parametrize("step", [1, 2])
def test_interrupted(hass, party, why, step):
    runtime = _runtime(hass, guests(), kinds=KINDS)
    now, count = at(party), len(party.STEPS)
    hold(runtime, now, step)
    home = runtime.apartment
    if why == "table":
        del home.furniture[TABLE]
    elif why == "hungry":
        home.residents["a"].hunger = 5
    elif why == "tired":
        home.residents["b"].energy = 5
    elif why == "leave":
        del home.residents["b"]
    elif why == "asked":
        home.residents["b"].reaction = {
            "activity": "rest",
            "room_id": "home",
            "until": now + 600,
        }
    else:
        runtime._event_run = None
    for n in range(step, count):
        views = look(runtime, now + n * TICK, update_plan=True)
        assert not steps(views)
        assert TABLE not in {v["furniture_id"] for v in views.values()}
    assert not events(runtime)
    if why in ("restart", "asked"):
        hold(runtime, now + 53 * TICK, count)
        assert len(events(runtime)) == 1


@BOTH
def test_reads_change_nothing(hass, party):
    rooms = {"bedroom": ("sofa",), "living": (*KINDS, "tea_table")}
    planned = _home(hass, guests(), rooms)
    for n in range(-2, len(party.STEPS) + 3):
        shown = [
            {
                who: (v["current_room_id"], v["shared_step"])
                for who, v in look(
                    planned, at(party) + n * TICK + m, update_plan=m == 1
                ).items()
                if v.get("shared_step")
            }
            for m in range(4)
        ]
        assert shown[0] == shown[1] == shown[2] == shown[3], n
    assert len(events(planned)) == 1
    runtime = _runtime(hass, guests(), kinds=KINDS)
    for n in range(len(party.STEPS)):
        look(runtime, at(party) + n * TICK)
    assert not events(runtime)
    assert getattr(runtime, "_birthdays_held", None) is None


@BOTH
def test_a_missed_start_stays_missed(hass, party, monkeypatch):
    """Nobody has a coffee or works on a project after the plan that held them back."""
    monkeypatch.setattr(
        birthday, "celebrants", lambda home, one, day: [min_id(home)] * (one is party)
    )
    # Alone with nobody asleep to wait for they would simply have it.
    monkeypatch.setattr(birthday, "friends_of", lambda home, who: others(home, who))
    assert_no_second_thoughts(hass, birthday.MAT, at(party))


@BOTH
def test_another_helps_the_robot_at_home(hass, party):
    """Whoever stays at home takes over from those at a party in another room."""
    rooms = {"bedroom": ("sofa", "robot_vacuum"), "living": KINDS}
    runtime = _home(hass, guests("a", "b", "c"), rooms)
    hold(runtime, at(party), 1)
    now = at(party) + TICK
    signal(hass, runtime, "robot_vacuum", now)
    for update in (False, True, False):
        views = look(runtime, now, update_plan=update)
        assert steps(views) == dict(zip("ab", party.STEPS[1], strict=True))
        assert views["c"]["activity"] == "vacuum_help"


@BOTH
@pytest.mark.parametrize("value", [12, 23, 35])
def test_nobody_is_called_into_the_cold_or_heat(hass, party, value, monkeypatch):
    """A table in a comfortable room is used instead."""
    rooms = {"bedroom": ("sofa",), "a_porch": KINDS, "living": KINDS}
    runtime = _home(hass, guests(), rooms)
    readings = {
        room: Reading(degrees, "sensor", None, True)
        for room, degrees in (("bedroom", 23), ("a_porch", value), ("living", 23))
    }
    monkeypatch.setattr(runtime, "_room_temperature_readings", lambda now: readings)
    views = hold(runtime, at(party), len(party.STEPS))
    room = "a_porch" if value == 23 else "living"
    assert all({v["current_room_id"] for v in one.values()} == {room} for one in views)
    assert len(events(runtime)) == 1


@BOTH
@pytest.mark.parametrize("own", [False, True])
def test_work_of_a_friend_elsewhere_is_finished(hass, party, own):
    """Only a birthday of one's own is worth leaving a turn half done."""
    kept = []
    names = "abcdefghijklmnopqrstuvwxyz"
    for name, other in zip(names, names[1:] + "a", strict=True):
        for cycle in range(2):
            now = at(party) + cycle * 53 * TICK
            if (int(now // TICK) + ord(name)) % 2 == 0:
                continue
            people = guests(name, other, hosts=name if own else other)
            rooms = {"bedroom": ("desk", "easel", "sofa"), "living": KINDS}
            runtime = _home(hass, people, rooms)
            before = hold(runtime, now - 6 * TICK, 6)[-1]
            if before[name]["activity"] != "create":
                continue
            seen = [look(runtime, now, update_plan=u) for u in (True, False, True)]
            kept.append({v[name]["activity"] == "create" for v in seen})
    assert len(kept) > 2
    # A piece of work may also be complete by then.
    assert ({True} in kept) is not own
    assert {True, False} not in kept


def min_id(home):
    return home.residents[min(home.residents)]


def others(home, who):
    rest = [one for one in home.residents.values() if one is not who]
    return rest or [who]


@BOTH
@pytest.mark.parametrize("kinds", [("coffee_machine", "sofa"), ("shower_booth",)])
@pytest.mark.parametrize("away", [False, True])
def test_nothing_is_cut_in_half(hass, party, kinds, away):
    started = 0
    for names in ("ab", "cd", "ej", "xy", "km", "qz"):
        for hour in list(party.HOURS)[:4]:
            people = guests(*names, hosts=names[0])
            rooms = {"home": (*KINDS, *kinds)}
            if away:
                rooms = {"bedroom": kinds, "living": KINDS}
            runtime = _home(hass, people, rooms)
            now = at(party, hour=hour)
            before = hold(runtime, now - 4 * TICK, 4)[-1]
            views = look(runtime, now, update_plan=True)
            for who in steps(views):
                started += 1
                assert before[who]["coffee_stage"] != "brew"
                assert before[who]["shower_step"] != "shower"
    assert started


@BOTH
@pytest.mark.parametrize("names", ["ab", "cd", "ej", "km", "qz", "xy"])
def test_everyday_objects_do_not_prevent_it(hass, party, names):
    rooms = {
        "bedroom": (*HUMAN_LEISURE_SCHEDULE, "sofa", "desk"),
        "living": (*KINDS, "tea_table", "dining_table"),
    }
    runtime = _home(hass, guests(*names, hosts=names[0]), rooms)
    for cycle in range(8 if party is DOL else 4):
        hold(runtime, at(party) + cycle * 53 * TICK, len(party.STEPS))
    assert len(events(runtime)) == 1


def test_tea_goes_on_without_them(hass):
    """The others may use the tea table while the two are at the party."""
    runtime = _runtime(hass, guests(*"abcd"), kinds=(*KINDS, "tea_table"))
    seen = [steps(views) for views in hold(runtime, at(DOL), len(DOL.STEPS))]
    assert any(shown.get("c") == "tea" for shown in seen)
    for n, shown in enumerate(seen):
        assert (shown["a"], shown["b"]) == DOL.STEPS[n]


@pytest.mark.parametrize("party", birthday.PARTIES)
def test_other_homes_are_untouched(hass, party):
    """Without the table, or on any other day, everything is as if there were none."""
    kinds = ("tea_table", "coffee_machine", "sofa", "desk", "telescope")
    for names in ("abc", "ejk", "xyz"):
        now = at(party) - 6 * TICK
        plain = _runtime(hass, guests(*names, hosts=names[0]), kinds=kinds)
        never = _runtime(
            hass, guests(*names, hosts=""), kinds=(*kinds, *KINDS), start=None
        )
        base = _runtime(hass, guests(*names, hosts=""), kinds=kinds)
        for n in range(20):
            views = [
                {
                    who: (v["activity"], v["furniture_id"], v.get("shared_step"))
                    for who, v in look(
                        runtime, now + n * TICK, update_plan=True
                    ).items()
                }
                for runtime in (plain, never, base)
            ]
            assert views[0] == views[1] == views[2]


def test_picks():
    names = [f"resident-{n}" for n in range(60)]
    assert {birthday.pick_of(name) for name in names} == set(birthday.PICKS)
    assert birthday.pick_of("a") == birthday.pick_of("a")
