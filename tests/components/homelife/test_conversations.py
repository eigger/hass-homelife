"""LIFE-03 server clock, knowledge boundaries and ordinary leisure."""

import json
from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import room
from custom_components.homelife.apartment import Apartment, ResidentMember
from custom_components.homelife.conversations import (
    DAY,
    Conversations,
    ConversationTurn,
    Delivery,
    Fact,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.world_events import WorldEvents

WINDOW = "starter_win_bed_n"
NOW = 43200


def pair(a="mori", b="luna"):
    return [
        {
            "id": who,
            "social_peer_id": peer,
            "current_room_id": "home",
            "activity": "rest",
        }
        for who, peer in ((a, b), (b, a))
    ]


@pytest.fixture
def home():
    h = Apartment.starter()
    for who in ("luna", "third"):
        h.residents[who] = ResidentMember(who, who, "cat", "home")
    return h


def bird(state, who="mori", cause="visit", at=NOW):
    state.facts[cause, who] = Fact(cause, "bird", who, WINDOW, at)


@pytest.mark.parametrize(
    "interrupt",
    [
        {"activity": "sleep"},
        {"current_room_id": "away"},
        {"social_peer_id": None},
        {"ball_partner_id": "mori"},
        {"activity": "create"},
        {"player": {"reaction": "pet"}},
    ],
)
def test_interrupted_before_or_after(home, interrupt):
    for delivered in (False, True):
        state = Conversations()
        bird(state)
        plans = pair()
        state.tick(home, WorldEvents(), plans, set(), NOW)
        assert state.active.deadline == NOW + 4
        if delivered:
            state.tick(home, WorldEvents(), plans, set(), NOW + 4)
        plans[1].update(interrupt)
        state.tick(
            home, WorldEvents(), plans, set(), NOW + 4.01 if delivered else NOW + 3.99
        )
        assert state.active is None
        assert len(state.history) == int(delivered)


def test_delivery_restart_and_no_relay(home):
    state = Conversations()
    bird(state)
    events = WorldEvents()
    state.tick(home, events, pair(), {"luna"}, NOW)
    assert not state.active
    state.tick(home, events, pair(), set(), NOW)
    saved = json.loads(json.dumps(state.dump()))
    restored = Conversations.restore(saved, home, NOW + 20)
    assert not restored.history and not restored.active
    for _ in range(2):
        plans = pair()
        state.annotate(plans, set(), NOW + 2)
        assert plans[0]["conversation"]["key"] == "talk_bird"
        state.annotate(pair(), set(), NOW + 5)
        assert saved == state.dump()
    for _ in range(2):
        state.tick(home, events, pair(), set(), NOW + 4)
    plans = pair()
    state.annotate(plans, set(), NOW + 6)
    assert plans[1]["conversation"]["speaker"] == "luna"
    assert plans[0]["conversation"]["key"] == "talk_bird_reply"
    restored = Conversations.restore(
        json.loads(json.dumps(state.dump())), home, NOW + 8
    )
    assert len(restored.history) == 1 and restored.history[0].pending
    assert ("visit", "luna") not in restored.facts
    restored.tick(home, events, pair("luna", "third"), set(), NOW + 2000)
    assert not restored.active
    bird(restored, "luna")
    restored.tick(home, events, pair("luna", "mori"), set(), NOW + 2001)
    assert not restored.active and not restored.history[0].pending
    restored.clean(home, NOW + DAY + 4)
    assert not restored.history and not restored.facts


def test_shared_and_work(home):
    state = Conversations()
    for who in ("mori", "luna"):
        bird(state, who)
    for offset in (0, 4, 8):
        state.tick(home, WorldEvents(), pair(), set(), NOW + offset)
        if not offset:
            assert state.active.topic == "shared_bird"
    assert not state.history[0].pending
    home.works["w"] = dict(
        id="w", author="luna", result="picture", created_at=NOW, display="starter_desk"
    )
    state.tick(home, WorldEvents(), pair(), set(), NOW + 1800)
    assert not state.active
    state.tick(home, WorldEvents(), pair(), set(), NOW + 1804)
    assert state.active.topic == "picture" and state.active.fact.who == "luna"
    state.tick(home, WorldEvents(), pair(), set(), NOW + 1808)
    assert state.history[-1].pending
    home.works.clear()
    state.tick(home, WorldEvents(), pair(), set(), NOW + 1809)
    assert not state.active and not state.history[-1].pending


def test_cleanup(home):
    state = Conversations.restore(
        {"facts": [None, {}, {"who": []}], "history": False}, home, NOW
    )
    for i in range(4):
        at = NOW + i * 1900
        bird(state, cause=str(i), at=at)
        for offset in (0, 4, 8):
            state.tick(home, WorldEvents(), pair(), set(), at + offset)
    assert [d.pending for d in state.history] == [False, True, True, True]
    del home.openings[WINDOW]
    state.clean(home, at + 9)
    assert not any(d.pending for d in state.history)
    del home.residents["luna"]
    state.clean(home, at + 10)
    assert not state.history
    bird(state)
    state.clean(home, NOW - 1)
    assert not state.facts


@pytest.mark.parametrize("screens", [0, 1, 2])
def test_runtime_delivery(hass, monkeypatch, screens):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    h = runtime.apartment
    h.furniture.clear()
    h.residents["luna"] = ResidentMember("luna", "Luna", "cat", "home")
    for member in h.residents.values():
        member.affinity = {"mori": 7200, "luna": 7200}
        member.needs_updated_at = member.social_updated_at = NOW
    wakes = []
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda hass, cb, when: wakes.append(when.timestamp()),
    )
    monkeypatch.setattr(runtime, "_event_opportunities", lambda now: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    runtime.events.traces.append(
        dict(
            id="visit",
            kind="feather",
            target=WINDOW,
            room="home",
            started=NOW - 100,
            expires=NOW + 3600,
            witnesses={"mori": NOW - 10},
            offset=(0.1, 0.2),
        )
    )
    for at in range(NOW, NOW + 1800, 55):
        now = at
        runtime._tick(dt_util.utcnow())
        if runtime.conversations.active:
            break
    assert runtime.conversations.active
    assert wakes[-1] == now + 4
    for _ in range(screens):
        plans = runtime._resident_members_snapshot(now + 1, set())
        assert plans[0]["conversation"]["speaker"] == "mori"
    assert not runtime.conversations.history
    now += 4
    runtime._changed(now)
    assert wakes[-1] == now and runtime.conversations.active
    runtime._tick(dt_util.utcnow())
    for _ in range(screens):
        plans = runtime._resident_members_snapshot(now + 1, set())
        assert plans[1]["conversation"]["speaker"] == "luna"
    assert wakes[-1] == now + 4
    assert len(runtime._storage_data()["conversations"]["history"]) == 1
    assert (
        list(runtime.events.sightings()) == [("visit", "mori", "bird", NOW - 10)]
        and not h.works
    )
    for at in range(now + 55, now + 3600, 55):
        now = at
        runtime._tick(dt_util.utcnow())
        if not runtime.conversations.history[0].pending:
            break
    assert not runtime.conversations.history[0].pending
    assert all(who != "luna" for _, who, _, _ in runtime.events.sightings())
    assert "luna" in runtime.conversations.visits


def test_clock_reversal_and_unrelated_window(home):
    state = Conversations()
    bird(state)
    plans = pair()
    plans[1].update(activity="window", opening_id=WINDOW)
    for offset in (0, 4, 4, 8):
        state.tick(home, WorldEvents(), plans, set(), NOW + offset)
    assert state.history[0].pending
    for offset in (2, 6, 10, 2000, 2004):
        state.tick(home, WorldEvents(), plans, set(), NOW + offset)
    assert len(state.history) == 1 and not state.history[0].pending
    assert not state.active


def test_month_of_conversations(home):
    state = Conversations()
    delivered = set()
    for i in range(30 * 6):
        at = NOW + i * 14400
        bird(state, cause=str(i), at=at)
        for offset in (0, 4, 4, 8):
            state.tick(home, WorldEvents(), pair(), set(), at + offset)
        assert len(state.facts) <= 6 and len(state.history) <= 6
        assert sum(d.pending for d in state.history) <= 3
        assert state.history[-1].cause not in delivered
        delivered.add(state.history[-1].cause)
    assert len(delivered) == 180


@pytest.mark.parametrize("listener", ["luna", "mori"])
def test_available_interest_only(hass, listener):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    h = runtime.apartment
    h.residents["luna"] = ResidentMember("luna", "Luna", "cat", "home")
    author = "luna" if listener == "mori" else "mori"
    state = runtime.conversations
    bird(state, author)
    h.works["w"] = dict(
        id="w", author=author, result="picture", created_at=NOW, display="starter_desk"
    )
    state.history = [
        Delivery("visit", author, listener, NOW, True),
        Delivery("work/w", author, listener, NOW + 1800, True),
    ]
    state.clean(h, NOW + 1801)
    for now in range(NOW + 1810, NOW + 14400, 55):
        turn = ConversationTurn()
        plans = runtime._evaluate_residents(
            now, {"home"}, update_plan=True, conversation_turn=turn
        )
        if listener in turn.offered:
            break
    chosen = turn.offered[listener]
    assert chosen.cause == ("visit" if listener == "luna" else "work/w")
    plan = next(p for p in plans if p["id"] == listener)
    assert plan["activity"] == ("window" if listener == "luna" else "admire")
    state.tick(h, runtime.events, plans, runtime._urgent, now, turn.offered)
    assert [d.pending for d in state.history] == [
        listener == "mori",
        listener == "luna",
    ]
    assert list(state.interests(listener, now, False)) == [chosen]
