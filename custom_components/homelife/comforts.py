"""Comforts of the seasons (O-12): a warm floor, a fireplace, azaleas and a hammock.

In winter two friends share a blanket and tangerines on the warm part of the floor, and
on a cold evening somebody watches the fire. In spring the azaleas are looked at, and a
hammock is there for a nap while it is mild or hot. All are planned like the other
seasonal events: a run lives only while Home Assistant runs, is given up when somebody
has something more pressing, and is tried again in the next cycle. Each is held once a
day by those already in its room. Nothing is saved, so a restart may allow a second one.
"""

from typing import NamedTuple


class Comfort(NamedTuple):
    """One of the four, with the names a seasonal event has."""

    name: str
    MAT: str
    SEASONS: frozenset
    HOURS: range
    # First tick in the 53-tick cycle of shared leisure.
    START: int
    # What each of the two does tick by tick.
    STEPS: tuple
    # The same without a friend, or nothing if it takes two.
    ALONE: tuple = ()

    @property
    def LAST(self) -> int:  # noqa: N802
        return len(self.STEPS) - 1

    def phase_of(self, slot):
        """Which step this tick is, or None."""
        phase = slot % 53 - self.START
        return phase if 0 <= phase <= self.LAST else None


# The ticks of the pyeongsang, which is there in summer only. The floor is for the day
# and the fire for the evening, so that the two do not meet either.
ONDOL = Comfort(
    "ondol",
    "ondol_nook",
    frozenset({"winter"}),
    range(11, 18),
    34,
    (
        ("ondol_tuck", "ondol_tuck"),
        ("ondol_peel", "ondol_peel"),
        ("ondol_feed", "ondol_taste"),
        ("ondol_doze", "ondol_warm"),
        ("ondol_fold", "ondol_gather"),
    ),
)
FIRE = Comfort(
    "fireplace",
    "fireplace",
    frozenset({"autumn", "winter"}),
    range(19, 22),
    34,
    (
        ("fire_light", "fire_wait"),
        ("fire_gaze", "fire_gaze"),
        ("fire_gaze", "fire_warm"),
        ("fire_bank", "fire_drowse"),
    ),
    ("fire_light", "fire_gaze", "fire_warm", "fire_bank"),
)
AZALEA = Comfort(
    "azalea",
    "azalea_pot",
    frozenset({"spring"}),
    range(9, 18),
    34,
    (
        ("azalea_look", "azalea_look"),
        ("azalea_smell", "azalea_point"),
        ("azalea_water", "azalea_admire"),
    ),
    ("azalea_look", "azalea_smell", "azalea_water"),
)
# The ticks of yutnori: on a holiday, which may be in spring or summer in the south, the
# hammock is left alone (``holds``).
HAMMOCK = Comfort(
    "hammock",
    "hammock",
    frozenset({"spring", "summer"}),
    range(12, 18),
    21,
    (
        ("hammock_sway", "hammock_push"),
        ("hammock_nap", "hammock_push"),
        ("hammock_nap", "hammock_hum"),
        ("hammock_stretch", "hammock_greet"),
    ),
    ("hammock_sway", "hammock_nap", "hammock_nap", "hammock_stretch"),
)
COMFORTS = (ONDOL, FIRE, AZALEA, HAMMOCK)

# Planned as rest. The nap is one only to look at: the sleeper still hears the doorbell.
RESTFUL = frozenset(
    {
        "ondol_doze",
        "ondol_warm",
        "fire_gaze",
        "fire_warm",
        "fire_drowse",
        "hammock_sway",
        "hammock_nap",
        "hammock_stretch",
    }
)


def holds(comfort, season, holiday) -> bool:
    """Whether it is held on a day of this season; ``holiday`` is that of the day."""
    return season in comfort.SEASONS and not (comfort is HAMMOCK and holiday)
