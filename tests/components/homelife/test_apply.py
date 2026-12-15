"""Do it for me: one safe action, re-checked on the server, run as the user."""

from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import ServiceRegistry
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife import requests_apply
from custom_components.homelife import requests_rules as rules
from custom_components.homelife.apartment import CeilingLight
from custom_components.homelife.room_onboarding import OnboardingStep

from .test_requests import House, _command

SETTINGS = rules.default_settings()
ENTITY = "light.lamp"
KEY = "furniture:starter_fridge"
CLIMATE = {
    "supported_features": 1,
    "temperature": 20.0,
    "min_temp": 7,
    "max_temp": 35,
    "target_temp_step": 0.5,
}


def _add_request(runtime, kind, key=KEY, entity_id=ENTITY, state="pending"):
    now = dt_util.utcnow().timestamp()
    request = {
        "id": f"rq_{kind}",
        "resident_id": "mori",
        "kind": kind,
        "room_id": "home",
        "entity_id": entity_id,
        "object_key": key,
        "purpose": rules.make_purpose(
            kind, temperature=14.0, bound=19.0, brightness=200
        ),
        "state": state,
        "created_at": now,
        "updated_at": now,
        "expires_at": now + 2700,
        "defer_until": None,
        "verify_until": None,
        "away_since": None,
        "response": None,
        "resolution": None,
        "message": {"key": f"request_{kind}", "variant": "direct", "params": {}},
    }
    runtime.requests.append(request)
    return request


@pytest.fixture
def world(hass, entry, monkeypatch):
    """The runtime with the request update pass stubbed: this tests the API surface."""
    runtime = entry.runtime_data
    monkeypatch.setattr(runtime, "_update_requests", lambda *args, **kwargs: False)
    runtime.apartment.bindings[KEY] = ENTITY
    return runtime


def _bind(hass, runtime, kind, entity_id, state, attributes=None, key=KEY):
    runtime.apartment.bindings[key] = entity_id
    hass.states.async_set(entity_id, state, attributes or {})
    runtime._watch_light()
    runtime.apartment.requestable[key] = [kind]
    return _add_request(runtime, kind, key, entity_id)


async def _apply(client, request_id):
    return await _command(
        client, "respond_request", request_id=request_id, action="accept_apply"
    )


# kind, entity, state, attributes, key, expected (domain, service, data)
HAPPY = [
    ("light_up", "light.lamp", "off", {}, KEY, ("light", "turn_on", {})),
    (
        "light_down",
        "light.lamp",
        "on",
        {"brightness": 200},
        KEY,
        ("light", "turn_on", {"brightness_pct": 31}),
    ),
    (
        "light_down",
        "light.lamp",
        "on",
        {"brightness": 50},
        KEY,
        ("light", "turn_on", {"brightness_pct": 10}),
    ),
    (
        "light_down",
        "light.lamp",
        "on",
        {"brightness": 20},
        KEY,
        ("light", "turn_off", {}),
    ),
    ("light_down", "light.lamp", "on", {}, KEY, ("light", "turn_off", {})),
    (
        "heat",
        "climate.ac",
        "heat",
        CLIMATE,
        KEY,
        ("climate", "set_temperature", {"temperature": 21.0}),
    ),
    (
        "cool",
        "climate.ac",
        "cool",
        CLIMATE,
        KEY,
        ("climate", "set_temperature", {"temperature": 19.0}),
    ),
    ("cool", "fan.desk", "off", {}, KEY, ("fan", "turn_on", {})),
    (
        "sunlight",
        "cover.curtain",
        "closed",
        {"supported_features": 1, "device_class": "curtain"},
        "opening:starter_win_bed_n",
        ("cover", "open_cover", {}),
    ),
    (
        "music",
        "media_player.radio",
        "paused",
        {"supported_features": 16384, "media_title": "Song"},
        KEY,
        ("media_player", "media_play", {}),
    ),
]


@pytest.mark.parametrize(("kind", "entity_id", "state", "attrs", "key", "call"), HAPPY)
async def test_accept_apply_runs_exactly_one_safe_action_as_the_user(
    hass,
    world,
    hass_ws_client,
    hass_admin_user,
    kind,
    entity_id,
    state,
    attrs,
    key,
    call,
):
    """Every kind makes one service call on the recorded entity with the caller's context."""
    client = await hass_ws_client()
    request = _bind(hass, world, kind, entity_id, state, attrs, key)
    snapshot = world._requests_snapshot()
    assert snapshot[0]["can_apply"] is True
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        result = await _apply(client, request["id"])
    assert result["success"], result
    assert result["result"]["state"] == "accepted"
    domain, service, extra = call
    mock.assert_awaited_once()
    assert mock.await_args.args == (domain, service, {"entity_id": entity_id, **extra})
    assert mock.await_args.kwargs["blocking"] is True
    assert mock.await_args.kwargs["context"].user_id == hass_admin_user.id
    assert request["state"] == "accepted"
    assert request["response"]["action"] == "accept_apply"
    assert request["response"]["by"] == hass_admin_user.id
    assert request["verify_until"] == pytest.approx(
        request["updated_at"] + rules.verify_window(kind)
    )
    assert world._requests_snapshot()[0]["can_apply"] is False


async def test_apply_is_accepted_until_the_world_shows_it_then_verified(
    hass, monkeypatch, freezer
):
    """The call result never settles a request; only the purpose predicate does."""
    house = House(hass, monkeypatch, freezer)
    request = house.asked()
    hass.states.async_set("climate.ac", "heat", {**CLIMATE, "temperature": 19.0})
    runtime = house.runtime
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        result = await runtime.async_apply_request(
            request["id"], user_id="u1", context=None
        )
    assert mock.await_args.args[:2] == ("climate", "set_temperature")
    assert mock.await_args.args[2]["temperature"] == 20.0
    assert result["state"] == "accepted"
    house.run(5 * 60)
    assert request["state"] == "accepted"  # the call "succeeded", nothing changed
    house.temps["home"] = 15.5
    house.run(60)
    assert (request["state"], request["resolution"]) == ("resolved", "verified")


async def test_a_deferred_request_can_be_applied(hass, world, hass_ws_client):
    """Pending or deferred requests are fair game; the answer becomes accepted."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    request.update(state="deferred", defer_until=request["created_at"] + 600)
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        assert (await _apply(client, request["id"]))["success"]
    mock.assert_awaited_once()
    assert (request["state"], request["defer_until"]) == ("accepted", None)


# ---------------------------------------------------------------------- refusals


async def _refused(client, world, request, code, *, applicable=False):
    before = {k: v for k, v in request.items() if k != "can_apply"}
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        result = await _apply(client, request["id"])
    assert result["success"] is False
    assert result["error"]["message"] == code
    mock.assert_not_called()
    assert request == before
    snapshot = next(r for r in world._requests_snapshot() if r["id"] == request["id"])
    assert snapshot["can_apply"] is applicable


async def test_refused_when_the_object_is_rebound_to_another_entity(
    hass, world, hass_ws_client
):
    """The recorded entity must still be the one the object is bound to."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    hass.states.async_set("light.other", "off")
    world.apartment.bindings[KEY] = "light.other"
    await _refused(client, world, request, "apply_changed")


async def test_refused_when_the_user_opted_out(hass, world, hass_ws_client):
    """No opt-in for this kind, no action."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    world.apartment.requestable.clear()
    await _refused(client, world, request, "apply_not_allowed")


async def test_refused_when_an_excluded_domain_is_swapped_in(
    hass, world, hass_ws_client
):
    """A lock can never be driven, even if the record and binding both say so."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    hass.states.async_set("lock.front", "locked")
    world.apartment.bindings[KEY] = "lock.front"
    await _refused(client, world, request, "apply_changed")
    request["entity_id"] = "lock.front"
    world.apartment.requestable[KEY] = ["light_up"]
    await _refused(client, world, request, "apply_not_allowed")
    # A real domain for the wrong kind is refused by the planner.
    request["entity_id"] = "climate.ac"
    hass.states.async_set("climate.ac", "heat", CLIMATE)
    world.apartment.bindings[KEY] = "climate.ac"
    await _refused(client, world, request, "apply_not_allowed")


async def test_refused_when_the_entity_is_unavailable(hass, world, hass_ws_client):
    """An unavailable or missing entity cannot be acted on."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "unavailable")
    await _refused(client, world, request, "entity_unavailable")
    hass.states.async_remove("light.lamp")
    await _refused(client, world, request, "entity_unavailable")


@pytest.mark.parametrize(
    ("kind", "state", "attrs"),
    [
        ("heat", "heat", {**CLIMATE, "target_temp_low": 18, "target_temp_high": 24}),
        ("heat", "heat", {**CLIMATE, "supported_features": 2}),
        ("heat", "heat", {**CLIMATE, "supported_features": 0}),
        ("heat", "heat", {**CLIMATE, "temperature": None}),
        ("heat", "off", CLIMATE),
        ("heat", "cool", CLIMATE),
        ("heat", "heat", {**CLIMATE, "temperature": 25.5}),
        ("heat", "heat", {**CLIMATE, "temperature": 16.0}),
        ("cool", "cool", {**CLIMATE, "temperature": 18.5}),
        ("cool", "heat", CLIMATE),
        ("heat", "heat", {**CLIMATE, "max_temp": 20.5}),
        ("heat", "heat", {**CLIMATE, "target_temp_step": 2}),
    ],
)
async def test_climate_refusals(hass, world, hass_ws_client, kind, state, attrs):
    """Ranges, missing features, wrong modes and out-of-bounds setpoints are refused."""
    client = await hass_ws_client()
    request = _bind(hass, world, kind, "climate.ac", state, attrs)
    await _refused(client, world, request, "apply_unsupported")


async def test_climate_bounds_follow_the_house_settings(hass, world, hass_ws_client):
    """The bounds are the user's: widening them allows what was refused."""
    client = await hass_ws_client()
    request = _bind(
        hass, world, "heat", "climate.ac", "heat", {**CLIMATE, "temperature": 25.5}
    )
    await _refused(client, world, request, "apply_unsupported")
    world.request_settings["climate_max"] = 28.0
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        assert (await _apply(client, request["id"]))["success"]
    assert mock.await_args.args[2]["temperature"] == 26.5


@pytest.mark.parametrize(
    ("kind", "entity_id", "state", "attrs"),
    [
        ("music", "media_player.radio", "idle", {"supported_features": 16384}),
        (
            "music",
            "media_player.radio",
            "playing",
            {"media_title": "x", "supported_features": 16384},
        ),
        (
            "music",
            "media_player.radio",
            "off",
            {"media_title": "x", "supported_features": 16384},
        ),
        (
            "music",
            "media_player.radio",
            "paused",
            {"media_title": "x", "supported_features": 0},
        ),
        ("sunlight", "cover.curtain", "open", {"supported_features": 1}),
        ("sunlight", "cover.curtain", "closed", {"supported_features": 0}),
        ("light_up", "light.lamp", "on", {}),
        ("light_down", "light.lamp", "off", {}),
        ("cool", "fan.desk", "on", {}),
    ],
)
async def test_other_refusals(
    hass, world, hass_ws_client, kind, entity_id, state, attrs
):
    """Nothing to play, nothing to do, or unsupported: refused without a call."""
    client = await hass_ws_client()
    key = "opening:starter_win_bed_n" if kind == "sunlight" else KEY
    request = _bind(hass, world, kind, entity_id, state, attrs, key)
    await _refused(client, world, request, "apply_unsupported")


@pytest.mark.parametrize(
    "state", ["resolved", "declined", "expired", "cancelled", "accepted"]
)
async def test_terminal_or_answered_requests_are_refused(
    hass, world, hass_ws_client, state
):
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    request["state"] = state
    await _refused(client, world, request, "request_not_pending")
    unknown = await _apply(client, "rq_missing")
    assert unknown["error"]["message"] == "invalid_request"


async def test_busy_entities_are_refused(hass, world, hass_ws_client):
    """A command already running on the entity blocks a second one."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    world._toggling_entities.add("light.lamp")
    await _refused(client, world, request, "light_busy", applicable=True)
    world._toggling_entities.clear()
    world._command_running = True
    await _refused(client, world, request, "light_busy", applicable=True)
    world._command_running = False
    request = _bind(hass, world, "cool", "fan.desk", "off")
    world._toggling_entities.add("fan.desk")
    await _refused(client, world, request, "entity_busy", applicable=True)


async def test_two_applies_in_flight_make_one_call(hass, world, hass_ws_client):
    """While the first call is running, a second apply finds the entity busy."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    gate = []

    async def slow(*args, **kwargs):
        gate.append(args)
        # Re-entering now is what a second click would do.
        with pytest.raises(HomeAssistantError, match="request_not_pending"):
            await world.async_apply_request(request["id"], user_id="u", context=None)

    with patch.object(ServiceRegistry, "async_call", side_effect=slow):
        assert (await _apply(client, request["id"]))["success"]
    assert len(gate) == 1
    assert not world._toggling_entities and not world._command_running


async def test_a_failing_service_leaves_the_request_untouched(
    hass, world, hass_ws_client
):
    """The error is returned; the request stays exactly as it was."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    before = dict(request)
    with patch.object(
        ServiceRegistry,
        "async_call",
        new_callable=AsyncMock,
        side_effect=HomeAssistantError("device offline"),
    ):
        result = await _apply(client, request["id"])
    assert result["success"] is False
    assert result["error"]["message"] == "apply_failed"
    assert request == before
    assert request["state"] == "pending" and request["response"] is None
    assert not world._toggling_entities and not world._command_running
    # It can still be answered, and applied again once the device recovers.
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock):
        assert (await _apply(client, request["id"]))["success"]


async def test_plain_accept_and_the_other_answers_still_control_nothing(
    hass, world, hass_ws_client
):
    """Only accept_apply may call a service."""
    client = await hass_ws_client()
    for answer in (
        {"action": "accept"},
        {"action": "defer", "defer": "30m"},
        {"action": "decline"},
    ):
        request = _bind(hass, world, "light_up", "light.lamp", "off")
        request["id"] = f"rq_{answer['action']}"
        with patch.object(
            ServiceRegistry, "async_call", new_callable=AsyncMock
        ) as mock:
            result = await _command(
                client, "respond_request", request_id=request["id"], **answer
            )
            mock.assert_not_called()
        assert result["success"]
        world.requests.clear()


async def test_onboarding_light_is_never_driven(hass, world, hass_ws_client):
    """The first-run lamp has its own confirmation flow."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    world.onboarding.light_id = "light.lamp"
    world.onboarding.state = OnboardingStep.GAME_ON
    await _refused(client, world, request, "apply_unsupported")


async def test_ceiling_fixture_switches_are_driven_with_their_domain(
    hass, world, hass_ws_client
):
    """A lighting switch on a ceiling fixture gets switch.turn_on."""
    client = await hass_ws_client()
    world.apartment.lights["fix"] = CeilingLight("fix", "home", entity_id="switch.ceil")
    request = _bind(hass, world, "light_up", "switch.ceil", "off", key="light:fix")
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        assert (await _apply(client, request["id"]))["success"]
    assert mock.await_args.args == ("switch", "turn_on", {"entity_id": "switch.ceil"})


def test_fahrenheit_homes_move_two_degrees_within_the_celsius_bounds():
    """In Fahrenheit the step is 2 (about 1.1 C) and the bounds still hold."""
    plan = requests_apply.plan_apply(
        "heat",
        "climate.ac",
        "heat",
        {
            **CLIMATE,
            "temperature": 68.0,
            "min_temp": 45,
            "max_temp": 95,
            "target_temp_step": 1,
        },
        SETTINGS,
        fahrenheit=True,
    )
    assert plan.data["temperature"] == 70.0
    with pytest.raises(requests_apply.ApplyRefused):
        requests_apply.plan_apply(
            "heat",
            "climate.ac",
            "heat",
            {**CLIMATE, "temperature": 79.0, "min_temp": 45, "max_temp": 95},
            SETTINGS,
            fahrenheit=True,
        )


async def test_request_settings_climate_bounds(hass, entry, hass_ws_client):
    """The bounds are validated and editable."""
    client = await hass_ws_client()
    runtime = entry.runtime_data
    assert runtime.request_settings["climate_min"] == 18.0
    assert runtime.request_settings["climate_max"] == 26.0
    assert (
        await _command(client, "set_request_settings", climate_min=19, climate_max=24.5)
    )["success"]
    assert (
        runtime.request_settings["climate_min"],
        runtime.request_settings["climate_max"],
    ) == (19.0, 24.5)
    for bad in (
        {"climate_min": 25},  # not below the current maximum
        {"climate_max": 19},
        {"climate_min": 30, "climate_max": 20},
        {"climate_min": 2},
        {"climate_max": 40},
    ):
        assert not (await _command(client, "set_request_settings", **bad))["success"]
    assert runtime.request_settings["climate_min"] == 19.0
    assert (
        await _command(client, "set_request_settings", climate_min=10, climate_max=30)
    )["success"]


async def test_authority_only_accept_apply_calls_services(hass, world, hass_ws_client):
    """Across a long lifecycle, the only service call is the one the user asked for."""
    client = await hass_ws_client()
    request = _bind(hass, world, "light_up", "light.lamp", "off")
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as mock:
        for step in range(30):
            now = dt_util.utcnow().timestamp() + step * 60
            world._advance_world(now)
            world._update_requests(now)
            world.snapshot(now)
            world._tick(dt_util.utcnow())
        await hass.async_block_till_done()
        mock.assert_not_called()
        assert (await _apply(client, request["id"]))["success"]
        mock.assert_awaited_once()
