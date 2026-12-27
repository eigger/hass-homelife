"""Onboarding, the generic lights-out reaction and the traces it leaves."""

from datetime import timedelta

import pytest
from homeassistant.const import STATE_OFF, STATE_ON
from homeassistant.core import Context, callback
from homeassistant.util import dt as dt_util

from custom_components.homelife import choice
from custom_components.homelife.room_onboarding import OnboardingStep

from .helpers import LIGHT, _advance, _command, _room, _set_state


def _noon():
    """The next midday, comfortably ahead so existing tokens stay valid in order."""
    now = dt_util.now()
    noon = now.replace(hour=12, minute=0, second=0, microsecond=0)
    return noon if noon > now + timedelta(minutes=1) else noon + timedelta(days=1)


def _mori(runtime):
    now = dt_util.utcnow().timestamp()
    return next(
        item
        for item in runtime.snapshot(now)["apartment"]["residents"]
        if item["id"] == "mori"
    )


# A resident drops in on another room for one tick in four, whatever the onboarding
# (which pins nobody before a light is bound): this moment is one of the other three.
@pytest.mark.freeze_time("2026-12-04 20:00:00+00:00")
async def test_new_world_has_mori_as_an_ordinary_resident(entry, hass_ws_client):
    """Mori lives in the resident list, pinned at the desk while onboarding runs."""
    room = await _room(await hass_ws_client())
    assert "resident" not in room and "book" not in room and "chair" not in room
    assert room["onboarding"] == {"state": "connect", "light_id": None}
    assert room["traces"] == []
    members = room["apartment"]["residents"]
    assert [item["id"] for item in members] == ["mori"]
    mori = members[0]
    assert (mori["kind"], mori["personality"], mori["room_id"]) == (
        "mori",
        "calm",
        "home",
    )
    assert mori["current_room_id"] == "home"


async def test_onboarding_flow_end_to_end(hass, entry, hass_ws_client, freezer):
    """Bind, turn on in the game, switch off for real: Mori leaves a book."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call.data["entity_id"])
        hass.states.async_set(LIGHT, STATE_ON, context=call.context)

    hass.services.async_register("light", "turn_on", turn_on)
    runtime = entry.runtime_data
    client = await hass_ws_client()
    freezer.move_to(_noon())
    await _advance(hass, freezer, 5)
    # The clock has jumped: start from a rested Mori, whatever the jump cost.
    runtime.apartment.residents["mori"].energy = 80
    before = _mori(runtime)["needs"]

    assert (await _command(client, "bind", entity_id=LIGHT))["success"]
    assert runtime.onboarding.state == OnboardingStep.GAME_ON
    # Flicking the real light before the game asks for it does not qualify.
    await _set_state(hass, STATE_ON)
    await _set_state(hass, STATE_OFF)
    assert runtime.onboarding.state == OnboardingStep.GAME_ON
    assert not (await _command(client, "light", entity_id="light.other", on=True))[
        "success"
    ]
    assert (await _command(client, "light", entity_id=LIGHT, on=True))["success"]
    assert calls == [LIGHT]
    assert runtime.onboarding.state == OnboardingStep.EXTERNAL_OFF

    # Mori is held at the desk and his needs do not move for hours.
    await _advance(hass, freezer, 3 * 3600)
    mori = _mori(runtime)
    assert mori["needs"] == before
    assert (mori["activity"], mori["furniture_id"]) == ("read", "starter_desk")
    assert runtime.traces == []

    await _set_state(hass, STATE_OFF)
    assert runtime.onboarding.state == OnboardingStep.DONE
    [trace] = runtime.traces
    assert trace["resident_id"] == "mori"
    assert (trace["prop"], trace["location"], trace["reason"]) == (
        "book",
        "chair",
        "rested",
    )
    assert trace["furniture_id"] == "starter_chair"
    assert runtime.journal[-1]["event"] == "rested"
    assert runtime.journal[-1]["resident_id"] == "mori"
    assert (await _room(client))["traces"] == [trace]
    assert calls == [LIGHT]

    # From here on Mori joins the normal decision loop and his needs move.
    await _advance(hass, freezer, 3 * 3600)
    assert _mori(runtime)["needs"] != before


async def test_confirmation_ignores_other_users_and_a_busy_window(
    hass, entry, hass_ws_client
):
    """Only the sent command's context (or no user) confirms the ON feedback."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call)

    hass.services.async_register("light", "turn_on", turn_on)
    runtime = entry.runtime_data
    runtime.async_bind(LIGHT)
    client = await hass_ws_client()
    assert (await _command(client, "light", entity_id=LIGHT, on=True))["success"]
    assert runtime.onboarding.state == OnboardingStep.GAME_ON
    repeated = await _command(client, "light", entity_id=LIGHT, on=True)
    assert repeated["error"]["message"] == "light_busy"
    assert len(calls) == 1
    # Feedback caused by someone else's command does not confirm the window.
    hass.states.async_set(LIGHT, STATE_ON, context=Context(user_id="someone"))
    await hass.async_block_till_done()
    assert runtime.onboarding.state == OnboardingStep.GAME_ON


async def test_confirmation_accepts_a_child_of_the_sent_command(
    hass, entry, hass_ws_client
):
    """Feedback whose parent is the command's context confirms the light."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call)

    hass.services.async_register("light", "turn_on", turn_on)
    runtime = entry.runtime_data
    runtime.async_bind(LIGHT)
    client = await hass_ws_client()
    assert (await _command(client, "light", entity_id=LIGHT, on=True))["success"]
    hass.states.async_set(
        LIGHT, STATE_ON, context=Context(user_id="u", parent_id=calls[0].context.id)
    )
    await hass.async_block_till_done()
    assert runtime.onboarding.state == OnboardingStep.EXTERNAL_OFF


async def test_waits_for_delayed_state_without_sending_again(
    hass, entry, hass_ws_client
):
    """Cloud light acknowledgements do not substitute for real state feedback."""
    calls = []

    @callback
    def turn_on(call):
        calls.append(call)

    hass.services.async_register("light", "turn_on", turn_on)
    entry.runtime_data.async_bind(LIGHT)
    client = await hass_ws_client()
    assert (await _command(client, "light", entity_id=LIGHT, on=True))["success"]
    assert entry.runtime_data.onboarding.state == OnboardingStep.GAME_ON
    await _set_state(hass, STATE_ON)
    assert entry.runtime_data.onboarding.state == OnboardingStep.EXTERNAL_OFF


async def test_restart_restarts_confirmation_if_light_is_already_off(hass, entry):
    """Mirroring an off lamp at startup keeps the unfinished onboarding usable."""
    entry.runtime_data.async_bind(LIGHT)
    entry.runtime_data.onboarding.state = OnboardingStep.EXTERNAL_OFF
    assert await hass.config_entries.async_unload(entry.entry_id)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert entry.runtime_data.onboarding.state == OnboardingStep.GAME_ON
    assert entry.runtime_data.traces == []


async def test_unknown_to_off_does_not_create_a_trace(hass, entry, freezer):
    """The previous light state must be known ON to count as lights-out."""
    freezer.move_to(_noon())
    runtime = entry.runtime_data
    runtime.async_bind(LIGHT)
    runtime.onboarding.state = OnboardingStep.DONE
    await _set_state(hass, STATE_ON)
    await _set_state(hass, "unavailable")
    await _set_state(hass, STATE_OFF)
    assert runtime.traces == []


async def test_ceiling_light_lights_out_during_onboarding_leaves_no_book(
    hass, entry, hass_ws_client
):
    """Mori stays pinned: only the final onboarding step produces the reaction."""
    entry.runtime_data.onboarding.state = OnboardingStep.GAME_ON
    client = await hass_ws_client()
    created = await _command(client, "add_fixture", room_id="home", x=50, y=35)
    request = {"light_id": created["result"]["light_id"], "entity_id": None}
    assert (await _command(client, "set_fixture", on=True, **request))["success"]
    assert (await _command(client, "set_fixture", on=False, **request))["success"]
    assert entry.runtime_data.traces == []
    assert _mori(entry.runtime_data)["activity"] == "read"


async def _lit_reader(hass, entry, hass_ws_client, freezer, energy, monkeypatch):
    """Finish onboarding and seat a calm resident reading under a ceiling light."""
    client = await hass_ws_client()
    freezer.move_to(_noon())
    runtime = entry.runtime_data
    runtime.onboarding.state = OnboardingStep.DONE
    runtime.apartment.remove_resident("mori")
    member_id = runtime.async_add_resident("Ann", "person_casual", "home")
    member = runtime.apartment.residents[member_id]
    member.personality = "calm"
    # Exercise the reading turn independently of the random resident ID.
    monkeypatch.setattr(
        "custom_components.homelife.creativity.work_turn", lambda *args: False
    )
    runtime.async_remove_furniture("starter_rug")
    monkeypatch.setitem(choice.BASE, "read", 50.0)
    member.energy = energy
    created = await _command(client, "add_fixture", room_id="home", x=50, y=35)
    request = {"light_id": created["result"]["light_id"], "entity_id": None}
    assert (await _command(client, "set_fixture", on=True, **request))["success"]
    return runtime, member, client, request


@pytest.mark.parametrize(
    ("energy", "remove_chair", "activity", "location", "reason", "furniture_id"),
    [
        (37, False, "sleep", "desk", "tired", "starter_desk"),
        (80, False, "read", "chair", "rested", "starter_chair"),
        (80, True, "rest", "desk", "noChair", "starter_desk"),
    ],
)
async def test_any_reader_reacts_when_the_room_goes_dark(
    hass,
    entry,
    hass_ws_client,
    freezer,
    energy,
    remove_chair,
    activity,
    location,
    reason,
    furniture_id,
    monkeypatch,
):
    """Tired sleeps, rested moves to a chair, and without a chair the book is left."""
    runtime, member, client, request = await _lit_reader(
        hass, entry, hass_ws_client, freezer, energy, monkeypatch
    )
    if remove_chair:
        runtime.async_remove_furniture("starter_chair")
    now = dt_util.utcnow().timestamp()
    current = next(
        item
        for item in runtime.snapshot(now)["apartment"]["residents"]
        if item["id"] == member.id
    )
    assert (current["activity"], current["furniture_id"]) == ("read", "starter_desk")

    assert (await _command(client, "set_fixture", on=False, **request))["success"]
    assert runtime.traces == [
        {
            "resident_id": member.id,
            "prop": "book",
            "location": location,
            "furniture_id": furniture_id,
            "reason": reason,
            "at": now,
        }
    ]
    assert runtime.journal[-1]["event"] == reason
    assert runtime.journal[-1]["resident_name"] == "Ann"
    now = dt_util.utcnow().timestamp()
    reacted = next(
        item
        for item in runtime.snapshot(now)["apartment"]["residents"]
        if item["id"] == member.id
    )
    assert reacted["activity"] == activity
    if activity == "read":
        assert reacted["furniture_id"] == "starter_chair"
    snapshot = await _room(client)
    assert snapshot["traces"] == runtime.traces


async def test_trace_is_cleared_when_the_resident_reads_in_a_lit_room(
    hass, entry, hass_ws_client, freezer, monkeypatch
):
    """One book per resident, put away once she reads under a light again."""
    runtime, member, client, request = await _lit_reader(
        hass, entry, hass_ws_client, freezer, 80, monkeypatch
    )
    assert (await _command(client, "set_fixture", on=False, **request))["success"]
    first = runtime.traces[0]["at"]
    await _advance(hass, freezer, 130)
    # Still dark: the book stays where it was left.
    assert [trace["resident_id"] for trace in runtime.traces] == [member.id]
    assert (await _command(client, "set_fixture", on=True, **request))["success"]
    # What she took up in the dark is finished first; then the book again.
    for _ in range(40):
        await _advance(hass, freezer, 60)
        if not runtime.traces:
            break
    assert runtime.traces == []
    # The websocket client's login has run out meanwhile.
    await runtime.async_set_fixture(
        request["light_id"], entity_id=None, turn_on=False, context=None
    )
    await hass.async_block_till_done()
    assert len(runtime.traces) == 1
    assert runtime.traces[0]["at"] > first


async def test_removing_the_chair_returns_the_book_to_the_desk(
    hass, entry, hass_ws_client, freezer, monkeypatch
):
    """A book left beside a chair follows the chair, or the desk if it is removed."""
    runtime, member, client, request = await _lit_reader(
        hass, entry, hass_ws_client, freezer, 80, monkeypatch
    )
    assert (await _command(client, "set_fixture", on=False, **request))["success"]
    assert runtime.traces[0]["location"] == "chair"
    runtime.async_remove_furniture("starter_chair")
    trace = runtime.traces[0]
    assert (trace["location"], trace["reason"], trace["furniture_id"]) == (
        "desk",
        "chairRemoved",
        "starter_desk",
    )


async def test_other_residents_live_normally_during_onboarding(hass, entry, freezer):
    """Only Mori is pinned; everyone else's needs keep moving."""
    freezer.move_to(_noon())
    runtime = entry.runtime_data
    runtime.onboarding.state = OnboardingStep.GAME_ON
    member_id = runtime.async_add_resident("Bo", "cat", "home")
    await _advance(hass, freezer, 1)
    freezer.tick(timedelta(hours=3))
    runtime._advance_world(dt_util.utcnow().timestamp())
    assert runtime.apartment.residents[member_id].hunger < 80
    assert runtime.apartment.residents["mori"].hunger == 80
    assert runtime.apartment.residents["mori"].energy == 80


async def test_mori_is_pinned_only_during_the_light_check(hass, entry, freezer):
    """Connect and done are free; game_on and external_off hold him at the desk."""
    freezer.move_to(_noon())
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    states = {
        OnboardingStep.CONNECT: False,
        OnboardingStep.GAME_ON: True,
        OnboardingStep.EXTERNAL_OFF: True,
        OnboardingStep.DONE: False,
    }
    for state, pinned in states.items():
        runtime.onboarding.state = state
        assert runtime._onboarding_pinned(mori) is pinned
    assert not runtime._onboarding_pinned(
        runtime.apartment.residents[runtime.async_add_resident("Bo", "cat", "home")]
    )


async def test_mori_lives_normally_without_a_lamp(hass, entry, freezer):
    """A home that never binds a lamp keeps Mori's needs moving."""
    freezer.move_to(_noon())
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    await _advance(hass, freezer, 1)
    assert runtime.onboarding.state == OnboardingStep.CONNECT
    before = (mori.energy, mori.hunger, mori.fun)
    freezer.tick(timedelta(hours=3))
    runtime._advance_world(dt_util.utcnow().timestamp())
    assert (mori.energy, mori.hunger, mori.fun) != before


async def test_removing_the_lamp_mid_onboarding_unpins_mori(hass, entry, freezer):
    """Back in connect Mori resumes his life without a catch-up burst."""
    freezer.move_to(_noon())
    runtime = entry.runtime_data
    runtime.async_bind(LIGHT)
    await _advance(hass, freezer, 1)
    mori = runtime.apartment.residents["mori"]
    assert runtime._onboarding_pinned(mori)
    freezer.tick(timedelta(hours=5))
    runtime._advance_world(dt_util.utcnow().timestamp())
    held = (mori.hunger, mori.energy)
    assert held == (80, 80)  # frozen while pinned
    runtime.async_remove_lamp()
    assert runtime.onboarding.state == OnboardingStep.CONNECT
    assert not runtime._onboarding_pinned(mori)
    runtime._advance_world(dt_util.utcnow().timestamp())
    assert (mori.hunger, mori.energy) == held
    freezer.tick(timedelta(hours=1))
    runtime._advance_world(dt_util.utcnow().timestamp())
    assert (mori.hunger, mori.energy) != held


def test_armchair_readers_are_detected_before_lights_out(hass, monkeypatch):
    from custom_components.homelife.room import RoomRuntime

    runtime = RoomRuntime(hass)
    monkeypatch.setattr(runtime, "_advance_world", lambda now: None)
    monkeypatch.setattr(
        runtime,
        "_evaluate_residents",
        lambda *args, **kwargs: [
            {
                "activity": "read",
                "furniture_kind": "armchair",
                "current_room_id": "home",
            },
            {
                "activity": "sit",
                "furniture_kind": "armchair",
                "current_room_id": "home",
            },
        ],
    )
    assert len(runtime._readers(1, {"home"})) == 1
