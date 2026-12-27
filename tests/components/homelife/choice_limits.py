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
    # Two days say little: over twelve runs of two days anna's differ by 11.9 (12.3
    # before CHOICE-05), ben's by 15.2 (13.0) and mori's by 12.9 (13.5).
    "comfort": {"top_activity": {"cat": 49}, "apart_between_days": {"anna": 8}},
    "dry": {"top_activity": {"cat": 50}},
    "evening": {"top_activity": {"cat": 49}},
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
