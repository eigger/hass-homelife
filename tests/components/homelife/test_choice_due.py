"""What is due is never lost to free time (CHOICE-02).

Chores, hobbies, a cat's post and an event's room have their own schedules, which say
when and how often. The selector only takes the resident there: every kind of offer,
every length of window and every kind of resident is run through whole days, and each
window has to be taken up at once and kept to its end.
"""

from itertools import product

import pytest

from custom_components.homelife.choice import Offer, choose, note
from custom_components.homelife.const import MOVEMENT_SECONDS as TICK

from .test_choice_selector import NOW, _home, _who

# The clock the planner's schedules run on.
CYCLE = 53
# name -> (activity as the screen would call it, whether it is work)
OFFERS = {
    "chore": ("laundry", True),
    "hobby_play": ("play", False),
    "hobby_rest": ("rest", False),
    "event": ("gather", False),
}
RESIDENTS = (
    ("person_casual", "calm"),
    ("person_cozy", "playful"),
    ("mori", "social"),
    ("robot", ""),
    ("cat", ""),
)


def _windows(activity, chore, ticks, kind, personality, energy, seed, count=40):
    """For each window: the ticks on which the offer was what the resident did."""
    who = _who(kind, personality=personality, energy=energy)
    offer = Offer(activity, "thing", "util", ticks * TICK, chore)
    current, done, shown = None, {}, []
    for n in range(count * CYCLE):
        now = NOW + n * TICK
        step = n % CYCLE - 20
        home = _home(offers=(offer,) if 0 <= step < ticks else ())
        if step == 0:
            shown.append([])
        # The other things that share its name were just done.
        done = note(done, "play", now - TICK) if step == 0 else done
        was = current
        current = choose(who, home, current, done, now, seed).choice
        # A look later in the tick, which changes nothing, agrees.
        assert choose(who, home, current, done, now + 30, seed).choice == current
        if 0 <= step < ticks:
            napping = was is not None and was.activity == "nap" and was.ends > now
            shown[-1].append("nap" if napping else current.furniture_id)
        done = note(done, current.activity, now)
    return shown


@pytest.mark.parametrize("ticks", [2, 3, 4, 8])
@pytest.mark.parametrize("name", OFFERS)
def test_every_window_is_taken_up_and_kept(name, ticks):
    activity, chore = OFFERS[name]
    for (kind, personality), seed in product(RESIDENTS, (1, 2)):
        if chore and kind == "cat":
            continue
        shown = _windows(activity, chore, ticks, kind, personality, 80, seed)
        assert shown == [["thing"] * ticks] * len(shown), (kind, seed)


def test_nobody_is_got_up_from_a_nap():
    for (kind, personality), ticks in product(RESIDENTS, (2, 8)):
        shown = _windows("play", False, ticks, kind, personality, 30, 1)
        for window in shown:
            # Either the nap goes on, or the offer is taken up and kept.
            assert set(window) <= {"nap", "thing"}
            assert window == sorted(window)
        assert any("nap" in window for window in shown), kind
