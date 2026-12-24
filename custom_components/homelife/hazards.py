"""Water, smoke and gas sensors: what is being detected, and who looks (HA-06).

This is an aid on the diorama, never an alarm: nothing here calls a service or
sends a notification. A detection is kept per sensor until a real ``off`` is read.
No time and no entity name is kept; only the sensor's ID, its class, the room, and
whether the notice was dismissed or the sensor can no longer be read.

``binary_sensor`` device classes checked against HA 2026.9.3 and 2026.10.4.
"""

from typing import Any
from uuid import uuid4

from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import callback
from homeassistant.util import dt as dt_util

from . import outings

# In the order their notices are listed.
CLASSES = ("smoke", "carbon_monoxide", "gas", "moisture")
NOTICE_KIND = "hazard"
LOOK = "safety_look"
LOOK_SECONDS = 20.0
LOOK_COOLDOWN = 600.0  # a flapping sensor does not keep calling the same people
ASLEEP = ("sleep", "nap", "charge")
ASLEEP_STEPS = ("nap", "doze", "drowse")  # in the step of a shared rest


def clean_hazards(raw: Any) -> dict[str, dict[str, Any]]:
    """Keep only well-formed saved detections, keyed by sensor."""
    result = {}
    for entity_id, record in (raw if isinstance(raw, dict) else {}).items():
        if (
            not isinstance(entity_id, str)
            or not entity_id.startswith("binary_sensor.")
            or not isinstance(record, dict)
            or not isinstance(record.get("id"), str)
            or record.get("hazard") not in CLASSES
            or not isinstance(record.get("room_id"), str)
        ):
            continue
        result[entity_id] = {
            "id": record["id"],
            "hazard": record["hazard"],
            "room_id": record["room_id"],
            "dismissed": record.get("dismissed") is True,
            "unknown": record.get("unknown") is True,
        }
    return result


def is_hazard(state) -> bool:
    """Whether this state belongs to a safety sensor."""
    return (
        state is not None
        and state.domain == "binary_sensor"
        and state.attributes.get("device_class") in CLASSES
    )


def asleep(view: dict[str, Any]) -> bool:
    """Whether this resident view is of somebody sleeping, who is not to be woken."""
    step = view.get("shared_step") or ""
    return view["activity"] in ASLEEP or any(word in step for word in ASLEEP_STEPS)


class HazardsMixin:
    """Follow the safety sensors of each room and let those nearby look."""

    @callback
    def _hazard_sensors(self) -> dict[str, str]:
        """Each sensor's one room: where it is linked to an object, else its area's."""
        rooms: dict[str, str] = {}
        for key, entity_id in sorted(self.apartment.bindings.items()):
            kind, _, item_id = key.partition(":")
            objects = {
                "furniture": self.apartment.furniture,
                "opening": self.apartment.openings,
            }.get(kind, {})
            item = objects.get(item_id)
            if item and item.room_id in self.apartment.spaces:
                rooms.setdefault(entity_id, item.room_id)
        for room_id, sources in sorted(self._room_sensor_sources.items()):
            for entity_id in sources:
                rooms.setdefault(entity_id, room_id)
        return {
            entity_id: room_id
            for entity_id, room_id in rooms.items()
            if entity_id.startswith("binary_sensor.")
        }

    @callback
    def _update_hazards(self) -> bool:
        """Follow the sensors' current states; returns whether anything changed.

        Called from the state listener and the publisher, never from an evaluation.
        """
        if not self._hazards_ready:
            return False
        records = self.notice_state["hazards"]
        before = {key: dict(record) for key, record in records.items()}
        sensors = self._hazard_sensors()
        for entity_id in set(records) - set(sensors):
            self._drop_hazard(entity_id)
        for entity_id, room_id in sorted(sensors.items()):
            state = self.hass.states.get(entity_id)
            value = state.state if state else None
            record = records.get(entity_id)
            if value == STATE_OFF or (value == STATE_ON and not is_hazard(state)):
                self._drop_hazard(entity_id)
                continue
            if value == STATE_ON:
                if record is None:
                    record = records[entity_id] = {
                        "id": f"hz_{uuid4().hex[:10]}",
                        "dismissed": False,
                    }
                    self._looks_pending[entity_id] = dt_util.utcnow().timestamp()
                record.update(
                    hazard=state.attributes["device_class"],
                    room_id=room_id,
                    unknown=False,
                )
            elif record is not None:
                # Anything but a real "off" keeps the detection.
                record.update(room_id=room_id, unknown=True)
        return records != before

    @callback
    def _drop_hazard(self, entity_id: str) -> None:
        self.notice_state["hazards"].pop(entity_id, None)
        self._looks_pending.pop(entity_id, None)
        self._looks = {
            who: look
            for who, look in self._looks.items()
            if look["entity_id"] != entity_id
        }

    @callback
    def _start_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Turn the awake people of a room with a new detection toward it, once.

        The look lives in memory and only changes what screens are shown: no plan,
        need, seat, memory or saved value knows of it. ``plans`` are the ones about
        to be shown; a detection nobody was watching in time is not acted out later.
        """
        self._looks = {
            who: look for who, look in self._looks.items() if now < look["until"]
        }
        pending, self._looks_pending = self._looks_pending, {}
        due = [
            entity_id
            for entity_id, detected in sorted(pending.items())
            if now - detected < LOOK_SECONDS
            and now - self._looked_at.get(entity_id, -LOOK_COOLDOWN) >= LOOK_COOLDOWN
        ]
        for entity_id in due:
            room_id = self.notice_state["hazards"][entity_id]["room_id"]
            target = self._hazard_target(entity_id, room_id)
            for plan in plans:
                member = self.apartment.residents[plan["id"]]
                if (
                    plan["id"] in self._looks
                    or not member.kind.startswith("person_")
                    or not outings.at_home(member, now)
                    or plan["current_room_id"] != room_id
                    or asleep(plan)
                ):
                    continue
                self._looked_at[entity_id] = now
                self._looks[plan["id"]] = {
                    "entity_id": entity_id,
                    "until": now + LOOK_SECONDS,
                    "current_room_id": room_id,
                    "x": plan["x"],
                    "y": plan["y"],
                    **target,
                }
                self._wake_by(now + LOOK_SECONDS)

    @callback
    def _hazard_target(self, entity_id: str, room_id: str) -> dict[str, Any]:
        """What to face: the object or opening the sensor is linked to, if any."""
        target = {"furniture_id": None, "furniture_kind": None, "opening_id": None}
        for key, bound in sorted(self.apartment.bindings.items()):
            if bound != entity_id:
                continue
            kind, _, item_id = key.partition(":")
            if kind == "furniture":
                item = self.apartment.furniture.get(item_id)
                if item and item.room_id == room_id:
                    target.update(furniture_id=item.id, furniture_kind=item.kind)
                    break
            elif kind == "opening":
                opening = self.apartment.openings.get(item_id)
                if opening and opening.room_id == room_id:
                    target.update(opening_id=opening.id)
                    break
        return target

    @callback
    def _show_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Replace, on screen only, what a looking resident was shown doing."""
        for index, plan in enumerate(plans):
            look = self._looks.get(plan["id"])
            if not look or now >= look["until"] or asleep(plan):
                continue
            member = self.apartment.residents[plan["id"]]
            if not outings.at_home(member, now):
                continue
            plans[index] = {
                **self._member_view(member),
                **{key: plan[key] for key in ("player", "needs", "adaptation")},
                **{k: v for k, v in look.items() if k not in ("entity_id", "until")},
                "activity": LOOK,
                "seat_index": None,
                "social_peer_id": None,
                "comfort": None,
                "coping": None,
                "daily_talk": None,
                "daily_story": None,
                "memory_recall": None,
            }
