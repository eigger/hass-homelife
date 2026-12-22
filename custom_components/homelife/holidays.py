"""Seollal and Chuseok (O-12): two friends in hanbok at a holiday table.

On Seollal one bows to the other, a lucky pouch is given and both eat rice cake soup. On
Chuseok they fill and shape songpyeon, laugh at a funny one and taste them. They are
planned like kimjang and the pyeongsang: a run lives only while Home Assistant runs, is
given up when either has something more pressing, and is tried again in the next cycle.
Nothing is saved, so a restart may allow a second one that day.
"""

from datetime import date
from typing import NamedTuple

MAT = "holiday_table"

# The solar (month, day) of the 1st of the 1st and the 15th of the 8th lunar month in
# Korea. The Korean calendar goes by the new moon in Korean time, so 2028 differs from
# the Chinese one. Without a row a year has no holidays; add rows before it runs out.
DAYS = {
    2024: ((2, 10), (9, 17)),
    2025: ((1, 29), (10, 6)),
    2026: ((2, 17), (9, 25)),
    2027: ((2, 7), (9, 15)),
    2028: ((1, 27), (10, 3)),
    2029: ((2, 13), (9, 22)),
    2030: ((2, 3), (9, 12)),
    2031: ((1, 23), (10, 1)),
    2032: ((2, 11), (9, 19)),
    2033: ((1, 31), (9, 8)),
    2034: ((2, 19), (9, 27)),
    2035: ((2, 8), (9, 16)),
    2036: ((1, 28), (10, 4)),
    2037: ((2, 15), (9, 24)),
    2038: ((2, 4), (9, 13)),
    2039: ((1, 24), (10, 2)),
    2040: ((2, 12), (9, 21)),
    2041: ((2, 1), (9, 10)),
    2042: ((1, 22), (9, 28)),
    2043: ((2, 10), (9, 17)),
    2044: ((1, 30), (10, 5)),
    2045: ((2, 17), (9, 25)),
    2046: ((2, 6), (9, 15)),
    2047: ((1, 26), (10, 4)),
    2048: ((2, 14), (9, 22)),
    2049: ((2, 2), (9, 11)),
    2050: ((1, 23), (9, 30)),
}


class Holiday(NamedTuple):
    """One of the two, with the names a seasonal event has."""

    name: str
    STEPS: tuple
    MAT: str = MAT
    # First tick in the 53-tick cycle of shared leisure; no other shared window uses these.
    START: int = 42
    HOURS: range = range(9, 20)

    @property
    def LAST(self) -> int:  # noqa: N802
        return len(self.STEPS) - 1

    def phase_of(self, slot):
        """Which step this tick is, or None."""
        phase = slot % 53 - self.START
        return phase if 0 <= phase <= self.LAST else None


# What each of the two does tick by tick.
SEOLLAL = Holiday(
    "seollal",
    (
        ("seollal_bow", "seollal_receive"),
        ("seollal_thank", "seollal_give"),
        ("seollal_eat", "seollal_eat"),
        ("holiday_clear", "holiday_wipe"),
    ),
)
CHUSEOK = Holiday(
    "chuseok",
    (
        ("chuseok_fill", "chuseok_shape"),
        ("chuseok_laugh", "chuseok_show"),
        ("chuseok_feed", "chuseok_taste"),
        ("holiday_clear", "holiday_wipe"),
    ),
)
HOLIDAYS = (SEOLLAL, CHUSEOK)


def on(day: date) -> Holiday | None:
    """The holiday of this local date, or None."""
    days = DAYS.get(day.year, ())
    return next(
        (
            h
            for h, md in zip(HOLIDAYS, days, strict=False)
            if md == (day.month, day.day)
        ),
        None,
    )
