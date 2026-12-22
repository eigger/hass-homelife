"""Jars of soy sauce and bean paste (O-12): one person takes off a lid by day to see to them.

The lid then stays off to let the sun in, until it rains or evening comes; whoever is free
first puts it back on. This is a chore of one person, not a shared event, and nothing is
saved: after a restart, and on the next day, the lids are on.
"""

from dataclasses import dataclass

JARS = "jangdokdae"
CHECK = "check_jars"
COVER = "cover_jars"
# The only tick of the 53-tick cycle that no other hobby, chore or event uses.
PHASE = 27
HOURS = range(9, 17)


@dataclass(frozen=True)
class Lid:
    """What a plan last did to a lid. ``before`` is how that tick found it."""

    slot: int
    who: str
    opened: int | None
    before: int | None


def airing(hour, wet):
    """Whether the lids may be off. Unknown weather counts as dry."""
    return hour in HOURS and not wet


def is_open(lid, day):
    """Whether the lid is off, as the last plan left it."""
    return lid is not None and lid.opened == day


def to_cover(lid, slot, day, who):
    """Whether ``who`` may put the lid on in the first plan of this tick."""
    return is_open(lid, day)


def covered_by(lid, slot, day, who):
    """Whether the first plan of this tick had ``who`` put the lid on."""
    return lid is not None and lid == Lid(slot, who, None, day)


def after(lid, slot, day, who, step):
    """The lid once ``who`` has done ``step`` in this tick."""
    before = None if lid is None else lid.before if lid.slot == slot else lid.opened
    return Lid(slot, who, day if step == CHECK else None, before)
