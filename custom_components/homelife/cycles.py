"""Transient appliance history. Only subscription callbacks and timers update it."""

from dataclasses import dataclass
from math import isfinite

from .appliances import DONE, ERROR, RUNNING, UNLOAD_WINDOW, appliance_phase
from .const import MOVEMENT_SECONDS
from .device_roles import MACHINES
from .signals import NO_REAL_STATE, parse_timestamp

NOTIFICATIONS = {
    "washer": "washing_is_complete",
    "dryer": "drying_is_complete",
    "dishwasher": "cleaning_is_complete",
}


def watts(state):
    if state is None:
        return None
    factor = {"W": 1, "kW": 1000, "mW": 0.001}.get(
        state.attributes.get("unit_of_measurement", "W")
    )
    try:
        value = float(state.state)
    except ValueError:
        return None
    return value * factor if factor and isfinite(value) and value >= 0 else None


@dataclass
class Cycle:
    signature: tuple = ()
    phase: str | None = None
    finished: float | None = None
    since: float | None = None
    powered: bool = False
    stopped: float | None = None
    started: float | None = None
    last_event: float | None = None
    owner: str | None = None
    unload_until: float = 0

    def may_unload(self, member_id, now):
        return self.owner is None or (
            self.owner == member_id and now < self.unload_until
        )

    def commit(self, member_id, now):
        """Claim a single routine turn. An interruption ends it for this load."""
        if self.view(now) != DONE:
            return
        if self.owner is None and member_id is not None:
            self.owner = member_id
            self.unload_until = now + 2 * MOVEMENT_SECONDS
        elif self.owner != member_id:
            self.unload_until = 0

    def view(self, now):
        if self.finished is not None and 0 <= now - self.finished <= UNLOAD_WINDOW:
            return DONE
        return self.phase

    def finish(self, now):
        if self.finished is None or now - self.finished > UNLOAD_WINDOW:
            self.finished = now
            self.owner = None
            self.unload_until = 0
        self.phase = None
        self.stopped = None
        self.powered = False
        self.since = None

    def reading(self, now, phase):
        if phase == DONE:
            if self.phase == RUNNING:
                self.finish(now)
            return
        if phase == RUNNING and self.phase != RUNNING:
            self.started = now
            self.finished = None
        if phase == ERROR:
            self.finished = None
        self.phase = phase

    def deadlines(self, now):
        if self.since is not None:
            yield max(now, self.since + (300 if self.powered else 120))
        if self.finished is not None and self.finished + UNLOAD_WINDOW + 1 > now:
            yield self.finished + UNLOAD_WINDOW + 1
        if self.unload_until > now:
            yield self.unload_until

    def advance(self, now):
        if self.since is None:
            return
        if self.powered and now - self.since >= 300:
            self.finish(self.since + 300)
        elif not self.powered and now - self.since >= 120:
            self.powered = True
            self.reading(self.since + 120, RUNNING)
            self.since = None

    def power(self, now, value):
        self.advance(now)
        if value is None:
            self.powered = False
            self.since = None
            self.phase = None
            return
        crossing = value <= 3 if self.powered else value >= 10
        if crossing:
            if self.since is None:
                self.since = now
        else:
            self.since = None

    def observe(self, role, signal, old, new, now, kind):
        value = new.state if new else "unavailable"
        valid = old is not None and old.state not in NO_REAL_STATE
        if role != "power" and old is not None and value == old.state:
            return
        if role == "complete":
            stamp = parse_timestamp(value)
            if (
                signal.platform == "lg_thinq"
                and valid
                and stamp is not None
                and self.phase != ERROR
                and 0 <= now - stamp <= UNLOAD_WINDOW
                and (self.started is None or stamp >= self.started)
                and (self.last_event is None or stamp > self.last_event)
                and new.attributes.get("event_type") == NOTIFICATIONS[kind]
            ):
                self.last_event = stamp
                self.finish(stamp)
            return
        if role == "power":
            self.power(now, watts(new))
            return
        phase = appliance_phase("sensor", value, signal.platform)
        if role == "job":
            # SmartThings may publish stop just before finish.
            if (
                valid
                and appliance_phase("sensor", old.state, signal.platform) != DONE
                and phase == DONE
                and (
                    self.phase == RUNNING
                    or (self.stopped is not None and 0 <= now - self.stopped <= 10)
                )
            ):
                self.finish(now)
            return
        self.stopped = (
            now
            if signal.platform == "smartthings"
            and value == "stop"
            and self.phase == RUNNING
            else None
        )
        if phase == DONE and (
            not valid
            or appliance_phase("sensor", old.state, signal.platform) != RUNNING
        ):
            self.phase = None
            return
        self.reading(now, phase)


def track(hass, apartment, roles, previous, now):
    result = {}
    for key, bound in apartment.bindings.items():
        item = apartment.furniture.get(key.removeprefix("furniture:"))
        if not item or item.kind not in MACHINES:
            continue
        sources = roles.get(key, {})
        signature = (
            bound,
            item.kind,
            tuple(
                sorted(
                    (k, v)
                    for k, v in sources.items()
                    if k not in ("door", "remaining", "finish")
                )
            ),
        )
        if key in previous and previous[key].signature == signature:
            result[key] = previous[key]
            continue
        cycle = result[key] = Cycle(signature)
        for role in ("phase", "power"):
            if signal := sources.get(role):
                cycle.observe(
                    role,
                    signal,
                    None,
                    hass.states.get(signal.entity_id),
                    now,
                    item.kind,
                )
                break
    return result


def changed(runtime, event):
    data = event.data
    scheduled = False
    for key, cycle in runtime._cycles.items():
        sources = runtime._roles.get(key, {})
        for role, signal in sources.items():
            if (
                signal.entity_id != data["entity_id"]
                or role in ("door", "remaining", "finish")
                or (role == "power" and "phase" in sources)
            ):
                continue
            before = cycle.since
            cycle.observe(
                role,
                signal,
                data["old_state"],
                data["new_state"],
                event.time_fired.timestamp(),
                cycle.signature[1],
            )
            scheduled |= cycle.since is not None and before is None
    return scheduled


def current(runtime, key, now):
    cycle = runtime._cycles.get(key)
    sources = runtime._roles.get(key, {})
    if cycle:
        if phase := cycle.view(now):
            return phase
        if "phase" in sources or (
            "power" in sources
            and watts(runtime.hass.states.get(sources["power"].entity_id)) is not None
        ):
            return None
    bound = runtime.apartment.bindings.get(key)
    state = runtime.hass.states.get(bound) if bound else None
    if state and state.domain == "switch":
        return appliance_phase(state.domain, state.state)
    return None
