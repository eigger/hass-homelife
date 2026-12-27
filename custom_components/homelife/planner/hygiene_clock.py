"""Personal clocks for toilet, washbasin and mirror turns."""

# Getting ready at a full-length mirror: three plan ticks, always in this order.
MIRROR_STEPS = ("brush", "turn", "straighten")
# A resident's turn at the mirror comes round this often (in plan ticks of 55 s):
# about every two hours in the morning, every six hours through the rest of the day.
# Residents' turns are spread apart by this many ticks per unit of their seed, so
# housemates (whose seeds are close) do not all want the one mirror together.
# It is 1 mod 4, so a turn keeps the phase of the resident's own slot modulo 4
# and still never meets the room-visit tick.
MIRROR_SPREAD = 37
MIRROR_PERIODS = {"morning": 128, "day": 384}


def _mirror_step(slot: int, hour: int) -> str | None:
    """The grooming step of this plan tick, or None when it is not mirror time.

    Derived from the resident's own slot and the local hour alone, so the same
    time always gives the same answer and nothing needs to be remembered. The
    turn starts two ticks into the period, which keeps its three ticks clear of
    the room visit that falls on ``slot % 4 == 1``.
    """
    if 6 <= hour < 10:
        period = MIRROR_PERIODS["morning"]
    elif 10 <= hour < 22:
        period = MIRROR_PERIODS["day"]
    else:
        return None
    offset = slot % period - 2
    return MIRROR_STEPS[offset] if 0 <= offset < len(MIRROR_STEPS) else None


# Washing up at a washbasin: a short turn on plan ticks 10, 11 and 12 of every WASH_RETRY
# (in the resident's own spread slot), only inside one of the windows of the day, and
# only for persons. What is washed depends on the window: the morning is face, teeth and
# a towel; after lunch hands and a towel; before bed teeth and a towel. A resident washes
# once per window: a turn that ran to its towel is done, but one that was interrupted, or
# that found no free basin, is simply tried again WASH_RETRY ticks later (about a quarter
# of an hour), until the window ends. Nobody waits at a basin. The turn clock is 10 mod 16
# while the mirror's turn is 2 mod 128, so one resident's wash and mirror never share a
# tick (a morning has both); 10, 11 and 12 are 2, 3 and 0 mod 4, so a turn also keeps clear
# of the room-visit tick (``slot % 4 == 1``), as the mirror does.
TOILET_RETRY = 16
TOILET_START = 6
TOILET_STEPS = ("use", "flush", "hands")

WASH_ACTIVITY = "wash"
WASH_WINDOWS = ((6, 10, "morning"), (12, 14, "midday"), (21, 24, "night"))
WASH_STEPS = {
    "morning": ("face", "teeth", "dry"),
    "midday": ("hands", "dry"),
    "night": ("teeth", "dry"),
}
WASH_RETRY = 16
WASH_START = 10


def _wash_window(hour: int) -> str | None:
    """The window of the day a wash turn may start in at this local hour, if any."""
    return next(
        (name for start, end, name in WASH_WINDOWS if start <= hour < end), None
    )


def _wash_tick(slot: int) -> int | None:
    """Which tick of a wash turn this slot of the resident's own clock is, if any."""
    offset = slot % WASH_RETRY - WASH_START
    return offset if 0 <= offset < 3 else None
