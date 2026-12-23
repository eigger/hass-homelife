"""Birthdays (O-12): soup in the morning, a cake at night, on the first one a doljabi.

Everybody's birthday is the anniversary of the day they moved in, so nothing new is
saved. Every year the one whose day it is has seaweed soup, served by a friend, and blows
out the candles on a cake. On the first birthday they also choose one of the things laid
out on the table. All are planned like the other seasonal events: a run lives only while
Home Assistant runs, is given up when either has something more pressing, and is tried
again in the next cycle. A restart may allow a second one that day.
"""

import math
import zlib
from datetime import date, datetime
from typing import NamedTuple

from homeassistant.util import dt as dt_util

from .routine import connected

MAT = "dol_table"


class Party(NamedTuple):
    """One of the three, with the names a seasonal event has."""

    name: str
    # What the one whose birthday it is and the friend do tick by tick.
    STEPS: tuple
    # The same without a friend.
    ALONE: tuple
    HOURS: range
    MAT: str = MAT
    # First tick in the 53-tick cycle of shared leisure. No three ticks in a row are left
    # that nothing else uses: these run into those of the tea table, and end with them.
    # Whoever is at the party does not sit down there.
    START: int = 11

    @property
    def LAST(self) -> int:  # noqa: N802
        return len(self.STEPS) - 1

    def phase_of(self, slot):
        """Which step this tick is, or None."""
        phase = slot % 53 - self.START
        return phase if 0 <= phase <= self.LAST else None


# An hour lies between any two: they share the table and the ticks, so a run of one that
# is under way when its hours end must not go on as the other.
SOUP = Party(
    "birthday_soup",
    (
        ("birthday_wait", "birthday_serve"),
        ("birthday_soup", "birthday_soup"),
        ("birthday_wipe", "birthday_clear"),
    ),
    ("birthday_serve", "birthday_soup", "birthday_clear"),
    range(7, 10),
)
DOL = Party(
    "dol",
    (
        ("dol_look", "dol_offer"),
        ("dol_pick", "dol_cheer"),
        ("dol_raise", "dol_clap"),
        ("dol_taste", "dol_feed"),
        ("dol_wipe", "dol_clear"),
    ),
    ("dol_look", "dol_pick", "dol_raise", "dol_eat", "dol_clear"),
    range(11, 18),
)
CAKE = Party(
    "birthday_cake",
    (
        ("cake_wait", "cake_light"),
        ("cake_blow", "cake_sing"),
        ("cake_eat", "cake_eat"),
        ("cake_wipe", "cake_clear"),
    ),
    ("cake_light", "cake_blow", "cake_eat", "cake_clear"),
    range(19, 22),
)
PARTIES = (SOUP, DOL, CAKE)
# The steps that are a meal, the only ones that feed them.
MEALS = frozenset({"birthday_soup", "cake_eat"})

# What lies on the table: a long life, riches, learning, a stage and sports.
PICKS = ("thread", "money", "brush", "mic", "ball")


def pick_of(resident_id):
    """What somebody chooses. It is the same however often it is looked at."""
    return PICKS[zlib.crc32(resident_id.encode()) % len(PICKS)]


def age_on(member, day: date) -> int | None:
    """How many years ago to the day somebody moved in, or None on any other day."""
    joined = member.joined_at
    if (
        isinstance(joined, bool)
        or not isinstance(joined, (int, float))
        or not math.isfinite(joined)
    ):
        return None
    try:
        born = datetime.fromtimestamp(joined, dt_util.get_default_time_zone()).date()
    except OSError, OverflowError, ValueError:
        return None
    years = day.year - born.year
    try:
        birthday = born.replace(year=day.year)
    except ValueError:
        # Somebody who came on a leap day.
        birthday = date(day.year, 2, 28)
    return years if years > 0 and birthday == day else None


def celebrants(home, party, day: date) -> list:
    """The people the party is for on this local date, by ID."""
    return [
        member
        for _, member in sorted(home.residents.items())
        if member.kind.startswith("person_")
        and (age := age_on(member, day)) is not None
        and (party is not DOL or age == 1)
    ]


def friends_of(home, member) -> list:
    """Everybody who could keep somebody company, by ID."""
    return [
        other
        for _, other in sorted(home.residents.items())
        if other is not member
        and other.kind.startswith("person_")
        and connected(member, other)
    ]


def tables(home, people, due, last_chance) -> list:
    """Who may sit down, best first: whose birthday it is comes first in each.

    ``people`` are the (member, view) free for it and ``due`` the IDs of those who have
    not celebrated yet. Somebody with friends waits for one of them until the last hour.
    """
    hosts = [p for p in people if p[0].id in due]
    pairs = [
        [host, guest]
        for host in hosts
        for guest in people
        if guest is not host and connected(host[0], guest[0])
    ]
    alone = [[p] for p in hosts if last_chance or not friends_of(home, p[0])]
    return pairs + alone
