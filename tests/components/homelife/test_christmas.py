"""Christmas (O-12): two friends trim the tree on the 24th and swap presents the day after."""

from datetime import date, datetime, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import christmas, feelings, kimjang, pyeongsang
from custom_components.homelife.planner.seats import SEAT_COUNTS
from custom_components.homelife.planner.shared import SHARED_WINDOWS
from custom_components.homelife.room_perception import Reading

from .test_kimjang import assert_no_second_thoughts, friends, signal
from .test_pet_bed import TICK, _evaluate, _home, _person, _runtime

TRIM, GIFTS = christmas.CHRISTMAS
BOTH = pytest.mark.parametrize("event", christmas.CHRISTMAS, ids=lambda e: e.name)


def stamp(day, hour):
    zone = dt_util.get_default_time_zone()
    return datetime(day.year, day.month, day.day, hour, tzinfo=zone).timestamp()


def at(event=TRIM, off=0, hour=10):
    """The first tick of its window from this local time on, some days off."""
    day = date(2026, *event.DAY) + timedelta(days=off)
    slot = int(stamp(day, hour) // TICK) + 1
    while slot % 53 != event.START:
        slot += 1
    return slot * TICK


def look(runtime, now, update_plan=False):
    return _evaluate(runtime, now, tuple(runtime.apartment.spaces), update_plan)


def hold(runtime, now, count):
    return [look(runtime, now + n * TICK, update_plan=True) for n in range(count)]


def steps(views):
    return {who: v["shared_step"] for who, v in views.items() if v.get("shared_step")}


def events(runtime):
    names = ("resident_tree_trim", "resident_gifts")
    return [e for e in runtime.journal if e["event"].startswith(names)]


def trimmed(runtime, now):
    pieces = runtime._apartment_snapshot(now)["furniture"]
    return next(p for p in pieces if p["kind"] == TRIM.MAT)["trimmed"]


@BOTH
def test_window_is_free(event):
    ours = set(range(event.START, event.START + len(event.STEPS)))
    assert max(ours) < 53
    for start, ticks in (
        *SHARED_WINDOWS.values(),
        (kimjang.START, len(kimjang.STEPS)),
        (pyeongsang.START, len(pyeongsang.STEPS)),
    ):
        assert not ours & set(range(start, start + ticks))
    assert SEAT_COUNTS[event.MAT] == 2


@BOTH
def test_whole_event(hass, event):
    runtime = _runtime(hass, friends(), kinds=(event.MAT,))
    now, count = at(event), len(event.STEPS)
    for n, views in enumerate(hold(runtime, now, count)):
        assert steps(views) == dict(zip("ab", event.STEPS[n], strict=True))
        for seat, who in enumerate("ab"):
            view = views[who]
            assert (view["furniture_id"], view["seat_index"]) == (f"{event.MAT}0", seat)
            assert view["shared_peer_id"] == "ba"[seat]
            assert view["activity"] == "play"
            given = christmas.present_for(who) if event is GIFTS else None
            assert view.get("present") == given
    # The last step stays for its tick, whatever reads it, and is told once.
    for m in range(4):
        views = look(runtime, now + (count - 1) * TICK + m, update_plan=m % 2 == 0)
        assert steps(views) == dict(zip("ab", event.STEPS[-1], strict=True))
    [entry] = events(runtime)
    assert runtime._world_dirty
    assert (entry["event"], entry["resident_id"], entry["peer_id"]) == (
        f"resident_{event.name}",
        "a",
        "b",
    )
    assert entry["detail"] == (christmas.present_for("a") if event is GIFTS else None)
    assert not steps(look(runtime, now + count * TICK, update_plan=True))
    assert not steps(hold(runtime, now + 53 * TICK, 1)[0])
    assert len(events(runtime)) == 1


@BOTH
def test_only_that_day_and_by_day(hass, event):
    for off, hour, held in (
        (-1, 12, False),
        (1, 12, False),
        (0, 6, False),
        (0, 9, True),
        (0, 18, True),
        (0, 21, False),
    ):
        runtime = _runtime(hass, friends(), kinds=(event.MAT,))
        assert bool(steps(hold(runtime, at(event, off, hour), 1)[0])) is held


def test_both_in_one_home(hass):
    """One day after the other, each at its own piece."""
    runtime = _runtime(hass, friends(), kinds=(GIFTS.MAT, TRIM.MAT))
    for event in (TRIM, GIFTS):
        for n, views in enumerate(hold(runtime, at(event), len(event.STEPS))):
            assert steps(views) == dict(zip("ab", event.STEPS[n], strict=True))
    assert [e["event"] for e in events(runtime)] == [
        "resident_tree_trim",
        "resident_gifts",
    ]


def test_the_tree_alone(hass):
    """Without a friend at home nobody waits for one."""
    people = [*friends("a"), _person("s", energy=5)]
    runtime = _runtime(hass, people, kinds=(TRIM.MAT,))
    for n, views in enumerate(hold(runtime, at(), len(TRIM.ALONE))):
        assert steps(views) == {"a": TRIM.ALONE[n]}
        assert views["a"]["shared_peer_id"] is None
    [entry] = events(runtime)
    assert entry["event"] == "resident_tree_trim_alone" and "peer_id" not in entry


def test_the_tree_waits_for_a_friend_until_the_last_hour(hass):
    people = friends()
    runtime = _runtime(hass, people, kinds=(TRIM.MAT,))
    for cycle in range(14):
        now = at(hour=9) + cycle * 53 * TICK
        hour = dt_util.as_local(dt_util.utc_from_timestamp(now)).hour
        people[1].energy, people[1].planned_activity = 5, None
        shown = steps(hold(runtime, now, 1)[0])
        assert bool(shown) is (hour == TRIM.HOURS[-1]), hour
        if shown:
            assert shown == {"a": TRIM.ALONE[0]}
            return
    pytest.fail("never held")


def test_presents_take_two_friends(hass):
    strangers = [_person("a", energy=90), _person("b", energy=90)]
    pets = friends()
    pets[1].kind = "cat"
    for people in (friends("a"), strangers, pets):
        runtime = _runtime(hass, people, kinds=(GIFTS.MAT,))
        for cycle in range(12):
            now = at(GIFTS, hour=9) + cycle * 53 * TICK
            assert not steps(hold(runtime, now, 1)[0])


def test_everybody_is_called_to_the_tree(hass):
    """A tree in a room where nobody lives is trimmed all the same."""
    done = 0
    for names in ("ab", "cd", "ej", "km", "xy", "a", "b", "c"):
        rooms = {"bedroom": ("sofa",), "living": (TRIM.MAT,)}
        runtime = _home(hass, friends(*names), rooms)
        hold(runtime, at() - 10 * TICK, 10)
        for cycle in range(3):
            plan = TRIM.STEPS if len(names) == 2 else [(s,) for s in TRIM.ALONE]
            for n, views in enumerate(hold(runtime, at() + cycle * 53 * TICK, 4)):
                if shown := steps(views):
                    assert {views[who]["current_room_id"] for who in shown} == {
                        "living"
                    }
                    assert tuple(shown.values()) == plan[n]
        if events(runtime):
            done += 1
            assert events(runtime)[0]["room_id"] == "living"
            assert len(events(runtime)) == 1
    assert done == 8


def test_looks_agree_with_the_plan_when_called(hass):
    for names in ("ab", "cd", "ej", "km", "xy", "abc"):
        rooms = {"bedroom": ("sofa",), "living": (TRIM.MAT,)}
        runtime = _home(hass, friends(*names), rooms)
        hold(runtime, at() - 10 * TICK, 10)
        for n in range(len(TRIM.STEPS) + 1):
            now = at() + n * TICK
            plans = (False, True, False, True)
            seen = [look(runtime, now + m, plan) for m, plan in enumerate(plans)]
            shown = [
                {
                    w: (v["current_room_id"], v.get("shared_step"))
                    for w, v in one.items()
                }
                for one in seen
            ]
            assert shown[1] == shown[2] == shown[3], (names, n)
            assert steps(seen[0]) == steps(seen[1]), (names, n)


def test_those_with_the_tree_come_first(hass):
    people = friends("a", "b", "c", "d")
    runtime = _home(hass, people, {"bedroom": ("sofa",), "living": (TRIM.MAT,)})
    for who in people:
        who.room_id = "living" if who.id in "cd" else "bedroom"
    [views] = hold(runtime, at(), 1)
    there = {w for w, v in views.items() if v["current_room_id"] == "living"}
    assert set(steps(views)) <= there and len(steps(views)) == 2


@pytest.mark.parametrize("event", [GIFTS])
def test_nobody_is_called_from_another_room(hass, event):
    runtime = _home(hass, friends(), {"bedroom": ("bed",), "living": (event.MAT,)})
    for n in range(-6, len(event.STEPS)):
        before = {who: r.room_id for who, r in runtime.apartment.residents.items()}
        assert len(before) == 2
        for view in look(runtime, at(event) + n * TICK, update_plan=True).values():
            if view.get("shared_step"):
                assert view["current_room_id"] == "living"
                assert view["shared_peer_id"]


def test_the_tree_is_bare_until_it_is_trimmed(hass):
    runtime = _runtime(hass, friends(), kinds=(TRIM.MAT,))
    for off, up in ((-1, True), (0, False), (1, True)):
        assert trimmed(runtime, at(off=off, hour=1)) is up
    # Time only goes forward in one home.
    runtime = _runtime(hass, friends(), kinds=(TRIM.MAT,))
    now = at()
    for n in range(len(TRIM.STEPS)):
        look(runtime, now + n * TICK, update_plan=True)
        assert trimmed(runtime, now + n * TICK) is (n == TRIM.LAST)
    assert trimmed(runtime, now + 60 * TICK)
    # Too late to do it after a restart.
    for hour, up in ((19, False), (20, True), (23, True)):
        late = _runtime(hass, friends(), kinds=(TRIM.MAT,))
        assert trimmed(late, stamp(date(2026, *TRIM.DAY), hour)) is up
    # Nobody could do it.
    alone = _runtime(hass, [_person("c", kind="cat")], kinds=(TRIM.MAT,))
    assert trimmed(alone, now)


@BOTH
@pytest.mark.parametrize("why", ["mat", "hungry", "tired", "leave", "restart"])
@pytest.mark.parametrize("step", [1, 3])
def test_interrupted(hass, event, why, step):
    runtime = _runtime(hass, friends(), kinds=(event.MAT,))
    now, count = at(event), len(event.STEPS)
    hold(runtime, now, step)
    home = runtime.apartment
    if why == "mat":
        del home.furniture[f"{event.MAT}0"]
    elif why == "hungry":
        home.residents["a"].hunger = 5
    elif why == "tired":
        home.residents["b"].energy = 5
    elif why == "leave":
        del home.residents["b"]
    else:
        runtime._event_run = None
    for n in range(step, count):
        assert not steps(look(runtime, now + n * TICK, update_plan=True))
    assert not events(runtime)
    if why == "restart":
        hold(runtime, now + 53 * TICK, count)
        assert len(events(runtime)) == 1


@BOTH
@pytest.mark.parametrize("step", [0, 2])
@pytest.mark.parametrize(
    ("kind", "activity"),
    [("robot_vacuum", "vacuum_help"), ("doorbell", "answer_door"), ("tv", "tv")],
)
def test_the_home_goes_first(hass, event, kind, activity, step):
    runtime = _runtime(hass, friends(), kinds=(event.MAT, kind))
    hold(runtime, at(event), step)
    now = at(event) + step * TICK
    signal(hass, runtime, kind, now)
    for update in (False, True, False, True):
        views = look(runtime, now, update_plan=update)
        if kind == "tv":
            # Passive viewing yields to the shared event, even on the first step.
            assert steps(views)
            continue
        assert activity in {v["activity"] for v in views.values()}
        assert not steps(views)


@BOTH
def test_reads_change_nothing(hass, event):
    planned = _runtime(hass, friends(), kinds=(event.MAT, "tea_table"))
    for n in range(-2, len(event.STEPS) + 2):
        shown = [
            steps(look(planned, at(event) + n * TICK + m, update_plan=m == 1))
            for m in range(4)
        ]
        assert shown[0] == shown[1] == shown[2] == shown[3], n
    assert len(events(planned)) == 1
    runtime = _runtime(hass, friends(), kinds=(event.MAT,))
    for n in range(len(event.STEPS)):
        look(runtime, at(event) + n * TICK)
    assert not events(runtime)
    assert getattr(runtime, "_christmas_held", None) is None


def test_a_missed_start_stays_missed(hass):
    assert_no_second_thoughts(hass, GIFTS.MAT, at(GIFTS))


@BOTH
@pytest.mark.parametrize("kinds", [("coffee_machine", "sofa"), ("shower_booth",)])
def test_nothing_is_cut_in_half(hass, event, kinds):
    started = 0
    for names in ("ab", "cd", "ej", "xy"):
        for hour in range(9, 19):
            runtime = _runtime(hass, friends(*names), kinds=(event.MAT, *kinds))
            now = at(event, hour=hour)
            before = hold(runtime, now - 4 * TICK, 4)[-1]
            for who in steps(look(runtime, now, update_plan=True)):
                started += 1
                assert before[who]["coffee_stage"] != "brew"
                assert before[who]["shower_step"] != "shower"
    assert started


def test_a_summer_christmas_cuts_nothing_off(hass):
    """South of the equator the bench is in use while it is about to begin."""
    hass.config.latitude = -33.0
    runtime = _runtime(hass, friends(), kinds=(pyeongsang.MAT, TRIM.MAT))
    slot = int(at(hour=12) // TICK)
    bench = (slot - TRIM.START + pyeongsang.START) * TICK
    for n, views in enumerate(hold(runtime, bench, len(pyeongsang.STEPS))):
        assert steps(views) == dict(zip("ab", pyeongsang.STEPS[n], strict=True))
    for n in range(2):
        hold(runtime, at(hour=12) + n * 53 * TICK, len(TRIM.STEPS))
    assert len(events(runtime)) == 1


def got_away(runtime, who, now, rooms, axis="dry"):
    """``who`` left the bedroom and feels well again where they went.

    ``rooms`` maps a room to what its sensor reads for that axis.
    """
    found = {room: Reading(value, "real", 0, True) for room, value in rooms.items()}
    temperature = axis in ("cold", "hot")
    name = "_room_temperature_readings" if temperature else "_room_humidity_readings"
    setattr(runtime, name, lambda _: found)
    runtime.apartment.residents[who].refuge = {
        "room_id": "living",
        "origin": "bedroom",
        "axis": axis,
        "at": now,
    }


def apart(hass, event):
    """Two friends who live by the event, in a home with a bedroom next door."""
    runtime = _home(hass, friends(), {"bedroom": ("sofa",), "living": (event.MAT,)})
    for who in runtime.apartment.residents.values():
        who.room_id = "living"
    return runtime


def planned_and_read(runtime, now, lit=("bedroom", "living")):
    """The plan tick and a read after it, which must show the same steps."""
    planned = _evaluate(runtime, now, lit, True)
    read = _evaluate(runtime, now, lit)
    for who, view in planned.items():
        for key in ("current_room_id", "shared_step"):
            assert read[who].get(key) == view.get(key), (who, key)
    return planned


@BOTH
@pytest.mark.parametrize(
    ("axis", "left"), [("dry", 21), ("humid", 90), ("cold", 10), ("hot", 34)]
)
def test_who_got_away_and_feels_well_joins(hass, event, axis, left):
    runtime = apart(hass, event)
    got_away(runtime, "a", at(event), {"bedroom": left, "living": 23}, axis)
    if axis in ("dry", "humid"):
        got_away(runtime, "a", at(event), {"bedroom": left, "living": 50}, axis)
    for n in range(len(event.STEPS)):
        assert len(steps(planned_and_read(runtime, at(event) + n * TICK))) == 2
    assert events(runtime)


@BOTH
def test_who_went_to_the_light_stays_out(hass, event):
    """Getting away from the dark is not about comfort, and is left as it was."""
    runtime = apart(hass, event)
    got_away(runtime, "a", at(event), {}, "dark")
    for n in range(len(event.STEPS)):
        assert not steps(planned_and_read(runtime, at(event) + n * TICK, ("living",)))
    assert not events(runtime)


@BOTH
@pytest.mark.parametrize("step", [0, 2])
@pytest.mark.parametrize("why", ["time", "cleared"])
def test_the_end_of_a_refuge_does_not_break_the_event(hass, event, why, step):
    """The hold runs out, or the room that was left gets better, on the way."""
    runtime = apart(hass, event)
    now = at(event)
    got_away(runtime, "a", now, {"bedroom": 21, "living": 50})
    if why == "time":
        runtime.apartment.residents["a"].refuge["at"] = (
            now + step * TICK - feelings.REFUGE_HOLD - 1
        )
    for n in range(len(event.STEPS)):
        if why == "cleared" and n == step:
            better = dict.fromkeys(("bedroom", "living"), Reading(50, "real", 0, True))
            runtime._room_humidity_readings = lambda _, found=better: found
        assert len(steps(planned_and_read(runtime, now + n * TICK))) == 2
    assert events(runtime)
    assert runtime.apartment.residents["a"].refuge is None


# At 31 % the room is not bad enough to drive anybody out, nor good enough to return to.
@pytest.mark.parametrize("left", [21, 31])
def test_who_got_away_is_not_called_back(hass, left):
    """The tree stands in the room that was left: they stay where they are."""
    runtime = _home(hass, friends(), {"bedroom": (TRIM.MAT,), "living": ("sofa",)})
    got_away(runtime, "a", at(), {"bedroom": left, "living": 50})
    for n in range(len(TRIM.STEPS)):
        views = planned_and_read(runtime, at() + n * TICK)
        assert views["a"]["current_room_id"] == "living"
        assert not views["a"].get("shared_step")


def test_presents():
    names = [f"resident-{n}" for n in range(60)]
    assert {christmas.present_for(name) for name in names} == set(christmas.PRESENTS)
