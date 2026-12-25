"""One meal: a slot or two of getting it ready, then the same food at the same seat.

A meal is kept in memory only, so a restart loses the one under way. Everything here is
pure: a plan tick stores what it decided for its slot, and a later look at that slot, or
at the next one before its plan tick, finds the same step without changing anything.
"""

from dataclasses import dataclass

from .routine import HABIT_MEAL_BELOW, MEAL_SECONDS, NIGHT_MEAL_UNTIL

# The shortest meal in plan slots, getting it ready included, and what is left of it at
# the table after that.
MEAL_SLOTS = round(MEAL_SECONDS / 55)
EATING_SLOTS = 6
# A meal that began very hungry goes on until this much is in, but never past MAX_SLOTS.
# With some room above the habit's threshold, so no habit meal soon follows it.
FILLED = HABIT_MEAL_BELOW + 8
MAX_SLOTS = 10
# Interrupted for no longer than this, a meal is taken up again where it was.
PAUSE_SLOTS = 6


@dataclass(frozen=True)
class Meal:
    last: int  # The last slot of it that a plan committed.
    done: int  # How many slots of it have been committed.
    turn: int  # Which meal of this resident, so the source rotates between meals.
    room: str
    prep: tuple[str, ...] = ()  # Where it is got ready, one slot at each.
    source: str | None = None  # The appliance the food comes from, if any.
    kind: str | None = None
    table: str | None = None  # None until it is chosen; "" for eating standing up.
    taken: bool = False  # Whether the pantry and the kimchi have been asked.
    dish: dict | None = None
    kimchi: dict | None = None

    def step(self, slot: int) -> int:
        """Which slot of the meal ``slot`` is, counted from 1."""
        return self.done if self.last == slot else self.done + 1


def current(meal: Meal | None, slot: int) -> Meal | None:
    """The meal, unless it was left too long or the clock has been set back."""
    return meal if meal and 0 <= slot - meal.last <= PAUSE_SLOTS else None


def under_way(meal: Meal | None, slot: int, hunger: float, night: bool) -> bool:
    """Whether the resident goes on eating on this slot.

    ``night`` is somebody hunger woke: they stop as soon as they are filled enough.
    """
    if current(meal, slot) is None:
        return False
    if meal.last == slot:
        return True
    if night and hunger >= NIGHT_MEAL_UNTIL:
        return False
    step = meal.step(slot)
    total = max(MEAL_SLOTS, len(meal.prep) + EATING_SLOTS)
    return step <= total or (hunger < FILLED and step <= MAX_SLOTS)
