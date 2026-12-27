"""When the pretend chores are due: the dishes after meals, the rest once or twice a day.

Saved with the world, so that a restart neither repeats a chore nor forgets a meal.
Everything a plan looks at is what happened before its slot (or who holds a turn under
way), so a later look at the same slot agrees with the plan that wrote it.

Every time kept here has an owner, the resident it was noted of. When somebody linked to
a real person is out, whatever is due waits for them, so any time of theirs would tell
when that person came home (see family.py): it is never saved (``dump``) and does not
outlast the link (``forget``). What was done still counts for its day.
"""

from collections.abc import Callable, Collection

from .const import MOVEMENT_SECONDS

# Chores that are only done when due. Baths have their own daily limit, and reactions to
# real appliances, plants with a sensor, pet bowls and humidifiers are not touched.
DISHES = frozenset(("load_dishwasher", "wash_dishes"))
# Activity -> (times a day for the whole home, hours until the next time). The dishes
# count as one job, everything else by its object.
DAILY = {
    "load_dishwasher": (4, 2),
    "wash_dishes": (4, 2),
    "water_plant": (1, 6),
    "laundry": (2, 6),
    "fold_laundry": (2, 6),
}
PACED = frozenset(DAILY)
HOUR_SLOTS = 3600 // 55
# The longest of those waits.
LONGEST_GAP = 6 * HOUR_SLOTS
MEALS_PER_LOAD = 2
# What somebody eating is shown doing: cooking goes with it, but is not a meal alone.
EATING = "snack"
MEAL_ACTIVITIES = frozenset(("cook", EATING))
# Eating again within this many slots is still the same meal (about half an hour): a
# meal interrupted and taken up again, or followed at once by a shared one, counts once.
MEAL_GAP = 30 * 60 // 55
# More than are ever done of one thing in a day, with the evening before.
MAX_TIMES = 8


def past_time(value, now: float) -> float | None:
    """A saved time, or ``None`` for anything else and for what lies ahead."""
    if type(value) not in (int, float) or not 0 <= value <= now:
        return None
    return float(value)


def _past_slot(value, now: float) -> int | None:
    at = past_time(value, now)
    return None if at is None else int(at // MOVEMENT_SECONDS)


def _undated(day: int, slot: int, today: int, midnight: float) -> int:
    """A slot for something done on ``day`` at a time that is not known (any more).

    The latest it can have been, so that nothing is done again too soon.
    """
    if day < today:
        slot = min(slot, int(midnight // MOVEMENT_SECONDS))
    return slot - 1


def key_of(activity: str, item_id: str) -> str:
    """The dishes are one job for the whole home; the rest belongs to its object."""
    return "dishes" if activity in DISHES else item_id


class ChoreLog:
    """What has been eaten and done, and who is doing a chore right now."""

    def __init__(self) -> None:
        # (slot, resident ID) of the meals since the dishes were last done, up to what
        # is needed.
        self.meals: list[tuple[int, str]] = []
        # Resident ID -> (slot last seen at a meal, whether that meal is counted).
        self.eating: dict[str, tuple[int, bool]] = {}
        # Key -> (resident, item, first slot) of the turn begun last.
        self.claims: dict[str, tuple[str, str, int]] = {}
        # Item ID, or "dishes" -> (local day, slot, resident ID) of the times it was
        # done lately; the resident is None once that is no longer known.
        self.done: dict[str, list[tuple[int, int, str | None]]] = {}

    def holds(self, activity: str, item_id: str, who: str, slot: int) -> bool:
        """Whether this is the second slot, or a later look at the first, of a turn."""
        claim = self.claims.get(key_of(activity, item_id))
        return bool(claim and claim[:2] == (who, item_id) and 0 <= slot - claim[2] <= 1)

    def under_way(self, who: str, slot: int) -> str | None:
        """The item of a chore this resident began on the slot before, if any."""
        return next(
            (
                item_id
                for claimant, item_id, first in self.claims.values()
                if claimant == who and slot - first == 1
            ),
            None,
        )

    def open(self, activity: str, item_id: str, slot: int, day: int) -> bool:
        """Whether anybody may begin this chore on this slot."""
        claim = self.claims.get(key_of(activity, item_id))
        if claim and 0 <= slot - claim[2] <= 1:
            return False
        if activity in DISHES and (
            sum(at < slot for at, _ in self.meals) < MEALS_PER_LOAD
        ):
            return False
        limit, hours = DAILY[activity]
        times = self.done.get(key_of(activity, item_id), ())
        before = [(on, at) for on, at, _ in times if at < slot]
        return sum(on == day for on, _ in before) < limit and all(
            slot - at >= hours * HOUR_SLOTS for _, at in before
        )

    def commit(self, plans, slot: int, day: int, residents, furniture) -> set[str]:
        """Take note of one committed plan. Planning a slot again changes nothing.

        Returns who finished a chore, which is worth saving.
        """
        finished = set()
        self.meals = [(min(at, slot), who) for at, who in self.meals]
        shown = set()
        for view in plans:
            who, activity = view["id"], view["activity"]
            kind = view["kind"]
            if (
                kind.startswith("person_") or kind == "mori"
            ) and activity in MEAL_ACTIVITIES:
                last, counted = self.eating.get(who, (None, False))
                if last is None or not 0 <= slot - last <= MEAL_GAP:
                    counted = False
                if activity == EATING and not counted:
                    counted = True
                    if len(self.meals) < MEALS_PER_LOAD:
                        self.meals.append((slot, who))
                self.eating[who] = (slot, counted)
            item_id = view["furniture_id"]
            if activity not in PACED or item_id not in furniture:
                continue
            key = key_of(activity, item_id)
            shown.add(key)
            claim = self.claims.get(key)
            if claim and claim[:2] == (who, item_id) and slot - claim[2] == 1:
                # The last slot of the turn is reached: the chore is done.
                if activity in DISHES:
                    self.meals = [meal for meal in self.meals if meal[0] >= slot]
                times = self.done.setdefault(key, [])
                if (day, slot) not in [(on, at) for on, at, _ in times]:
                    times.append((day, slot, who))
                    finished.add(who)
            elif not claim or not 0 <= slot - claim[2] <= 1:
                self.claims[key] = (who, item_id, slot)
        for key, (who, item_id, first) in list(self.claims.items()):
            if (
                not 0 <= slot - first <= 1
                or who not in residents
                or item_id not in furniture
                # Planned again, the turn was not begun after all.
                or (first == slot and key not in shown)
            ):
                del self.claims[key]
        self.eating = {
            who: seen for who, seen in self.eating.items() if who in residents
        }
        self.done = {
            key: kept
            for key, times in self.done.items()
            if (key == "dishes" or key in furniture)
            and (
                kept := [
                    (on, at, who)
                    for on, at, who in times
                    # Yesterday's last one still keeps today's first one waiting.
                    if at <= slot and (on == day or slot - at < LONGEST_GAP)
                ]
            )
        }
        return finished

    def forget(self, who: str, now: float, today: int, midnight: float) -> None:
        """Drop every time that says when ``who`` did something."""
        slot = int(now // MOVEMENT_SECONDS)
        self.done = {
            key: [
                (day, _undated(day, slot, today, midnight), None)
                if owner == who
                else (day, at, owner)
                for day, at, owner in times
            ]
            for key, times in self.done.items()
        }
        self.meals = [meal for meal in self.meals if meal[1] != who]
        self.eating.pop(who, None)
        for key in [key for key, claim in self.claims.items() if claim[0] == who]:
            del self.claims[key]

    def dump(self, undated: Collection[str] = ()) -> dict:
        """What to save, in seconds. Nothing is dated by who is in ``undated``.

        A meal and the note that it is counted are saved or left out together, so that
        none is counted twice. What is not dated comes first, and the rest by its time
        and not as it was done: whatever ``forget`` dated anew would otherwise still
        say between which two others it was done. The chores themselves go by name, not
        by which was finished first.
        """
        return {
            "meals": [
                [at * MOVEMENT_SECONDS, who]
                for at, who in self.meals
                if who not in undated
            ],
            "done": {
                key: sorted(
                    (
                        [day, None if who in undated else at * MOVEMENT_SECONDS]
                        for day, at, who in times
                    ),
                    key=lambda row: (row[1] is not None, row[1] or 0, row[0]),
                )
                for key, times in sorted(self.done.items())
            },
            "eating": {
                who: [at * MOVEMENT_SECONDS, counted]
                for who, (at, counted) in self.eating.items()
                if who not in undated
            },
            "claims": {
                key: [who, item_id, first * MOVEMENT_SECONDS]
                for key, (who, item_id, first) in self.claims.items()
                if who not in undated
            },
        }

    @classmethod
    def restore(
        cls,
        raw,
        now: float,
        local_day: Callable[[float], int],
        midnight: float,
        residents: Collection[str],
        furniture: Collection[str],
    ) -> ChoreLog:
        """What was saved, without whatever of it cannot be read.

        ``midnight`` is when the local day of ``now`` began.
        """
        log = cls()
        if not isinstance(raw, dict):
            return log

        def part(name, kind):
            value = raw.get(name)
            return value if isinstance(value, kind) else kind()

        slot, today = int(now // MOVEMENT_SECONDS), local_day(now)
        log.meals = [
            (at, row[1])
            for row in part("meals", list)
            if isinstance(row, list)
            and len(row) == 2
            and isinstance(row[1], str)
            and (at := _past_slot(row[0], now)) is not None
        ][-MEALS_PER_LOAD:]
        for who, row in part("eating", dict).items():
            if (
                who in residents
                and isinstance(row, list)
                and len(row) == 2
                and isinstance(row[1], bool)
                and (at := _past_slot(row[0], now)) is not None
            ):
                log.eating[who] = at, row[1]
        for key, row in part("claims", dict).items():
            if (
                isinstance(row, list)
                and len(row) == 3
                and isinstance(row[0], str)
                and isinstance(row[1], str)
                and row[0] in residents
                and row[1] in furniture
                and key in ("dishes", row[1])
                and (at := _past_slot(row[2], now)) is not None
                # One begun on this very slot is not begun yet: it is planned again.
                and slot - at == 1
            ):
                log.claims[key] = row[0], row[1], at
        for key, rows in part("done", dict).items():
            if key != "dishes" and key not in furniture or not isinstance(rows, list):
                continue
            times = []
            for row in rows:
                if not isinstance(row, list) or len(row) != 2:
                    continue
                if row[1] is None and type(row[0]) is int and 0 < row[0] <= today:
                    times.append(
                        (row[0], _undated(row[0], slot, today, midnight), None)
                    )
                    continue
                if (at := _past_slot(row[1], now)) is None:
                    continue
                day = local_day(at * MOVEMENT_SECONDS)
                # The day it was done on, which can begin within the slot.
                if type(row[0]) is int and row[0] == day + 1:
                    day = min(row[0], today)
                # Done on this very slot, with nobody known to be at it: it is over.
                if at == slot and key not in log.claims:
                    at -= 1
                times.append((day, at, None))
            if times:
                log.done[key] = sorted(times, key=lambda one: one[1])[-MAX_TIMES:]
        return log
