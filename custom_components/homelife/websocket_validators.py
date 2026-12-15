"""Numeric validators for HomeLife WebSocket commands."""

import math

import voluptuous as vol


def strict_int(value):
    """Accept a real integer only; a JSON true or false is not a number here."""
    if type(value) is not int:
        raise vol.Invalid("expected int")
    return value


def strict_float(value):
    """Accept a real, finite number as a float; JSON true or false is not one."""
    if type(value) not in (int, float) or not math.isfinite(value):
        raise vol.Invalid("expected float")
    return float(value)
