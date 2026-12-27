"""Residents linked to real people (LIFE-11).

An administrator may link one ``person`` entity to one person or Mori. Only that
link is saved. What the entity says is observed while HomeLife runs and kept on
the resident in an attribute that is not a field, so it is never stored, sent or
copied into diagnostics. What shows is only that the resident is not at home.

A resident leaves after the person has been certainly away for a while, and comes
back after they have been certainly home for a moment. An unknown state is not
guessed at: the resident is at home again and lives by the ordinary routine.
"""

from dataclasses import dataclass

from homeassistant.core import State, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.util import dt as dt_util

from .const import MOVEMENT_SECONDS
from .outings import FAMILY_STAGES, can_travel
from .requests_rules import ACTIVE_STATES, presence_from_state
from .welcome import AWAY_SECONDS, SETTLE_SECONDS

DOMAIN_PERSON = "person"
# The same measures as the welcome at the door (HA-05): an absence that would be
# welcomed back is one worth showing, and a return is taken as soon as it holds.
LEAVE_AFTER = AWAY_SECONDS
RETURN_AFTER = SETTLE_SECONDS
# A long day out is not lived on an empty stomach. These clear every need that
# would send somebody to bed, the stove or a game the moment they are back
# (routine.choose_activity); only the night still sends a tired one to sleep.
OUT_ENERGY = 75
OUT_HUNGER = 70
OUT_FUN = 65


@dataclass(slots=True)
class Presence:
    """What has been observed of one linked person since HomeLife started."""

    reading: bool | None = None
    since: float = 0.0
    away: bool = False
    # Times of the walk out of and in through the front door.
    left: float = 0.0
    returned: float | None = None
    # When the person last came home, seen or not by the house.
    arrived: float | None = None

    def observe(self, reading: bool | None, now: float) -> None:
        """Take a reading; only a change of it restarts the wait."""
        if reading is None:
            self.reading, self.away, self.returned = None, False, None
        elif reading is not self.reading:
            if reading and self.reading is False:
                self.arrived = now
            self.reading, self.since = reading, now

    def due(self) -> float | None:
        """When the reading will have held long enough to move the resident."""
        if self.reading is False and not self.away:
            return self.since + LEAVE_AFTER
        if self.reading is True and self.away:
            return self.since + RETURN_AFTER
        return None

    def settle(self, now: float, may_leave: bool) -> None:
        due = self.due()
        if due is None or now < due:
            return
        if self.reading:
            # Home again before the door closed behind them: no walk back in.
            walked = now - self.left >= MOVEMENT_SECONDS
            self.away, self.returned = False, now if walked else None
        elif may_leave:
            self.away, self.left, self.returned = True, now, None

    def stage(self, now: float) -> str | None:
        """``prepare``, ``away`` or ``return`` as for a trip; None at home."""
        if self.away:
            return FAMILY_STAGES[0 if now - self.left < MOVEMENT_SECONDS else 1]
        if self.returned is not None and now - self.returned < MOVEMENT_SECONDS:
            return FAMILY_STAGES[2]
        return None

    def deadlines(self, now: float):
        """The changes still ahead."""
        for edge in (
            self.due(),
            self.left + MOVEMENT_SECONDS if self.away else None,
            None if self.returned is None else self.returned + MOVEMENT_SECONDS,
        ):
            if edge is not None and edge > now:
                yield edge


def read(state: State | None) -> bool | None:
    """Whether the person is home; a zone name means they are not."""
    return None if state is None else presence_from_state(DOMAIN_PERSON, state.state)


def is_person(entity_id) -> bool:
    return isinstance(entity_id, str) and entity_id.partition(".")[0] == DOMAIN_PERSON


def clean_links(raw, residents) -> dict[str, str]:
    """Keep links of residents who can be linked, one person to one resident."""
    links: dict[str, str] = {}
    for who, entity_id in (raw if isinstance(raw, dict) else {}).items():
        member = residents.get(who)
        if (
            member is not None
            and can_travel(member)
            and is_person(entity_id)
            and entity_id not in links.values()
        ):
            links[who] = entity_id
    return links


def refresh_returning(residents, now: float) -> None:
    """Keep those who are out, or only now coming in, fed and rested."""
    for member in residents:
        presence = member.family
        if presence and (presence.away or presence.returned == now):
            member.energy = max(member.energy, OUT_ENERGY)
            member.hunger = max(member.hunger, OUT_HUNGER)
            member.fun = max(member.fun, OUT_FUN)


def just_arrived(member, now: float) -> bool:
    """Whether this resident's own person has only now come home.

    They are the one arriving, so they are not the one to welcome (HA-05).
    """
    presence = member.family
    return bool(
        presence
        and presence.arrived is not None
        and now - presence.arrived < LEAVE_AFTER
    )


class FamilyMixin:
    """The saved links and the subscription that follows them."""

    def _sync_family(self) -> bool:
        """Drop links that no longer apply and hand each resident their presence."""
        residents = self.apartment.residents
        links = clean_links(self.family_links, residents)
        changed = links != self.family_links
        if changed:
            for who in self.family_links.keys() - links.keys():
                self._forget_dated(who)
            self.family_links = links
            self._watch_family()
        self._hand_out_presence()
        return changed

    def _hand_out_presence(self) -> None:
        for who, member in self.apartment.residents.items():
            if presence := self._presence.get(who):
                member.family = presence
            else:
                member.__dict__.pop("family", None)

    @callback
    def _stop_family(self) -> None:
        if self._family_listener:
            self._family_listener()
            self._family_listener = None

    @callback
    def _watch_family(self) -> None:
        """Observe every linked person from now; never from ``last_changed``."""
        self._stop_family()
        links = self.family_links
        now = dt_util.utcnow().timestamp()
        self._presence = {
            who: self._presence.get(who) or Presence()
            for who in links
            if who in self.apartment.residents
        }
        self._hand_out_presence()
        for who, presence in self._presence.items():
            presence.observe(read(self.hass.states.get(links[who])), now)
        if not links:
            return
        owners = {entity_id: who for who, entity_id in links.items()}

        @callback
        def changed(event):
            if self._family_listener is not unsubscribe:
                return
            presence = self._presence.get(owners[event.data["entity_id"]])
            if presence is None:
                return
            before = (presence.due(), presence.away)
            at = dt_util.utcnow().timestamp()
            presence.observe(read(event.data["new_state"]), at)
            if before != (presence.due(), presence.away):
                self._changed(at)

        unsubscribe = async_track_state_change_event(self.hass, list(owners), changed)
        self._family_listener = unsubscribe

    def _forget_departed(self) -> None:
        """Take back the open requests of whoever has left, leaving no time behind.

        Cancelling one would date it, and that date would be the departure.
        """
        gone = {
            who
            for who, member in self.apartment.residents.items()
            if member.family and member.family.away
        }
        kept = [
            request
            for request in self.requests
            if request["resident_id"] not in gone
            or request["state"] not in ACTIVE_STATES
        ]
        if len(kept) != len(self.requests):
            self.requests = kept
            self._world_dirty = True

    @callback
    def family_link_data(self) -> dict:
        """The links and the people they may be made to; for administrators only."""
        return {
            "links": dict(self.family_links),
            "candidates": [
                {"entity_id": state.entity_id, "name": state.name}
                for state in sorted(
                    self.hass.states.async_all(DOMAIN_PERSON),
                    key=lambda state: state.entity_id,
                )
            ],
        }

    @callback
    def async_set_family_link(self, resident_id: str, entity_id: str | None) -> None:
        """Link a resident to a person, or with no entity unlink them."""
        member = self.apartment.residents.get(resident_id)
        if member is None or not can_travel(member):
            raise HomeAssistantError("invalid_resident")
        if entity_id is not None and (
            not is_person(entity_id)
            or any(
                who != resident_id and linked == entity_id
                for who, linked in self.family_links.items()
            )
        ):
            raise HomeAssistantError("invalid_family_link")
        if self.family_links.get(resident_id) == entity_id:
            return
        # Nothing observed of one person carries over to another.
        self._presence.pop(resident_id, None)
        # What was recorded with times before the link goes with it (see
        # diagnostic_world.observe).
        self.decision_history.pop(resident_id, None)
        self._forget_dated(resident_id)
        links = dict(self.family_links)
        if entity_id is None:
            links.pop(resident_id, None)
        else:
            links[resident_id] = entity_id
        self.family_links = links
        self._watch_family()
        self._changed(dt_util.utcnow().timestamp())
        self.store.async_delay_save(self._storage_data, 1)
