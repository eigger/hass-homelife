"""Bounded evidence from a single normal plan, independent of game state."""

from dataclasses import dataclass, field

from .media import stored

MAX_CHECKS = 16
MAX_DECISIONS = 8
_PLAN_FIELDS = (
    "activity",
    "idle_step",
    "current_room_id",
    "furniture_id",
    "opening_id",
    "seat_index",
    "ball_step",
    "ball_partner_id",
    "shared_step",
    "shared_peer_id",
    "pet_step",
    "pet_partner_id",
    "pet_care_step",
    "social_peer_id",
    "event_id",
    "event_role",
)


@dataclass(slots=True)
class Decision:
    """Collect only observed branches and changes, in execution order."""

    order: int
    checks: list[dict] = field(default_factory=list)
    truncated: bool = False
    display_override: dict | None = None
    plan: dict = field(default_factory=dict)

    def record(self, reason, **details):
        if "previous_activity" in details:
            details["previous_activity"] = stored(details["previous_activity"])
        if len(self.checks) < MAX_CHECKS:
            self.checks.append({"reason": reason, **details})
        else:
            self.truncated = True

    def choice(self, reason, activity, item):
        """Retain the branch that first chose or subsequently changed a target."""
        activity = stored(activity)
        target = item.id if item else None
        if (activity, target) != (
            self.plan.get("activity"),
            self.plan.get("furniture_id"),
        ):
            self.record(reason, activity=activity, target_id=target)
            self.plan.update(activity=activity, furniture_id=target)

    def checkpoint(self, reason, view):
        current = {key: view.get(key) for key in _PLAN_FIELDS}
        current["activity"] = stored(current["activity"])
        changes = {k: v for k, v in current.items() if v != self.plan.get(k)}
        if changes:
            self.record(reason, **changes)
            self.plan = current

    def export(self, who, revision, at):
        return {
            "resident_id": who,
            "decision_id": f"{revision}-{self.order}",
            "decided_at": at,
            "evaluation_order": self.order,
            "checks": self.checks,
            "truncated": self.truncated,
            "selected": self.plan["activity"],
            "plan": self.plan,
            "display_override": self.display_override,
            "browser_motion": "not_observed",
        }


def checkpoint(decisions, reason, plans):
    """Keep the final plan even if earlier checks exhausted the budget."""
    if decisions is not None:
        for view in plans:
            decisions[view["id"]].checkpoint(reason, view)
