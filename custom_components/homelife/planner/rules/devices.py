"""Responses to devices in the home."""

from ..const import VACUUM_HELP
from ..proposal import Proposal, SeatsView, Who
from ..tick import Tick


def vacuum_help(tick: Tick, who: Who, seats: SeatsView) -> Proposal | None:
    """Only the selected helper gives up their routine for a vacuum in error."""
    if who.help_robot is None:
        return None
    return Proposal("vacuum_help", VACUUM_HELP, who.room_id, who.help_robot.id)
