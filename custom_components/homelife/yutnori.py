"""Yutnori (O-12): on Seollal and Chuseok two friends in hanbok play a game of yut.

They throw the four sticks in turn, move a piece, laugh or groan at the result and put
the game away. It is planned like the holiday table and on the same days: a run lives
only while Home Assistant runs, is given up when either has something more pressing, and
is tried again in the next cycle. Nothing is saved, so a restart may allow a second game
that day.
"""

MAT = "yut_mat"

# First tick in the 53-tick cycle of shared leisure. No five ticks are left that nothing
# else uses, so these are those of kimjang: its months never have a holiday in them.
START = 21
# What each of the two does tick by tick.
STEPS = (
    ("yut_throw", "yut_watch"),
    ("yut_watch", "yut_throw"),
    ("yut_move", "yut_point"),
    ("yut_cheer", "yut_groan"),
    ("yut_gather", "yut_tidy"),
)
LAST = len(STEPS) - 1
RESULT = 3
HOURS = range(9, 20)


def phase_of(slot):
    """Which step this tick is, or None."""
    phase = slot % 53 - START
    return phase if 0 <= phase <= LAST else None


def second_wins(slot):
    """Whether the second of the two wins the game of this cycle: they take turns."""
    return slot // 53 % 2 == 1


def steps_at(slot):
    """What each of the two does in this tick of the window."""
    phase = phase_of(slot)
    steps = STEPS[phase]
    return steps[::-1] if phase == RESULT and second_wins(slot) else steps
