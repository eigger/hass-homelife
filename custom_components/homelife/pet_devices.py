"""The automatic feeder and the litter box that follow real devices (HA-13). Read only.

Only what a table below names is read: a feeder's feeding signal or last feeding time and
its low-food contact; a litter box's status word, its cleaning cycle, its occupancy and
its full-drawer contact. No amount, count, weight, visit, pet or history of a device is
read, nothing is ever controlled and nothing is saved. Screens get one understood word per
object: no raw state, attribute or time.

A feeding that was just witnessed calls the pets to the bowl, and a box that was just used
or began to clean is inspected by one cat. Both are screen-only looks (see ``looks``): no
plan, need, memory or history knows of them, and hunger is still filled by the routine.
"""

from typing import Any

from homeassistant.const import STATE_OFF, STATE_ON, STATE_UNAVAILABLE
from homeassistant.core import State, callback
from homeassistant.helpers import entity_registry as er

from . import outings
from .const import PET_KINDS
from .pet_care import PET_FEEDER as FEEDER
from .signals import parse_timestamp

LITTER = "litter_box"
GATHER = "pet_gather"
INSPECT = "cat_inspect"
# What may be linked to each. A switch only leads to the same device's signals.
LINK_DOMAINS = {
    FEEDER: ("sensor", "binary_sensor", "switch"),
    LITTER: ("sensor", "binary_sensor", "switch", "vacuum"),
}

# (platform, domain, translation key) -> (object, role). Checked in the sources of HA
# 2026.9.3 and 2026.10.4 (litterrobot, tuya), homeassistant_petkit 1.30.1 and the
# petlibro integration v1.4. Nothing outside this table is ever picked from a device.
ROLE_TABLE = {
    ("litterrobot", "sensor", "last_feeding"): (FEEDER, "fed"),
    ("petlibro", "sensor", "last_feed_time"): (FEEDER, "fed"),
    ("tuya", "binary_sensor", "feeding"): (FEEDER, "feeding"),
    ("petkit", "binary_sensor", "feeding"): (FEEDER, "feeding"),
    ("petkit", "binary_sensor", "food_level"): (FEEDER, "food"),
    ("petlibro", "binary_sensor", "food_low"): (FEEDER, "food"),
    ("litterrobot", "sensor", "status_code"): (LITTER, "status"),
    ("petkit", "sensor", "litter_state"): (LITTER, "status"),
    ("tuya", "sensor", "cat_litter_box_status"): (LITTER, "status"),
    ("litterrobot", "vacuum", "litter_box"): (LITTER, "cycle"),
    ("petkit", "binary_sensor", "toilet_occupied"): (LITTER, "use"),
    ("petkit", "binary_sensor", "waste_bin"): (LITTER, "waste"),
    ("tuya", "binary_sensor", "bag_full"): (LITTER, "waste"),
}

_PETKIT_IN_USE = ("_pet_using", "_pet_entered")
# Status words per integration. Anything else (a fault, a pause, "uv") says nothing.
STATUS_WORDS = {
    "litterrobot": {
        "cd": "in_use",
        "cst": "in_use",
        "csi": "in_use",
        "ccp": "cleaning",
        "ec": "cleaning",
        "ccc": "done",
        "rdy": "ready",
        "df1": "ready",
        "df2": "ready",
        "dfs": "full",
        "sdf": "full",
    },
    "petkit": {
        "idle": "ready",
        "cleaning": "cleaning",
        "dumping": "cleaning",
        "leveling": "cleaning",
        **{
            prefix + suffix: "in_use"
            for prefix in (
                "cleaning_paused",
                "dumping_paused",
                "maintenance_paused",
                "paused",
            )
            for suffix in _PETKIT_IN_USE
        },
    },
    "tuya": {
        "clean": "cleaning",
        "empty": "cleaning",
        "level": "cleaning",
        "standby": "ready",
        "sleep": "ready",
    },
}
VACUUM_WORDS = {"cleaning": "cleaning", "docked": "ready"}
# What a change to is somebody having used the box or a cleaning.
ACTIVE_WORDS = ("in_use", "cleaning", "done")
BUSY_WORDS = ("in_use", "cleaning")

# A feeding counts when it is witnessed; a time older than this is history.
FRESH_FEEDING = 600.0
CLOCK_SKEW = 60.0
# One gathering for one meal, however many signals report it.
FEEDER_QUIET = 600.0
# One inspection for one visit: use, wait (up to 30 minutes), clean, done. Each change
# of the box's signals starts the quiet time again.
LITTER_QUIET = 2400.0
GATHER_SECONDS = 45.0
INSPECT_SECONDS = 30.0
LOOK_WAIT = 120.0  # no pet free for this long: the moment has passed
SEATS = 3  # places at the feeder's bowl
IDLE_PET = ("play", "rest", "groom", "window", "sit")
RUGS = ("rug", "runner_rug")
BUSY_KEYS = (
    "social_peer_id",
    "shared_step",
    "shared_id",
    "event_id",
    "ball_step",
    "pet_partner_id",
    "pet_step",
    "pet_care_step",
    "pet_bed_step",
    "cat_tree_step",
    "cat_prop_step",
    "coping",
)


def classify(domain, device_class, key, platform, kind, direct) -> str | None:
    """The role of an entity for a feeder or litter box, or None.

    Only the table picks entities of a device. An entity the user linked themself and no
    integration describes may also be a standard one: a last-feeding timestamp, a running
    contact or a vacuum.
    """
    if found := ROLE_TABLE.get((platform, domain, key)):
        return found[1] if found[0] == kind else None
    if not direct or key:
        return None
    if kind == FEEDER:
        if domain == "sensor" and device_class == "timestamp":
            return "fed"
        if domain == "binary_sensor" and device_class == "running":
            return "feeding"
    elif domain == "vacuum":
        return "cycle"
    return None


def contact(state: State | None) -> bool | None:
    """An on/off contact, or nothing understood."""
    if state is None or state.state not in (STATE_ON, STATE_OFF):
        return None
    return state.state == STATE_ON


def word(state: State | None, role: str, platform: str) -> str | None:
    """What a litter box's status sensor or cycle says, from the words understood."""
    if state is None:
        return None
    if role == "cycle":
        return VACUUM_WORDS.get(state.state)
    return STATUS_WORDS.get(platform, {}).get(state.state)


class PetDeviceMixin:
    """Follow linked feeders and litter boxes and show the pets taking notice."""

    def _reset_pet_devices(self) -> None:
        self._pet_watch: dict[str, dict[str, Any]] = {}  # object -> what is followed
        self._pet_looks: dict[str, dict[str, Any]] = {}
        self._pet_private: set[str] = set()  # never listed among a room's sensors

    @callback
    def _index_pet_devices(self) -> None:
        """Follow the signals of each linked object. Called when links change."""
        watch = {}
        taken: set[str] = set()  # one signal is witnessed by one object only
        for item_id, item in sorted(self.apartment.furniture.items()):
            if item.kind not in LINK_DOMAINS:
                continue
            signals = {
                role: (signal.entity_id, signal.platform)
                for role, signal in self._roles.get(f"furniture:{item_id}", {}).items()
                if signal.entity_id not in taken
            }
            if not signals:
                continue
            taken.update(entity_id for entity_id, _ in signals.values())
            old = self._pet_watch.get(item_id)
            # A new link starts with nothing to react to.
            watch[item_id] = (
                old
                if old and old["signals"] == signals
                else {"kind": item.kind, "signals": signals, "quiet": 0.0, "due": None}
            )
        self._pet_watch = watch
        self._pet_private = self._pet_device_entities()

    def _pet_device_entities(self) -> set[str]:
        """What a linked object's entity or device says, raw, times and pet data included.

        A room's sensor list is sent to the screen as it is, so none of this goes in it.
        """
        registry = er.async_get(self.hass)
        private: set[str] = set()
        for item_id, item in self.apartment.furniture.items():
            if item.kind not in LINK_DOMAINS:
                continue
            target = f"furniture:{item_id}"
            if not (bound := self.apartment.bindings.get(target)):
                continue
            private.add(bound)
            # Only a feeder or litter box the table knows: a plug's other sensors stay listed.
            entry = registry.async_get(bound)
            if self._roles.get(target) and entry and entry.device_id:
                private.update(
                    other.entity_id
                    for other in er.async_entries_for_device(registry, entry.device_id)
                )
        return private

    @callback
    def _observe_pet_devices(
        self, entity_id: str, old: State | None, new: State | None, now: float
    ) -> None:
        """Record a change of a followed signal: the only place a change is judged.

        Both the old and new value must be understood, so a first value, a restart, a
        reload and a value back from a disconnection never count.
        """
        for watched in self._pet_watch.values():
            for role, (source, platform) in watched["signals"].items():
                if source != entity_id:
                    continue
                if watched["kind"] == FEEDER:
                    self._witness_feeding(watched, role, old, new, now)
                else:
                    self._witness_litter(watched, role, platform, old, new, now)

    def _witness_feeding(self, watched, role, old, new, now: float) -> None:
        fed = False
        if role == "feeding":
            fed = contact(old) is False and contact(new) is True
        elif role == "fed":
            before = parse_timestamp(old.state if old else None)
            after = parse_timestamp(new.state if new else None)
            fed = (
                before is not None
                and after is not None
                and after > before
                and now - FRESH_FEEDING <= after <= now + CLOCK_SKEW
            )
        if fed and now >= watched["quiet"]:
            watched["due"] = now + LOOK_WAIT
            watched["quiet"] = now + FEEDER_QUIET

    def _witness_litter(self, watched, role, platform, old, new, now: float) -> None:
        if role == "use":
            before, after = contact(old), contact(new)
            active = before is False and after is True
        elif role in ("status", "cycle"):
            before, after = word(old, role, platform), word(new, role, platform)
            active = after in ACTIVE_WORDS
        else:
            return
        if before is None or after is None or before == after:
            return
        if active and now >= watched["quiet"]:
            watched["due"] = now + LOOK_WAIT
        if active or now < watched["quiet"]:
            watched["quiet"] = now + LITTER_QUIET

    def _pet_signals(self, item_id: str) -> dict[str, tuple[State | None, str]]:
        """The states of the signals found for a linked object, and nothing else."""
        return {
            role: (self.hass.states.get(signal.entity_id), signal.platform)
            for role, signal in self._roles.get(f"furniture:{item_id}", {}).items()
        }

    def _real_feeder(self) -> bool:
        """Whether some linked feeder can tell when it feeds: no pretend meals then."""
        for item_id, item in self.apartment.furniture.items():
            if item.kind != FEEDER:
                continue
            for role, (state, _) in self._pet_signals(item_id).items():
                if role == "feeding" and contact(state) is not None:
                    return True
                if role == "fed" and state and parse_timestamp(state.state) is not None:
                    return True
        return False

    def _litter_words(self, item_id: str) -> set[str]:
        """Everything a linked litter box says now, as understood words."""
        words: set[str] = set()
        for role, (state, platform) in self._pet_signals(item_id).items():
            if role in ("status", "cycle"):
                if found := word(state, role, platform):
                    words.add("ready" if found == "done" else found)
            elif (on := contact(state)) is not None:
                flag = {"use": "in_use", "waste": "full"}[role]
                words.add(flag if on else "ready")
        return words

    def _busy_litter_boxes(self, items) -> set[str]:
        """Real boxes being used or cleaned now: no pretend cat or scoop meanwhile."""
        return {
            item.id
            for item in items
            if item.kind == LITTER and self._litter_words(item.id) & set(BUSY_WORDS)
        }

    def _pet_binding(self, item_id: str) -> dict[str, Any]:
        """What a linked object's information says: one word and no entity attributes."""
        item = self.apartment.furniture[item_id]
        bound = self.hass.states.get(
            self.apartment.bindings.get(f"furniture:{item_id}", "")
        )
        status = None
        if item.kind == LITTER:
            words = self._litter_words(item_id)
            status = next(
                (w for w in ("in_use", "cleaning", "full", "ready") if w in words), None
            )
        else:
            signals = self._pet_signals(item_id)
            flags = {
                role: contact(state)
                for role, (state, _) in signals.items()
                if role in ("feeding", "food")
            }
            fed = signals.get("fed", (None, ""))[0]
            if flags.get("feeding"):
                status = "feeding"
            elif flags.get("food"):
                status = "food_low"
            elif any(value is not None for value in flags.values()) or (
                fed and parse_timestamp(fed.state) is not None
            ):
                status = "idle"
        return {
            "state": "ok"
            if status
            else "unavailable"
            if bound is None or bound.state == STATE_UNAVAILABLE
            else "unknown",
            "pet": {"kind": item.kind, "status": status},
        }

    def _free_for_pet_look(self, plan: dict[str, Any], now: float) -> bool:
        """Whether a pet's plan can be interrupted for a short look."""
        member = self.apartment.residents[plan["id"]]
        return bool(
            member.kind in PET_KINDS
            and not self._snacking(member.id, now)
            and outings.at_home(member, now)
            and plan["activity"] in IDLE_PET
            and plan.get("furniture_kind") in (None, *RUGS)
            and not any(plan.get(key) for key in BUSY_KEYS)
            and not plan["player"]["reaction"]
            and not (
                self._throw
                and now < self._throw["ends"]
                and self._throw["pet"] == plan["id"]
            )
            and plan["needs"]["energy"] > 30
        )

    @callback
    def _start_pet_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Call pets to a feeder that just fed, or a cat to a box that was just used."""
        self._pet_looks = {
            who: look
            for who, look in self._pet_looks.items()
            if now < look["until"] and look["furniture_id"] in self._pet_watch
        }
        for watched in self._pet_watch.values():
            if watched["due"] and now >= watched["due"]:
                watched["due"] = None
        if not self._welcome.active(now):
            for item_id, watched in self._pet_watch.items():
                if watched["due"]:
                    self._call_pets(item_id, watched, plans, now)
        # A place somebody's plan has taken since is no longer shown as a look's.
        used = {
            (p.get("furniture_id"), p.get("seat_index") or 0)
            for p in plans
            if p.get("furniture_id") and p["id"] not in self._pet_looks
        }
        for look in self._pet_looks.values():
            item_id = look["furniture_id"]
            look["hidden"] = (
                (item_id, look["seat_index"]) in used
                if look["activity"] == GATHER
                else any(furniture == item_id for furniture, _ in used)
            )

    def _call_pets(self, item_id: str, watched, plans, now: float) -> None:
        item = self.apartment.furniture.get(item_id)
        if not item:
            return
        feeder = watched["kind"] == FEEDER
        there = [p for p in plans if p.get("furniture_id") == item_id] + [
            look for look in self._pet_looks.values() if look["furniture_id"] == item_id
        ]
        if feeder:
            taken = {p.get("seat_index") or 0 for p in there}
            places = [seat for seat in range(SEATS) if seat not in taken]
        else:
            places = [] if there else [None]
        free = sorted(
            (
                p
                for p in plans
                if self._available_for_pet_look(p, now)
                and (feeder or self.apartment.residents[p["id"]].kind == "cat")
            ),
            key=lambda p: (p["current_room_id"] != item.room_id, p["id"]),
        )
        chosen = list(zip(places, free, strict=False))
        if not chosen:
            return
        watched["due"] = None
        until = now + (GATHER_SECONDS if feeder else INSPECT_SECONDS)
        for seat, plan in chosen:
            self._pet_looks[plan["id"]] = {
                "activity": GATHER if feeder else INSPECT,
                "until": until,
                "current_room_id": item.room_id,
                "x": item.x,
                "y": item.y,
                "furniture_id": item.id,
                "furniture_kind": item.kind,
                "seat_index": seat,
                "opening_id": None,
            }
        self._wake_by(until)

    def _pet_look_view(self, plan: dict[str, Any], now: float) -> dict[str, Any] | None:
        """What a pet at a feeder or litter box is shown doing instead, on screen only."""
        look = self._pet_looks.get(plan["id"])
        if (
            not look
            or look.get("hidden")
            or now >= look["until"]
            or look["furniture_id"] not in self.apartment.furniture
            or not self._free_for_pet_look(plan, now)
        ):
            return None
        return self._shown_look(
            plan,
            {},
            **{k: v for k, v in look.items() if k not in ("until", "hidden")},
        )

    def _pet_device_deadlines(self, now: float):
        yield from (look["until"] for look in self._pet_looks.values())
