"""One short-lived proposal per home. Only the HA options flow can commit it."""

import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import uuid4

from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .const import CONF_DIAGNOSTICS, CONF_INTERACTIONS, DOMAIN
from .direct_play import throw_site
from .room_residents import INTERACTION_COOLDOWN


@dataclass(frozen=True)
class Proposal:
    """Keep the approval key and requester entirely outside the LLM response."""

    key: str
    owner: str
    revision: str
    expires: datetime
    target: dict

    def valid(self, room, now):
        return (
            now < self.expires
            and room.observation is not None
            and self.revision == room.observation.revision
        )


def preview(room, owner, args, now):
    """Resolve a target without advancing the world or reserving a ball."""
    sample = room.observation
    if args["revision"] != sample.revision:
        raise HomeAssistantError("revision_changed")
    if room.next_preview and now < room.next_preview:
        raise HomeAssistantError("rate_limited")
    room.next_preview = now + timedelta(seconds=5)
    plans = json.loads(sample.payload)["play_plans"]
    if "resident_id" in args:
        member = room.apartment.residents.get(args["resident_id"])
        if not member or member.id not in {p["id"] for p in plans}:
            raise HomeAssistantError("not_found")
        if (
            member.player_last_at is not None
            and now.timestamp() < member.player_last_at + INTERACTION_COOLDOWN
        ):
            raise HomeAssistantError("interaction_cooldown")
        target = {"action": "greet", "resident_id": member.id}
    else:
        site = throw_site(
            room.apartment,
            room._placed_lamp(),
            room.events.active,
            plans,
            args["room_id"],
            args["x"],
            args["y"],
            now.timestamp(),
        )
        if room._throw or not site:
            raise HomeAssistantError("ball_unavailable")
        target = {
            "action": "throw_ball",
            "resident_id": site["pet"],
            "ball_id": site["target"],
            "room_id": site["room"],
            "x": site["x"],
            "y": site["y"],
        }
    expires = now + timedelta(seconds=60)
    room.proposal = Proposal(uuid4().hex, owner, sample.revision, expires, target)
    return {**target, "status": "pending_approval", "expires_at": expires.isoformat()}


async def approve(hass, entry, key):
    """Recheck the requester after awaiting HA auth, then consume synchronously."""
    room = hass.data[DOMAIN]["room"]
    proposal = room.proposal if room else None
    if not proposal or proposal.key != key:
        return False
    user = await hass.auth.async_get_user(proposal.owner)
    if room.proposal is not proposal:
        return False
    room.proposal = None
    if not (
        user
        and user.is_active
        and user.is_admin
        and hass.data[DOMAIN]["room"] is room
        and entry.runtime_data is room
        and entry.options.get(CONF_DIAGNOSTICS) is True
        and entry.options.get(CONF_INTERACTIONS) is True
        and proposal.valid(room, dt_util.utcnow())
    ):
        return False
    target = proposal.target
    try:
        if target["action"] == "greet":
            room.async_interact_resident(target["resident_id"], "greet")
        else:
            room.async_throw_ball(
                target["room_id"],
                target["x"],
                target["y"],
                expected=(target["resident_id"], target["ball_id"]),
            )
    except HomeAssistantError:
        return False
    return True
