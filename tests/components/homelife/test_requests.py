"""Residents asking for a change: gates, safety, the state machine and the API."""

from dataclasses import replace
from datetime import UTC, datetime
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import ServiceRegistry
from homeassistant.util import dt as dt_util

from custom_components.homelife import feelings, safety
from custom_components.homelife import requests_rules as rules
from custom_components.homelife.apartment import (
    Apartment,
    CeilingLight,
    Furniture,
    Opening,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_perception import Reading

from .helpers import DOMAIN


async def _command(client, type_, **data):
    """Send a HomeLife command (some have a field named ``action``)."""
    await client.send_json_auto_id({"type": f"{DOMAIN}/{type_}", **data})
    return await client.receive_json()


BASE = 1_767_268_800  # 2026-01-01 12:00 UTC, a multiple of the routine step.
SOCIABLE = {
    "sociability": 0.9,
    "activity": 0.3,
    "sensitivity": 0.8,
    "independence": 0.1,
    "curiosity": 0.5,
}
HOMEBODY = {
    "sociability": 0.1,
    "activity": 0.3,
    "sensitivity": 0.8,
    "independence": 0.9,
    "curiosity": 0.5,
}


# --------------------------------------------------------------------------- pure


def _situation(**changes):
    base = rules.Situation(
        kind="heat",
        level=80.0,
        since=BASE - 2000,
        now=BASE,
    )
    return replace(base, **changes)


@pytest.mark.parametrize(
    ("changes", "reason"),
    [
        ({}, None),
        ({"catching_up": True}, "catching_up"),
        ({"pinned": True}, "pinned"),
        ({"awake": False}, "asleep"),
        ({"level": 10.0}, "no_feeling"),
        ({"since": BASE - 1199}, "too_short"),
        ({"since": None}, "too_short"),
        ({"household_prefers": True}, "household_prefers"),
        ({"coping_tried": False}, "no_coping"),
        ({"device": False}, "no_device"),
        ({"reading_real": False}, "bad_reading"),
        ({"already_met": True}, "already_met"),
        ({"quiet": True}, "quiet_hours"),
        ({"present": False}, "away"),
        ({"house_used": 3}, "house_limit"),
        ({"resident_used": 1}, "resident_limit"),
        ({"last_of_kind": BASE - 3 * 3600 + 1}, "cooldown"),
        ({"active_kind": True}, "kind_active"),
        ({"active_resident": True}, "resident_active"),
    ],
)
def test_each_gate_blocks_on_its_own(changes, reason):
    """Every gate must hold; any one failing prevents a request."""
    assert rules.gate_failure(_situation(**changes)) == reason


def test_minimum_durations_per_kind():
    """Temperature waits 20 minutes, light 3 minutes, the rest 15 minutes."""
    for kind, seconds in (
        ("heat", 1200),
        ("cool", 1200),
        ("light_up", 180),
        ("light_down", 900),
        ("sunlight", 900),
        ("music", 900),
    ):
        short = _situation(kind=kind, since=BASE - seconds + 1)
        enough = _situation(kind=kind, since=BASE - seconds)
        assert rules.gate_failure(short) == "too_short"
        assert rules.gate_failure(enough) is None
    assert rules.gate_failure(_situation(last_of_kind=BASE - 3 * 3600)) is None


def test_score_threshold_and_deterministic_choice():
    """R scales with discomfort, neediness and expected accept; choice is stable."""
    needy = rules.score(80, 0.1, 0.6)
    assert needy == pytest.approx(0.8 * 0.9 * 0.6)
    loner = rules.score(80, 0.9, 0.6)
    assert rules.is_candidate(needy) and not rules.is_candidate(loner)
    assert rules.score(80, 0.1, 0.3) < needy
    # A relationship factor of 1 for now.
    assert rules.score(50, 0.5, 0.6, 1.0) == rules.score(50, 0.5, 0.6)
    # Not every candidate asks: a weak one is chosen only for some episodes.
    weak = rules.SCORE_THRESHOLD + 0.01
    picks = [rules.is_chosen(f"a:heat:{episode}", weak) for episode in range(200)]
    assert 0 < sum(picks) < 200
    assert picks == [rules.is_chosen(f"a:heat:{e}", weak) for e in range(200)]
    assert all(rules.is_chosen(f"a:heat:{e}", 5.0) for e in range(20))


def test_consider_reports_why():
    """The decision carries the gate, the score and the choice."""
    blocked = rules.consider(_situation(quiet=True), 0.1, 0.6, "k")
    assert (blocked.blocked, blocked.request) == ("quiet_hours", False)
    reserved = rules.consider(_situation(), 0.9, 0.6, "k")
    assert reserved.blocked is None and not reserved.candidate
    assert not reserved.request
    assert rules.consider(_situation(), 0.1, 0.6, "k").request


def test_message_variant_follows_traits():
    """Outgoing, reliant characters ask plainly; reserved ones hesitate."""
    assert rules.message_variant(SOCIABLE) == "direct"
    assert rules.message_variant(HOMEBODY) == "hesitant"


def test_quiet_hours_windows_and_settings():
    """The window wraps midnight; equal bounds mean never quiet; bad input is fixed."""
    quiet = ("23:00", "08:00")
    assert rules.in_quiet_hours(23 * 60, quiet)
    assert rules.in_quiet_hours(0, quiet)
    assert rules.in_quiet_hours(7 * 60 + 59, quiet)
    assert not rules.in_quiet_hours(8 * 60, quiet)
    assert not rules.in_quiet_hours(12 * 60, quiet)
    assert rules.in_quiet_hours(13 * 60, ("12:00", "14:00"))
    assert not rules.in_quiet_hours(3 * 60, ("00:00", "00:00"))
    assert rules.clean_settings(None) == rules.default_settings()
    cleaned = rules.clean_settings(
        {"quiet_hours": ["25:00", "x"], "daily_limit": 99, "presence_entity": "light.x"}
    )
    assert cleaned == {**rules.default_settings(), "daily_limit": 10}
    assert (
        rules.clean_settings({"presence_entity": "person.me"})["presence_entity"]
        == "person.me"
    )


def test_presence_states():
    """Only a clear answer from the chosen entity counts."""
    assert rules.presence_from_state("person", "home") is True
    assert rules.presence_from_state("person", "work") is False
    assert rules.presence_from_state("binary_sensor", "on") is True
    assert rules.presence_from_state("zone", "2") is True
    assert rules.presence_from_state("zone", "0") is False
    assert rules.presence_from_state("person", "unavailable") is None


def test_purpose_predicates():
    """Each kind is settled only by the state of the real world."""
    heat = rules.make_purpose("heat", temperature=18.0, bound=19.0)
    met = rules.purpose_met
    assert not met("heat", heat, rules.Observation(temperature=18.9))
    assert met("heat", heat, rules.Observation(temperature=19.0))
    assert met("heat", heat, rules.Observation(hvac_action="heating", setpoint=20))
    assert not met("heat", heat, rules.Observation(hvac_action="heating", setpoint=18))
    assert not met("heat", heat, rules.Observation(hvac_action="idle", setpoint=24))
    cool = rules.make_purpose("cool", temperature=29.0, bound=26.0)
    assert met("cool", cool, rules.Observation(temperature=28.0))
    assert not met("cool", cool, rules.Observation(temperature=28.5))
    assert met("cool", cool, rules.Observation(hvac_action="cooling", setpoint=25))
    assert met("cool", cool, rules.Observation(fan_on=True))
    assert met("light_up", rules.make_purpose("light_up"), rules.Observation(lit=True))
    assert not met("light_up", rules.make_purpose("light_up"), rules.Observation())
    down = rules.make_purpose("light_down", brightness=200)
    assert met("light_down", down, rules.Observation(lit=False))
    assert met("light_down", down, rules.Observation(lit=True, brightness=100))
    assert not met("light_down", down, rules.Observation(lit=True, brightness=180))
    assert met(
        "sunlight", rules.make_purpose("sunlight"), rules.Observation(curtain_open=True)
    )
    assert met("music", rules.make_purpose("music"), rules.Observation(playing=True))
    assert not met(
        "music", rules.make_purpose("music"), rules.Observation(playing=False)
    )


def test_timeouts_and_defer_choices():
    """Accepted requests get 20 minutes (40 for climate); tonight is capped at 3 hours."""
    assert rules.verify_window("light_up") == 1200
    assert rules.verify_window("heat") == rules.verify_window("cool") == 2400
    assert rules.defer_deadline("30m", 100, 0) == 1900
    assert rules.defer_deadline("1h", 100, 0) == 3700
    assert rules.defer_deadline("tonight", 100, 5000) == 5000
    assert rules.defer_deadline("tonight", 100, 100 + 5 * 3600) == 100 + 3 * 3600
    assert rules.defer_deadline("tonight", 100, 50) == 1900


def test_desire_levels():
    """Desires follow energy and the hour, the sky and fondness, boredom and fondness."""
    assert rules.light_down_level(30, 22) > rules.LEVEL_ON
    assert rules.light_down_level(30, 14) == 0
    assert rules.light_down_level(90, 22) == 0
    sun = {"above_horizon": True, "elevation": 40}
    assert rules.bright_day(sun, "sunny")
    assert not rules.bright_day(sun, "rainy")
    assert not rules.bright_day({"above_horizon": True, "elevation": 5}, "sunny")
    assert not rules.bright_day(None, "sunny")
    assert rules.sunlight_level(0.8, True) > rules.LEVEL_ON
    assert rules.sunlight_level(0.8, False) == 0
    assert rules.music_level(0.8, 20) > rules.LEVEL_ON
    assert rules.music_level(0.8, 80) == 0


def test_purpose_gone_conditions():
    """Any of these makes the request moot."""
    assert not rules.purpose_gone(rules.Standing())
    for change in (
        {"resident_exists": False},
        {"asleep": True},
        {"pinned": True},
        {"feeling": False},
        {"away_seconds": rules.AWAY_GRACE},
        {"device_ok": False},
    ):
        assert rules.purpose_gone(rules.Standing(**change))
    assert not rules.purpose_gone(rules.Standing(away_seconds=rules.AWAY_GRACE - 1))


def test_safety_policy_is_fixed_in_code():
    """Dangerous domains are never eligible, whatever has been opted in."""
    for domain in ("lock", "alarm_control_panel", "siren", "valve", "camera"):
        assert not safety.domain_requestable(domain)
        assert safety.eligible_kinds("furniture:x", domain) == ()
    for device_class in ("garage", "gate", "door"):
        assert not safety.domain_requestable("cover", device_class)
        assert safety.eligible_kinds("opening:x", "cover", device_class, "window") == ()
    assert not safety.domain_requestable("vacuum")
    assert not safety.domain_requestable("humidifier")
    assert safety.eligible_kinds("furniture:x", "climate") == ("heat", "cool")
    assert safety.eligible_kinds("furniture:x", "media_player") == ("music",)
    assert safety.eligible_kinds("furniture:x", "fan") == ("cool", "ventilate")
    assert safety.eligible_kinds("opening:x", "cover", "curtain", "window") == (
        "sunlight",
    )
    assert safety.eligible_kinds("opening:x", "cover", None, "entry_door") == ()
    assert safety.eligible_kinds("furniture:x", "light") == ("light_up", "light_down")
    # A plain switch could drive anything: only fixtures and lamps count as lighting.
    assert safety.eligible_kinds("furniture:x", "switch", None, "tv") == ()
    assert safety.eligible_kinds("light:x", "switch") == ("light_up", "light_down")
    assert safety.eligible_kinds("furniture:x", "switch", None, "floor_lamp")
    assert safety.eligible_kinds("garage", "light") == ()
    assert not safety.allowed(
        "furniture:x", "heat", {"furniture:x": ["music"]}, "climate"
    )
    assert safety.allowed("furniture:x", "heat", {"furniture:x": ["heat"]}, "climate")
    assert safety.clean_requestable(
        {"furniture:a": ["heat", "bogus"], "x:b": ["heat"], "light:c": "heat"}
    ) == {"furniture:a": ["heat"]}


# ------------------------------------------------------------------- state machine


def _at(freezer, seconds):
    """Move the clock to this timestamp and return it."""
    freezer.move_to(datetime.fromtimestamp(seconds, UTC))
    return float(seconds)


class House:
    """A one-room house where a resident can ask about the air conditioner."""

    def __init__(self, hass, monkeypatch, freezer, traits=SOCIABLE, people=("a",)):
        self.hass, self.freezer = hass, freezer
        self.runtime = RoomRuntime(hass)
        self.runtime.store.async_delay_save = lambda *args, **kwargs: None
        residents = [
            ResidentMember(
                rid,
                rid,
                "person_casual",
                "home",
                needs_updated_at=BASE,
                personality="calm",
                traits=traits if rid == "a" else HOMEBODY,
            )
            for rid in people
        ]
        self.runtime.apartment = Apartment(
            spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
            doors=[],
            furniture={
                "ac": Furniture("ac", "home", "air_conditioner", 30, 30),
                "sofa": Furniture("sofa", "home", "sofa", 60, 60),
            },
            bindings={"furniture:ac": "climate.ac"},
            residents={member.id: member for member in residents},
            requestable={"furniture:ac": ["heat", "cool"]},
        )
        self.runtime.request_settings["quiet_hours"] = ["00:00", "00:00"]
        self.temps = {"home": 14.0}
        monkeypatch.setattr(
            self.runtime,
            "_room_temperature_readings",
            lambda now: {
                room: Reading(value, "real", 0.0, True)
                for room, value in self.temps.items()
            },
        )
        monkeypatch.setattr(self.runtime, "_weather_condition", lambda: "cloudy")
        self.ac("off", "idle", 19)
        self.now = _at(freezer, BASE)

    def ac(self, state="off", action="idle", setpoint=19):
        self.hass.states.async_set(
            "climate.ac", state, {"hvac_action": action, "temperature": setpoint}
        )

    def run(self, seconds, step=60):
        """Live ticks: the world advances, then requests settle and may be created."""
        end = self.now + seconds
        while self.now < end:
            self.now = _at(self.freezer, min(end, self.now + step))
            self.runtime._advance_world(self.now)
            self.runtime._update_requests(self.now)
        return self.requests()

    def requests(self, *states):
        found = self.runtime.requests
        return [r for r in found if not states or r["state"] in states]

    def one(self):
        [request] = self.runtime.requests
        return request

    def asked(self):
        """Run until the cold resident asks for warmth."""
        self.run(1500)
        return self.one()

    def marginal(self):
        """A room only just too cold, so that a small warming makes it comfortable."""
        member = self.runtime.apartment.residents["a"]
        member.expected_accept["heat"] = 1.0
        low, _high = feelings.comfort_band(member.preferences)
        self.temps["home"] = round(low - 0.9, 2)
        return low


@pytest.fixture
def house(hass, monkeypatch, freezer):
    """A cold room with a sociable resident and an opted-in air conditioner."""
    return House(hass, monkeypatch, freezer)


def test_cold_sociable_resident_asks_after_trying_to_cope(house):
    """Gates pass after 20 minutes of real cold and a coping attempt."""
    house.run(1100)
    assert house.runtime.requests == []
    request = house.asked()
    assert (request["kind"], request["state"], request["room_id"]) == (
        "heat",
        "pending",
        "home",
    )
    member = house.runtime.apartment.residents["a"]
    assert member.discomfort["cold"]["coping"]
    assert request["entity_id"] == "climate.ac"
    assert request["expires_at"] == pytest.approx(request["created_at"] + 45 * 60)
    assert request["purpose"]["baseline"] == 14.0
    assert request["message"]["key"] == "request_heat"
    assert request["message"]["variant"] == "direct"
    assert house.runtime.request_budget["used"] == {"a": 1}
    assert house.runtime.request_budget["last_by_kind"]["heat"] == request["created_at"]


def test_same_environment_different_traits(hass, monkeypatch, freezer):
    """The needy resident asks; the self-reliant one copes alone in the same room."""
    both = House(hass, monkeypatch, freezer, people=("a", "b"))
    both.run(1500)
    assert [r["resident_id"] for r in both.runtime.requests] == ["a"]
    # The independent one alone never asks, however long it stays cold.
    alone = House(hass, monkeypatch, freezer, traits=HOMEBODY, people=("a",))
    alone.run(3000)
    assert alone.runtime.requests == []
    assert alone.runtime.apartment.residents["a"].discomfort["cold"]["coping"]


def test_accepting_does_not_resolve(house):
    """Accept waits for the real change; the window then expires."""
    request = house.asked()
    house.runtime.async_respond_request(request["id"], "accept", user_id="u1")
    assert request["state"] == "accepted"
    assert request["verify_until"] == pytest.approx(house.now + 40 * 60)
    assert request["response"]["by"] == "u1"
    house.run(35 * 60)
    assert request["state"] == "accepted"
    house.run(6 * 60)
    assert (request["state"], request["resolution"]) == ("expired", "timeout")
    events = [e["event"] for e in house.runtime.journal]
    assert "request_expired" in events


def test_accept_then_real_change_resolves_verified(house):
    """Only the real room warming up settles an accepted request."""
    request = house.asked()
    house.runtime.async_respond_request(request["id"], "accept", user_id="u1")
    member = house.runtime.apartment.residents["a"]
    valence = member.mood["valence"]
    house.temps["home"] = 15.2
    house.run(60)
    assert (request["state"], request["resolution"]) == ("resolved", "verified")
    assert "cold" not in member.discomfort
    assert member.mood["valence"] > valence
    assert house.runtime.journal[-1]["event"] == "request_resolved"
    assert house.runtime.journal[-1]["detail"] == "heat"


def test_heating_device_counts_when_the_setpoint_is_high_enough(house):
    """A climate that is heating toward a comfortable setpoint resolves the request."""
    request = house.asked()
    house.runtime.async_respond_request(request["id"], "accept", user_id="u1")
    house.ac("heat", "heating", 17)
    house.run(60)
    assert request["state"] == "accepted"
    house.ac("heat", "heating", 22)
    house.run(60)
    assert (request["state"], request["resolution"]) == ("resolved", "verified")


def test_resolved_naturally_without_a_response(house):
    """The room warms up by itself while the request waits."""
    request = house.asked()
    house.temps["home"] = 20.0
    house.run(60)
    assert (request["state"], request["resolution"]) == ("resolved", "naturally")
    assert request["response"] is None


def test_pending_expires_after_45_minutes(house):
    """Unanswered requests quietly lapse; nobody is penalized."""
    request = house.asked()
    member = house.runtime.apartment.residents["a"]
    before = (member.relationship["familiarity"], dict(member.expected_accept))
    house.run(request["created_at"] + 44 * 60 - house.now)
    assert request["state"] == "pending"
    house.run(2 * 60)
    assert (request["state"], request["resolution"]) == ("expired", "timeout")
    # No relationship value moves; the expectation barely does (nobody answered).
    assert member.relationship["familiarity"] == before[0]
    assert 0.55 < member.expected_accept["heat"] < before[1]["heat"]
    assert {k: v for k, v in member.expected_accept.items() if k != "heat"} == {
        k: v for k, v in before[1].items() if k != "heat"
    }


def test_defer_returns_to_pending_when_still_needed(house):
    """Later brings the request back, with a fresh time to answer."""
    request = house.asked()
    house.runtime.async_respond_request(
        request["id"], "defer", user_id="u", defer="30m"
    )
    assert request["state"] == "deferred"
    assert request["defer_until"] == pytest.approx(house.now + 1800)
    house.run(29 * 60)
    assert request["state"] == "deferred"
    house.run(2 * 60)
    assert request["state"] == "pending"
    assert request["expires_at"] == pytest.approx(house.now + 45 * 60, abs=60)


def test_defer_is_cancelled_when_no_longer_needed(house):
    """If the feeling is gone when it comes back, the request is dropped silently."""
    low = house.marginal()
    request = house.asked()
    house.runtime.async_respond_request(
        request["id"], "defer", user_id="u", defer="30m"
    )
    house.temps["home"] = low + 0.05  # comfortable, yet less than a degree warmer
    house.run(31 * 60)
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")
    assert all(e["event"] != "request_expired" for e in house.runtime.journal)


def test_tonight_defer_uses_the_evening_but_at_most_three_hours(house):
    """The 20:00 target is capped at three hours from now."""
    request = house.asked()
    house.runtime.async_respond_request(
        request["id"], "defer", user_id="u", defer="tonight"
    )
    assert request["defer_until"] <= house.now + 3 * 3600


def test_decline_picks_another_way_and_costs_nothing(house):
    """After no, the resident re-rolls coping at once and loses no trust."""
    request = house.asked()
    member = house.runtime.apartment.residents["a"]
    before = member.discomfort["cold"]["coping"]
    snapshot = (
        member.relationship["familiarity"],
        dict(member.expected_accept),
        dict(member.coping_value),
    )
    house.runtime.async_respond_request(
        request["id"], "decline", user_id="u", reason="i_like_it"
    )
    assert request["state"] == "declined"
    assert request["resolution"] is None
    assert request["response"]["reason"] == "i_like_it"
    after = member.discomfort["cold"]["coping"]
    assert after and after != before
    assert member.discomfort["cold"]["avoid"] == before
    assert (
        member.relationship["familiarity"],
        member.expected_accept,
        member.coping_value,
    ) == snapshot
    assert house.runtime.journal[-1]["event"] == "request_declined"
    # The same need does not immediately ask again: the kind is on cooldown.
    house.run(1800)
    assert len(house.runtime.requests) == 1


@pytest.mark.parametrize(
    "closed_state", ["resolved", "expired", "declined", "cancelled"]
)
def test_terminal_or_unknown_requests_reject_responses(house, closed_state):
    """Only a pending request can be answered."""
    request = house.asked()
    request["state"] = closed_state
    for action in ("accept", "defer", "decline"):
        with pytest.raises(Exception, match="request_not_pending"):
            house.runtime.async_respond_request(request["id"], action, user_id="u")
    with pytest.raises(Exception, match="invalid_request"):
        house.runtime.async_respond_request("rq_nope", "accept", user_id="u")
    request["state"] = "accepted"
    with pytest.raises(Exception, match="request_not_pending"):
        house.runtime.async_respond_request(request["id"], "decline", user_id="u")


def test_purpose_gone_when_the_discomfort_is_gone(house):
    """A fading need cancels the request without a word."""
    low = house.marginal()
    request = house.asked()
    house.temps["home"] = low + 0.05  # comfortable, yet less than a degree warmer
    house.run(300)
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")
    assert request["state"] != "resolved"


def test_purpose_gone_when_the_resident_sleeps_or_moves_away(
    hass, monkeypatch, freezer
):
    """Sleeping cancels at once; leaving the room cancels once it is for good."""
    asleep = House(hass, monkeypatch, freezer)
    request = asleep.asked()
    asleep.runtime.apartment.residents["a"].energy = 5
    asleep.run(60)
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")

    away = House(hass, monkeypatch, freezer)
    request = away.asked()
    away.runtime.apartment.spaces["other"] = Space("other", "kitchen", 3, 0, 3, 3)
    away.temps["other"] = 22.0
    member = away.runtime.apartment.residents["a"]
    member.refuge = {
        "room_id": "other",
        "origin": "home",
        "axis": "cold",
        "at": away.now,
    }
    away.run(120)
    assert request["state"] == "pending" and request["away_since"] is not None
    away.run(5 * 60)
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")


def test_purpose_gone_when_the_device_is_unbound_or_not_requestable(house):
    """The server re-checks the opt-in for requests that are already open."""
    request = house.asked()
    house.runtime.apartment.requestable.clear()
    house.run(60)
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")


def test_unbinding_cancels_too(house):
    """Removing the binding makes an open request moot."""
    request = house.asked()
    house.runtime.apartment.set_binding("furniture", "ac", None)
    house.run(60)
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")
    assert house.runtime.apartment.requestable == {}


def test_hot_resident_asks_for_cooling(hass, monkeypatch, freezer):
    """The mirror image: cooling is asked for when it is too hot."""
    hot = House(hass, monkeypatch, freezer)
    hot.temps["home"] = 36.0
    request = hot.asked()
    assert request["kind"] == "cool"
    hot.runtime.async_respond_request(request["id"], "accept", user_id="u")
    hot.temps["home"] = 34.5
    hot.run(60)
    assert request["resolution"] == "verified"


def test_budget_cooldown_and_limits(hass, monkeypatch, freezer):
    """Daily limits, the resident limit and the cooldown hold across a day."""
    house = House(hass, monkeypatch, freezer, people=("a", "b"))
    house.runtime.apartment.residents["b"].traits = dict(SOCIABLE)
    house.run(1500)
    first = house.one()
    assert first["resident_id"] == "a"
    # Resolve it; the kind stays on cooldown for 3 hours and a only asks once a day.
    house.temps["home"] = 20.0
    house.run(60)
    assert first["state"] == "resolved"
    house.temps["home"] = 14.0
    house.run(2 * 3600)
    assert len(house.runtime.requests) == 1
    # Another day: the budget resets, and the cooldown is long over.
    house.run(24 * 3600, step=240)
    assert len(house.runtime.requests) >= 2
    assert (
        house.runtime.request_budget["date"]
        == dt_util.as_local(datetime.fromtimestamp(house.now, UTC)).date().isoformat()
    )


def test_house_daily_limit_is_a_setting(hass, monkeypatch, freezer):
    """A limit of zero means nobody ever asks."""
    house = House(hass, monkeypatch, freezer)
    house.runtime.request_settings["daily_limit"] = 0
    house.run(3000)
    assert house.runtime.requests == []


def test_quiet_hours_block_creation(hass, monkeypatch, freezer):
    """No request is made inside the quiet window, then one is made after it."""
    house = House(hass, monkeypatch, freezer)
    # By day: at four in the morning, who has a blanket sleeps on instead of asking.
    house.run(8 * 3600, step=8 * 3600)
    house.runtime.requests.clear()
    local = dt_util.as_local(datetime.fromtimestamp(house.now, UTC))
    start = f"{local.hour:02d}:00"
    end = f"{(local.hour + 2) % 24:02d}:00"
    house.runtime.request_settings["quiet_hours"] = [start, end]
    house.run(3000)
    assert house.runtime.requests == []
    house.run(2 * 3600, step=300)
    assert house.runtime.requests


def test_presence_entity_gates_requests(hass, monkeypatch, freezer):
    """With a presence entity chosen, nobody asks while the house is empty."""
    house = House(hass, monkeypatch, freezer)
    house.runtime.request_settings["presence_entity"] = "person.me"
    hass.states.async_set("person.me", "not_home")
    house.run(3000)
    assert house.runtime.requests == []
    hass.states.async_set("person.me", "unavailable")
    house.run(120)
    assert house.runtime.requests == []
    hass.states.async_set("person.me", "home")
    house.run(120)
    assert house.runtime.requests


def test_person_entity_is_not_read_unless_chosen(house, hass):
    """Without a chosen entity, perception ignores person states entirely."""
    hass.states.async_set("person.me", "home")
    assert house.runtime.perceive(house.now).house.occupancy.valid is False
    house.runtime.request_settings["presence_entity"] = "person.me"
    occupancy = house.runtime.perceive(house.now).house.occupancy
    assert (occupancy.valid, occupancy.value) == (True, True)


def test_no_requests_from_estimated_or_unreal_readings(hass, monkeypatch, freezer):
    """A virtual or invalid reading never prompts a real-world request."""
    house = House(hass, monkeypatch, freezer)
    monkeypatch.setattr(
        house.runtime,
        "_room_temperature_readings",
        lambda now: {"home": Reading(14.0, "estimated", None, True)},
    )
    house.run(3000)
    assert house.runtime.requests == []
    monkeypatch.setattr(
        house.runtime,
        "_room_temperature_readings",
        lambda now: {"home": Reading(None, "real", 0.0, False)},
    )
    house.run(300)
    assert house.runtime.requests == []


def test_no_device_no_request(hass, monkeypatch, freezer):
    """Nothing is requested without an opted-in, available real device."""
    house = House(hass, monkeypatch, freezer)
    house.runtime.apartment.requestable.clear()
    house.run(3000)
    assert house.runtime.requests == []
    house.runtime.apartment.requestable["furniture:ac"] = ["heat"]
    hass.states.async_set("climate.ac", "unavailable")
    house.run(300)
    assert house.runtime.requests == []


def test_a_device_that_already_heats_needs_no_request(house):
    """If the heating is already on toward comfort, there is nothing to ask for."""
    house.ac("heat", "heating", 23)
    house.run(3000)
    assert house.runtime.requests == []


def test_no_requests_during_offline_catch_up(house):
    """A long gap between looks counts as downtime, not as lived minutes."""
    house.run(1500)
    house.runtime.requests.clear()
    house.runtime.request_budget["used"].clear()
    house.runtime.request_budget["last_by_kind"].clear()
    house.runtime._requests_checked_at = None
    # The first look after a start only settles; asking resumes once time flows again.
    house.now = _at(house.freezer, house.now + 60)
    house.runtime._advance_world(house.now)
    assert not house.runtime._update_requests(house.now)
    assert house.runtime.requests == []
    house.now = _at(house.freezer, house.now + 3600)
    house.runtime._advance_world(house.now)
    house.runtime._update_requests(house.now)
    assert house.runtime.requests == []
    house.run(120)
    assert house.runtime.requests


def test_onboarding_pinned_resident_never_asks(hass, monkeypatch, freezer):
    """Mori, held at the desk during the light check, asks for nothing."""
    house = House(hass, monkeypatch, freezer)
    mori = house.runtime.apartment.residents.pop("a")
    mori.id = mori.name = "mori"
    house.runtime.apartment.residents["mori"] = mori
    house.runtime.onboarding.state = OnboardingStep.GAME_ON
    house.run(3000)
    assert house.runtime.requests == []


def test_light_up_when_reading_in_the_dark(hass, monkeypatch, freezer):
    """A reader in a dark room asks for light after three minutes, then is relieved."""
    house = House(hass, monkeypatch, freezer)
    runtime = house.runtime
    house.temps["home"] = 21.0
    runtime.apartment.furniture = {"desk": Furniture("desk", "home", "desk", 40, 40)}
    runtime.apartment.bindings = {"furniture:desk": "light.desk"}
    runtime.apartment.requestable = {"furniture:desk": ["light_up"]}
    hass.states.async_set("light.desk", "off", {"brightness": None})
    runtime.apartment.lights["fix"] = CeilingLight(
        "fix", "home", entity_id="light.ceiling"
    )
    hass.states.async_set("light.ceiling", "off")
    runtime._light_states = {"light.ceiling": "off"}
    # The book is taken up under a lamp, which then goes out.
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: {"home"})
    house.run(60)
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: set())
    house.run(120)
    assert runtime.requests == []
    house.run(120)
    [request] = runtime.requests
    assert request["kind"] == "light_up"
    assert request["entity_id"] == "light.desk"
    runtime._light_states = {"light.ceiling": "on"}
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: {"home"})
    house.run(60)
    assert (request["state"], request["resolution"]) == ("resolved", "naturally")


def test_sunlight_and_music_desires(hass, monkeypatch, freezer):
    """A sun-loving resident asks to open the curtain; a bored one asks for music."""
    house = House(hass, monkeypatch, freezer)
    runtime = house.runtime
    house.temps["home"] = 21.0
    runtime.apartment.bindings = {
        "opening:win": "cover.curtain",
        "furniture:ac": "media_player.radio",
    }
    runtime.apartment.openings = {"win": Opening("win", "home", "north", 1, "window")}
    runtime.apartment.requestable = {
        "opening:win": ["sunlight"],
        "furniture:ac": ["music"],
    }
    member = runtime.apartment.residents["a"]
    member.preferences["sunlight"] = 0.9
    member.preferences["music"] = 0.9
    member.fun = 10
    hass.states.async_set("cover.curtain", "closed", {"device_class": "curtain"})
    hass.states.async_set("media_player.radio", "idle")
    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 45})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    hass.states.async_set("weather.home", "sunny")
    monkeypatch.setattr(
        runtime, "_weather_state", lambda: hass.states.get("weather.home")
    )
    # Keep the resident awake and bored while time passes.
    for _ in range(40):
        member.fun = 10
        member.energy = 80
        house.run(60)
    kinds = {r["kind"] for r in runtime.requests}
    assert kinds & {"sunlight", "music"}
    for request in runtime.requests:
        assert request["entity_id"] in ("cover.curtain", "media_player.radio")


def test_requests_snapshot_shape(house):
    """The snapshot lists active requests with the resident, state and message."""
    request = house.asked()
    snapshot = house.runtime.snapshot(house.now)
    [view] = snapshot["requests"]
    assert view["id"] == request["id"]
    assert (view["resident_id"], view["resident_name"], view["kind"]) == (
        "a",
        "a",
        "heat",
    )
    assert view["state"] == "pending"
    assert view["message"] == request["message"]
    assert "by" not in (view["response"] or {})
    assert snapshot["request_settings"]["daily_limit"] == 3
    assert snapshot["apartment"]["request_eligible"] == {
        "furniture:ac": ["heat", "cool"]
    }
    assert snapshot["apartment"]["requestable"] == {"furniture:ac": ["heat", "cool"]}


def test_terminal_history_is_capped_and_recent_ones_shown(house):
    """Only the last fifty ended requests are kept; the snapshot shows a few."""
    for index in range(60):
        house.runtime.requests.append(
            {
                "id": f"rq_{index}",
                "resident_id": "a",
                "kind": "heat",
                "room_id": "home",
                "state": "expired",
                "created_at": float(index),
                "updated_at": float(index),
                "expires_at": float(index),
                "defer_until": None,
                "verify_until": None,
                "response": None,
                "resolution": "timeout",
                "message": {"key": "request_heat", "variant": "direct", "params": {}},
            }
        )
    house.runtime._trim_requests()
    ended = [r for r in house.runtime.requests if r["state"] == "expired"]
    assert len(ended) == 50
    shown = house.runtime.snapshot(house.now)["requests"]
    assert len([r for r in shown if r["state"] == "expired"]) == 5


def test_request_deadlines_wake_the_room(house):
    """Wake scheduling includes request deadlines."""
    request = house.asked()
    wakes = house.runtime._request_wake_times(house.now)
    assert request["expires_at"] in wakes
    house.runtime.async_respond_request(request["id"], "accept", user_id="u")
    assert request["verify_until"] in house.runtime._request_wake_times(house.now)


async def test_restart_reevaluates_requests(hass, monkeypatch, freezer):
    """Saved requests are restored and settled right away against the real world."""
    first = House(hass, monkeypatch, freezer)
    request = first.asked()
    first.runtime.async_respond_request(request["id"], "accept", user_id="u")
    data = first.runtime._storage_data()

    def reload(temperature, later):
        second = House(hass, monkeypatch, freezer)
        second.runtime.requests.clear()
        second.temps["home"] = temperature
        second.runtime.apartment = Apartment.restore(data["apartment"])
        second.runtime._restore_world(
            {**data, "onboarding": data["onboarding"]}, first.now
        )
        second.now = _at(freezer, first.now + later)
        second.runtime._advance_world(second.now)
        second.runtime._update_requests(second.now, create=False)
        return second.runtime

    runtime = reload(14.0, 60)
    [restored] = runtime.requests
    assert restored["state"] == "accepted" and restored["id"] == request["id"]
    assert runtime.request_budget["used"] == {"a": 1}
    assert runtime.apartment.requestable == {"furniture:ac": ["heat", "cool"]}

    assert reload(14.0, 3 * 3600).requests[0]["resolution"] == "timeout"
    assert reload(18.0, 60).requests[0]["resolution"] == "verified"
    runtime = reload(14.0, 60)
    runtime.apartment.residents["a"].discomfort.clear()
    runtime._update_requests(first.now + 61, create=False)
    assert runtime.requests[0]["resolution"] == "purpose_gone"


def test_unreadable_saved_requests_are_dropped(house):
    """Hand-edited storage cannot crash or smuggle in a request."""
    data = house.runtime._storage_data()
    data["requests"] = [
        "junk",
        {"id": "x"},
        {
            "id": "rq_ok",
            "resident_id": "a",
            "kind": "heat",
            "room_id": "home",
            "state": "pending",
            "created_at": BASE,
        },
        {
            "id": "rq_bad",
            "resident_id": "a",
            "kind": "unlock_door",
            "room_id": "home",
            "state": "pending",
            "created_at": BASE,
        },
    ]
    data["request_budget"] = "nonsense"
    data["request_settings"] = {"quiet_hours": "late", "daily_limit": "many"}
    house.runtime._restore_world(data, BASE)
    assert [r["id"] for r in house.runtime.requests] == ["rq_ok"]
    assert house.runtime.request_settings == rules.default_settings()
    assert house.runtime.request_budget["used"] == {}


def test_lifecycle_never_calls_a_service(house):
    """Asking, answering, declining and settling use no Home Assistant service."""
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call:
        request = house.asked()
        house.runtime.async_respond_request(
            request["id"], "defer", user_id="u", defer="30m"
        )
        house.run(35 * 60)
        house.runtime.async_respond_request(request["id"], "decline", user_id="u")
        house.runtime.snapshot(house.now)
        house.temps["home"] = 21.0
        house.run(5 * 60)
        call.assert_not_called()


# ------------------------------------------------------------------ websocket API


async def test_set_requestable_rejects_forbidden_domains(hass, entry, hass_ws_client):
    """Locks, garage covers and the like can never be made requestable, even raw."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    runtime.apartment.bindings = {
        "furniture:starter_chair": "lock.front",
        "furniture:starter_bed": "alarm_control_panel.home",
        "furniture:starter_desk": "camera.hall",
        "furniture:starter_rug": "siren.alarm",
        "furniture:starter_console": "valve.water",
        "opening:starter_win_bed_n": "cover.garage",
        "opening:starter_win_bed_w1": "cover.gate",
        "opening:starter_win_bed_w2": "cover.front_door",
        "furniture:starter_counter": "sensor.t",
        "furniture:starter_fridge": "climate.ac",
        "opening:starter_win_kit": "cover.curtain",
    }
    hass.states.async_set("lock.front", "locked")
    hass.states.async_set("alarm_control_panel.home", "disarmed")
    hass.states.async_set("camera.hall", "idle")
    hass.states.async_set("siren.alarm", "off")
    hass.states.async_set("valve.water", "closed")
    hass.states.async_set("cover.garage", "closed", {"device_class": "garage"})
    hass.states.async_set("cover.gate", "closed", {"device_class": "gate"})
    hass.states.async_set("cover.front_door", "closed", {"device_class": "door"})
    hass.states.async_set("sensor.t", "20")
    hass.states.async_set("climate.ac", "off")
    hass.states.async_set("cover.curtain", "closed", {"device_class": "curtain"})
    runtime._watch_light()
    forbidden = (
        ("furniture:starter_chair", ["light_up"]),
        ("furniture:starter_bed", ["heat"]),
        ("furniture:starter_desk", ["music"]),
        ("furniture:starter_rug", ["light_up"]),
        ("furniture:starter_console", ["sunlight"]),
        ("opening:starter_win_bed_n", ["sunlight"]),
        ("opening:starter_win_bed_w1", ["sunlight"]),
        ("opening:starter_win_bed_w2", ["sunlight"]),
        ("furniture:starter_counter", ["heat"]),
        ("furniture:starter_fridge", ["music"]),
        ("furniture:nowhere", ["heat"]),
        ("garbage", ["heat"]),
    )
    for key, kinds in forbidden:
        result = await _command(client, "set_requestable", key=key, kinds=kinds)
        assert not result["success"], key
        assert result["error"]["message"] == "invalid_requestable"
    bad_kind = await _command(
        client, "set_requestable", key="furniture:starter_fridge", kinds=["unlock"]
    )
    assert not bad_kind["success"]
    assert runtime.apartment.requestable == {}

    ok = await _command(
        client,
        "set_requestable",
        key="furniture:starter_fridge",
        kinds=["heat", "cool"],
    )
    assert ok["success"]
    assert runtime.apartment.requestable == {
        "furniture:starter_fridge": ["heat", "cool"]
    }
    ok = await _command(
        client, "set_requestable", key="opening:starter_win_kit", kinds=["sunlight"]
    )
    assert ok["success"]
    # A bound entity whose domain later becomes forbidden loses its opt-in.
    runtime.apartment.bindings["furniture:starter_fridge"] = "lock.front"
    runtime._watch_light()
    assert "furniture:starter_fridge" not in runtime.apartment.requestable
    removed = await _command(
        client, "set_requestable", key="opening:starter_win_kit", kinds=[]
    )
    assert removed["success"] and runtime.apartment.requestable == {}
    assert not (
        await _command(
            client, "set_requestable", key="opening:starter_win_kit", kinds=[]
        )
    )["success"]


async def test_ceiling_light_and_switch_rules(hass, entry, hass_ws_client):
    """Lights and ceiling fixtures can be opted in; a plain switch on furniture cannot."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    light = runtime.apartment.add_light("home", 50, 50)
    light.entity_id = "switch.ceiling"
    runtime.apartment.bindings = {"furniture:starter_desk": "switch.socket"}
    hass.states.async_set("switch.ceiling", "off")
    hass.states.async_set("switch.socket", "off")
    runtime._watch_light()
    ok = await _command(
        client, "set_requestable", key=f"light:{light.id}", kinds=["light_up"]
    )
    assert ok["success"]
    bad = await _command(
        client, "set_requestable", key="furniture:starter_desk", kinds=["light_up"]
    )
    assert bad["error"]["message"] == "invalid_requestable"
    snapshot = runtime.snapshot(dt_util.utcnow().timestamp())
    assert snapshot["apartment"]["request_eligible"] == {
        f"light:{light.id}": ["light_up", "light_down"]
    }
    # Removing the fixture drops its opt-in.
    runtime.async_remove_fixture(light.id)
    assert runtime.apartment.requestable == {}


async def test_request_settings_commands(hass, entry, hass_ws_client):
    """Quiet hours, the daily limit and the presence entity are set from the panel."""
    client = await hass_ws_client()
    hass.states.async_set("person.me", "home", {"friendly_name": "Me"})
    hass.states.async_set("binary_sensor.motion", "on", {"device_class": "motion"})
    hass.states.async_set("binary_sensor.presence", "on", {"device_class": "presence"})
    current = await _command(client, "request_settings")
    assert current["success"]
    assert current["result"]["quiet_hours"] == ["23:00", "08:00"]
    assert current["result"]["daily_limit"] == 3
    assert current["result"]["presence_entity"] is None
    assert current["result"]["requestable"] == {}
    candidates = {c["entity_id"] for c in current["result"]["presence_candidates"]}
    assert candidates == {"person.me", "binary_sensor.presence"}

    changed = await _command(
        client,
        "set_request_settings",
        quiet_hours=["22:30", "07:15"],
        daily_limit=2,
        presence_entity="person.me",
    )
    assert changed["success"]
    assert entry.runtime_data.request_settings == {
        "quiet_hours": ["22:30", "07:15"],
        "daily_limit": 2,
        "presence_entity": "person.me",
        "outdoor_pm25_entity": None,
        "room_occupancy": False,
        "welcome_home": False,
        "event_props": True,
        "climate_min": 18.0,
        "climate_max": 26.0,
        "lawn_mower_entity": None,
    }
    off = await _command(client, "set_request_settings", event_props=False)
    assert off["success"] and not entry.runtime_data.request_settings["event_props"]
    assert (await _command(client, "set_request_settings", presence_entity=None))[
        "success"
    ]
    assert entry.runtime_data.request_settings["presence_entity"] is None
    for bad in (
        {"presence_entity": "light.lamp"},
        {"presence_entity": "lock.front"},
        {"quiet_hours": ["25:00", "07:00"]},
        {"quiet_hours": ["22:00"]},
        {"daily_limit": 11},
        {"daily_limit": -1},
    ):
        assert not (await _command(client, "set_request_settings", **bad))["success"]
    assert entry.runtime_data.request_settings["daily_limit"] == 2


async def test_respond_request_command(hass, entry, hass_ws_client, monkeypatch):
    """The answer is recorded with who gave it; invalid answers are rejected."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    # The API surface only: the world is not asked whether the need still stands.
    monkeypatch.setattr(runtime, "_update_requests", lambda *args, **kwargs: False)
    now = dt_util.utcnow().timestamp()
    member = runtime.apartment.residents["mori"]
    runtime.requests.append(
        {
            "id": "rq_test",
            "resident_id": member.id,
            "kind": "heat",
            "room_id": "home",
            "entity_id": "climate.ac",
            "object_key": "furniture:starter_fridge",
            "purpose": rules.make_purpose("heat", temperature=14.0, bound=19.0),
            "state": "pending",
            "created_at": now,
            "updated_at": now,
            "expires_at": now + 2700,
            "defer_until": None,
            "verify_until": None,
            "away_since": None,
            "response": None,
            "resolution": None,
            "message": {"key": "request_heat", "variant": "direct", "params": {}},
        }
    )
    runtime.apartment.bindings["furniture:starter_fridge"] = "climate.ac"
    runtime.apartment.requestable["furniture:starter_fridge"] = ["heat"]
    hass.states.async_set("climate.ac", "off", {"hvac_action": "idle"})
    runtime._watch_light()
    runtime.apartment.requestable["furniture:starter_fridge"] = ["heat"]
    unknown = await _command(
        client, "respond_request", request_id="nope", action="accept"
    )
    assert unknown["error"]["message"] == "invalid_request"
    assert not (
        await _command(
            client, "respond_request", request_id="rq_test", action="explode"
        )
    )["success"]
    assert not (
        await _command(
            client,
            "respond_request",
            request_id="rq_test",
            action="decline",
            reason="because",
        )
    )["success"]
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call:
        accepted = await _command(
            client, "respond_request", request_id="rq_test", action="accept"
        )
        call.assert_not_called()
    assert accepted["success"]
    assert accepted["result"]["state"] == "accepted"
    stored = runtime.requests[0]
    assert stored["response"]["action"] == "accept"
    assert stored["response"]["by"] and isinstance(stored["response"]["by"], str)
    again = await _command(
        client, "respond_request", request_id="rq_test", action="decline"
    )
    assert again["error"]["message"] == "request_not_pending"


@pytest.mark.freeze_time("2026-01-15 18:00:00+00:00")
async def test_authority_boundary_across_the_request_lifecycle(
    hass, entry, hass_ws_client, freezer
):
    """Making, answering and settling requests never calls a Home Assistant service."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    for name, kind, room in (
        ("Ann", "person_casual", "home"),
        ("Coco", "cat", "kitchen"),
    ):
        assert (
            await _command(client, "add_resident", name=name, kind=kind, room_id=room)
        )["success"]
    runtime.apartment.bindings = {
        "furniture:starter_bed": "sensor.t",
        "furniture:starter_chair": "climate.ac",
        "furniture:starter_rug": "media_player.radio",
        "opening:starter_win_bed_n": "cover.win",
    }
    hass.states.async_set(
        "sensor.t", "12", {"unit_of_measurement": "°C", "device_class": "temperature"}
    )
    hass.states.async_set(
        "climate.ac", "off", {"hvac_action": "idle", "temperature": 18}
    )
    hass.states.async_set("media_player.radio", "idle")
    hass.states.async_set("cover.win", "closed", {"device_class": "curtain"})
    runtime._watch_light()
    for key, kinds in (
        ("furniture:starter_chair", ["heat", "cool"]),
        ("furniture:starter_rug", ["music"]),
        ("opening:starter_win_bed_n", ["sunlight"]),
    ):
        assert (await _command(client, "set_requestable", key=key, kinds=kinds))[
            "success"
        ]
    runtime.request_settings["quiet_hours"] = ["00:00", "00:00"]
    # The hash draw (keyed by the random member ids) is not what is tested here.
    with (
        patch.object(rules, "is_chosen", return_value=True),
        patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call,
    ):
        for _ in range(120):
            freezer.tick(60)
            now = dt_util.utcnow().timestamp()
            runtime._advance_world(now)
            runtime._update_requests(now)
            for request in list(runtime.requests):
                if request["state"] == "pending":
                    runtime.async_respond_request(
                        request["id"], "defer", user_id="u", defer="30m"
                    )
                elif request["state"] == "deferred":
                    request["defer_until"] = now
            runtime.snapshot(now)
        for request in runtime.requests:
            if request["state"] == "pending":
                runtime.async_respond_request(request["id"], "decline", user_id="u")
        call.assert_not_called()
    assert runtime.requests


async def test_removing_the_resident_settles_their_requests_at_once(house):
    """A request of someone who moved out is cancelled now, not at the next tick."""
    request = house.asked()
    house.runtime.async_remove_resident("a")
    assert (request["state"], request["resolution"]) == ("cancelled", "purpose_gone")
