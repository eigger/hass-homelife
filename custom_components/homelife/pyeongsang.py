"""The pyeongsang (O-12): on a summer day two friends share a watermelon on a low bench.

They fan each other, one naps while the other keeps the breeze going, and they clear
up. It is planned like kimjang: a run lives only while Home Assistant runs, is given up
when either has something more pressing, and is tried again in the next cycle. It is held
once a day. Nothing is saved, so a restart may allow a second one that day.
"""

MAT = "pyeongsang"

# First tick in the 53-tick cycle of shared leisure; no other shared window uses these.
START = 34
# What each of the two does tick by tick. The one who fanned the friend is fanned to sleep.
STEPS = (
    ("pyeongsang_slice", "pyeongsang_wait"),
    ("pyeongsang_eat", "pyeongsang_eat"),
    ("pyeongsang_fan", "pyeongsang_cool"),
    ("pyeongsang_nap", "pyeongsang_lull"),
    ("pyeongsang_stretch", "pyeongsang_tidy"),
)
LAST = len(STEPS) - 1
HOURS = range(11, 20)
# Planned as rest. The nap is one only to look at: the sleeper still hears the doorbell.
RESTFUL = frozenset({"pyeongsang_nap", "pyeongsang_stretch"})


def phase_of(slot):
    """Which step this tick is, or None."""
    phase = slot % 53 - START
    return phase if 0 <= phase <= LAST else None
