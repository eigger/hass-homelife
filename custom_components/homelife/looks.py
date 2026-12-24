"""Screen-only looks: who may be called to one, and in which order they are chosen.

A look (a safety sensor, a plant, stuffy air, the memo board) only changes what screens
are shown: no plan, need, memory, journal or diagnostic history knows of it. A resident
takes one at a time, and the safety look comes before everything else.
"""

from typing import Any

from homeassistant.core import callback

from . import hazards, outings

# The idle things a person can be called away from.
IDLE = frozenset(
    (
        "rest",
        "sit",
        "play",
        "read",
        "window",
        "listen",
        "computer",
        "tv",
        "watch_game",
        "sweep",
    )
)
BUSY_KEYS = (
    "social_peer_id",
    "shared_step",
    "shared_id",
    "event_id",
    "ball_step",
    "pet_partner_id",
    "pet_care_step",
    "household_step",
    "exercise_step",
    "coping",
)


class LooksMixin:
    """Choose and show the screen-only looks of the residents about to be shown."""

    @callback
    def _stage_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Choose who reacts from the very plans that are shown, then show it.

        Nobody is picked for a look that a newer evaluation would hide. Each chooser
        skips those already taken: safety, then plants, then air, then the memo board.
        """
        self._start_looks(plans, now)
        self._start_plant_looks(plans, now)
        self._start_air_looks(plans, now)
        self._start_memo_looks(plans, now)
        self._show_plant_looks(plans, now)
        self._show_air_looks(plans, now)
        self._show_memo_looks(plans, now)
        self._show_looks(plans, now)

    def _free_for_look(self, plan: dict[str, Any], now: float) -> bool:
        """Whether a resident's plan can be interrupted for a short look."""
        member = self.apartment.residents[plan["id"]]
        return bool(
            member.kind.startswith("person_")
            and outings.at_home(member, now)
            and not hazards.asleep(plan)
            and plan["activity"] in IDLE
            and not any(plan.get(key) for key in BUSY_KEYS)
            and not plan["player"]["reaction"]
            and not (member.creative.goal and member.creative.goal.since_us is not None)
            and min(plan["needs"]["energy"], plan["needs"]["hunger"]) > 30
            and plan["id"] not in self._looks
        )

    def _shown_look(
        self, plan: dict[str, Any], look: dict[str, Any], **fields: Any
    ) -> dict[str, Any]:
        """The view of a resident as a look shows them, in place of their plan."""
        member = self.apartment.residents[plan["id"]]
        return {
            **self._member_view(member),
            **{key: plan[key] for key in ("player", "needs", "adaptation")},
            **look,
            "seat_index": None,
            "social_peer_id": None,
            "comfort": None,
            "coping": None,
            "daily_talk": None,
            "daily_story": None,
            "memory_recall": None,
            **fields,
        }
