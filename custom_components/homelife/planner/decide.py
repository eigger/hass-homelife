"""The order of the rules. The first answer stands."""

from .proposal import Proposal, SeatsView, Who
from .rules import comfort, fixed, urgent
from .tick import Tick

# The only place the priority is written. What no rule here answers is still
# decided by the rest of the old decision function.
RULES = (
    fixed.onboarding,
    fixed.reaction,
    fixed.outing,
    urgent.sleep,
    urgent.food,
    urgent.fun,
    comfort.climate,
)


def first(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """The answer of the first rule that has one."""
    return next(
        (found for rule in RULES if (found := rule(tick, who, seats)) is not None),
        None,
    )
