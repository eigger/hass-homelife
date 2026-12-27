"""Judgements more than one rule, or a rule and the old function, share."""

from ..choice import LEISURE_ACTIVITIES
from ..const import PET_KINDS


def armchair_activity(item, member) -> str:
    """Calm residents read in an armchair, everyone else (pets too) sits back."""
    if item.kind == "armchair" and member.personality == "calm":
        return "read" if member.kind not in PET_KINDS else "sit"
    return LEISURE_ACTIVITIES[item.kind]


def sipping(machine, items):
    return machine is not None and machine in items
