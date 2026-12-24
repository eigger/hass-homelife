"""Resolve read-only device signals at binding and registry changes."""

from dataclasses import dataclass

from homeassistant.helpers import entity_registry as er

from . import pet_devices
from .energy import LINK_DOMAINS as ENERGY_DOMAINS

# Objects that only show what their device says: what may be linked to each.
LINK_DOMAINS = {**ENERGY_DOMAINS, **pet_devices.LINK_DOMAINS}

MACHINES = {"washer", "dryer", "dishwasher"}
COOKERS = {"oven", "microwave", "rice_cooker", "induction"}
BREWERS = COOKERS | {"coffee_machine"}
ROLES = {
    **{kind: {"phase", "power", "switch"} for kind in BREWERS},
    **{
        kind: {"phase", "job", "complete", "power", "remaining", "finish"}
        for kind in MACHINES
    },
    "fridge": {"door"},
    "water_purifier": {"door"},
    "battery_box": {"battery"},
    "plant": {"moisture"},
    "planter_box": {"moisture"},
    "air_purifier": {"pm25", "co2"},
    "robot_vacuum": {"mop", "intensity"},
    "energy_meter": {"power"},
    "solar_panel": {"power"},
    "ev_charger": {"battery", "charging", "plug", "status"},
    pet_devices.FEEDER: {"fed", "feeding", "food"},
    pet_devices.LITTER: {"status", "cycle", "use", "waste"},
}
ROLES["washer"].add("door")
CLASSES = {
    "power": "power",
    "battery": "battery",
    "moisture": "moisture",
    "pm25": "pm25",
    "carbon_dioxide": "co2",
}


@dataclass(frozen=True)
class Signal:
    entity_id: str
    platform: str


def classify(domain, device_class, key, options, kind, direct):
    """Never infer a role from the friendly name or editable entity id."""
    if direct and domain == "switch" and kind in BREWERS:
        return "switch"
    if domain == "binary_sensor":
        if device_class in ("door", "opening") or (direct and not device_class):
            return "door"
        if device_class == "battery":
            return "battery"
        if device_class == "battery_charging":
            return "charging"
        if device_class == "plug":
            return "plug"
    if domain == "event" and key == "notification":
        return "complete"
    if domain != "sensor":
        return None
    # HA 2026.9.3 / 2026.10.4: LG ThinQ, Miele, SmartThings, Home Connect.
    if device_class == "duration" and key == "remaining_time":
        return "remaining"
    if device_class == "timestamp" and key in (
        "remain",
        "completion_time",
        "program_finish_time",
        "finish",
    ):
        return "finish"
    if device_class in CLASSES:
        return CLASSES[device_class]
    if kind == "ev_charger":
        # A status sensor names "charging" among its states; a linked one may name none.
        words = {value.lower() for value in options or () if isinstance(value, str)}
        if device_class in (None, "enum") and (
            "charging" in words or (direct and not words)
        ):
            return "status"
        return None
    if device_class not in (None, "enum"):
        return None
    if key == f"{kind}_job_state":
        return "job"
    if key in (
        "current_state",
        "current_status",
        "operation_state",
        "status",
        f"{kind}_machine_state",
    ):
        return "phase"
    if (direct and not options and not key) or (
        device_class == "enum"
        and any(value in (options or ()) for value in ("running", "run", "in_use"))
    ):
        return "phase"
    return None


def choose(candidates, bound):
    """A direct match wins. Never guess between indistinguishable siblings."""
    return {
        role: values[bound] if bound in values else next(iter(values.values()))
        for role, values in candidates.items()
        if bound in values or len(values) == 1
    }


def siblings(registry, entity_id):
    entry = registry.async_get(entity_id)
    if entry and entry.device_id and not entry.disabled:
        for other in er.async_entries_for_device(registry, entry.device_id):
            if not other.disabled and other.entity_id != entity_id:
                yield other


def mop_role(entry):
    # Preserve the existing Roborock fallback for older entities without metadata.
    key = entry.translation_key or entry.entity_id.lower()
    if entry.domain == "binary_sensor" and "mop" in key:
        return "mop"
    if entry.domain == "select" and "mop_intensity" in key:
        return "intensity"
    return None


def resolve(hass, apartment):
    registry = er.async_get(hass)
    result = {}
    for binding, bound in apartment.bindings.items():
        target, _, item_id = binding.partition(":")
        item = apartment.furniture.get(item_id)
        if target != "furniture" or not item or item.kind not in ROLES:
            continue
        entry = registry.async_get(bound)
        if entry and entry.disabled:
            continue
        candidates = {}
        for other in (entry, *siblings(registry, bound)):
            eid = other.entity_id if other else bound
            domain = eid.partition(".")[0]
            # An energy object never even reads the rest of a device (a car's location).
            if domain not in LINK_DOMAINS.get(item.kind, (domain,)):
                continue
            if item.kind in pet_devices.LINK_DOMAINS:
                # Judged by the registry alone: no sibling's state is even looked at.
                cls = (
                    other and (other.device_class or other.original_device_class)
                ) or (
                    eid == bound
                    and (state := hass.states.get(eid))
                    and state.attributes.get("device_class")
                )
                role = pet_devices.classify(
                    domain,
                    cls,
                    other and other.translation_key,
                    other.platform if other else "",
                    item.kind,
                    eid == bound,
                )
            elif item.kind == "robot_vacuum":
                role = mop_role(other) if other and eid != bound else None
            else:
                state = hass.states.get(eid)
                attrs = state.attributes if state else {}
                cls = attrs.get("device_class") or (
                    other and (other.device_class or other.original_device_class)
                )
                options = attrs.get("options") or (
                    other and (other.capabilities or {}).get("options")
                )
                role = classify(
                    domain,
                    cls,
                    other and other.translation_key,
                    options,
                    item.kind,
                    eid == bound,
                )
            if role == "battery" and item.kind == "ev_charger" and domain != "sensor":
                continue  # a low-battery contact is not a charge level
            if role in ROLES[item.kind]:
                candidates.setdefault(role, {})[eid] = Signal(
                    eid, other.platform if other else ""
                )
        if roles := choose(candidates, bound):
            result[binding] = roles
    return result
