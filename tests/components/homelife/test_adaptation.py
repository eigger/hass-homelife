"""Learning and adaptation: coping values, expectations, the household and independence."""

from unittest.mock import AsyncMock, patch

import pytest
from homeassistant.core import Context, Event, ServiceRegistry, State

from custom_components.homelife import feelings, household
from custom_components.homelife import requests_rules as rules
from custom_components.homelife.apartment import Furniture
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_notices import clean_notice_state

from . import test_coping as coping
from .test_requests import BASE, SOCIABLE, House, _at

NOON = coping.NOON
DAY = 86400.0


@pytest.fixture
def house_factory(hass, monkeypatch, freezer):
    """Make a cold one-room house with an opted-in air conditioner (clock reset)."""

    def make(**kwargs):
        return House(hass, monkeypatch, freezer, **kwargs)

    return make


def _cold_cycle(runtime, temps, start, *, hold=1260.0):
    """One cold episode that clears by itself: cold at ``start``, warm after ``hold``."""
    temps["home"] = 12.0
    runtime._resident_members_snapshot(start, {"home"})
    temps["home"] = 22.0
    runtime._resident_members_snapshot(start + hold, {"home"})


def _learner(hass, monkeypatch):
    runtime = coping._runtime(
        hass,
        furniture=[Furniture("sofa", "home", "sofa", 30, 60)],
        residents=[coping._person("a", coping.HOMEBODY)],
    )
    temps = {"home": 22.0}
    coping._readings(monkeypatch, runtime, temps)
    return runtime, temps, runtime.apartment.residents["a"]


# ------------------------------------------------------------------ coping learning


def test_coping_that_works_is_preferred_next_time(hass, monkeypatch):
    """Each success moves the value toward 1 by a fifth; it is deterministic."""
    runtime, temps, member = _learner(hass, monkeypatch)
    assert member.coping_value["blanket"] == 0.5
    expected = 0.5
    for cycle in range(5):
        _cold_cycle(runtime, temps, NOON + cycle * 7200)
        assert member.discomfort == {}
        expected += 0.2 * (1.0 - expected)
        assert member.coping_value["blanket"] == pytest.approx(expected, abs=1e-3)
    assert member.coping_value["blanket"] >= feelings.LEARNED_COPING
    assert {k: v for k, v in member.coping_value.items() if k != "blanket"} == {
        k: 0.5 for k in feelings.COPING_WEIGHTS if k != "blanket"
    }
    summary = feelings.adaptation_summary(member)
    assert summary["prefers"] == [{"axis": "cold", "kind": "blanket"}]
    assert summary["asks_less"] == []
    # The same story always ends the same way.
    again_runtime, again_temps, again = _learner(hass, monkeypatch)
    for cycle in range(5):
        _cold_cycle(again_runtime, again_temps, NOON + cycle * 7200)
    assert again.coping_value == member.coping_value
    assert again.traits == member.traits


def test_late_clearing_and_abandoned_coping(hass, monkeypatch):
    """A slow clear is neutral; a way of coping that cannot be done counts for nothing."""
    runtime, temps, member = _learner(hass, monkeypatch)
    _cold_cycle(runtime, temps, NOON, hold=2400.0)
    assert member.coping_value["blanket"] == 0.5
    # The sofa is gone: the blanket cannot be used.
    other, other_temps, other_member = _learner(hass, monkeypatch)
    other_temps["home"] = 12.0
    other._resident_members_snapshot(NOON, {"home"})
    assert other_member.discomfort["cold"]["coping"] == "blanket"
    other.apartment.furniture.clear()
    other._resident_members_snapshot(NOON + 60, {"home"})
    assert other_member.coping_value["blanket"] == pytest.approx(0.4)
    # Only once per choice, however long it lasts.
    other._resident_members_snapshot(NOON + 120, {"home"})
    assert other_member.coping_value["blanket"] == pytest.approx(0.4)


def test_escalating_to_a_request_teaches_a_lukewarm_value(hass, monkeypatch, freezer):
    """The way of coping that was not enough is valued at 0.3, once."""
    house = House(hass, monkeypatch, freezer)
    member = house.runtime.apartment.residents["a"]
    request = house.asked()
    kind = member.discomfort["cold"]["coping"]
    assert member.coping_value[kind] == pytest.approx(0.5 + 0.2 * (0.3 - 0.5))
    assert member.discomfort["cold"]["escalated"]
    before = dict(member.coping_value)
    house.runtime.async_respond_request(request["id"], "decline", user_id="u")
    assert member.coping_value == before  # a decline teaches nothing about coping


def test_learned_values_persist_across_a_reload(hass, monkeypatch):
    """Coping, expectations, character and the household all survive saving."""
    runtime, temps, member = _learner(hass, monkeypatch)
    _cold_cycle(runtime, temps, NOON)
    member.expected_accept["heat"] = 0.31
    household.observe(runtime.household_prefs, "cold", 20.0, NOON)
    saved = runtime._storage_data()
    again = RoomRuntime(hass)
    again._restore_world(saved, NOON)
    back = again.apartment.residents["a"]
    assert back.coping_value == member.coping_value
    assert back.expected_accept == member.expected_accept
    assert back.traits == member.traits
    assert again.household_prefs == runtime.household_prefs
    assert again.notice_state["adapted"] == {}
    # Unreadable saved values fall back to neutral defaults.
    saved["household_prefs"] = {"cold": {"mean": "x", "count": "y"}, "hot": 3}
    saved["notice_state"] = {"adapted": {"a": 4}}
    again._restore_world(saved, NOON)
    assert again.household_prefs == {}
    assert again.notice_state == clean_notice_state({})


# --------------------------------------------------------------- expected accept


def _decide(house, request, action, **kwargs):
    house.runtime.async_respond_request(request["id"], action, user_id="u", **kwargs)


@pytest.mark.parametrize(("reason", "target"), [("not_now", 0.35), (None, 0.25)])
def test_a_decline_lowers_the_expectation_softly(house_factory, reason, target):
    """Not now and a plain no teach different, bounded amounts."""
    house = house_factory()
    member = house.runtime.apartment.residents["a"]
    bond = member.relationship["familiarity"]
    request = house.asked()
    _decide(house, request, "decline", reason=reason)
    assert member.expected_accept["heat"] == pytest.approx(
        0.6 + 0.25 * (target - 0.6), abs=1e-3
    )
    assert member.expected_accept["cool"] == 0.6
    assert member.relationship["familiarity"] == bond
    assert member.relationship["trust"] == 0


def test_i_like_it_teaches_the_household_not_a_blanket_ban(house_factory):
    """For heat and cool the answer is about this temperature, not about asking."""
    house = house_factory()
    member = house.runtime.apartment.residents["a"]
    request = house.asked()
    _decide(house, request, "decline", reason="i_like_it")
    assert member.expected_accept["heat"] == 0.6
    assert house.runtime.household_prefs["cold"]["mean"] == pytest.approx(14.0)
    assert house.runtime.household_prefs["cold"]["count"] == 1.0


def test_i_like_it_for_other_kinds_lowers_that_kind(house_factory):
    """Light and music have no band: the kind itself is asked for less."""
    house = house_factory()
    member = house.runtime.apartment.residents["a"]
    request = house.asked()
    request.update(kind="music", purpose=rules.make_purpose("music"))
    request["response"] = {
        "by": "u",
        "action": "decline",
        "reason": "i_like_it",
        "at": house.now,
    }
    house.runtime._finish(request, rules.DECLINED, None, house.now)
    assert member.expected_accept["music"] == pytest.approx(0.45)
    assert house.runtime.household_prefs == {}


def test_accepted_and_verified_raises_expectation_and_independence_falls(
    house_factory,
):
    """Being helped makes the resident more likely to ask, and a little less self-reliant."""
    house = house_factory()
    member = house.runtime.apartment.residents["a"]
    request = house.asked()
    independence = member.traits["independence"] = feelings.base_independence(member)
    _decide(house, request, "accept")
    house.temps["home"] = 15.2
    house.run(60)
    assert request["resolution"] == "verified"
    assert member.relationship["trust"] == 1
    assert member.expected_accept["heat"] == pytest.approx(0.7)
    assert member.traits["independence"] == pytest.approx(independence - 0.002)


def test_accepted_but_unverified_and_silent_expiry(house_factory):
    """Trying and failing is neutral-ish; being away barely matters."""
    tried = house_factory()
    request = tried.asked()
    _decide(tried, request, "accept")
    tried.run(41 * 60)
    assert request["state"] == "expired"
    member = tried.runtime.apartment.residents["a"]
    assert member.expected_accept["heat"] == pytest.approx(0.575, abs=1e-3)
    silent = house_factory()
    request = silent.asked()
    silent.run(46 * 60)
    assert request["state"] == "expired"
    member = silent.runtime.apartment.residents["a"]
    assert member.expected_accept["heat"] == pytest.approx(0.59, abs=1e-3)


def test_expectation_never_goes_below_the_floor(hass):
    """However often it is declined, a resident can still ask."""
    member = coping._person("a", coping.HOMEBODY)
    for _ in range(200):
        feelings.learn_expected_accept(member, "heat", 0.0)
    assert member.expected_accept["heat"] == feelings.EXPECTED_FLOOR
    for _ in range(200):
        feelings.learn_expected_accept(member, "heat", 1.0)
    assert member.expected_accept["heat"] <= 1.0
    feelings.learn_expected_accept(member, "nonsense", 0.0)
    assert "nonsense" not in member.expected_accept


def test_a_week_of_declines_means_fewer_requests_and_life_goes_on(
    hass, monkeypatch, freezer
):
    """Declined requests become rarer, while needs and activities carry on."""
    traits = {**SOCIABLE, "independence": 0.55}

    def week(action):
        house = House(hass, monkeypatch, freezer, traits=traits)
        member = house.runtime.apartment.residents["a"]
        asked = 0
        activities = set()
        # Cold at noon: at four in the morning a blanket is enough to sleep on.
        house.temps["home"] = 22.0
        house.run(8 * 3600, step=240)
        noon = house.now
        for day in range(10):
            end = noon + (day + 1) * DAY
            house.temps["home"] = 14.0
            house.run(1500, step=240)
            for request in house.requests("pending"):
                asked += 1
                house.runtime.async_respond_request(
                    request["id"],
                    action,
                    user_id="u",
                    **({"reason": "not_now"} if action == "decline" else {}),
                )
            if action == "accept":
                house.temps["home"] = 15.5
                house.run(240, step=240)
            house.temps["home"] = 22.0
            while house.now < end:
                house.run(min(3600, end - house.now), step=240)
                snap = house.runtime._resident_members_snapshot(
                    house.now, house.runtime._lit_rooms()
                )
                activities.add(snap[0]["activity"])
        return asked, member, activities

    declined, member, activities = week("decline")
    accepted, other, _ = week("accept")
    assert 0 < declined < accepted
    assert member.expected_accept["heat"] < 0.6 < other.expected_accept["heat"]
    assert member.expected_accept["heat"] >= feelings.EXPECTED_FLOOR
    assert len(activities) > 1 and 0 <= member.energy <= 100
    # Declines touch no relationship-like value; only coping alone grew self-reliance.
    assert (member.relationship["familiarity"], member.affinity) == (0, {})
    base = feelings.base_independence(member)
    assert 0.55 <= member.traits["independence"] <= max(0.55, base + 0.2)


# --------------------------------------------------------------------- household


def test_household_statistics_are_bounded_and_fade():
    """Evidence needs three observations, is a running mean and halves in a month."""
    prefs: dict = {}
    household.observe(prefs, "cold", 20.0, BASE)
    household.observe(prefs, "cold", 20.4, BASE + 10)
    assert not household.accepts(prefs, "cold", 20.0, BASE + 20)
    household.observe(prefs, "cold", 19.6, BASE + 20)
    assert prefs["cold"]["mean"] == pytest.approx(20.0, abs=0.01)
    assert household.accepts(prefs, "cold", 20.0, BASE + 30)
    assert household.accepts(prefs, "cold", 19.1, BASE + 30)
    assert not household.accepts(prefs, "cold", 18.5, BASE + 30)
    assert not household.accepts(prefs, "cold", None, BASE + 30)
    assert not household.accepts(prefs, "hot", 20.0, BASE + 30)
    # Fading: after one half-life the three observations count 1.5.
    assert household.effective_count(prefs["cold"], BASE + 20) == pytest.approx(3.0)
    assert household.effective_count(
        prefs["cold"], BASE + 20 + household.HALF_LIFE
    ) == pytest.approx(1.5)
    assert not household.accepts(prefs, "cold", 20.0, BASE + 31 * DAY)
    # The hot side mirrors the cold side.
    for index in range(3):
        household.observe(prefs, "hot", 27.0, BASE + index)
    assert household.accepts(prefs, "hot", 27.9, BASE + 5)
    assert not household.accepts(prefs, "hot", 29.0, BASE + 5)
    # The count is capped so that old habits never harden for good.
    for index in range(100):
        household.observe(prefs, "hot", 25.0, BASE + 100 + index)
    assert prefs["hot"]["count"] <= household.COUNT_CAP
    assert prefs["hot"]["mean"] == pytest.approx(25.0, abs=0.2)
    household.observe(prefs, "hot", 999.0, BASE)
    household.observe(prefs, "warm", 20.0, BASE)
    assert set(prefs) == {"cold", "hot"}


def test_setpoint_changes_replace_each_other_within_ten_minutes():
    """A user nudging a setpoint up and down is one decision."""
    prefs: dict = {}
    household.observe(prefs, "cold", 20.0, BASE, setpoint=True)
    household.observe(prefs, "cold", 21.0, BASE + 60, setpoint=True)
    household.observe(prefs, "cold", 22.0, BASE + 120, setpoint=True)
    assert (prefs["cold"]["count"], prefs["cold"]["mean"]) == (1.0, 22.0)
    household.observe(prefs, "cold", 24.0, BASE + 2000, setpoint=True)
    assert prefs["cold"]["count"] == pytest.approx(2.0, abs=0.01)
    assert prefs["cold"]["mean"] == pytest.approx(23.0, abs=0.01)
    assert household.clean_household({"cold": prefs["cold"]}) == {"cold": prefs["cold"]}


def _picky(house, temperature):
    """A resident for whom ``temperature`` is cold, in a room at that temperature."""
    member = house.runtime.apartment.residents["a"]
    member.preferences["temperature"] = {"ideal": 25.0, "tolerance": 2.0}
    house.temps["home"] = temperature
    return member


def test_a_household_that_likes_it_cool_means_coping_not_asking(house_factory):
    """After three "I like it" answers around 20 °C, a 20 °C chill is endured."""
    control = house_factory()
    _picky(control, 20.0)
    control.run(1500)
    assert [r["kind"] for r in control.runtime.requests] == ["heat"]

    house = house_factory()
    member = _picky(house, 20.0)
    for index in range(3):
        household.observe(
            house.runtime.household_prefs, "cold", 20.0, house.now + index
        )
    house.run(4000)
    assert house.runtime.requests == []
    assert member.discomfort["cold"]["active"] and member.discomfort["cold"]["coping"]

    colder = house_factory()
    _picky(colder, 16.0)
    for index in range(3):
        household.observe(
            colder.runtime.household_prefs, "cold", 20.0, colder.now + index
        )
    colder.run(1500)
    assert [r["kind"] for r in colder.runtime.requests] == ["heat"]


def test_the_household_view_fades_over_a_season(house_factory):
    """A month later the same chill is a reason to ask again."""
    house = house_factory()
    _picky(house, 20.0)
    for index in range(3):
        household.observe(
            house.runtime.household_prefs, "cold", 20.0, house.now + index
        )
    house.run(3000)
    assert house.runtime.requests == []
    house.run(32 * DAY, step=300 * 40)
    house.run(DAY, step=240)  # long enough to be awake and have felt it for a while
    kinds = {r["kind"] for r in house.runtime.requests}
    assert kinds == {"heat"}


def test_the_gate_reason_is_household_prefers():
    """The new gate sits among the others and is reported by name."""
    situation = rules.Situation(
        kind="heat", level=80.0, since=BASE - 2000, now=BASE, household_prefers=True
    )
    assert rules.gate_failure(situation) == "household_prefers"
    assert rules.consider(situation, 0.1, 0.6, "k").blocked == "household_prefers"
    assert not rules.consider(situation, 0.1, 0.6, "k").request


# ----------------------------------------------------- observing the user (read only)


def _climate_event(old, new, *, user_id="u", context_id=None, at=BASE):
    return Event(
        "state_changed",
        {
            "entity_id": "climate.ac",
            "old_state": State("climate.ac", old[0], old[1]),
            "new_state": State("climate.ac", new[0], new[1]),
        },
        context=Context(user_id=user_id, id=context_id)
        if context_id
        else Context(user_id=user_id),
        time_fired_timestamp=at,
    )


def test_only_a_users_own_setpoints_are_observed(house_factory):
    """State events with a user context count; everything else is ignored."""
    house = house_factory()
    runtime = house.runtime
    off = ("off", {"temperature": 19})
    heat21 = ("heat", {"temperature": 21})
    assert runtime._observe_household_setpoint(_climate_event(off, heat21))
    assert runtime.household_prefs["cold"]["mean"] == 21.0
    # An automation or the device itself has no user.
    assert not runtime._observe_household_setpoint(
        _climate_event(off, ("heat", {"temperature": 23}), user_id=None)
    )
    # Not a setpoint change.
    assert not runtime._observe_household_setpoint(
        _climate_event(heat21, ("heat", {"temperature": 21, "hvac_action": "heating"}))
    )
    # Other modes: cooling and the dual setpoint of auto modes.
    assert runtime._observe_household_setpoint(
        _climate_event(off, ("cool", {"temperature": 25}), at=BASE + 5000)
    )
    assert runtime.household_prefs["hot"]["mean"] == 25.0
    both = ("heat_cool", {"target_temp_low": 20, "target_temp_high": 26})
    assert runtime._observe_household_setpoint(
        _climate_event(off, both, at=BASE + 9000)
    )
    assert not runtime._observe_household_setpoint(
        _climate_event(off, ("fan_only", {"temperature": 30}), at=BASE + 9500)
    )
    # What HomeLife did for the user (accept and apply) is not the user's own choice.
    runtime._apply_contexts.append("ours")
    assert not runtime._observe_household_setpoint(
        _climate_event(off, ("heat", {"temperature": 27}), context_id="ours")
    )


async def test_observation_through_the_state_machine_calls_no_service(
    hass, house_factory
):
    """A user's setpoint seen on the event bus is learned without any service call."""
    house = house_factory()
    house.runtime._watch_light()
    with patch.object(ServiceRegistry, "async_call", new_callable=AsyncMock) as call:
        hass.states.async_set(
            "climate.ac",
            "heat",
            {"temperature": 21, "hvac_action": "heating"},
            context=Context(user_id="u1"),
        )
        await hass.async_block_till_done()
        hass.states.async_set(
            "climate.ac", "heat", {"temperature": 26, "hvac_action": "heating"}
        )
        await hass.async_block_till_done()
        house.run(3000)
    call.assert_not_called()
    assert house.runtime.household_prefs["cold"]["mean"] == 21.0
    assert house.runtime.household_prefs["cold"]["count"] == 1.0


# ----------------------------------------------------------------- independence


def test_independence_drift_is_slow_and_bounded(hass):
    """Self-reliance grows a little and shrinks less, within fixed bounds."""
    member = coping._person("a", coping.HOMEBODY)
    base = feelings.base_independence(member)
    member.traits["independence"] = base
    for _ in range(1000):
        feelings.nudge_independence(member, feelings.INDEPENDENCE_UP)
    assert member.traits["independence"] == pytest.approx(min(1.0, base + 0.2))
    for _ in range(1000):
        feelings.nudge_independence(member, -feelings.INDEPENDENCE_DOWN)
    assert member.traits["independence"] == pytest.approx(max(0.0, base - 0.1))
    # A hand-set character outside the range is never dragged to the bound.
    odd = coping._person("b", coping.MIXER)
    assert odd.traits["independence"] == 0.1
    feelings.nudge_independence(odd, feelings.INDEPENDENCE_UP)
    assert odd.traits["independence"] == pytest.approx(0.105)
    feelings.nudge_independence(odd, -feelings.INDEPENDENCE_DOWN)
    assert odd.traits["independence"] == pytest.approx(0.105)


def test_a_self_resolved_episode_nudges_independence_up_only_when_long(
    hass, monkeypatch
):
    """Coping alone for a while teaches self-reliance; a brief flap does not."""
    runtime, temps, member = _learner(hass, monkeypatch)
    start = member.traits["independence"] = feelings.base_independence(member)
    _cold_cycle(runtime, temps, NOON, hold=700.0)
    assert member.traits["independence"] == start
    _cold_cycle(runtime, temps, NOON + 7200)
    assert member.traits["independence"] == pytest.approx(start + 0.005)


# ---------------------------------------------------------------------- notices


def _adapted(house):
    return [n for n in house.runtime.notices if n["kind"] == "adapted"]


def test_adaptation_is_mentioned_at_most_once_a_day(house_factory, monkeypatch):
    """A resident who copes because the home taught them says so, then keeps quiet."""
    monkeypatch.setattr("custom_components.homelife.room_notices.ADAPTED_CHANCE", 2.0)
    house = house_factory()
    member = _picky(house, 20.0)
    for index in range(3):
        household.observe(
            house.runtime.household_prefs, "cold", 20.0, house.now + index
        )
    seen: set[str] = set()
    house.run(4000, step=240)
    seen |= {n["id"] for n in _adapted(house)}
    [notice] = _adapted(house)
    assert notice["resident_id"] == "a"
    assert notice["params"]["coping"] == member.discomfort["cold"]["coping"]
    assert notice["params"]["axis"] == "cold"
    day = house.runtime._local(house.now).date().isoformat()
    assert house.runtime.notice_state["adapted"] == {"a": day}
    house.run(3 * 3600, step=240)
    seen |= {n["id"] for n in _adapted(house)}
    assert len(seen) == 1
    # Next day, the same chill is mentioned once more, and only once.
    house.now = _at(house.freezer, BASE + DAY)
    house.temps["home"] = 22.0
    house.run(600, step=240)
    house.temps["home"] = 20.0
    for index in range(3):
        household.observe(
            house.runtime.household_prefs, "cold", 20.0, house.now + index
        )
    for _ in range(12):
        house.run(3600, step=240)
        seen |= {n["id"] for n in _adapted(house)}
    assert len(seen) == 2


def test_adaptation_mentions_are_deterministic_and_occasional(house_factory):
    """Whether a resident speaks on a given day is a fixed function of id and date."""
    rolls = [
        feelings.unit(f"adapted:a:2026-01-{day:02d}") < 0.5 for day in range(1, 29)
    ]
    assert 0 < sum(rolls) < len(rolls)
    house = house_factory()
    _picky(house, 20.0)
    for index in range(3):
        household.observe(
            house.runtime.household_prefs, "cold", 20.0, house.now + index
        )
    house.run(5000, step=240)
    spoke = bool(_adapted(house))
    assert spoke == rolls[0]


def test_a_low_expectation_alone_can_be_the_reason(house_factory, monkeypatch):
    """A resident who has learned that asking does not help copes quietly, and says so."""
    monkeypatch.setattr("custom_components.homelife.room_notices.ADAPTED_CHANCE", 2.0)
    house = house_factory()
    member = house.runtime.apartment.residents["a"]
    member.traits["independence"] = 0.5
    member.expected_accept["heat"] = 0.15
    house.run(3000, step=240)
    assert house.runtime.requests == []
    assert len(_adapted(house)) == 1
    # With a normal expectation and the same character, the notice is not made.
    plain = house_factory()
    plain.runtime.apartment.residents["a"].traits["independence"] = 0.5
    plain.runtime.apartment.residents["a"].expected_accept["heat"] = 0.5
    plain.run(3000, step=240)
    assert _adapted(plain) == []


# ------------------------------------------------------------ heat and cool predicate


def test_climate_that_is_working_needs_only_half_a_degree():
    """Heating or cooling plus a half-degree move in the right direction is verified."""
    met = rules.purpose_met
    heat = rules.make_purpose("heat", temperature=18.0, bound=22.0)
    assert not met("heat", heat, rules.Observation(temperature=18.5))
    assert not met(
        "heat", heat, rules.Observation(temperature=18.5, hvac_action="idle")
    )
    assert not met(
        "heat", heat, rules.Observation(temperature=18.4, hvac_action="heating")
    )
    assert met("heat", heat, rules.Observation(temperature=18.5, hvac_action="heating"))
    assert not met(
        "heat", heat, rules.Observation(temperature=18.5, hvac_action="cooling")
    )
    assert met("heat", heat, rules.Observation(temperature=19.0))  # the old rule stays
    cool = rules.make_purpose("cool", temperature=30.0, bound=26.0)
    assert not met("cool", cool, rules.Observation(temperature=29.5))
    assert met("cool", cool, rules.Observation(temperature=29.5, hvac_action="cooling"))
    assert not met(
        "cool", cool, rules.Observation(temperature=29.6, hvac_action="cooling")
    )
    assert not met(
        "cool", cool, rules.Observation(temperature=29.5, hvac_action="heating")
    )
    assert met("cool", cool, rules.Observation(temperature=29.0))


def test_apartment_dump_keeps_the_episode_flags():
    """A saved episode remembers that it was learned from or escalated."""
    cleaned = feelings.clean_discomfort(
        {
            "cold": {
                "level": 50,
                "since": 1,
                "at": 2,
                "active": True,
                "coping": "blanket",
                "coping_at": 1,
                "learned": True,
                "escalated": "yes",
            }
        }
    )
    assert cleaned["cold"]["learned"] is True
    assert "escalated" not in cleaned["cold"]
