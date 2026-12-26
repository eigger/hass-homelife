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

# scene -> name -> resident (or None) -> the worst value allowed for now.
LIMITS = {
    "comfort": {
        "top_activity": {"ben": 45, "cat": 54},
        "sweep": {"anna": 13, "ben": 15, "mori": 14, "robot": 15},
        "filler": {"anna": 14, "ben": 16, "mori": 17, "cat": 13, "robot": 19},
        "sit_computer_minutes": {
            "anna": 1.7,
            "ben": 1.7,
            "mori": 0.85,
            "cat": 2.7,
            "robot": 0.85,
        },
        "switches_per_hour": {
            "anna": 39,
            "ben": 42,
            "mori": 49,
            "cat": 39,
            "robot": 49,
        },
        "back_and_forth": {"anna": 11, "cat": 18},
        "apart_between_days": {"anna": 4.0, "ben": 3.5, "mori": 4.0},
    },
    "dry": {
        "top_activity": {"anna": 76, "mori": 42, "cat": 55},
        "sweep": {"anna": 76, "ben": 13, "mori": 13, "robot": 14},
        "filler": {"anna": 81, "ben": 14, "mori": 15, "cat": 13, "robot": 18},
        "sit_computer_minutes": {
            "anna": 1.7,
            "ben": 1.7,
            "mori": 1.7,
            "cat": 2.7,
            "robot": 0.85,
        },
        "switches_per_hour": {
            "anna": 24,
            "ben": 39,
            "mori": 42,
            "cat": 39,
            "robot": 51,
        },
        "back_and_forth": {"anna": 58, "cat": 17},
        "apart_between_days": {"anna": 9.0, "ben": 4.0, "mori": 7.0},
    },
    "evening": {
        "top_activity": {"ben": 44, "cat": 57},
        "sweep": {"anna": 13, "ben": 15, "mori": 16, "robot": 12},
        "filler": {"anna": 16, "ben": 17, "mori": 18, "robot": 17},
        "sit_computer_minutes": {
            "anna": 1.7,
            "ben": 1.7,
            "mori": 0.85,
            "cat": 2.7,
            "robot": 0.85,
        },
        "switches_per_hour": {
            "anna": 39,
            "ben": 42,
            "mori": 50,
            "cat": 42,
            "robot": 52,
        },
        "back_and_forth": {"anna": 11, "cat": 17},
        "naps_while_rested": {"mori": 54, "robot": 63},
        "apart_between_days": {"anna": 4.0, "ben": 4.0, "mori": 5.0},
    },
    # The comfortable home without one of its furniture (choice_metrics.DROPS);
    # the keys are "furniture:resident".
    "dropped": {
        "taken_by_one": {
            "computer:anna": 75,
            "computer:ben": 80,
            "computer:mori": 66,
            "rug:anna": 74,
            "rug:ben": 92,
            "rug:mori": 92,
            "sofa:ben": 74,
            "sofa:mori": 100,
        },
    },
}


def check(scene, name, group, value):
    """What is wrong with one measured value, or ``None``.

    A limit left on a value that meets its target is wrong too: it would let the
    value slip back.
    """
    way, target = TARGETS[name]
    limits = LIMITS.get(scene, {}).get(name, {})
    bound = limits.get(group, target)
    who = f" ({group})" if group else ""
    found = f"{scene}: {name}{who} is {value:.2f}"

    def within(edge):
        return value <= edge if way == "max" else value >= edge

    if not within(bound):
        return f"{found}, {'over' if way == 'max' else 'under'} {bound}"
    if group in limits and within(target):
        return f"{found}, on target {target}: delete its limit"
    return None
