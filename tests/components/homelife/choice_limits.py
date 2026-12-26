"""The yardsticks of docs/RESIDENT-CHOICE-DESIGN.md §5 and how far off the homes are.

``TARGETS`` is where the CHOICE work is heading. A home that already meets a target is
held to it. Where it does not yet, ``LIMITS`` records today's value (with a little room
for the other seeds and dates) so that it cannot get worse.

A change that improves a number lowers its entry here; an entry that reaches its target
is deleted.
"""

# name -> (which way is better, target). "max": the value may not exceed it.
TARGETS = {
    "top_activity": ("max", 40),
    "sweep": ("max", 10),
    "filler": ("max", 10),
    "sit_computer_minutes": ("min", 5),
    "switches_per_hour": ("max", 15),
    "back_and_forth": ("max", 8),
    "night_asleep": ("min", 85),
    "naps_while_rested": ("max", 0),
    "apart_between_people": ("min", 10),
    "apart_between_days": ("min", 10),
    "taken_by_one": ("max", 50),
}

# scene -> name -> group (or None) -> the worst value allowed for now.
LIMITS = {
    "comfort": {
        "top_activity": {"cat": 54},
        "sweep": {"people": 14, "mori": 15, "robot": 15},
        "filler": {"people": 16, "mori": 17, "robot": 19, "cat": 13},
        "sit_computer_minutes": {
            "people": 1.7,
            "mori": 0.85,
            "robot": 0.85,
            "cat": 2.7,
        },
        "switches_per_hour": {"people": 40, "mori": 49, "robot": 50, "cat": 40},
        "back_and_forth": {"people": 10, "cat": 14},
        "apart_between_people": {None: 9},
        "apart_between_days": {None: 4.5},
    },
    "dry": {
        "top_activity": {"people": 43, "mori": 42, "cat": 56},
        "sweep": {"people": 43, "mori": 13, "robot": 14},
        "filler": {"people": 46, "mori": 15, "robot": 19, "cat": 13},
        "sit_computer_minutes": {
            "people": 1.7,
            "mori": 1.7,
            "robot": 0.85,
            "cat": 2.7,
        },
        "switches_per_hour": {"people": 32, "mori": 42, "robot": 51, "cat": 40},
        "back_and_forth": {"people": 27, "cat": 14},
        "apart_between_days": {None: 6.5},
    },
    "evening": {
        "top_activity": {"cat": 57},
        "sweep": {"people": 14, "mori": 17, "robot": 13},
        "filler": {"people": 17, "mori": 19, "robot": 17},
        "sit_computer_minutes": {
            "people": 1.7,
            "mori": 0.85,
            "robot": 0.85,
            "cat": 2.7,
        },
        "switches_per_hour": {"people": 41, "mori": 51, "robot": 52, "cat": 42},
        "back_and_forth": {"people": 10, "cat": 15},
        "naps_while_rested": {None: 24},
        "apart_between_people": {None: 9},
        "apart_between_days": {None: 4.5},
    },
    # The comfortable home without one of its furniture (choice_metrics.DROPS).
    "dropped": {
        "taken_by_one": {"computer": 63, "rug": 83, "sofa": 90},
    },
}


def check(scene, name, group, value):
    """What is wrong with one measured value, or ``None``."""
    way, target = TARGETS[name]
    bound = LIMITS.get(scene, {}).get(name, {}).get(group, target)
    if value <= bound if way == "max" else value >= bound:
        return None
    who = f" ({group})" if group else ""
    side = "over" if way == "max" else "under"
    return f"{scene}: {name}{who} is {value:.2f}, {side} {bound}"
