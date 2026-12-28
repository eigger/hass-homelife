"""The free-time selector on its own (CHOICE-02, docs/RESIDENT-CHOICE-DESIGN.md §3)."""

from collections import Counter
from dataclasses import replace
from itertools import pairwise
from statistics import median
from types import SimpleNamespace

import pytest

from custom_components.homelife import choice, feelings, room_snapshot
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
from custom_components.homelife.planner import seats as ledger
from custom_components.homelife.planner import sleep_places
from custom_components.homelife.planner.checks import armchair_activity
from custom_components.homelife.planner.const import RUG_KINDS
from custom_components.homelife.planner.rules import sleep, urgent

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
    assert choice.PET_LEISURE == urgent.PET_LEISURE
    assert choice.NAP_UNTIL == sleep.NAP_UNTIL
    assert choice.SLEEP_FURNITURE == sleep_places.HUMAN_SLEEP_FURNITURE
    for kind in ("person_casual", "mori", "cat", "dog"):
        for personality in ("", "calm"):
            who = _who(kind, personality=personality)
            for furniture in choice.LEISURE_ACTIVITIES:
                if who.pet and furniture not in choice.PET_LEISURE:
                    continue
                item = SimpleNamespace(kind=furniture)
                assert choice.activity_of(furniture, who) == (
                    armchair_activity(item, who)
                )


@pytest.mark.parametrize("state", ["free", "sat_on", "lain_on", "filled"])
@pytest.mark.parametrize(
    "furniture", ["bed", "sofa", "armchair", "rug", "pet_bed", "electric_blanket"]
)
@pytest.mark.parametrize("kind", KINDS)
def test_taken_furniture_is_judged_as_the_game_does(kind, furniture, state):
    """What the game's own seat ledger says, for every one who could be on it."""
    assert choice.SLEEP_FURNITURE[:2] == sleep_places.MORI_SLEEP_FURNITURE
    assert choice.RUGS == RUG_KINDS
    # Only on a sofa can one be taken without being full.
    lie = {*choice.SLEEP_FURNITURE, *choice._nap_kinds(_who("cat"))}
    assert {k for k in lie if ledger.SEAT_COUNTS.get(k, 1) > 1} == {"sofa"}
    item = SimpleNamespace(id="it", kind=furniture, room_id="home")
    seats = ledger._Seats()
    if state == "sat_on":
        seats.take(item, "other")
    elif state == "lain_on":
        seats.take(item, "other", whole=True)
    elif state == "filled":
        for n in range(seats.count(item)):
            seats.take(item, f"other{n}")
    full, empty = seats.full(item, "anna"), seats.empty(item, "anna")
    home = _home(
        spots=(Spot("it", furniture, "home"),),
        full=frozenset(("it",)) if full else frozenset(),
        in_use=frozenset() if empty else frozenset(("it",)),
        warm=frozenset(("it",)),
    )
    who = _who(kind, energy=40)
    if furniture in choice._nap_kinds(who):
        if kind in ("person_casual", "mori"):
            # The game's own search for somewhere to lie.
            apartment = SimpleNamespace(furniture={"it": item}, spaces={"home"})
            kinds = choice._nap_kinds(who)
            allowed = (
                sleep_places._sleep_spot(apartment, seats, "anna", "home", kinds)
                is not None
            )
        else:
            # As _evaluate_all writes it for pets and robots.
            allowed = not full and (furniture != "sofa" or empty)
        nap = Choice("nap", "home", "it", furniture, NOW, NOW + TICK, NOW, NOW)
        assert (blocked(nap, who, home) is None) == allowed
        chosen = [c for c in candidates(who, home) if c.activity == "nap"]
        assert any(c.furniture_id == "it" for c in chosen) == allowed
    # Anything done awake only needs one free seat.
    if activity := choice.activity_of(furniture, who):
        awake = [c for c in candidates(who, home) if c.activity == activity]
        assert any(c.furniture_id == "it" for c in awake) == (not full)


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
    who = _who(kind)
    assert _activities(who) == expected | set(choice.idle_of(who))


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


@pytest.fixture
def furnished_only(monkeypatch):
    """Without what needs no furniture (CHOICE-05, test_choice_idle.py)."""
    monkeypatch.setattr(choice, "IDLE_BELOW", 0)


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


@pytest.mark.usefixtures("furnished_only")
def test_with_nothing_to_do_the_resident_rests_one_tick():
    home = Home(rooms=frozenset(("home",)))
    done = {"sweep": NOW - 60}
    pick = choose(_who(), home, None, done, NOW)
    assert (pick.choice.activity, pick.choice.furniture_id) == ("rest", None)
    assert pick.choice.ends == NOW + TICK
    assert pick.choice.fallback
    # Chosen again on the next tick, as soon as there is something.
    assert not choose(_who(), _home(), pick.choice, {}, NOW + TICK).choice.fallback


def test_with_every_room_uncomfortable_none_is_left_out():
    """Otherwise a home that is dry all over would only ever rest."""
    home = _home(avoid=frozenset(ROOMS))
    assert candidates(_who(), home) == candidates(_who(), _home())


@pytest.mark.usefixtures("furnished_only")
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
    return Choice(activity, room, furniture, kind, NOW, NOW + 20 * TICK, NOW, NOW)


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
    """It is not cut short, and lasts until they are rested."""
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
    # Still tired they sleep on; rested, they are up.
    late = choose(who, _home(), nap, {}, at + TICK)
    assert late.kept
    rested = replace(who, energy=choice.NAP_UNTIL)
    up = choose(rested, _home(), late.choice, {}, at + 2 * TICK)
    assert not up.kept and up.ended == "not_tired"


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
    plain = score(read, _who(), {}, NOW)
    # The traits in the middle leave only the resident's own favourites.
    assert plain.taste == choice._leaning("anna", "read")
    assert plain.distance == 0.9
    assert score(found["sit", "home"], _who(), {}, NOW).distance == 1
    assert score(found["sweep", "home"], _who(), {}, NOW).base == 0.4
    assert score(found["window", "home"], _who(), {}, NOW).base == 0.8


def test_tastes_follow_the_traits_within_their_bounds():
    def taste(name, **traits):
        return choice._taste(_who(traits=traits), name)

    for activity in choice.HALF_LIFE:
        for one in range(32):
            ends = {
                key: float(one >> n & 1) for n, key in enumerate(feelings.TRAIT_KEYS)
            }
            assert 0.6 <= taste(activity, **ends) <= 1.6
    assert taste("play", activity=0.8) > taste("play", activity=0.3)
    assert taste("read", activity=0.3) > taste("read", activity=0.8)
    assert taste("coffee", sociability=0.8) > taste("coffee", sociability=0.4)


def test_every_personality_keeps_what_it_likes():
    likes = {
        name: {
            activity: choice._taste(_who(id="", traits=traits), activity)
            / choice._leaning("", activity)
            for activity in ("read", "play", "sit", "coffee")
        }
        for name, traits in feelings.PRESET_TRAITS.items()
    }
    best = {a: max(likes, key=lambda name: likes[name][a]) for a in likes["calm"]}
    assert best == {
        "read": "calm",
        "play": "playful",
        "sit": "social",
        "coffee": "social",
    }


def test_habits_draw_a_little_and_never_more():
    def habit(activity, **habits):
        return choice._habit(_who(habits=habits), activity)

    assert habit("read") == 1
    assert habit("read", read=9000, sit=4500) == choice.HABIT == 1.2
    assert habit("sit", read=9000, sit=4500) == pytest.approx(1.1)
    assert habit("play", read=9000) == 1
    # A first quarter of an hour is no habit yet.
    assert habit("read", read=1) == pytest.approx(1.01)
    # Neither sleep, sweeping nor meals are a pastime.
    for other in ("sleep", "sweep", "cook"):
        assert habit(other, **{other: 9000}) == 1
        assert habit("read", read=20, **{other: 9000}) == 1.2


def test_a_friend_draws_the_sociable_more_than_the_independent():
    read = choice.Candidate("read", "bed", "desk", "desk")

    def company(room="bed", what=read, **traits):
        who = _who(company=frozenset((room,)), traits=traits)
        return score(what, who, {}, NOW).company

    assert company(sociability=0.8, independence=0.3) == choice.COMPANY == 1.25
    assert company(sociability=0.4, independence=0.6) == pytest.approx(1.075)
    assert company(sociability=0.0, independence=1.0) == 1
    assert company(room="home", sociability=1.0) == 1
    nap = choice.Candidate("nap", "bed", "bed", "bed")
    assert company(what=nap, sociability=1.0, independence=0.0) == 1


@pytest.mark.parametrize("kind", KINDS)
def test_two_interests_a_day(kind):
    who = _who(kind)
    days = [tuple(choice.interests(replace(who, day=day))) for day in range(60)]
    assert all(len(set(day)) == 2 for day in days)
    # Each comes round, and nobody shares another's.
    assert set().union(*days) == set(
        choice.PET_INTERESTING if who.pet else choice.INTERESTING
    )
    other = replace(who, id="ben")
    assert days != [tuple(choice.interests(replace(other, day=d))) for d in range(60)]
    for what in candidates(who, _home()):
        expected = 1.3 if what.activity in choice.interests(who) else 1
        assert score(what, who, {}, NOW).interest == expected


def test_nothing_that_cannot_be_done_becomes_possible():
    """What draws a resident only orders what is left after the refusals."""
    plain = _who("person_casual", energy=90)
    eager = replace(
        plain,
        traits=dict.fromkeys(feelings.TRAIT_KEYS, 1.0),
        habits={"read": 9000},
        company=frozenset(ROOMS),
    )
    for home in (_home(), _home(readable=frozenset()), _home(avoid=frozenset({"bed"}))):
        for day in range(8):
            assert candidates(replace(eager, day=day), home) == candidates(plain, home)


@pytest.mark.parametrize("kind", KINDS)
def test_the_score_is_the_product_of_its_factors(kind):
    who = _who(
        kind,
        personality="calm",
        energy=30,
        fun=20,
        traits={"sociability": 0.8, "curiosity": 0.9},
        habits={"sit": 30, "play": 10},
        company=frozenset({"bed"}),
    )
    done = {a: NOW - 1800 for a in choice.MINUTES}
    for what in candidates(who, _home()):
        s = score(what, who, done, NOW)
        product = s.base * s.need * s.recent * s.taste * s.distance * s.noise
        product *= s.habit * s.company * s.interest
        # Only the tie-break between two places is on top.
        assert product <= s.score <= product * 1.001


def test_the_values_of_the_design():
    little = dict.fromkeys(("sweep", "groom", "rest", *choice.IDLE), 0.4)
    assert {"window": 0.8, **little} == choice.BASE
    cat = _who("cat")
    floor = next(
        c for c in candidates(cat, _home()) if c == choice.Candidate("play", "home")
    )
    assert score(floor, cat, {}, NOW).base == 0.4
    coffee = next(c for c in candidates(_who(), _home()) if c.activity == "coffee")
    assert score(coffee, _who(), {}, NOW).need == 0.7
    assert choice.SAME_AS == {
        "snack": "cook",
        "eat_bowl": "cook",
        "shared_meal": "cook",
        "potter": "cook",
        "drink": "coffee",
        "shared_game": "play",
        "charge": "nap",
        "sleep": "nap",
        "tired_rest": "rest",
    }


def test_the_nearer_of_two_beds_is_dozed_on():
    two = _home(spots=(Spot("a", "bed", "bed"), Spot("b", "bed", "home")))
    found = candidates(_who(energy=40), two)
    assert [c.furniture_id for c in found if c.activity == "nap"] == ["b"]


def test_furniture_moved_to_another_room_is_not_carried_on():
    moved = tuple(replace(s, room_id="util") if s.id == "sofa" else s for s in SPOTS)
    assert blocked(_taken(), _who(), _home(spots=moved)) == "gone"


def test_the_last_two_count_only_what_is_offered():
    """Also with exactly three, and with something newer that is not on offer."""
    home = _home(
        spots=tuple(s for s in SPOTS if s.id in ("sofa", "computer")),
        windows=frozenset(),
    )
    # sit, computer and sweep; a meal is newer than both but is not offered here.
    done = {"sit": NOW - 40000, "computer": NOW - 30000, "cook": NOW - 10}
    picked = {
        choose(_who(), home, None, done, NOW + n * 600).choice.activity
        for n in range(100)
    }
    assert picked == {"sweep"}


def test_a_choice_missed_for_a_tick_needs_five_minutes():
    short = replace(_taken(), ends=NOW + 6 * TICK)
    assert choose(_who(), _home(), short, {}, NOW + TICK).kept
    assert not choose(_who(), _home(), short, {}, NOW + 2 * TICK).kept


def test_noise_stays_in_bounds_and_moves_every_ten_minutes():
    sit = next(c for c in candidates(_who(), _home()) if c.activity == "sit")
    start = NOW - NOW % 3600
    values = [score(sit, _who(), {}, start + n * 600).noise for n in range(200)]
    assert all(0.75 <= v <= 1.25 for v in values)
    assert max(values) - min(values) > 0.4
    assert values[0] != values[1]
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


@pytest.mark.usefixtures("furnished_only")
@pytest.mark.parametrize(
    ("furniture", "offered", "expected"),
    [
        # One kind: it is taken up again, however recent.
        ((), {"sweep"}, {"sweep"}),
        # Two kinds: neither is passed over.
        (("sofa",), {"sit", "sweep"}, {"sit", "sweep"}),
        # Three: only the one that was not among the last two.
        (("sofa", "computer"), {"sit", "computer", "sweep"}, {"sweep"}),
    ],
)
def test_the_last_two_need_a_third(furniture, offered, expected):
    home = _home(
        spots=tuple(s for s in SPOTS if s.id in furniture), windows=frozenset()
    )
    assert _activities(_who(), home) - choice.IDLE == offered
    # Sitting is the newest, so sweeping wins at first and sitting later.
    done = {"sit": NOW - 60, "computer": NOW - 5 * 3600}
    done["sweep"] = NOW - (4 if "computer" not in offered else 6) * 3600
    picks = [choose(_who(), home, None, done, NOW + n * 600).choice for n in range(200)]
    assert not any(p.fallback for p in picks)
    assert {p.activity for p in picks} == expected


# --- keeping on ---------------------------------------------------------------------


@pytest.mark.parametrize("activity", sorted(choice.MINUTES))
def test_a_choice_lasts_its_time(activity):
    low, high = choice.MINUTES[activity]
    seen = set()
    for n in range(300):
        pet = activity in ("groom", "look_around")
        who = _who("cat" if pet else "person_casual", energy=40)
        home = Home(rooms=frozenset(("home",))) if activity in choice.IDLE else _home()
        done = {a: NOW + n * 700 for a in choice.MINUTES if a != activity}
        pick = choose(who, home, None, done, NOW + n * 700)
        if pick.choice.activity == activity:
            seen.add((pick.choice.ends - pick.choice.started) / 60)
    assert seen, f"{activity} never chosen"
    # Not always the same length.
    if high > low:
        assert max(seen) - min(seen) > (high - low) / 2
    assert all(low <= minutes <= high for minutes in seen)


def _taken():
    return Choice("sit", "home", "sofa", "sofa", NOW, NOW + 16 * TICK, NOW, NOW)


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


def test_five_minutes_left_is_exactly_enough_to_go_back():
    at = NOW + 4 * TICK
    for left, kept in ((300, True), (299.5, False)):
        away = replace(_taken(), ends=at + left)
        assert choose(_who(), _home(), away, {}, at).kept == kept


@pytest.mark.usefixtures("furnished_only")
def test_three_hours_after_sweeping_is_exactly_enough_to_sweep_again():
    home = Home(rooms=frozenset(("home",)))
    for ago, activity in ((3 * 3600, "sweep"), (3 * 3600 - 0.5, "rest")):
        done = {"sweep": NOW - ago}
        assert choose(_who(), home, None, done, NOW).choice.activity == activity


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
        assert len(first.top) == 3
        assert first.top[0].candidate.activity == first.choice.activity
    assert done == before


def _first_answers():
    """One fresh answer of every activity, and the rest of having nothing to do."""
    found = {}
    bare = Home(rooms=frozenset(("home",)))
    names = list(choice.MINUTES)
    for n in range(4000):
        at = NOW + n * 600
        who = _who("cat" if n // len(names) % 2 else "person_casual", energy=40)
        wanted = names[n % len(names)]
        home = bare if wanted in choice.IDLE else _home()
        done = {a: at - 60 for a in names if a != wanted}
        pick = choose(who, home, None, done, at).choice
        found.setdefault(pick.activity, (who, home, pick, at))
    bored = _who(fun_only=True)
    play = choose(bored, bare, None, {}, NOW).choice
    assert play.fallback
    found["nothing"] = (bored, bare, play, NOW)
    return found


def test_a_tick_has_one_answer():
    """Whatever changes after the first answer of a tick, short of the thing going."""
    found = _first_answers()
    assert set(found) == {*choice.MINUTES, "nothing"}
    ids = frozenset(s.id for s in SPOTS)
    rooms = frozenset(ROOMS)
    for who, home, first, at in found.values():
        changes = (
            (replace(who, energy=100, fun=0), home, {}, at),
            (who, replace(home, full=ids), {}, at),
            (who, replace(home, in_use=ids), {}, at),
            (who, replace(home, closed=ids), {}, at),
            (who, replace(home, avoid=frozenset((first.room_id,))), {}, at),
            (who, replace(home, readable=frozenset()), {}, at),
            (who, _home(), {}, at),
            (who, home, {a: at for a in choice.MINUTES}, at),
            (who, replace(home, full=frozenset(), rooms=home.rooms | rooms), {}, at),
            (who, home, {}, first.decided + TICK - 0.001),
        )
        for changed_who, changed_home, done, when in changes:
            again = choose(changed_who, changed_home, first, done, when)
            assert again.choice == first, (first, changed_who, changed_home)
        # The room or the thing itself gone is the one exception.
        others = home.rooms - {first.room_id} | {"other"}
        gone = [replace(home, rooms=others)]
        if first.furniture_id:
            left = tuple(s for s in home.spots if s.id != first.furniture_id)
            gone.append(replace(home, spots=left))
        if first.activity == "window":
            gone.append(replace(home, windows=frozenset()))
        for changed_home in gone:
            assert choose(who, changed_home, first, {}, at).choice != first


def test_a_tick_carried_on_has_one_answer_too():
    """Also with so little left that it could not be resumed."""
    at = NOW + 14 * TICK
    last = replace(_taken(), seen=NOW + 13 * TICK, decided=NOW + 13 * TICK)
    kept = choose(_who(), _home(), last, {}, at).choice
    assert (kept.seen, kept.decided) == (at, at)
    taken = _home(full=frozenset(("sofa",)))
    assert choose(_who(), taken, kept, {}, at + 30).choice == kept
    # A caller may roll ``seen`` back for something else done instead.
    away = replace(kept, seen=NOW)
    assert choose(_who(), taken, away, {}, at + 30).choice == away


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
    who = Chooser(
        "anna",
        kind,
        "home",
        personality,
        traits=feelings.complete_traits({}, "anna", personality, kind),
    )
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
            who = replace(who, energy=energy, fun=fun, day=day)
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


def test_robot_starts_charging_below_sixty_and_stops_at_sixty_five():
    charger = Spot("dock", "charging_station", "util")
    home = _home(spots=(*SPOTS, charger))
    who = _who("robot", energy=59.99)
    assert [c.furniture_id for c in candidates(who, home) if c.activity == "nap"] == [
        "dock"
    ]
    assert "nap" not in _activities(replace(who, energy=60), home)
    nap = Choice("nap", "util", "dock", charger.kind, NOW, NOW + 900, NOW, NOW)
    assert choose(replace(who, energy=64.99), home, nap, {}, NOW + TICK).kept
    assert not choose(replace(who, energy=65), home, nap, {}, NOW + TICK).kept
    busy = replace(home, full=frozenset({"dock"}))
    assert [c.furniture_id for c in candidates(who, busy) if c.activity == "nap"] == [
        "bed"
    ]


@pytest.mark.parametrize("activity", ["groom", "window"])
def test_short_pastimes_end_on_interruption(activity):
    who = _who("cat")
    current = Choice(activity, "home", None, None, NOW, NOW + 420, NOW, NOW)
    assert choose(who, _home(), current, {}, NOW + TICK).kept
    assert not choose(who, _home(), current, {}, NOW + 2 * TICK).kept


def test_nobody_goes_back_to_a_nap_they_would_not_begin():
    """Up at 65 and at 64.9 a tick later, they lay down for one more tick."""
    nap = _under_way("nap", "bed", "bed", "bed")
    ago = NOW - 2 * TICK
    nap = replace(nap, started=ago, ends=NOW + 1200, seen=ago, decided=ago)
    for energy, back in ((64.9, False), (choice.NAP_FROM, False), (59, True)):
        assert choose(_who(energy=energy), _home(), nap, {}, NOW).kept is back
    # Without a break they sleep on until rested.
    nap = replace(nap, seen=NOW - TICK)
    assert choose(_who(energy=64.9), _home(), nap, {}, NOW).kept
