"""The free-time selector on its own (CHOICE-02, docs/RESIDENT-CHOICE-DESIGN.md §3)."""

from collections import Counter
from dataclasses import replace
from itertools import pairwise
from statistics import median
from types import SimpleNamespace

import pytest

from custom_components.homelife import choice, room_snapshot
from custom_components.homelife.choice import (
    Choice,
    Chooser,
    Home,
    Spot,
    blocked,
    candidates,
    choose,
    note,
    recency,
    score,
)
from custom_components.homelife.const import MOVEMENT_SECONDS as TICK

NOW = float(1_800_000_000 // TICK * TICK)
ROOMS = ("home", "bed", "util")
SPOTS = tuple(
    Spot(i, kind, room)
    for i, kind, room in (
        ("sofa", "sofa", "home"),
        ("armchair", "armchair", "home"),
        ("rug", "rug", "home"),
        ("table", "dining_table", "home"),
        ("computer", "computer", "home"),
        ("coffee", "coffee_machine", "home"),
        ("counter", "kitchen_counter", "home"),
        ("desk", "desk", "bed"),
        ("bed", "bed", "bed"),
        ("pet_bed", "pet_bed", "home"),
        ("tv", "tv", "home"),
    )
)
KINDS = ("person_casual", "mori", "robot", "cat", "dog")


def _home(**changes) -> Home:
    return replace(
        Home(
            rooms=frozenset(ROOMS),
            spots=SPOTS,
            windows=frozenset(("home", "bed")),
            readable=frozenset(ROOMS),
        ),
        **changes,
    )


def _who(kind="person_casual", **changes) -> Chooser:
    return replace(Chooser("anna", kind, "home", energy=80, fun=80), **changes)


def _activities(who, home=None):
    return {c.activity for c in candidates(who, home or _home())}


# --- what the game already says ---------------------------------------------------


def test_the_furniture_rules_are_the_games():
    assert choice.LEISURE_ACTIVITIES == room_snapshot.LEISURE_ACTIVITIES
    assert choice.PET_LEISURE == room_snapshot.PET_LEISURE
    assert choice.NAP_UNTIL == room_snapshot.NAP_UNTIL
    assert choice.SLEEP_FURNITURE == room_snapshot.HUMAN_SLEEP_FURNITURE
    for kind in ("person_casual", "mori", "cat", "dog"):
        for personality in ("", "calm"):
            who = _who(kind, personality=personality)
            for furniture in choice.LEISURE_ACTIVITIES:
                if who.pet and furniture not in choice.PET_LEISURE:
                    continue
                item = SimpleNamespace(kind=furniture)
                assert choice.activity_of(furniture, who) == (
                    room_snapshot._armchair_activity(item, who)
                )


# --- who can do what ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("kind", "expected"),
    [
        (
            "person_casual",
            {"sit", "read", "computer", "coffee", "cook", "play", "window", "sweep"},
        ),
        (
            "mori",
            {"sit", "read", "computer", "coffee", "cook", "play", "window", "sweep"},
        ),
        (
            "robot",
            {"sit", "read", "computer", "coffee", "cook", "play", "window", "sweep"},
        ),
        ("cat", {"sit", "play", "window", "groom"}),
        ("dog", {"sit", "play", "window", "groom"}),
    ],
)
def test_candidates_of_every_kind(kind, expected):
    assert _activities(_who(kind)) == expected


def test_a_pet_uses_only_pet_furniture_and_never_sweeps():
    for c in candidates(_who("cat"), _home()):
        assert c.furniture_kind is None or c.furniture_kind in choice.PET_LEISURE


@pytest.mark.parametrize(
    ("kind", "furniture"),
    [
        ("person_casual", "bed"),
        ("mori", "bed"),
        ("robot", "bed"),
        ("cat", "pet_bed"),
        ("dog", "pet_bed"),
    ],
)
def test_the_tired_may_doze_or_rest(kind, furniture):
    tired = _who(kind, energy=40)
    found = candidates(tired, _home())
    assert [c.furniture_id for c in found if c.activity == "nap"] == [furniture]
    assert "rest" in {c.activity for c in found}
    assert not {"nap", "rest"} & _activities(_who(kind, energy=65))


def test_where_to_doze():
    tired = _who("cat", energy=40, own_bed="second")
    two = _home(spots=(*SPOTS, Spot("second", "pet_bed", "bed")))
    assert [c.furniture_id for c in candidates(tired, two) if c.activity == "nap"] == [
        "second"
    ]
    # No bed for people and nothing else to lie on: a person stays up, a pet does not.
    bare = _home(spots=(Spot("sofa", "sofa", "home"),), in_use=frozenset(("sofa",)))
    assert "nap" not in _activities(_who(energy=40), bare)
    pet = candidates(_who("cat", energy=40), _home(spots=()))
    assert [c.furniture_id for c in pet if c.activity == "nap"] == [None]
    # A blanket that is off warms nobody.
    cold = _home(spots=(Spot("blanket", "electric_blanket", "home"),))
    nap = [c for c in candidates(_who("cat", energy=40), cold) if c.activity == "nap"]
    assert nap[0].furniture_id is None
    on = replace(cold, warm=frozenset(("blanket",)))
    nap = [c for c in candidates(_who("cat", energy=40), on) if c.activity == "nap"]
    assert nap[0].furniture_id == "blanket"


# --- what is left out -----------------------------------------------------------


def test_a_dark_room_is_not_read_in():
    assert "read" in _activities(_who())
    assert "read" not in _activities(_who(), _home(readable=frozenset(("home",))))


def test_an_uncomfortable_room_is_left_out():
    found = candidates(_who(), _home(avoid=frozenset(("home",))))
    assert found
    assert {c.room_id for c in found} == {"bed"}


def test_the_floor_is_elsewhere_when_this_room_is_uncomfortable():
    home = _home(avoid=frozenset(("home",)), spots=(), windows=frozenset())
    assert {c.room_id for c in candidates(_who("cat"), home)} == {"bed"}


@pytest.mark.parametrize("field", ["full", "closed"])
def test_what_is_taken_or_closed_is_left_out(field):
    assert "computer" not in _activities(
        _who(), _home(**{field: frozenset(("computer",))})
    )


def test_with_nothing_to_do_the_resident_rests_one_tick():
    home = Home(rooms=frozenset(("home",)))
    done = {"sweep": NOW - 60}
    pick = choose(_who(), home, None, done, NOW)
    assert (pick.choice.activity, pick.choice.furniture_id) == ("rest", None)
    assert pick.choice.ends == NOW + TICK
    assert pick.choice.fallback
    # Looked at again at once, and chosen again as soon as there is something.
    assert not choose(_who(), _home(), pick.choice, {}, NOW + 1).choice.fallback


def test_with_every_room_uncomfortable_none_is_left_out():
    """Otherwise a home that is dry all over would only ever rest."""
    home = _home(avoid=frozenset(ROOMS))
    assert candidates(_who(), home) == candidates(_who(), _home())


def test_sweeping_is_not_what_is_left_when_there_is_nothing_else():
    home = Home(rooms=frozenset(("home",)))
    first = choose(_who(), home, None, {}, NOW).choice
    assert first.activity == "sweep"
    # Under way it goes on, though by now it counts as just done.
    done = {"sweep": NOW}
    assert choose(_who(), home, first, done, NOW + TICK).kept
    assert choose(_who(), home, None, done, NOW + 196 * TICK).choice.fallback
    assert choose(_who(), home, None, done, NOW + 197 * TICK).choice.activity == "sweep"


def test_a_choice_is_dropped_when_its_furniture_goes():
    taken = choose(_who(), _home(), None, {}, NOW).choice
    assert taken.furniture_id
    moved = _home(spots=tuple(s for s in SPOTS if s.id != taken.furniture_id))
    assert blocked(taken, _who(), moved) == "gone"
    assert not choose(_who(), moved, taken, {}, NOW + TICK).kept
    assert blocked(taken, _who(), _home(rooms=frozenset())) == "no_room"


BLANKET = Spot("blanket", "electric_blanket", "home")


def _under_way(activity, furniture=None, kind=None, room="home"):
    return Choice(activity, room, furniture, kind, NOW, NOW + 20 * TICK, NOW)


@pytest.mark.parametrize(
    ("chosen", "who", "home", "reason"),
    [
        (_under_way("nap", "bed", "bed", "bed"), {"energy": 65}, {}, "not_tired"),
        (_under_way("rest"), {"energy": 65}, {}, "not_tired"),
        (
            _under_way("nap", "sofa", "sofa"),
            {"energy": 40},
            {"in_use": frozenset(("sofa",))},
            "taken",
        ),
        (
            _under_way("nap", "bed", "bed", "bed"),
            {"energy": 40},
            {"full": frozenset(("bed",))},
            "taken",
        ),
        (
            _under_way("nap", "blanket", "electric_blanket"),
            {"kind": "cat", "energy": 40},
            {"spots": (BLANKET,)},
            "closed",
        ),
        (
            _under_way("nap", "armchair", "armchair"),
            {"kind": "mori", "energy": 40},
            {},
            "not_able",
        ),
        (
            _under_way("read", "desk", "desk", "bed"),
            {},
            {"readable": frozenset()},
            "dark",
        ),
        (_under_way("window"), {}, {"windows": frozenset()}, "no_window"),
        (
            _under_way("sit", "sofa", "sofa"),
            {},
            {"full": frozenset(("sofa",))},
            "taken",
        ),
        (
            _under_way("sit", "sofa", "sofa"),
            {},
            {"closed": frozenset(("sofa",))},
            "closed",
        ),
        (
            _under_way("sit", "sofa", "sofa"),
            {},
            {"avoid": frozenset(("home",))},
            "uncomfortable",
        ),
        (
            _under_way("computer", "computer", "computer"),
            {"kind": "cat"},
            {},
            "not_able",
        ),
    ],
)
def test_what_could_not_be_begun_is_not_carried_on(chosen, who, home, reason):
    """One rule for both: otherwise something is begun and dropped a tick later."""
    who, home = _who(**who), _home(**home)
    assert blocked(chosen, who, home) == reason
    assert not choose(who, home, chosen, {}, NOW + TICK).kept


@pytest.mark.parametrize(
    ("kind", "furniture"), [("person_casual", "bed"), ("cat", "pet_bed")]
)
def test_a_nap_is_slept_to_its_end(kind, furniture):
    """Still tired, it is neither cut short nor drawn out."""
    who = _who(kind, energy=40)
    pick = next(
        pick
        for n in range(500)
        if (pick := choose(who, _home(), None, {}, NOW + n * 600)).choice.activity
        == "nap"
    )
    nap = pick.choice
    assert nap.furniture_id == furniture
    assert 10 * 60 <= nap.ends - nap.started <= 25 * 60
    at = nap.started
    while at + TICK < nap.ends:
        at += TICK
        again = choose(who, _home(), nap, {}, at)
        assert again.kept
        nap = again.choice
    assert not choose(who, _home(), nap, {}, at + TICK).kept


# --- the score ------------------------------------------------------------------


def test_recency_recovers():
    assert recency("sit", {}, NOW) == 1
    assert recency("sit", {"sit": NOW}, NOW) == pytest.approx(0.05)
    assert recency("sit", {"sit": NOW - 40 * 60}, NOW) == pytest.approx(0.525)
    assert recency("sweep", {"sweep": NOW - 8 * 3600}, NOW) == pytest.approx(0.525)
    assert recency("sit", {"sit": NOW - 48 * 3600}, NOW) == pytest.approx(1)
    # A clock set back does not push the appetite below just done.
    assert recency("sit", {"sit": NOW + 600}, NOW) == pytest.approx(0.05)


def test_what_was_really_done_counts():
    done = note(note({}, "snack", NOW), "shared_meal", NOW + 1)
    assert done == {"cook": NOW + 1}
    assert note({}, "charge", NOW) == {"nap": NOW}
    assert note({}, "shared_game", NOW) == {"play": NOW}
    assert note({}, "eat_bowl", NOW) == {"cook": NOW}
    assert note({}, "drink", NOW) == {"coffee": NOW}


def test_needs_move_the_score_within_their_bounds():
    at = {c.activity: c for c in candidates(_who(energy=40), _home())}
    for activity, field in (("play", "fun"), ("sit", "energy")):
        low = score(at[activity], _who(**{field: 0}), {}, NOW)
        high = score(at[activity], _who(**{field: 100}), {}, NOW)
        assert (low.need, high.need) == pytest.approx((1.4, 0.6))


def test_taste_distance_and_base():
    found = {(c.activity, c.room_id): c for c in candidates(_who(), _home())}
    read = found["read", "bed"]
    calm = score(read, _who(personality="calm"), {}, NOW)
    assert calm.taste == 1.6
    assert score(read, _who(), {}, NOW).taste == 1
    assert calm.distance == 0.9
    assert score(found["sit", "home"], _who(), {}, NOW).distance == 1
    assert score(found["sweep", "home"], _who(), {}, NOW).base == 0.4
    assert score(found["window", "home"], _who(), {}, NOW).base == 0.8
    for tastes in choice.TASTES.values():
        assert all(0.7 <= value <= 1.6 for value in tastes.values())


def test_noise_stays_in_bounds_and_moves_every_ten_minutes():
    sit = next(c for c in candidates(_who(), _home()) if c.activity == "sit")
    start = NOW - NOW % 600
    values = [score(sit, _who(), {}, start + n * 600).noise for n in range(200)]
    assert all(0.75 <= v <= 1.25 for v in values)
    assert max(values) - min(values) > 0.4
    assert (
        score(sit, _who(), {}, start).noise == score(sit, _who(), {}, start + 599).noise
    )


def test_the_last_two_are_passed_over_while_a_third_is_left():
    home = _home(
        spots=tuple(s for s in SPOTS if s.id in ("sofa", "computer", "rug")),
        windows=frozenset(),
    )
    # sit, computer, play and sweep are offered.
    done = {"computer": NOW - 40000, "play": NOW - 30000}
    picked = {
        choose(_who(), home, None, done, NOW + n * 600).choice.activity
        for n in range(100)
    }
    assert not picked & {"computer", "play"}
    # With only two things to do, neither is passed over.
    two = replace(home, spots=(Spot("sofa", "sofa", "home"),))
    assert choose(_who(), two, None, {"sit": NOW, "sweep": NOW}, NOW).choice.activity


# --- keeping on ---------------------------------------------------------------------


@pytest.mark.parametrize("activity", sorted(choice.MINUTES))
def test_a_choice_lasts_its_time(activity):
    low, high = choice.MINUTES[activity]
    seen = set()
    for n in range(300):
        who = _who("cat" if activity == "groom" else "person_casual", energy=40)
        home = _home()
        done = {a: NOW + n * 700 for a in choice.MINUTES if a != activity}
        pick = choose(who, home, None, done, NOW + n * 700)
        if pick.choice.activity == activity:
            seen.add((pick.choice.ends - pick.choice.started) / 60)
    assert seen, f"{activity} never chosen"
    assert all(low <= minutes <= high for minutes in seen)


def _taken():
    return Choice("sit", "home", "sofa", "sofa", NOW, NOW + 16 * TICK, NOW)


def test_a_choice_is_kept_until_it_ends():
    pick = choose(_who(), _home(), _taken(), {}, NOW + TICK)
    assert pick.kept
    assert pick.choice.seen == NOW + TICK
    done = replace(_taken(), seen=NOW + 15 * TICK)
    assert choose(_who(), _home(), done, {}, NOW + 16 * TICK - 1).kept
    assert not choose(_who(), _home(), done, {}, NOW + 16 * TICK).kept


def test_an_interrupted_choice_is_resumed_only_with_five_minutes_left():
    # Away for a while since the last tick it was carried out: 330 s left, then 275.
    assert choose(_who(), _home(), _taken(), {}, NOW + 10 * TICK).kept
    assert not choose(_who(), _home(), _taken(), {}, NOW + 11 * TICK).kept


def test_a_clock_set_back_chooses_anew():
    assert not choose(_who(), _home(), _taken(), {}, NOW - 1).kept


# --- reading and order ----------------------------------------------------------


@pytest.mark.parametrize("kind", KINDS)
def test_the_same_input_gives_the_same_answer_and_changes_nothing(kind):
    who, home = _who(kind, energy=40), _home()
    shuffled = replace(home, spots=tuple(reversed(home.spots)))
    done = {"sit": NOW - 100, "play": NOW - 200}
    before = dict(done)
    for n in range(50):
        at = NOW + n * 777
        first = choose(who, home, None, done, at)
        assert choose(who, home, None, done, at) == first
        assert choose(who, shuffled, None, done, at) == first
        # The plan keeps it; a read of the same tick shows the same.
        assert choose(who, home, first.choice, done, at).choice == first.choice
        assert 1 <= len(first.top) <= 3
        assert first.top[0].candidate.activity == first.choice.activity
    assert done == before


@pytest.mark.parametrize("kind", KINDS)
def test_a_late_look_at_a_tick_answers_like_its_plan(kind):
    """A screen reads, and plans again, at any moment of a tick."""
    who, home = _who(kind, energy=40), _home()
    current, done = None, {}
    for n in range(1500):
        at = NOW + n * TICK
        current = choose(who, home, current, done, at).choice
        for late in (1, 30, TICK - 0.001):
            assert choose(who, home, current, done, at + late).choice == current
        done = note(done, current.activity, at + 40)


def test_the_seed_changes_the_day():
    days = [
        [
            choose(_who(), _home(), None, {}, NOW + n * 600, seed).choice.activity
            for n in range(40)
        ]
        for seed in (1, 2)
    ]
    assert days[0] != days[1]


# --- whole days with the selector alone ----------------------------------------------


def _days(kind, personality="", days=3, every=2 * 3600, away=4):
    """Awake ticks of 15 hours a day; something else takes over every two hours."""
    who = Chooser("anna", kind, "home", personality)
    home = _home()
    energy, fun = 90.0, 80.0
    current, done, lines = None, {}, []
    for day in range(days):
        line = []
        for n in range(15 * 3600 // TICK):
            now = NOW + day * 86400 + n * TICK
            if n % (every // TICK) >= every // TICK - away:
                done = note(done, "cook", now)
                line.append(("cook", None, "front"))
                continue
            who = replace(who, energy=energy, fun=fun)
            pick = choose(who, home, current, done, now)
            current = pick.choice
            who = replace(who, room_id=current.room_id)
            done = note(done, current.activity, now)
            line.append((current.activity, current.furniture_id, current.started))
            hours = TICK / 3600
            fun = max(
                0, min(100, fun + (20 if current.activity == "play" else -3) * hours)
            )
            energy = max(
                0, min(100, energy + (18 if current.activity == "nap" else -4) * hours)
            )
        lines.append(line)
    return lines


def _runs(line):
    starts = [0] + [i for i in range(1, len(line)) if line[i][0] != line[i - 1][0]]
    return [
        (line[a][0], (b - a) * TICK / 60) for a, b in pairwise([*starts, len(line)])
    ]


@pytest.mark.parametrize(
    ("kind", "personality"),
    [
        ("person_casual", ""),
        ("person_casual", "calm"),
        ("person_cozy", "playful"),
        ("person_cozy", "social"),
        ("mori", ""),
        ("robot", ""),
        ("cat", ""),
        ("dog", "playful"),
    ],
)
def test_days_are_not_lopsided(kind, personality):
    lines = _days(kind, personality)
    ticks = [step for line in lines for step in line if step[2] != "front"]
    share = {a: 100 * n / len(ticks) for a, n in Counter(s[0] for s in ticks).items()}
    runs = [run for line in lines for run in _runs(line)]
    pet = kind in ("cat", "dog")
    # A pet has four things to do, so one of them takes more of its day.
    assert max(share.values()) <= (55 if pet else 40), share
    assert share.get("sweep", 0) <= 10, share
    assert len(runs) / (len(lines) * 15) <= 15, len(runs)
    long = [minutes for what, minutes in runs if what in ("sit", "computer")]
    assert not long or median(long) >= 5, long
    abab = sum(
        runs[i - 2][0] == runs[i][0] and runs[i - 1][0] == runs[i - 3][0]
        for i in range(3, len(runs))
    )
    assert 100 * abab / len(runs) <= (12 if pet else 8)
