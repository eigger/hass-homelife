"""Regression tests for Issue #78 simulation and rules bug fixes."""

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.const import (
    STATE_OFF,
    STATE_ON,
    STATE_UNAVAILABLE,
    UnitOfTemperature,
)
from homeassistant.core import Context, ServiceRegistry, State, SupportsResponse
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_system import US_CUSTOMARY_SYSTEM

from custom_components.homelife import (
    feelings,
    growth,
    memory_rules,
    requests_apply,
    stories,
)
from custom_components.homelife import requests_rules as rules
from custom_components.homelife.apartment import (
    CeilingLight,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_lighting import _bound_state_changed
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_perception import (
    SOURCE_REAL,
    Reading,
    normalize_humidity,
    normalize_temperature,
)

BASE = 1_767_268_800  # 2026-01-01 12:00 UTC


def _runtime(hass) -> RoomRuntime:
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    return runtime


def test_fahrenheit_setpoint_converted_in_request_observation(hass):
    hass.config.units = US_CUSTOMARY_SYSTEM
    runtime = _runtime(hass)
    hass.states.async_set(
        "climate.ac",
        "heat",
        {"hvac_action": "heating", "temperature": 60, "current_temperature": 60},
    )
    env = runtime.perceive(BASE)
    heat_obs = runtime._request_observation("heat", "home", "climate.ac", env)
    assert heat_obs.setpoint == pytest.approx((60 - 32) * 5 / 9, abs=0.01)
    heat_purpose = rules.make_purpose("heat", temperature=15.0, bound=19.0)
    assert not rules.purpose_met("heat", heat_purpose, heat_obs)

    hass.states.async_set(
        "climate.ac",
        "cool",
        {"hvac_action": "cooling", "temperature": 70, "current_temperature": 86},
    )
    cool_obs = runtime._request_observation("cool", "home", "climate.ac", env)
    assert cool_obs.setpoint == pytest.approx((70 - 32) * 5 / 9, abs=0.01)
    cool_purpose = rules.make_purpose("cool", temperature=30.0, bound=27.0)
    assert rules.purpose_met("cool", cool_purpose, cool_obs)


def test_request_observation_climate_setpoints_by_hvac_state(hass):
    hass.config.units = US_CUSTOMARY_SYSTEM
    runtime = _runtime(hass)
    env = runtime.perceive(BASE)
    hass.states.async_set(
        "climate.ac",
        "heat_cool",
        {
            "hvac_action": "heating",
            "target_temp_low": 68,
            "target_temp_high": 77,
        },
    )
    heat = runtime._request_observation("heat", "home", "climate.ac", env)
    cool = runtime._request_observation("cool", "home", "climate.ac", env)
    assert heat.setpoint == pytest.approx(20.0, abs=0.01)
    assert cool.setpoint == pytest.approx(25.0, abs=0.01)

    # An auto unit with a single target still reports it.
    hass.states.async_set(
        "climate.ac", "auto", {"hvac_action": "heating", "temperature": 68}
    )
    auto = runtime._request_observation("heat", "home", "climate.ac", env)
    assert auto.setpoint == pytest.approx(20.0, abs=0.01)

    # An unit that is off promises nothing, so it cannot meet a heat request.
    hass.states.async_set(
        "climate.ac", "off", {"hvac_action": "off", "temperature": 70}
    )
    off = runtime._request_observation("heat", "home", "climate.ac", env)
    assert off.setpoint is None
    purpose = rules.make_purpose("heat", temperature=15.0, bound=19.0)
    assert not rules.purpose_met("heat", purpose, off)


def test_unpinned_episode_marks_are_pruned_on_restore():
    assert memory_rules.live_mark("episode:first_snow:a:winter")
    assert memory_rules.live_mark("friend:b")
    assert memory_rules.live_mark("habit:sleep")
    assert not memory_rules.live_mark("episode:rain_window:a:winter")
    assert not memory_rules.live_mark("episode:milestone:a:habit:sleep")
    assert not memory_rules.live_mark(None)


def test_furniture_bound_lamps_in_lit_perception_and_light_down_verification(hass):
    runtime = _runtime(hass)
    runtime.apartment.spaces["study"] = Space("study", "bedroom", 3, 0, 2, 2)
    runtime.apartment.furniture["lamp1"] = Furniture(
        "lamp1", "study", "floor_lamp", 50, 50
    )
    runtime.apartment.bindings["furniture:lamp1"] = "switch.floor_lamp"
    runtime.apartment.requestable["furniture:lamp1"] = ["light_up", "light_down"]

    hass.states.async_set("switch.floor_lamp", STATE_OFF)
    runtime._watch_light()
    assert "study" not in runtime._lit_rooms()
    env = runtime.perceive(BASE)
    assert env.rooms["study"].lit.valid is True
    assert env.rooms["study"].lit.value is False

    hass.states.async_set("switch.floor_lamp", STATE_ON)
    assert "study" in runtime._lit_rooms()
    env_on = runtime.perceive(BASE)
    assert env_on.rooms["study"].lit.valid is True
    assert env_on.rooms["study"].lit.value is True

    # Turning off a non-dimmable lamp meets light_down even if another light in the room is on
    runtime.apartment.lights["ceil1"] = CeilingLight(
        "ceil1", "study", 50, 50, entity_id="light.ceil"
    )
    hass.states.async_set("light.ceil", STATE_ON)
    hass.states.async_set("switch.floor_lamp", STATE_OFF)
    runtime._watch_light()
    env_both = runtime.perceive(BASE)
    obs = runtime._request_observation(
        "light_down", "study", "switch.floor_lamp", env_both
    )
    assert obs.lit is False
    assert rules.purpose_met("light_down", rules.make_purpose("light_down"), obs)


def test_reroll_coping_clears_escalated_and_declined_story_can_win(hass):
    runtime = _runtime(hass)
    mori = runtime.apartment.residents["mori"]
    mori.discomfort["cold"] = {
        "level": 70.0,
        "since": BASE - 2400,
        "at": BASE,
        "active": True,
        "coping": "blanket",
        "coping_at": BASE - 1800,
        "escalated": True,
    }
    runtime._reroll_coping(mori, "heat", BASE)
    assert "escalated" not in mori.discomfort["cold"]

    # After reroll clears escalated, resolving discomfort records coped_cold and request_declined wins best()
    feelings.close_episode(mori, mori.discomfort["cold"], BASE + 1000, "cold")
    assert any(
        e["key"] in ("coped_cold", "moved_cold") for e in mori.relationship["events"]
    )

    req = {
        "id": "r_dec",
        "resident_id": "mori",
        "kind": "heat",
        "state": "declined",
        "resolution": None,
        "updated_at": BASE,
    }

    def local_date(ts: float) -> str:
        return dt_util.as_local(datetime.fromtimestamp(ts, UTC)).date().isoformat()

    today = local_date(BASE)
    found = stories.candidates(
        "mori",
        today,
        local_date,
        memories=[],
        requests=[req],
        events=mori.relationship["events"],
    )
    winner = stories.best(found, f"{today}:mori")
    assert winner is not None
    assert winner[1]["key"] == "request_declined"


def test_light_down_turns_off_dim_lights_instead_of_brightening():
    for low_brightness in (20, 36):
        plan = requests_apply.plan_apply(
            "light_down", "light.dim", STATE_ON, {"brightness": low_brightness}, {}
        )
        assert plan.service == "turn_off"

    plan_50 = requests_apply.plan_apply(
        "light_down", "light.dim", STATE_ON, {"brightness": 50}, {}
    )
    assert plan_50.service == "turn_on"
    assert plan_50.data["brightness_pct"] == 10


def test_advance_axis_preserves_abandoned_flag():
    old = {
        "level": 60.0,
        "since": BASE - 1000,
        "at": BASE - 55,
        "active": True,
        "coping": "blanket",
        "coping_at": BASE - 500,
        "abandoned": True,
    }
    nxt = feelings.advance_axis(old, 1.0, BASE)
    assert nxt is not None
    assert nxt.get("abandoned") is True


def test_bound_state_changed_detects_dual_setpoints_and_humidity():
    base = State(
        "climate.ac",
        "heat_cool",
        {"target_temp_low": 20, "target_temp_high": 25, "current_humidity": 50},
    )
    for key, val in (
        ("target_temp_low", 21),
        ("target_temp_high", 24),
        ("current_humidity", 55),
    ):
        changed = State("climate.ac", "heat_cool", {**base.attributes, key: val})
        assert _bound_state_changed(base, changed) is True


def test_device_reaction_does_not_shadow_lights_out_reaction_for_dark_coping(
    hass, monkeypatch
):
    runtime = _runtime(hass)
    runtime.apartment.furniture["fan1"] = Furniture(
        "fan1", "home", "air_conditioner", 50, 50
    )
    runtime.apartment.bindings["furniture:fan1"] = "climate.ac"
    hass.states.async_set("climate.ac", "cool")
    mori = runtime.apartment.residents["mori"]
    mori.reaction = None
    mori.discomfort["dark"] = {
        "level": 40.0,
        "since": BASE - 600,
        "at": BASE - 55,
        "active": True,
    }
    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda _now: {"home": Reading(22.0, SOURCE_REAL, 0, True)},
    )
    runtime._evaluate_residents(BASE, {"home"}, update_plan=True)
    # Dark episode decayed even though air_conditioner device reaction ran
    assert mori.discomfort["dark"]["level"] < 40.0


def test_move_warmer_switches_room_on_same_tick_without_old_room_collision(
    hass, monkeypatch
):
    runtime = _runtime(hass)
    runtime.apartment.spaces["warm"] = Space("warm", "living", 3, 0, 2, 2)
    runtime.apartment.furniture["c1"] = Furniture("c1", "home", "chair", 30, 50)
    runtime.apartment.furniture["c2"] = Furniture("c2", "warm", "chair", 50, 50)
    # Resident "aa" evaluates before "b" and stays in "home", reserving "c1"
    aa = ResidentMember(
        "aa", "A", "person_casual", "home", energy=80, hunger=80, fun=80
    )
    b = ResidentMember(
        "b",
        "B",
        "person_casual",
        "home",
        traits={
            "activity": 0.99,
            "sociability": 0.1,
            "curiosity": 0.9,
            "independence": 0.5,
            "sensitivity": 0.5,
        },
        energy=80,
        hunger=80,
        fun=80,
    )
    b.coping_value["move_warmer"] = 1.0
    b.coping_value.update(
        {"blanket": 0.0, "warm_drink": 0.0, "bed_rest": 0.0, "cold_rest": 0.0}
    )
    b.discomfort["cold"] = {
        "level": 75.0,
        "since": BASE - 1200,
        "at": BASE - 55,
        "active": True,
    }
    runtime.apartment.residents = {"aa": aa, "b": b}

    monkeypatch.setattr(
        runtime,
        "_room_temperature_readings",
        lambda _now: {
            "home": Reading(14.0, SOURCE_REAL, 0, True),
            "warm": Reading(22.0, SOURCE_REAL, 0, True),
        },
    )
    plans = {
        p["id"]: p
        for p in runtime._evaluate_residents(BASE, {"home", "warm"}, update_plan=True)
    }
    assert plans["aa"]["current_room_id"] == "home"
    assert b.discomfort["cold"]["coping"] == "move_warmer"
    assert plans["b"]["current_room_id"] == "warm"
    assert not b.discomfort["cold"].get("abandoned")


def test_growth_clean_state_allows_float_cap_without_anchor_reset():
    # 0.50 -> 0.56 has abs(0.5 - 0.56) == 0.06000000000000005 > 0.06
    cleaned = growth._clean_state({"anchor": 0.5}, 0.56, "light", exposure=True)
    assert cleaned["anchor"] == 0.5


async def test_async_forecast_rain_handles_date_only_and_none_source(hass):
    runtime = _runtime(hass)
    hass.states.async_set("weather.home", "sunny")
    tomorrow = (
        dt_util.as_local(dt_util.utcnow()).date() + timedelta(days=1)
    ).isoformat()

    async def fake_service(call):
        return {
            "weather.home": {"forecast": [{"datetime": tomorrow, "condition": "rainy"}]}
        }

    hass.services.async_register(
        "weather",
        "get_forecasts",
        fake_service,
        supports_response=SupportsResponse.ONLY,
    )
    res = await runtime.async_tomorrow_forecast()
    assert res["rain"] is True

    runtime._forecast_cache = None

    async def none_service(call):
        return {"weather.home": None}

    hass.services.async_register(
        "weather",
        "get_forecasts",
        none_service,
        supports_response=SupportsResponse.ONLY,
    )
    res2 = await runtime.async_tomorrow_forecast()
    assert res2["rain"] is None


def test_opposite_axis_transition_closes_episode_and_clears_refuge():
    member = ResidentMember("m", "M", "mori", "home")
    member.discomfort["cold"] = {
        "level": 60.0,
        "since": BASE - 2400,
        "at": BASE - 55,
        "active": True,
        "coping": "blanket",
        "coping_at": BASE - 2000,
    }
    member.refuge = {
        "room_id": "warm",
        "origin": "home",
        "axis": "cold",
        "until": BASE + 3600,
    }
    flipped = feelings.apply_temperature(
        member, Reading(30.0, SOURCE_REAL, 0, True), BASE
    )
    assert flipped is True
    assert "cold" not in member.discomfort
    assert member.refuge is None
    assert any(e["key"] == "coped_cold" for e in member.relationship["events"])


def test_settle_offline_updates_timestamps_to_prevent_double_decay():
    member = ResidentMember("m", "M", "mori", "home")
    member.discomfort["cold"] = {
        "level": 80.0,
        "since": BASE - 1000,
        "at": BASE - 300,
        "active": True,
    }
    member.mood = {"valence": -0.5, "at": BASE - 300}
    feelings.settle_offline(member, 300, BASE)
    assert member.discomfort["cold"]["at"] == BASE
    assert member.mood["at"] == BASE
    # Immediately advancing at BASE must not subtract another 300s worth of discomfort
    after = feelings.advance_axis(member.discomfort["cold"], 0.0, BASE)
    assert after["level"] == member.discomfort["cold"]["level"]


def test_request_device_prefers_actionable_over_non_actionable_sorted_first(hass):
    runtime = _runtime(hass)
    runtime.apartment.furniture["a_fan"] = Furniture(
        "a_fan", "home", "air_conditioner", 30, 30
    )
    runtime.apartment.furniture["b_ac"] = Furniture(
        "b_ac", "home", "air_conditioner", 60, 60
    )
    runtime.apartment.bindings["furniture:a_fan"] = "fan.desk"
    runtime.apartment.bindings["furniture:b_ac"] = "climate.ac"
    runtime.apartment.requestable["furniture:a_fan"] = ["cool"]
    runtime.apartment.requestable["furniture:b_ac"] = ["cool"]
    hass.states.async_set("fan.desk", STATE_ON)
    hass.states.async_set("climate.ac", "off")

    found = runtime._request_device("home", "cool")
    assert found is not None
    assert found[1] == "climate.ac"


def test_memories_unpinned_eviction_and_max_gap_survives_room_rotation(
    hass, monkeypatch
):
    monkeypatch.setattr(dt_util, "as_local", lambda v: v)
    runtime = _runtime(hass)
    runtime.apartment.spaces["other"] = Space("other", "hallway", 3, 0, 2, 2)
    mori = runtime.apartment.residents["mori"]

    monkeypatch.setattr(
        runtime,
        "_weather_state",
        lambda: State(
            "weather.t", "rainy", last_updated=datetime.fromtimestamp(BASE, UTC)
        ),
    )
    monkeypatch.setattr(runtime, "_room_temperature_readings", lambda _now: {})

    # 55s visit to "other" without window must not wipe observation within MAX_GAP (300s)
    runtime._observe_memories(
        BASE, [{"id": "mori", "current_room_id": "home", "activity": "window"}]
    )
    assert "mori:rain_window" in runtime._memory_observations
    runtime._observe_memories(
        BASE + 55, [{"id": "mori", "current_room_id": "other", "activity": "rest"}]
    )
    assert "mori:rain_window" in runtime._memory_observations
    assert runtime._memory_observations["mori:rain_window"]["since"] == BASE

    # Evicting an unpinned rain_window must not prevent recording it again later
    runtime._remember(mori, "rain_window", BASE + 2000, "home", activity="window")
    assert any(m["kind"] == "rain_window" for m in runtime.memories)
    runtime.memories = [m for m in runtime.memories if m["kind"] != "rain_window"]
    runtime._remember(mori, "rain_window", BASE + 90000, "home", activity="window")
    assert any(m["kind"] == "rain_window" for m in runtime.memories)


def test_normalize_climate_rejects_unavailable_even_with_cached_attributes():
    t_state = State(
        "climate.ac",
        STATE_UNAVAILABLE,
        {
            "current_temperature": 22.0,
            "current_humidity": 50.0,
            "unit_of_measurement": UnitOfTemperature.CELSIUS,
        },
    )
    assert normalize_temperature(t_state, BASE).valid is False
    assert normalize_humidity(t_state, BASE).valid is False


async def test_apply_cancelled_rollback_and_respond_with_many_terminal_requests(
    hass, monkeypatch
):
    runtime = _runtime(hass)
    runtime.apartment.furniture = {
        "lamp1": Furniture("lamp1", "home", "floor_lamp", 50, 50)
    }
    runtime.apartment.bindings = {"furniture:lamp1": "light.lamp"}
    runtime.apartment.requestable = {"furniture:lamp1": ["light_up"]}
    hass.states.async_set("light.lamp", STATE_OFF)
    mori = runtime.apartment.residents["mori"]
    mori.discomfort["dark"] = {
        "level": 80.0,
        "since": BASE - 1200,
        "at": BASE + 10,
        "active": True,
    }

    req = {
        "id": "rq_cancel",
        "resident_id": "mori",
        "kind": "light_up",
        "room_id": "home",
        "entity_id": "light.lamp",
        "object_key": "furniture:lamp1",
        "purpose": rules.make_purpose("light_up"),
        "state": rules.PENDING,
        "created_at": BASE,
        "updated_at": BASE,
        "expires_at": BASE + 1200,
        "defer_until": None,
        "verify_until": None,
        "away_since": None,
        "response": None,
        "resolution": None,
        "message": {
            "key": "request_light_up",
            "variant": "direct",
            "params": {"room_id": "home"},
        },
    }
    runtime.requests.append(req)
    monkeypatch.setattr(
        dt_util, "utcnow", lambda: datetime.fromtimestamp(BASE + 10, UTC)
    )
    with (
        patch.object(
            ServiceRegistry,
            "async_call",
            AsyncMock(side_effect=asyncio.CancelledError()),
        ),
        pytest.raises(asyncio.CancelledError),
    ):
        await runtime.async_apply_request("rq_cancel", user_id="u", context=Context())
    assert req["state"] == rules.PENDING
    assert req["response"] is None

    # >5 newer terminal requests must not cause StopIteration when responding to an older request
    for idx in range(6):
        runtime.requests.append(
            {
                **req,
                "id": f"rq_old_{idx}",
                "state": rules.DECLINED,
                "updated_at": BASE + 100_000 + idx,
            }
        )
    view = runtime.async_respond_request("rq_cancel", "decline", user_id="u")
    assert view["id"] == "rq_cancel"
    assert view["state"] == rules.DECLINED


def test_gate_failure_checks_device_and_environment_before_household_prefers():
    base = rules.Situation(
        kind="heat",
        level=80.0,
        since=BASE - 2000,
        now=BASE,
        household_prefers=True,
    )
    assert rules.gate_failure(replace(base, device=False)) == "no_device"
    assert rules.gate_failure(replace(base, quiet=True)) == "quiet_hours"
    assert rules.gate_failure(replace(base, present=False)) == "away"
    assert rules.gate_failure(replace(base, already_met=True)) == "already_met"


def test_social_peer_uses_effective_room_not_base_schedule(hass):
    runtime = _runtime(hass)
    runtime.apartment.spaces["other"] = Space("other", "living", 3, 0, 2, 2)
    a = ResidentMember(
        "a",
        "A",
        "person_casual",
        "home",
        energy=80,
        hunger=80,
        fun=80,
        affinity={"b": 5000},
    )
    b = ResidentMember(
        "b",
        "B",
        "person_casual",
        "home",
        energy=80,
        hunger=80,
        fun=80,
        affinity={"a": 5000},
    )
    # b's base schedule is "home", but b is currently reacting in "other"
    b.reaction = {"activity": "rest", "room_id": "other", "until": BASE + 300}
    runtime.apartment.residents = {"a": a, "b": b}
    plans = {
        p["id"]: p
        for p in runtime._evaluate_residents(BASE, {"home", "other"}, update_plan=False)
    }
    assert plans["a"]["activity"] != "social"


def test_corrupt_save_hardening_count_and_desire_since():
    memories = [
        {"dedupe_key": "k1", "count": "bad", "last_date": "2026-01-01", "pinned": False}
    ]
    ep = memory_rules.candidate(
        "rain_window", "mori", BASE, "home", season="winter", date="2026-01-02"
    )
    ep["dedupe_key"] = "k1"
    res = memory_rules.retain(memories, ep, BASE)
    assert res["count"] == 2

    cleaned = feelings.clean_desire_since(
        {"light_down": True, "sunlight": float("nan"), "music": 1234.0}
    )
    assert cleaned == {"music": 1234.0}
