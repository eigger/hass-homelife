"""Read-only device inputs. Resolve live states only when a rule needs them."""

import zlib
from typing import Any

from .. import cycles, feelings
from .. import device_reactions as devices
from ..appliances import vacuum_phase
from ..signals import (
    alarm_ringing,
    calendar_phase,
    day_window,
    mail_waiting,
    mailbox_usable,
)
from .const import (
    ALARM_CLOCK,
    BATTERY_BOX,
    CHECK_BATTERIES,
    DOORBELL,
    LOOK_CALENDAR,
    MAILBOX,
    NO_REAL_STATE,
    NOTICE_KINDS,
    ROBOT_VACUUM,
    SMART_PANEL,
    TAKE_UMBRELLA,
    UMBRELLA_STAND,
    VIRTUAL_CALENDAR_WINDOW,
    VIRTUAL_MAIL_WINDOW,
    VIRTUAL_PANEL_WINDOWS,
    WALL_CALENDAR,
)

# Ambient devices (an air purifier that is always on, floor heating that runs for hours)
# would otherwise pin every resident of the room to one reaction all day. They react only
# in a short share of a shared AMBIENT_PERIOD-turn cycle (a turn is two plan slots),
# offset by the item's ID: floor heating for 2 turns in 8, a purifier for 1 in 8.
AMBIENT_PERIOD = 8
AMBIENT_TURNS = {
    "airflow": 2,
    "music": 2,
    "music_nod": 2,
    "tv": 2,
    "watch_game": 2,
    "await_finish": 1,
    "wait_cooking": 1,
    "smell_coffee": 1,
    "enjoy_mist": 1,
    "warm_floor": 2,
    "warm_hands": 2,
    "fresh_air": 1,
    "watch_machine": 1,
    "look_calendar": 1,
    "take_umbrella": 1,
    "check_batteries": 1,
    "flee_vacuum": 4,
    "chase_vacuum": 1,
}


def _ambient_due(item_id: str, now: float, activity: str) -> bool:
    """Whether an ambient device reaction shows at this time."""
    turns = AMBIENT_TURNS.get(activity)
    if turns is None:
        return True
    turn = int(now // 55) // 2 + zlib.crc32(item_id.encode())
    return turn % AMBIENT_PERIOD < turns


def notice_context(
    home, now: float, weather: str | None, local_day: int, minute: int
) -> dict[str, Any] | None:
    """What each notice object in the home says right now, from states and the clock alone.

    None when the home has no notice object. Otherwise the IDs of the objects that are due
    for a reaction (``ring``, ``mail``, ``calendar`` mapping to its step, ``umbrella``,
    ``batteries``, ``panel``) and, per room, the alarm clock that is ringing (``alarms``).
    Nothing is read from an entity but its state, a few attributes that are booleans or
    device classes, and ``last_changed``; no text of any entity is looked at.
    """
    items = sorted(
        (
            item
            for item in home.apartment.indoor_furniture()
            if item.kind in NOTICE_KINDS and item.room_id in home.apartment.spaces
        ),
        key=lambda item: item.id,
    )
    if not items:
        return None
    context: dict[str, Any] = {
        "ring": set(),
        "mail": set(),
        "calendar": {},
        "alarms": {},
        "umbrella": set(),
        "batteries": set(),
        "panel": set(),
    }
    low_batteries: int | None = None
    for item in items:
        entity_id = home.apartment.bindings.get(f"furniture:{item.id}")
        state = home.hass.states.get(entity_id) if entity_id else None
        if item.kind == DOORBELL:
            # Never faked: an unbound or silent doorbell does not ring.
            if home._ringing(f"furniture:{item.id}", state, now):
                context["ring"].add(item.id)
        elif item.kind == MAILBOX:
            if mailbox_usable(state):
                if mail_waiting(state, now):
                    context["mail"].add(item.id)
            elif day_window(
                item.id,
                local_day,
                minute,
                start=VIRTUAL_MAIL_WINDOW[0],
                spread=VIRTUAL_MAIL_WINDOW[1],
                length=VIRTUAL_MAIL_WINDOW[2],
            ):
                context["mail"].add(item.id)
        elif item.kind == WALL_CALENDAR:
            phase = calendar_phase(state)
            if phase:
                if _ambient_due(item.id, now, LOOK_CALENDAR):
                    context["calendar"][item.id] = (
                        "special" if phase == "all_day" else None
                    )
            elif (
                state is None
                or state.domain != "calendar"
                or state.state in NO_REAL_STATE
            ) and day_window(
                item.id,
                local_day,
                minute,
                start=VIRTUAL_CALENDAR_WINDOW[0],
                spread=VIRTUAL_CALENDAR_WINDOW[1],
                length=VIRTUAL_CALENDAR_WINDOW[2],
                salt="calendar",
            ):
                context["calendar"][item.id] = None
        elif item.kind == ALARM_CLOCK:
            # Never faked either: without a bound alarm time nobody is woken.
            if alarm_ringing(state, now):
                context["alarms"].setdefault(item.room_id, item)
        elif item.kind == UMBRELLA_STAND:
            condition = weather
            if (
                state is not None
                and state.domain == "weather"
                and state.state not in NO_REAL_STATE
            ):
                condition = state.state
            if condition in feelings.WET_WEATHER and _ambient_due(
                item.id, now, TAKE_UMBRELLA
            ):
                context["umbrella"].add(item.id)
        elif item.kind == BATTERY_BOX:
            if low_batteries is None:
                low_batteries = home._low_battery_count()
            if low_batteries and _ambient_due(item.id, now, CHECK_BATTERIES):
                context["batteries"].add(item.id)
        elif item.kind == SMART_PANEL and any(
            day_window(
                item.id,
                local_day,
                minute,
                start=start,
                spread=spread,
                length=length,
                salt=str(index),
            )
            for index, (start, spread, length) in enumerate(VIRTUAL_PANEL_WINDOWS)
        ):
            context["panel"].add(item.id)
    return context


class Readings:
    """Queries scoped to one synchronous plan."""

    def __init__(self, home):
        self._home = home

    def view(self, windows, now):
        return self._home._viewable_windows(windows, now)

    def contact(self, key):
        return self._home._contact(key)

    def cycle(self, key, now):
        return cycles.current(self._home, key, now), self._home._cycles.get(key)

    def signal(self, key, item, human, now):
        home = self._home
        bound, kind, entity, role, platform = devices.source(home, key, item.kind)
        if not bound:
            return None
        state = home.hass.states.get(entity)
        edge = home._device_edges.get(key)
        flash = edge.current(now) if edge and edge.source[0] == bound else None
        if not state or state.state in NO_REAL_STATE:
            return None
        activity = devices.running_activity(
            home, item, key, state, role, platform, human, now
        )

        return entity, edge, flash, activity

    def bright(self, now):
        return self._home._exposure_context(now, self._home._weather_condition())[
            "bright"
        ]

    def recent(self, entity):
        return self._home._device_recent.get(entity, (-1, -1))

    def robot_in_phase(self, room_items, phase: str):
        """The first robot vacuum (by ID) of this room whose bound vacuum is in ``phase``,
        as (item, state), or None."""
        for item in sorted(room_items, key=lambda item: item.id):
            if item.kind != ROBOT_VACUUM:
                continue
            entity_id = self._home.apartment.bindings.get(f"furniture:{item.id}")
            state = self._home.hass.states.get(entity_id) if entity_id else None
            if state and vacuum_phase(state.domain, state.state) == phase:
                return item, state
        return None
