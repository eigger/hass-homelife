"""Short, read-only reactions to witnessed device transitions."""

from dataclasses import dataclass

from . import media, shade
from .appliances import DONE, RUNNING, appliance_phase
from .const import PET_KINDS
from .cycles import current, watts
from .device_roles import BREWERS, COOKERS, MACHINES
from .routine import POTTER
from .signals import NO_REAL_STATE, parse_timestamp

COOKING_ACTION = {
    **dict.fromkeys(COOKERS, "wait_cooking"),
    "coffee_machine": "smell_coffee",
}
PET_ACTION = {
    "airflow": "pet_breeze",
    "warm_floor": "pet_bask",
    "warm_hands": "pet_bask",
    "tv": "pet_watch_tv",
    "music": "pet_groove",
}
HUMAN_ONLY = {
    "music_nod",
    "watch_game",
    "wait_cooking",
    "smell_coffee",
    "enjoy_mist",
    "cooking_done",
    "await_finish",
}
COVERS = {"curtain", "blinds", "window"}


@dataclass
class Edge:
    source: tuple
    observer: str | None = None
    action: str | None = None
    since: float = 0
    until: float = 0

    def current(self, now):
        return self.action if self.since <= now < self.until else None


def placed(home, key):
    """The furniture or opening a binding key stands on, if it is one."""
    target, _, ident = key.partition(":")
    if target == "furniture":
        return home.furniture.get(ident)
    if target == "shade":
        ident = shade.split_target(ident)[0]
    return home.openings.get(ident) if target in ("opening", "shade") else None


def source(runtime, key, kind):
    bound = runtime.apartment.bindings.get(key)
    roles = runtime._roles.get(key, {})
    if kind in BREWERS | MACHINES:
        for role in ("phase", "switch", "power"):
            if signal := roles.get(role):
                return bound, kind, signal.entity_id, role, signal.platform
    return bound, kind, bound, "", ""


def refresh(runtime):
    edges = {}
    for key in runtime.apartment.bindings:
        if not (item := placed(runtime.apartment, key)):
            continue
        signature = source(runtime, key, item.kind)
        edge = runtime._device_edges.get(key)
        edges[key] = edge if edge and edge.source == signature else Edge(signature)
    runtime._device_edges = edges
    live = {edge.source[2] for edge in edges.values()}
    for history in (runtime._device_recent, runtime._device_starts):
        for entity in history.keys() - live:
            del history[entity]


def phase(runtime, item, state, role, platform):
    if not state or state.state in NO_REAL_STATE:
        return None
    if item.kind in BREWERS | MACHINES:
        if role == "power":
            value = watts(state)
            if value is None:
                return None
            return RUNNING if value >= 10 else "off" if value <= 3 else "standby"
        result = appliance_phase(state.domain, state.state, platform)
        if result:
            return result
        return (
            "off"
            if state.state
            in ("idle", "off", "ready", "initial", "power_off", "standby", "stop")
            else None
        )
    if state.domain == "cover" and item.kind in COVERS:
        return (
            state.state
            if state.state in ("open", "closed", "opening", "closing")
            else None
        )
    if runtime._device_activity(item, state):
        return RUNNING
    if (
        state.state in ("off", "idle", "paused", "standby")
        or state.attributes.get("hvac_action") == "idle"
    ):
        return "off"
    return None


def running_activity(runtime, item, key, state, role, platform, human, now):
    """Resolve running signals before applying the room's priority and capacity rules."""
    if item.kind in MACHINES:
        if current(runtime, key, now) != RUNNING:
            return None
        return (
            "await_finish"
            if human and near_finish(runtime, key, now)
            else "watch_machine"
        )
    if action := COOKING_ACTION.get(item.kind):
        return (
            action if phase(runtime, item, state, role, platform) == RUNNING else None
        )
    if item.kind in COVERS and state.domain == "cover":
        if state.state in ("opening", "closing"):
            return "watch_cover"
        # Opening the glass airs a room; drawing a curtain does not.
        glass = item.kind == "window" and not key.startswith("shade:")
        return "fresh_air" if glass and state.state == "open" else None
    if key.startswith("opening:"):
        if (
            state.domain == "binary_sensor"
            and state.state == "on"
            and state.attributes.get("device_class") in ("window", "door", "opening")
        ):
            return "fresh_air"
        return None
    if state.domain == "media_player":
        decided, action = media.scene(
            runtime._media.get(state.entity_id), item.kind, now
        )
        if decided:
            return action
    return runtime._device_activity(item, state)


def nearest(runtime, item):
    """Use the last committed floor positions, never a diagnostic preview."""
    if item.kind == "window":
        return None
    room = runtime.apartment.spaces[item.room_id]
    choices = []
    for who, (where, x, y) in runtime._device_positions.items():
        member = runtime.apartment.residents.get(who)
        if (
            not member
            or where != item.room_id
            or member.planned_activity
            in ("sleep", "nap", "charge", "create", "cook", POTTER)
        ):
            continue
        if not member.kind.startswith("person_") and member.kind not in PET_KINDS:
            continue
        choices.append(
            (((item.x - x) * room.width) ** 2 + ((item.y - y) * room.height) ** 2, who)
        )
    return min(choices)[1] if choices else None


def changed(runtime, event):
    now = event.time_fired.timestamp()
    entity_id = event.data["entity_id"]
    can_start = now - runtime._device_starts.get(entity_id, float("-inf")) >= 600
    for key, edge in runtime._device_edges.items():
        _, kind, entity, role, platform = edge.source
        if entity != event.data["entity_id"]:
            continue
        if not (item := placed(runtime.apartment, key)):
            continue
        before, after = (
            phase(runtime, item, event.data[k], role, platform)
            for k in ("old_state", "new_state")
        )
        if not before or not after:
            edge.action = None
            continue
        if before == after:
            continue
        session = runtime._media.get(entity)
        if session and session.resumed and media.item_kind_of(kind, session.kind):
            continue  # the same scene going on, not something starting
        edge.action = None
        edge.since = now
        if kind in COOKERS and before == RUNNING and after in (DONE, "off"):
            # A heater cycling briefly between high and low power is still cooking.
            if role == "power":
                edge.since += 30
            edge.action, edge.until = "cooking_done", edge.since + 25
        elif before == "opening" and after == "open":
            edge.action, edge.until = "window", now + 25
        elif (after == RUNNING or after in ("opening", "closing")) and can_start:
            runtime._device_starts[entity] = now
            edge.observer = nearest(runtime, item)
            edge.action, edge.until = (
                "device_start",
                now + (1.5 if kind in COVERS else 12),
            )


def near_finish(runtime, key, now):
    roles = runtime._roles.get(key, {})
    if signal := roles.get("finish"):
        state = runtime.hass.states.get(signal.entity_id)
        if state and (stamp := parse_timestamp(state.state)) is not None:
            return 0 < stamp - now <= 300
    if signal := roles.get("remaining"):
        state = runtime.hass.states.get(signal.entity_id)
        if state:
            scale = {"s": 1, "min": 60, "h": 3600}.get(
                state.attributes.get("unit_of_measurement")
            )
            try:
                return bool(scale and 0 < float(state.state) * scale <= 300)
            except ValueError:
                pass
    return False
