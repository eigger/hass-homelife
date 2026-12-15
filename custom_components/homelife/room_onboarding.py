"""First-run onboarding: a bidirectional check of the bound lamp.

While onboarding is running Mori is pinned in the bedroom, reading at the desk,
and his needs do not move. The final step, turning the lamp off with its real
switch, triggers the ordinary lights-out reaction once and hands Mori to the
normal decision loop.
"""

from dataclasses import dataclass
from enum import StrEnum

from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import Context, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .simulation import RESIDENT_ID

CONFIRM_SECONDS = 30


class OnboardingStep(StrEnum):
    """State of the bidirectional light check."""

    CONNECT = "connect"
    GAME_ON = "game_on"
    EXTERNAL_OFF = "external_off"
    DONE = "done"


@dataclass
class Onboarding:
    """Persistent onboarding state and the lamp's device binding."""

    state: OnboardingStep = OnboardingStep.CONNECT
    light_id: str | None = None


class OnboardingMixin:
    """Lamp binding and the light check that introduces the home."""

    @callback
    def async_bind(self, entity_id: str) -> None:
        """Select a supported lighting control and start its check."""
        self._validate_lighting_entity(entity_id)
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self.onboarding.light_id == entity_id:
            return
        self.onboarding.light_id = entity_id
        self.lamp_hidden = False
        self.onboarding.state = OnboardingStep.GAME_ON
        self._confirm_until = 0
        self._confirm_context = None
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    async def async_set_light(
        self, *, entity_id: str, turn_on: bool, context: Context
    ) -> None:
        """Send a single explicit light command and wait for state feedback."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        if self.onboarding.light_id is None or self.light not in (STATE_ON, STATE_OFF):
            raise HomeAssistantError("light_unavailable")
        if entity_id != self.onboarding.light_id:
            raise HomeAssistantError("light_changed")
        if self.light == (STATE_ON if turn_on else STATE_OFF):
            return
        verify_on = turn_on and self.onboarding.state == OnboardingStep.GAME_ON
        if verify_on:
            now = dt_util.utcnow().timestamp()
            if now < self._confirm_until:
                raise HomeAssistantError("light_busy")
            self._confirm_until = now + CONFIRM_SECONDS
            self._confirm_context = context.id
        self._command_running = True
        try:
            await self._async_set_lighting_entity(entity_id, turn_on, context)
        except BaseException:
            if verify_on:
                self._confirm_until = 0
                self._confirm_context = None
            raise
        finally:
            self._command_running = False

    def _onboarding_pinned(self, member) -> bool:
        """Whether this resident is held at the desk during the light check."""
        return member.id == RESIDENT_ID and self.onboarding.state in (
            OnboardingStep.GAME_ON,
            OnboardingStep.EXTERNAL_OFF,
        )

    @callback
    def _onboarding_resume(self) -> bool:
        """Restart the external-off wait when the lamp is already off after a restart."""
        if (
            self.onboarding.state == OnboardingStep.EXTERNAL_OFF
            and self.light == STATE_OFF
        ):
            self.onboarding.state = OnboardingStep.GAME_ON
            return True
        return False

    def _update_onboarding(
        self, event, previous: str, old: str, new: str, now: float
    ) -> None:
        """Advance the light check from an observed change of the bound lamp."""
        onboarding = self.onboarding
        if onboarding.state == OnboardingStep.GAME_ON and new == STATE_ON:
            if previous != STATE_ON and now <= self._confirm_until:
                # Some lights report hardware feedback without the caller's context.
                if self._confirm_context in (
                    event.context.id,
                    event.context.parent_id,
                ) or (not event.context.user_id and not event.context.parent_id):
                    onboarding.state = OnboardingStep.EXTERNAL_OFF
                self._confirm_context = None
                self._confirm_until = 0
        elif onboarding.state == OnboardingStep.EXTERNAL_OFF and new == STATE_OFF:
            if previous == old == STATE_ON:
                onboarding.state = OnboardingStep.DONE
            elif previous != STATE_OFF:
                onboarding.state = OnboardingStep.GAME_ON
