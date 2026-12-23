"""Christmas (O-12): the tree is trimmed on the 24th and presents are exchanged on the 25th.

Both are planned like the other seasonal events: a run lives only while Home Assistant
runs, is given up when either has something more pressing, and is tried again in the next
cycle. Nothing is saved, so a restart may allow a second one that day.
"""

import zlib
from datetime import date
from typing import NamedTuple


class Christmas(NamedTuple):
    """One of the two days, with the names a seasonal event has."""

    name: str
    MAT: str
    DAY: tuple
    # What each of the two does tick by tick.
    STEPS: tuple
    # The same without a friend, or nothing if it takes two.
    ALONE: tuple = ()
    HOURS: range = range(9, 20)
    # First tick in the 53-tick cycle of shared leisure: those of the holiday table, as
    # neither Seollal nor Chuseok is ever in December.
    START: int = 42

    @property
    def LAST(self) -> int:  # noqa: N802
        return len(self.STEPS) - 1

    def phase_of(self, slot):
        """Which step this tick is, or None."""
        phase = slot % 53 - self.START
        return phase if 0 <= phase <= self.LAST else None

    def on(self, day: date) -> bool:
        """Whether it is held on this local date."""
        return (day.month, day.day) == self.DAY


TRIM = Christmas(
    "tree_trim",
    "christmas_tree",
    (12, 24),
    (
        ("tree_hang", "tree_pass"),
        ("tree_pass", "tree_hang"),
        ("tree_star", "tree_cheer"),
        ("tree_light", "tree_admire"),
    ),
    ("tree_hang", "tree_hang", "tree_star", "tree_light"),
)
GIFTS = Christmas(
    "gifts",
    "gift_boxes",
    (12, 25),
    (
        ("gift_give", "gift_give"),
        ("gift_open", "gift_open"),
        ("gift_show", "gift_clap"),
        ("gift_hug", "gift_tidy"),
    ),
)
CHRISTMAS = (TRIM, GIFTS)

# What may be in a present.
PRESENTS = ("bear", "scarf", "mug", "globe")


def present_for(resident_id):
    """What somebody is given. It is the same however often it is looked at."""
    return PRESENTS[zlib.crc32(resident_id.encode()) % len(PRESENTS)]
