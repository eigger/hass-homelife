"""The order of the rules. The first answer stands."""

from dataclasses import replace

from .proposal import Proposal, SeatsView, Who
from .rules import (
    comfort,
    devices,
    fixed,
    hobbies,
    hygiene,
    leisure,
    meals,
    sleep,
    urgent,
)
from .tick import Tick

# A complete turn always ends with a leisure proposal if nothing else is due.
RULES = (
    fixed.onboarding,
    fixed.reaction,
    fixed.outing,
    sleep.urgent,
    sleep.nap,
    urgent.food,
    urgent.fun,
    comfort.climate,
    sleep.dark,
    devices.vacuum_help,
    sleep.routine,
    meals.routine,
    meals.continuing_coffee,
    hygiene.toilet,
    hygiene.wash,
    hygiene.mirror,
    devices.welcome,
    devices.appliance,
    devices.notice,
    devices.shared_event,
    devices.ambient,
    hobbies.library_book,
    leisure.propose,
)


def first(tick: Tick, who: Who, seats: SeatsView, *, vacuum=None) -> Proposal | None:
    """The answer of the first rule that has one."""
    for rule in RULES:
        # Until device inputs are gathered, query the vacuum only at its turn.
        if rule is devices.vacuum_help and vacuum is not None:
            who = replace(who, help_robot=vacuum(who))
        if (found := rule(tick, who, seats)) is not None:
            return found
    return None
