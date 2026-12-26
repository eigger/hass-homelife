"""How lopsided a simulated home's days are (CHOICE-00).

Three homes are replayed with ``day_sim.run_day`` and measured with the yardsticks of
docs/RESIDENT-CHOICE-DESIGN.md §5. Awake time is what is left without sleep and charging.
"""

from collections import Counter
from itertools import pairwise
from statistics import mean, median

from .day_sim import RESIDENTS, run_day

GROUPS = {
    "people": ("anna", "ben"),
    "mori": ("mori",),
    "robot": ("robot",),
    "cat": ("cat",),
}
# Who sleeps through the night (a cat does not).
NIGHT_SLEEPERS = ("people", "mori", "robot")


def _evening_lamps(hour):
    return (
        {"home", "bed_desk", "bed_plain", "bed_charger", "bathroom"}
        if (18 <= hour < 23)
        else set()
    )


SCENES = {
    "comfort": {},
    "dry": {"humidity": {"home": 28}},
    "evening": {"lit": _evening_lamps},
}
# Each run is (seed, first day). The seed alone moves little, so the date moves too:
# the turn a resident is on follows the clock.
RUNS = ((1, "2027-01-11"), (2, "2027-02-08"), (3, "2027-03-01"))
DAYS = 2
# A home loses one of these to see where its time goes.
DROPS = (("computer",), ("rug",), ("sofa", "dining_table"))
# Below this many points of moved time there is nothing to share out.
MOVED_AT_LEAST = 3.0


async def simulate(monkeypatch, scene, without=()):
    """The timelines of every run of one home."""
    runs = []
    for seed, start in RUNS:
        with monkeypatch.context() as patch:
            runs.append(
                await run_day(
                    patch,
                    seed=seed,
                    start=start,
                    days=DAYS,
                    friends=tuple(RESIDENTS),
                    without=without,
                    **SCENES[scene],
                )
            )
    return runs


def label(step):
    """The activity; a rest or a game on the bare floor is told apart."""
    if step.activity in ("rest", "play") and step.furniture_id is None:
        return f"{step.activity}(-)"
    return step.activity


def shares(lines):
    """Percent of awake time per activity, over all the given timelines."""
    counts = Counter(label(s) for line in lines for s in line if not s.asleep)
    total = sum(counts.values())
    return {k: 100 * v / total for k, v in counts.items()} if total else {}


def apart(a, b):
    """The percent of two days' activity shares that does not overlap."""
    return sum(abs(a.get(k, 0) - b.get(k, 0)) for k in a.keys() | b.keys()) / 2


def spells(line):
    """(activity, first tick, minutes) of every unbroken run of one activity."""
    starts = [
        (label(s), s.at)
        for i, s in enumerate(line)
        if i == 0 or label(s) != label(line[i - 1])
    ]
    ends = [at for _, at in starts[1:]] + [line[-1].at + 55]
    return [
        (what, at, (end - at) / 60)
        for (what, at), end in zip(starts, ends, strict=True)
    ]


def _lines(runs, group):
    return [run[who] for run in runs for who in GROUPS[group]]


def measure(runs):
    """Yardstick name -> group -> value, over every run of one home."""
    found = {
        name: {}
        for name in (
            "top_activity",
            "sweep",
            "filler",
            "sit_computer_minutes",
            "switches_per_hour",
            "back_and_forth",
            "night_asleep",
        )
    }
    for group in GROUPS:
        lines = _lines(runs, group)
        part = shares(lines)
        found["top_activity"][group] = max(part.values())
        found["sweep"][group] = part.get("sweep", 0)
        found["filler"][group] = sum(
            part.get(k, 0) for k in ("sweep", "rest(-)", "play(-)")
        )
        each = [spells(line) for line in lines]
        lengths = [
            minutes
            for line in each
            for what, _, minutes in line
            if what in ("sit", "computer")
        ]
        found["sit_computer_minutes"][group] = median(lengths) if lengths else 0.0
        awake = sum(not s.asleep for line in lines for s in line) * 55 / 3600
        found["switches_per_hour"][group] = sum(map(len, each)) / awake
        # A, B, A, B: two activities taking turns.
        abab = sum(
            line[i - 2][0] == line[i][0] and line[i - 1][0] == line[i - 3][0]
            for line in each
            for i in range(3, len(line))
        )
        found["back_and_forth"][group] = 100 * abab / sum(map(len, each))
        if group in NIGHT_SLEEPERS:
            night = [s for line in lines for s in line if s.hour >= 23 or s.hour < 6]
            if night:
                found["night_asleep"][group] = 100 * mean(s.asleep for s in night)
    return found


def naps_while_rested(runs):
    """Daytime sleeps begun with energy of 85 or more, per resident and day."""
    begun = sum(
        now.asleep and not before.asleep and 9 <= now.hour < 18 and before.energy >= 85
        for run in runs
        for line in run.values()
        for before, now in pairwise(line)
    )
    return begun / (len(runs) * len(RESIDENTS) * DAYS)


def differences(runs):
    """How unlike two people of one home are, and one resident's two days."""
    between = mean(apart(shares([run["anna"]]), shares([run["ben"]])) for run in runs)
    days = []
    for run in runs:
        for who in ("anna", "ben", "mori"):
            line = run[who]
            first = line[0].at
            split = [
                shares([[s for s in line if i <= (s.at - first) / 86400 < i + 1]])
                for i in range(DAYS)
            ]
            days += [apart(a, b) for a, b in pairwise(split)]
    return between, mean(days)


def taken_by_one(before, after):
    """Of the time a missing furniture frees, the percent one activity takes.

    ``None`` when too little moved to say.
    """
    a, b = (
        shares([run[who] for run in runs for who in ("anna", "ben", "mori")])
        for runs in (before, after)
    )
    gains = [b.get(k, 0) - a.get(k, 0) for k in a.keys() | b.keys()]
    moved = sum(g for g in gains if g > 0)
    return 100 * max(gains) / moved if moved >= MOVED_AT_LEAST else None
