"""Transient, household-only welcome. No arrival history is serialized."""

from dataclasses import dataclass

from homeassistant.core import State

from .requests_rules import presence_from_state

ACTIONS = ("welcome_home", "pet_welcome")
AWAY_SECONDS = 600
SETTLE_SECONDS = 30
COOLDOWN = 1800
DURATION = 20


@dataclass(slots=True)
class Welcome:
    """Track only continuous, known absence and a directly observed return."""

    away: float | None = None
    pending: float | None = None
    until: float | None = None
    ready: float = 0
    cast: set[str] | None = None

    @staticmethod
    def read(state: State | None) -> bool | None:
        """HA 2026.9.3 and 2026.10.4: zones count people, person can name a zone."""
        if state is None:
            return None
        domain, value = state.domain, state.state
        if domain == "zone" and not value.isdecimal():
            return None
        if domain in ("binary_sensor", "group") and value not in (
            ("on", "off")
            if domain == "binary_sensor"
            else ("on", "off", "home", "not_home")
        ):
            return None
        return presence_from_state(domain, value)

    @property
    def deadline(self) -> float | None:
        return self.pending if self.pending is not None else self.until

    def observe(self, old: bool | None, new: bool | None, now: float) -> None:
        if new is True and old is True:
            return
        start = self.away
        self.pending = self.until = self.away = self.cast = None
        if new is False:
            self.away = start if old is False and start is not None else now
        elif (
            new is True
            and old is False
            and start is not None
            and now - start > AWAY_SECONDS
            and now >= self.ready
        ):
            self.pending = now + SETTLE_SECONDS

    def confirm(self, now: float, home: bool | None) -> None:
        if self.pending is None or now < self.pending:
            return
        due, self.pending = self.pending, None
        if home is True and now < due + DURATION:
            self.until = due + DURATION
            self.ready = due + COOLDOWN

    def active(self, now: float) -> bool:
        return self.until is not None and now < self.until

    def lock(self, plans: list[dict], now: float) -> None:
        """Freeze participants on the confirming tick. Reads never recruit others."""
        if not self.active(now):
            self.until = self.cast = None
        elif self.cast is None:
            self.cast = {p["id"] for p in plans if p["activity"] in ACTIONS}
