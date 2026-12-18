"""Short, room-local chores. Only plan ticks commit progress."""

from dataclasses import dataclass

SHADES = ("curtain", "blinds")
CLEAN = (
    ("vacuum_stand", "take_tool"),
    ("vacuum_stand", "clean_floor"),
    ("vacuum_stand", "return_tool"),
)
LAUNDRY = (
    ("laundry_basket", "collect"),
    ("washer", "load"),
    ("drying_rack", "hang"),
    ("drying_rack", "fold"),
    ("wardrobe", "store"),
)
OBJECTS = ("vacuum_stand", "laundry_basket", "drying_rack", "wardrobe", *SHADES)


@dataclass(frozen=True)
class Run:
    """The original stations must still be in place for each consecutive step."""

    start: int
    last: int
    steps: tuple
    stations: dict


def _position(home, item):
    return item.id, item.room_id, item.x, item.y, home.rotations.get(item.id, 0)


def choose(home, items, seats, who, slot, previous):
    """Continue a run or try one scheduled start. Never queue behind a busy station."""
    index = slot - previous.start if previous else -1
    continuing = (
        previous
        and slot in (previous.last, previous.last + 1)
        and 0 <= index < len(previous.steps)
    )
    if continuing:
        steps = previous.steps
    else:
        index = 0
        phase = (slot + sum(map(ord, who))) % 53
        if phase == 5:
            steps = CLEAN
        elif phase == 14:
            steps = LAUNDRY
        elif phase == 32:
            steps = (("wardrobe", "choose_outfit"),)
        else:
            return None
    stations = {}
    for kind, _ in steps:
        if kind in stations:
            continue
        station = next(
            (
                item
                for item in items
                if item.kind == kind
                and (not continuing or previous.stations[kind] == _position(home, item))
                and (
                    (continuing and kind != steps[index][0])
                    or not seats.full(item, who)
                )
                and not (kind == "washer" and home.bindings.get(f"furniture:{item.id}"))
            ),
            None,
        )
        if not station:
            return None
        stations[kind] = _position(home, station)
    kind, step = steps[index]
    return (
        home.furniture[stations[kind][0]],
        step,
        Run(slot - index, slot, steps, stations),
    )
