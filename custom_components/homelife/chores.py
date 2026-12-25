"""When the pretend chores are due: the dishes after meals, the rest once or twice a day.

Kept in memory only: a restart forgets it, so a chore may be repeated once. Everything a
plan looks at is what happened before its slot (or who holds a turn under way), so a
later look at the same slot agrees with the plan that wrote it.
"""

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


def key_of(activity: str, item_id: str) -> str:
    """The dishes are one job for the whole home; the rest belongs to its object."""
    return "dishes" if activity in DISHES else item_id


class ChoreLog:
    """What has been eaten and done, and who is doing a chore right now."""

    def __init__(self) -> None:
        # Slots of the meals since the dishes were last done, up to what is needed.
        self.meals: list[int] = []
        # Resident ID -> (slot last seen at a meal, whether that meal is counted).
        self.eating: dict[str, tuple[int, bool]] = {}
        # Key -> (resident, item, first slot) of the turn begun last.
        self.claims: dict[str, tuple[str, str, int]] = {}
        # Item ID, or "dishes" -> (local day, slot) of the times it was done lately.
        self.done: dict[str, list[tuple[int, int]]] = {}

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
        if activity in DISHES and sum(at < slot for at in self.meals) < MEALS_PER_LOAD:
            return False
        limit, hours = DAILY[activity]
        times = self.done.get(key_of(activity, item_id), ())
        before = [(on, at) for on, at in times if at < slot]
        return sum(on == day for on, _ in before) < limit and all(
            slot - at >= hours * HOUR_SLOTS for _, at in before
        )

    def commit(self, plans, slot: int, day: int, residents, furniture) -> None:
        """Take note of one committed plan. Planning a slot again changes nothing."""
        self.meals = [min(at, slot) for at in self.meals]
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
                        self.meals.append(slot)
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
                    self.meals = [at for at in self.meals if at >= slot]
                times = self.done.setdefault(key, [])
                if (day, slot) not in times:
                    times.append((day, slot))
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
                    (on, at)
                    for on, at in times
                    # Yesterday's last one still keeps today's first one waiting.
                    if at <= slot and (on == day or slot - at < LONGEST_GAP)
                ]
            )
        }
