"""A snack handed to a resident (PLAY-05).

The gift is an overlay on whatever the resident is doing: it never plans an activity, so it is no
meal and leaves hunger, habits and the next meal alone. It waits while the hands are busy, and it
starts and ends only on the server's normal tick or a command; reading only shows it.
"""

from hashlib import sha256

from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from . import hazards, outings
from .const import MAX_RESIDENTS, PET_KINDS
from .looks import BUSY_KEYS
from .room_relationship import local_date
from .stories import finite

PEOPLE_SNACKS = ("cookie", "fruit", "tea")
SNACKS = (*PEOPLE_SNACKS, "pet_treat", "battery")
SNACK_SECONDS = 13
# Somebody who is full takes it, looks at it and says they will have it later.
KEEP_SECONDS = 8
FULL_HUNGER = 85
DAILY_SNACKS = 3
SNACK_FUN = 5
# A gift nobody found a free moment for is put away without a word.
WAIT_LIMIT = 6 * 3600
_QUIET = ("rest", "sit", "fresh_air", "window", "tv", "music_nod")


def snacks_for(kind: str) -> tuple[str, ...]:
    """What may be handed to this kind of resident."""
    if kind in PET_KINDS:
        return ("pet_treat",)
    return ("battery",) if kind == "robot" else PEOPLE_SNACKS


def favorite_snack(resident_id: str, kind: str) -> str:
    """One favourite each, fixed by who they are."""
    choices = snacks_for(kind)
    return choices[sha256(resident_id.encode()).digest()[2] % len(choices)]


def clean_treat(raw) -> dict | None:
    """Keep the usable parts of one resident's saved row."""
    if not isinstance(raw, dict):
        return None
    row = {}
    if raw.get("known") is True:
        row["known"] = True
    date, count = raw.get("date"), raw.get("count")
    if isinstance(date, str) and len(date) == 10 and type(count) is int:
        row.update(date=date, count=max(0, min(DAILY_SNACKS, count)))
    gift = raw.get("gift")
    if isinstance(gift, dict) and gift.get("kind") in SNACKS:
        given = finite(gift.get("given"))
        start = finite(gift.get("start"))
        if given is not None:
            row["gift"] = {
                "kind": gift["kind"],
                "given": given,
                "start": start,
                "full": gift.get("full") is True,
                "kept": gift.get("kept") is True,
            }
    return row or None


def _length(gift: dict) -> int:
    return KEEP_SECONDS if gift["full"] else SNACK_SECONDS


class SnacksMixin:
    """Hand over a snack, wait for free hands and show it being eaten."""

    def _restore_treats(self, raw) -> None:
        rows = raw.items() if isinstance(raw, dict) else ()
        self._treats = {
            who: row
            for who, value in list(rows)[:MAX_RESIDENTS]
            if who in self.apartment.residents and (row := clean_treat(value))
        }

    def _treats_data(self) -> dict:
        return {
            who: row
            for who, row in self._treats.items()
            if who in self.apartment.residents
        }

    def _snack_urgent(self, view: dict) -> bool:
        """Whether something more pressing than a snack is going on."""
        who = view["id"]
        member = self.apartment.residents[who]
        return bool(
            (self._plan and who in self._plan[1])
            or self._onboarding_pinned(member)
            or view.get("coping")
            or any(
                hazard["room_id"] == view["current_room_id"]
                for hazard in self.notice_state["hazards"].values()
            )
        )

    def _snack_ready(self, view: dict, now: float) -> bool:
        """Whether this resident's hands and attention are free right now."""
        who = view["id"]
        member = self.apartment.residents[who]
        pet = member.kind in PET_KINDS
        nap = self._sun_naps.get(who)
        return not (
            view.get("away")
            or hazards.asleep(view)
            # A nap in the sun is laid over the plan only when it is shown.
            or (nap and nap["at"] and self._may_sunbathe(view, now))
            or view["activity"] == "tired_rest"
            or view["activity"] not in (_QUIET + ("play",) if pet else _QUIET)
            or view.get("idle_step") not in (None, "floor_sit")
            # A pet and Mori take it off the floor, so not from up on a piece.
            or ((pet or member.kind == "mori") and view.get("furniture_id"))
            or any(view.get(key) for key in (*BUSY_KEYS, "listening_to", "sun_spot"))
            or self._posing(who, now)
            or (view.get("player") or {}).get("reaction")
            or (
                self._throw
                and self._throw["pet"] == who
                and self._throw["started"] <= now < self._throw["ends"]
            )
            or (member.creative.goal and member.creative.goal.since_us is not None)
            or who in self._called_by_look(now)
            or self._snack_urgent(view)
        )

    def _eating(self, now: float) -> set[str]:
        """Who has a snack in front of them (part of ``_taken_for_look``)."""
        return {
            who
            for who, row in self._treats.items()
            if (gift := row.get("gift"))
            and gift["start"] is not None
            and gift["start"] <= now < gift["start"] + _length(gift)
        }

    def _posing(self, who: str, now: float) -> bool:
        """Whether a photo is holding this resident's attention."""
        return bool(
            self._photo_deadline(now) is not None and who in self._live_photo["poses"]
        )

    @callback
    def async_give_snack(self, resident_id: str, snack: str) -> dict:
        """Hand a snack over; it controls no device and changes no routine."""
        now = dt_util.utcnow().timestamp()
        member = self.apartment.residents.get(resident_id)
        if member is None:
            raise HomeAssistantError("invalid_resident")
        if snack not in snacks_for(member.kind):
            raise HomeAssistantError("invalid_snack")
        if not outings.at_home(member, now):
            raise HomeAssistantError("snack_away")
        views = self.snapshot(now)["apartment"]["residents"]
        view = next(item for item in views if item["id"] == resident_id)
        if view.get("away"):
            raise HomeAssistantError("snack_away")
        if hazards.asleep(view) or view["activity"] == "tired_rest":
            raise HomeAssistantError("snack_asleep")
        if self._snack_urgent(view):
            raise HomeAssistantError("snack_urgent")
        row = self._treats.get(resident_id, {})
        if "gift" in row:
            raise HomeAssistantError("snack_already")
        today = local_date(now)
        # A clock that went back does not hand out the day's snacks again.
        if row.get("date", "") < today:
            row = {**row, "date": today, "count": 0}
        if row["count"] < DAILY_SNACKS:
            row["count"] += 1
            member.fun = min(100, member.fun + SNACK_FUN)
        ready = self._snack_ready(view, now)
        full = member.hunger >= FULL_HUNGER
        row["gift"] = {
            "kind": snack,
            "given": now,
            "start": now if ready else None,
            "full": ready and full,
            "kept": False,
        }
        self._treats[resident_id] = row
        if ready:
            self._wake_by(now + _length(row["gift"]))
        self._changed(now)
        return {"waiting": not ready, "full": full}

    def _advance_snacks(self, now: float, plans: list[dict]) -> bool:
        """Start, pause or finish gifts from the plans of this tick."""
        if not self._treats:
            return False
        guests = self._yard_guests(now)
        views = {
            view["id"]: view
            for view in [
                *(plan for plan in plans if plan["id"] not in guests),
                *self._yard_views(now),
            ]
        }
        changed = False
        for who, row in list(self._treats.items()):
            member = self.apartment.residents.get(who)
            if member is None:
                del self._treats[who]
                changed = True
                continue
            if (gift := row.get("gift")) is None:
                continue
            if not -60 <= now - gift["given"] < WAIT_LIMIT:
                del row["gift"]
                changed = True
                continue
            view = views.get(who)
            ready = (
                view is not None
                and outings.at_home(member, now)
                and self._snack_ready(view, now)
            )
            start = gift["start"]
            if start is not None:
                if start <= now and now >= start + _length(gift):
                    if gift["full"]:
                        gift.update(start=None, full=False, kept=True)
                    else:
                        if gift["kind"] == favorite_snack(who, member.kind):
                            row["known"] = True
                        del row["gift"]
                    changed = True
                elif not ready or start > now:
                    gift.update(start=None, full=False)
                    changed = True
            elif ready and not (gift["kept"] and member.hunger >= FULL_HUNGER):
                gift.update(
                    start=now,
                    full=not gift["kept"] and member.hunger >= FULL_HUNGER,
                )
                self._wake_by(now + _length(gift))
                changed = True
        return changed

    def _snack_deadlines(self, now: float) -> list[float]:
        return [
            gift["start"] + _length(gift)
            for row in self._treats.values()
            if (gift := row.get("gift")) and gift["start"] is not None
        ]

    def _show_snacks(self, views: list[dict], now: float) -> None:
        """Annotate the views; only residents who were ever given one get a field."""
        for view in views:
            who = view["id"]
            row = self._treats.get(who)
            if row is None or who not in self.apartment.residents:
                continue
            kind = self.apartment.residents[who].kind
            gift = row.get("gift")
            shown = bool(
                gift
                and gift["start"] is not None
                and gift["start"] <= now < gift["start"] + _length(gift)
                and self._snack_ready(view, now)
            )
            if shown:
                view["snack"] = {
                    "kind": gift["kind"],
                    "at": gift["start"],
                    "until": gift["start"] + _length(gift),
                    "full": gift["full"],
                    "liked": gift["kind"] == favorite_snack(who, kind),
                }
            treats = {}
            if gift and not shown:
                treats["waiting"] = True
            if row.get("known") and kind not in PET_KINDS and kind != "robot":
                treats["favorite"] = favorite_snack(who, kind)
            if treats:
                view["treats"] = treats
