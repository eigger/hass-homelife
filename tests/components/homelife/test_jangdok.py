"""Jars of sauce: seen to by day, covered for rain and for the night (O-12)."""

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import jangdok, pyeongsang
from custom_components.homelife.planner.round import EVENTS
from custom_components.homelife.planner.rules.hobbies import HUMAN_LEISURE_SCHEDULE

from . import test_pyeongsang
from .test_kimjang import friends
from .test_pet_bed import TICK, _at, _evaluate, _home, _person, _pet, _runtime

JARS = jangdok.JARS


def _weather(monkeypatch, runtime, value):
    monkeypatch.setattr(runtime, "_weather_condition", lambda: value)


def _phase(who, hour=10):
    """A tick on which this person's clock comes to the jars."""
    tick = _at(hour) // TICK
    return (tick + (jangdok.PHASE - tick - sum(map(ord, who))) % 53) * TICK


def _open(runtime, now):
    return [
        item["lid_open"]
        for item in runtime._apartment_snapshot(now)["furniture"]
        if item["kind"] == JARS
    ]


def _tick(runtime, now):
    """Plan a tick; every read and replan of it must say the same."""
    planned = _evaluate(runtime, now, update_plan=True)
    lids = dict(runtime._lids)
    for update in (False, True, False):
        again = _evaluate(runtime, now, update_plan=update)
        for who, view in planned.items():
            for key in ("activity", "household_step", "furniture_id"):
                assert again[who][key] == view[key], (who, key)
    assert runtime._lids == lids
    return planned


def _opened(hass, monkeypatch, residents=None, kinds=(JARS,), weather="sunny"):
    runtime = _runtime(hass, residents or [_person("a", energy=90)], kinds)
    _weather(monkeypatch, runtime, weather)
    now = _phase("a")
    view = _tick(runtime, now)["a"]
    assert (view["activity"], view["household_step"], view["furniture_kind"]) == (
        "rest",
        jangdok.CHECK,
        JARS,
    )
    assert _open(runtime, now) == [True]
    return runtime, now


def test_the_phase_is_used_by_nothing_else():
    others = [
        kind for kind, steps in HUMAN_LEISURE_SCHEDULE.items() if jangdok.PHASE in steps
    ]
    assert others == [JARS]
    for event in EVENTS:
        assert not event.START <= jangdok.PHASE <= event.START + event.LAST


@pytest.mark.parametrize("weather", ["sunny", "cloudy", None])
def test_a_lid_taken_off_stays_off_in_dry_or_unknown_weather(
    hass, monkeypatch, weather
):
    runtime, now = _opened(hass, monkeypatch, weather=weather)
    for tick in range(1, 40):
        view = _tick(runtime, now + tick * TICK)["a"]
        assert view["household_step"] is None
        assert _open(runtime, now + tick * TICK) == [True]


@pytest.mark.parametrize("weather", ["rainy", "pouring", "snowy", "lightning-rainy"])
def test_rain_has_the_lid_put_on_once(hass, monkeypatch, weather):
    runtime, now = _opened(
        hass, monkeypatch, [_person("a", energy=90), _person("b", energy=90)]
    )
    _weather(monkeypatch, runtime, weather)
    views = _tick(runtime, now + TICK)
    covering = [v for v in views.values() if v["household_step"] == jangdok.COVER]
    assert [v["furniture_kind"] for v in covering] == [JARS]
    assert _open(runtime, now + TICK) == [False]
    for tick in range(2, 60):
        views = _tick(runtime, now + tick * TICK)
        assert not any(v["household_step"] for v in views.values())


def test_no_lid_is_taken_off_in_rain_or_out_of_hours(hass, monkeypatch):
    for hour, weather in ((10, "rainy"), (7, "sunny"), (18, "sunny")):
        runtime = _runtime(hass, [_person("a", energy=90)], (JARS,))
        _weather(monkeypatch, runtime, weather)
        now = _phase("a", hour)
        assert _tick(runtime, now)["a"]["household_step"] is None
        assert _open(runtime, now) == [False]


def test_the_lid_goes_on_in_the_evening_without_any_weather(hass, monkeypatch):
    runtime, _ = _opened(hass, monkeypatch, weather=None)
    before, evening = _at(16, 58), _at(17, 1)
    runtime.apartment.residents["a"].needs_updated_at = before
    assert _tick(runtime, before)["a"]["household_step"] is None
    assert _tick(runtime, evening)["a"]["household_step"] == jangdok.COVER
    assert _open(runtime, evening) == [False]


def test_a_forgotten_lid_is_on_the_next_day(hass, monkeypatch):
    runtime, now = _opened(hass, monkeypatch)
    assert _open(runtime, now + 86400) == [False]


def test_weather_changing_within_a_tick_waits_for_the_next(hass, monkeypatch):
    runtime, now = _opened(hass, monkeypatch)
    _weather(monkeypatch, runtime, "rainy")
    assert _evaluate(runtime, now)["a"]["household_step"] == jangdok.CHECK
    assert _tick(runtime, now + TICK)["a"]["household_step"] == jangdok.COVER
    _weather(monkeypatch, runtime, "sunny")
    assert _evaluate(runtime, now + TICK)["a"]["household_step"] == jangdok.COVER


@pytest.mark.parametrize(
    "reason", ["hunger", "energy", "fun", "player", "doorbell", "tv"]
)
async def test_what_is_more_pressing_goes_first(hass, monkeypatch, reason):
    kinds = (JARS, "doorbell", "tv")
    runtime, now = _opened(hass, monkeypatch, kinds=kinds)
    member = runtime.apartment.residents["a"]
    _weather(monkeypatch, runtime, "rainy")
    now += TICK
    if reason in ("hunger", "energy", "fun"):
        setattr(member, reason, 5)
    elif reason == "player":
        member.reaction = {"activity": "rest", "room_id": "home", "until": now + 300}
    elif reason == "doorbell":
        runtime.apartment.bindings["furniture:doorbell1"] = "binary_sensor.bell"
        await _ring(runtime, now)
    else:
        runtime.apartment.bindings["furniture:tv2"] = "media_player.tv"
        from custom_components.homelife import device_reactions

        from .test_device_reactions import transition

        device_reactions.refresh(runtime)
        hass.states.async_set("media_player.tv", "off")
        transition(runtime, "media_player.tv", "playing", now)
    view = _tick(runtime, now)["a"]
    assert view["household_step"] is None, view["activity"]
    assert _open(runtime, now) == [True]
    if reason == "doorbell":
        assert view["activity"] == "answer_door"


def _elsewhere(hass, monkeypatch, now, residents, home=("chair",)):
    """An open jar in the yard while everybody is in the house and it rains."""
    runtime = _home(hass, residents, {"home": home, "yard": (JARS,)}, now)
    _weather(monkeypatch, runtime, "rainy")
    today = dt_util.as_local(dt_util.utc_from_timestamp(now)).date().toordinal()
    runtime._lids = {
        f"yard_{JARS}0": jangdok.Lid(int(now // TICK) - 5, "x", today, None)
    }
    return runtime


def _covers(views):
    return [who for who, v in views.items() if v["household_step"] == jangdok.COVER]


def test_a_sleeper_does_not_settle_the_lids_for_the_next_resident(hass, monkeypatch):
    runtime, now = _opened(
        hass,
        monkeypatch,
        [_person("a", energy=90), _person("b", energy=90)],
        (JARS, "bed"),
    )
    runtime.apartment.residents["a"].energy = 5
    _weather(monkeypatch, runtime, "rainy")
    views = _tick(runtime, now + TICK)
    assert views["a"]["activity"] == "sleep"
    assert _covers(views) == ["b"]
    assert _open(runtime, now + TICK) == [False]


def test_somebody_comes_from_another_room(hass, monkeypatch):
    now = _at(11)
    runtime = _elsewhere(hass, monkeypatch, now, [_person("a", energy=90)])
    for tick in range(6):
        view = _tick(runtime, now + tick * TICK)["a"]
        if view["household_step"]:
            break
    assert view["household_step"] == jangdok.COVER
    assert view["furniture_id"] == f"yard_{JARS}0"
    assert view["current_room_id"] == "yard"
    assert _open(runtime, now + tick * TICK) == [False]


@pytest.mark.parametrize(
    ("kind", "entity", "state", "attributes", "activity"),
    [
        (
            "doorbell",
            "binary_sensor.bell",
            "on",
            {"device_class": "doorbell"},
            "answer_door",
        ),
        ("fridge", "binary_sensor.door", "on", {"device_class": "door"}, "peek_fridge"),
        ("tv", "media_player.tv", "playing", {}, "tv"),
    ],
)
async def test_the_house_goes_before_jars_in_another_room(
    hass, monkeypatch, kind, entity, state, attributes, activity
):
    seen = set()
    for tick in range(12):
        now = _at(11) + tick * TICK
        runtime = _elsewhere(
            hass, monkeypatch, now, [_person("a", energy=90)], ("chair", kind)
        )
        runtime.apartment.bindings[f"furniture:home_{kind}1"] = entity
        hass.states.async_remove(entity)
        if kind == "doorbell":
            await _ring(runtime, now)
        else:
            hass.states.async_set(entity, state, attributes, timestamp=now - 5)
        view = _tick(runtime, now)["a"]
        # The clock may have sent them out already; then they are not at home to react.
        if view["activity"] == activity:
            seen.add(tick)
            assert _open(runtime, now) == [True]
        elif view["household_step"] == jangdok.COVER:
            del runtime.apartment.furniture[f"yard_{JARS}0"]
            alone = _evaluate(runtime, now)["a"]
            assert alone["activity"] != activity, tick
    assert seen


def test_a_chore_under_way_is_finished_first(hass, monkeypatch):
    stations = ("laundry_basket", "washer", "drying_rack", "wardrobe")
    tick = _at(11) // TICK
    now = (tick + (14 - tick - ord("a")) % 53) * TICK
    for people in (("a",), ("a", "b")):
        runtime = _runtime(
            hass, [_person(who, energy=90) for who in people], (*stations, JARS), now
        )
        _weather(monkeypatch, runtime, "sunny")
        today = dt_util.as_local(dt_util.utc_from_timestamp(now)).date().toordinal()
        runtime._lids = {
            f"{JARS}4": jangdok.Lid(int(now // TICK) - 5, "x", today, None)
        }
        assert _tick(runtime, now)["a"]["household_step"] == "collect"
        _weather(monkeypatch, runtime, "rainy")
        steps, covered = [], []
        for later in range(1, 8):
            views = _tick(runtime, now + later * TICK)
            steps.append(views["a"]["household_step"])
            covered += _covers(views)
        assert steps[:4] == ["load", "hang", "fold", "store"]
        assert covered == [people[-1]]


def test_a_shared_event_is_not_broken_off(hass, monkeypatch):
    now = test_pyeongsang.at()
    runtime = _runtime(hass, friends(), kinds=(pyeongsang.MAT, JARS))
    _weather(monkeypatch, runtime, "sunny")
    today = dt_util.as_local(dt_util.utc_from_timestamp(now)).date().toordinal()
    runtime._lids = {f"{JARS}1": jangdok.Lid(int(now // TICK) - 5, "x", today, None)}
    for phase, expected in enumerate(pyeongsang.STEPS):
        if phase == 2:
            _weather(monkeypatch, runtime, "rainy")
        views = _tick(runtime, now + phase * TICK)
        assert test_pyeongsang.steps(views) == list(expected)
    assert test_pyeongsang.events(runtime)
    after = [_covers(_tick(runtime, now + n * TICK)) for n in range(5, 9)]
    assert sum(map(len, after)) == 1


def test_a_tick_across_midnight_keeps_its_day(hass, monkeypatch):
    now = (_at(23, 59) // TICK) * TICK
    midnight = _at(0) + 86400
    while now + TICK <= midnight:
        now += TICK
    day = dt_util.as_local(dt_util.utc_from_timestamp(now)).date().toordinal()
    runtime = _runtime(hass, [_person("a", energy=95)], (JARS,), now)
    _weather(monkeypatch, runtime, None)
    runtime._lids = {f"{JARS}0": jangdok.Lid(int(now // TICK) - 5, "x", day, None)}
    planned = _evaluate(runtime, now, update_plan=True)["a"]
    late = _evaluate(runtime, now + TICK - 1)["a"]
    assert planned["household_step"] == late["household_step"] == jangdok.COVER


def test_pets_and_robots_leave_the_jars_alone(hass, monkeypatch):
    runtime, now = _opened(hass, monkeypatch, [_person("a", energy=90), _pet("cat")])
    del runtime.apartment.residents["a"]
    runtime.apartment.residents["r"] = _person("r", "robot", 90)
    runtime.apartment.residents["r"].needs_updated_at = now
    _weather(monkeypatch, runtime, "rainy")
    for tick in range(1, 4):
        views = _tick(runtime, now + tick * TICK)
        assert not any(v["household_step"] for v in views.values())


def test_removed_jars_are_forgotten(hass, monkeypatch):
    runtime, now = _opened(hass, monkeypatch)
    runtime.apartment.furniture.clear()
    _evaluate(runtime, now + TICK, update_plan=True)
    assert runtime._lids == {}
    assert "_lids" not in str(runtime.apartment.dump())


async def _ring(runtime, now):
    """Ring after the subscription starts. A restored on state is silent."""
    runtime._watch_light()
    try:
        for state, age in (("off", 6), ("on", 5)):
            runtime.hass.states.async_set(
                "binary_sensor.bell",
                state,
                {"device_class": "doorbell"},
                timestamp=now - age,
            )
        await runtime.hass.async_block_till_done()
    finally:
        runtime._light_listener()
