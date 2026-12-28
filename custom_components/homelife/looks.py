"""Screen-only looks: who may be called to one, and in which order they are chosen.

A look (a safety sensor, a plant, stuffy air, the memo board) only changes what screens
are shown: no plan, need, memory, journal or diagnostic history knows of it. A resident
takes one at a time, and the safety look comes before everything else.

A new look adds a ``_start_..._looks`` chooser, its ``_..._view`` and its dictionary of
looks to the three lists here. Views are made from the plans as they were evaluated and
only one is applied to each resident, so no look or mark can hide another.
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

        Nobody is picked for a look that a newer evaluation would hide. Choosers and
        views are in order of priority: safety, plants, air, the memo board, the meter, the pets
        at their feeder and litter box, a visitor in the yard, the birds' nest, then a
        pet watching the mower.
        """
        for start in (
            self._start_looks,
            self._start_plant_looks,
            self._start_air_looks,
            self._start_memo_looks,
            self._start_meter_looks,
            self._start_pet_looks,
            self._start_mower_looks,
        ):
            start(plans, now)
        self._show_looks(plans, now)
        # Last, around where everybody else is shown (SUN-01).
        self._show_sun_naps(plans, now)

    def _show_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Apply only the looks already chosen by the server to an outgoing plan."""
        # Who watches a visitor or the nest was chosen on the server clock.
        views = (
            *self._earlier_views(),
            self._visitor_view,
            self._nest_look_view,
            self._mower_look_view,
        )
        for index, plan in enumerate(plans):
            shown = next(filter(None, (view(plan, now) for view in views)), None)
            # What only marks an ordinary plan goes on those with no look of their own.
            plans[index] = shown or self._air_hold_view(plan)

    def _earlier_views(self):
        """The looks that are shown before a visitor's watcher, in order."""
        return (
            self._hazard_view,
            self._plant_view,
            self._air_view,
            self._memo_view,
            self._meter_view,
            self._pet_look_view,
        )

    def _taken_for_look(self, now: float) -> set[str]:
        """Who something shown already has, so that nothing else asks for them.

        Every chooser of a display (looks, visitors, sun naps, the yard, photos) asks
        this one question before it calls somebody.
        """
        return self._called_by_look(now) | self._eating(now)

    def _called_by_look(self, now: float) -> set[str]:
        """Who already has a look."""
        return {
            who
            for looks in (
                self._looks,
                self._plant_looks,
                self._air_looks,
                self._memo_looks,
                self._meter_looks,
                self._pet_looks,
                self._mower_looks,
                self._visitor_looks,
                self._nest_looks,
            )
            for who, look in looks.items()
            if now < look["until"]
        }

    def _available_for_pet_look(self, plan: dict[str, Any], now: float) -> bool:
        """Whether a chooser may call this pet to a new look."""
        return plan["id"] not in self._taken_for_look(now) and self._free_for_pet_look(
            plan, now
        )

    def _available_for_look(self, plan: dict[str, Any], now: float) -> bool:
        """Whether a chooser may call this resident to a new look."""
        return plan["id"] not in self._taken_for_look(now) and self._free_for_look(
            plan, now
        )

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
