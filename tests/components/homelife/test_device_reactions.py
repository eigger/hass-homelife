"""Read-only device edges, scheduling and protected routines."""

from collections import Counter
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from custom_components.homelife import device_reactions as devices
from custom_components.homelife.apartment import Furniture, ResidentMember
from custom_components.homelife.device_roles import resolve
from custom_components.homelife.planner.device_inputs import _ambient_due

from .helpers import evaluate
from .test_appliance_objects import NOON, _scene, _watch_time
from .test_coping import HOMEBODY, _person
from .test_device_roles import device


def due(activity, ident="m"):
    return next(
        now
        for now in range(NOON, NOON + 880, 110)
        if _ambient_due(ident, now, activity)
    )


def plans(runtime, now=NOON, commit=False):
    return evaluate(runtime, now, {"home"}, plan=commit)


def transition(runtime, entity, value, now):
    states = runtime.hass.states
    old = states.get(entity)
    states.async_set(entity, value)
    devices.changed(
        runtime,
        SimpleNamespace(
            time_fired=datetime.fromtimestamp(now, UTC),
            data={
                "entity_id": entity,
                "old_state": old,
                "new_state": states.get(entity),
            },
        ),
    )


def test_day(hass, monkeypatch):
    def day(bind):
        r = _scene(
            hass,
            monkeypatch,
            [
                Furniture("m", "home", "fan", 50, 50),
                Furniture("desk", "home", "desk", 25, 25),
                Furniture("bed", "home", "bed", 75, 75),
                Furniture("oven", "home", "oven", 20, 70),
            ],
            bind=bind,
        )
        r._simulation_seed = 15
        member = r.apartment.residents["a"]
        counts = Counter()
        for t in range(1571):
            now = NOON + t * 55
            hour = int(now // 3600) % 24
            member.energy = 15 if hour < 6 else 90
            member.hunger = 15 if hour in (7, 12, 18) else 95
            counts[plans(r, now, True)[0]["activity"]] += 1
        return counts

    baseline = day({})
    active = day({"m": ("switch.fan", "on", 1000)})
    for act in ("sleep", "cook", "create"):
        assert active[act] >= baseline[act] * 0.90 > 0, (act, baseline, active)
    assert 0 < active["airflow"] < 400


@pytest.mark.parametrize(
    ("kind", "entity", "value", "act"),
    [
        ("rice_cooker", "sensor.test", "running", "wait_cooking"),
        ("microwave", "switch.test", "on", "wait_cooking"),
        ("induction", "switch.test", "on", "wait_cooking"),
        ("coffee_machine", "switch.test", "on", "smell_coffee"),
        ("humidifier", "humidifier.test", "on", "enjoy_mist"),
    ],
)
def test_running(hass, monkeypatch, kind, entity, value, act):
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", kind, 50, 50)],
        bind={"m": (entity, value, 20)},
    )
    devices.refresh(r)
    now = due(act)
    assert plans(r, now)[0]["activity"] == act
    transition(r, entity, "unavailable", now)
    assert plans(r, now)[0]["activity"] != act
    transition(r, entity, value, now + 2)
    assert plans(r, now + 2)[0]["activity"] == act
    r.apartment.bindings.clear()
    assert plans(r, now + 2)[0]["activity"] != act


def test_witnessed_cooking_only(hass, monkeypatch):
    add = device(hass)
    power = add("sensor", "power", None, "power")
    bound = add("sensor", "battery", None, "battery")
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "oven", 50, 50)],
        residents=[_person(c, HOMEBODY) for c in "abc"],
        bind={"m": (bound, "97", 1)},
    )
    r._roles = resolve(hass, r.apartment)
    devices.refresh(r)
    now = due("wait_cooking")

    def count(act, offset=0):
        return sum(p["activity"] == act for p in plans(r, now + offset))

    transition(r, power, "800", now)
    assert count("device_start") == 0
    assert count("wait_cooking") == 2
    transition(r, power, "unavailable", now)
    transition(r, power, "0", now)
    assert count("cooking_done") == 0
    transition(r, power, "900", now)
    assert count("device_start") == 1
    transition(r, power, "0", now + 15)
    assert count("cooking_done", 15) == 0
    transition(r, power, "900", now + 22)
    assert count("device_start", 22) == count("cooking_done", 22) == 0
    transition(r, power, "0", now + 550)
    assert count("cooking_done", 580) == 1
    transition(r, power, "900", now + 600)
    assert count("device_start", 600) == 1
    r.apartment.bindings.clear()
    devices.refresh(r)
    assert count("device_start", 600) == 0


def test_same_device_deadline(hass, monkeypatch):
    add = device(hass)
    phase = add("sensor", "phase", "current_state", "enum")
    duration = add("sensor", "minutes", "remaining_time", "duration")
    stamp = add("sensor", "finish", "remain", "timestamp")
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        bind={"m": (phase, "running", 5)},
    )
    r._roles = resolve(hass, r.apartment)
    now = _watch_time()
    for value, unit, near in [
        ("5", "min", True),
        ("301", "s", False),
        ("0", "s", False),
        ("2", "W", False),
        ("nan", "min", False),
    ]:
        hass.states.async_set(duration, value, {"unit_of_measurement": unit})
        assert plans(r, now)[0]["activity"] == (
            "await_finish" if near else "watch_machine"
        )
    for seconds in (-1, 1, 300, 301):
        hass.states.async_set(
            stamp, datetime.fromtimestamp(now + seconds, UTC).isoformat()
        )
        assert (plans(r, now)[0]["activity"] == "await_finish") == (0 < seconds <= 300)


@pytest.mark.parametrize(
    ("kind", "entity", "value", "activity", "pet"),
    [
        ("fan", "fan.f", "on", "airflow", "pet_breeze"),
        ("heater", "switch.h", "on", "warm_hands", "pet_bask"),
        ("tv", "media_player.tv", "playing", "tv", "pet_watch_tv"),
        ("turntable", "media_player.t", "playing", "music", "pet_groove"),
    ],
)
def test_people_and_pets(hass, monkeypatch, kind, entity, value, activity, pet):
    residents = [
        _person("a", HOMEBODY, affinity={"b": 4000}),
        _person("b", HOMEBODY, affinity={"a": 4000}),
        ResidentMember("c", "C", "cat", "home"),
    ]
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", kind, 50, 50), Furniture("s", "home", "sofa", 25, 25)],
        residents=residents,
        bind={"m": (entity, value, 2)},
    )
    now = due(activity)
    a, b, c = plans(r, now)
    if activity == "music":
        assert a["activity"] == b["activity"] == "dance_together"
        assert (a["dance_peer_id"], b["dance_peer_id"]) == ("b", "a")
    else:
        assert a["activity"] == activity
    if activity not in ("music", "tv"):
        assert c["activity"] != pet
        residents[1].energy = 10
        c = plans(r, now)[2]
    assert c["activity"] == pet


def test_shared_signal_limits_and_cooldown(hass, monkeypatch):
    now = due("airflow")
    r = _scene(
        hass,
        monkeypatch,
        [Furniture(c, "home", "fan", 50, 50) for c in ("m", "n")],
        residents=[_person(c, HOMEBODY) for c in "abcd"],
        bind={"m": ("fan.test", "off", 1)},
    )
    r.apartment.bindings["furniture:n"] = "fan.test"
    devices.refresh(r)
    r._device_positions = {"a": ("home", 10, 10), "c": ("home", 50, 49)}
    transition(r, "fan.test", "on", now)
    assert [p["id"] for p in plans(r, now) if p["activity"] == "device_start"] == ["c"]
    assert sum(p["activity"] == "airflow" for p in plans(r, now + 13)) == 2
    transition(r, "fan.test", "off", now + 15)
    transition(r, "fan.test", "on", now + 20)
    assert all(p["activity"] != "device_start" for p in plans(r, now + 20))


def test_rank_is_stable_until_the_next_turn(hass, monkeypatch):
    now = due("watch_machine") // 110 * 110
    other = next(
        str(i) for i in range(100) if _ambient_due(str(i), now, "watch_machine")
    )
    r = _scene(
        hass,
        monkeypatch,
        [Furniture(c, "home", "fan", 50, 50) for c in ("m", other)],
        bind={"m": ("fan.first", "on", 1), other: ("fan.second", "on", 1)},
    )
    first = plans(r, now, True)[0]["furniture_id"]
    assert first and plans(r, now)[0]["furniture_id"] == first
    assert plans(r, now + 55, True)[0]["furniture_id"] == first
    assert plans(r, now + 110, True)[0]["furniture_id"] == (
        other if first == "m" else "m"
    )


def test_power_not_a_settings_switch(hass, monkeypatch):
    add = device(hass)
    power = add("sensor", "power", None, "power")
    option = add("switch", "option", "child_lock")
    hass.states.async_set(option, "on")
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "oven", 50, 50)],
        bind={
            "m": (power, "0", 1, {"device_class": "power", "unit_of_measurement": "W"})
        },
    )
    r._roles = resolve(hass, r.apartment)
    devices.refresh(r)
    assert set(r._roles["furniture:m"]) == {"power"}
    assert plans(r, due("wait_cooking"))[0]["activity"] != "wait_cooking"


def _shade(runtime, opening_id, entity_id):
    """A window in the room with a curtain linked to ``entity_id``."""
    from custom_components.homelife.apartment import Opening

    home = runtime.apartment
    home.openings[opening_id] = Opening(opening_id, "home", "north", 1, "window")
    home.shades[opening_id] = "curtain"
    home.bindings[f"shade:{opening_id}:curtain"] = entity_id


def test_a_drawn_curtain_is_watched_but_airs_nothing(hass, monkeypatch):
    r = _scene(hass, monkeypatch, [])
    _shade(r, "m", "cover.c")
    hass.states.async_set("cover.c", "closed", timestamp=NOON - 2)
    devices.refresh(r)
    transition(r, "cover.c", "opening", NOON)
    assert plans(r, NOON + 3)[0]["activity"] == "watch_cover"
    transition(r, "cover.c", "open", NOON + 100)
    assert plans(r, NOON + 130)[0]["activity"] != "fresh_air"


def test_cover_deadline_schedules_a_followup(hass, monkeypatch):
    from custom_components.homelife import room

    r = _scene(hass, monkeypatch, [])
    _shade(r, "m", "cover.test")
    hass.states.async_set("cover.test", "closed", timestamp=NOON - 1)
    devices.refresh(r)
    transition(r, "cover.test", "opening", NOON)
    scheduled = []
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda _h, _f, when: scheduled.append(when.timestamp()),
    )
    monkeypatch.setattr(room, "_subscribers", lambda _h: True)
    monkeypatch.setattr(r, "snapshot", lambda t: plans(r, t))
    r._schedule_and_publish(NOON)
    assert scheduled == [NOON + 1.5]
    assert plans(r, NOON)[0]["activity"] == "device_start"
    assert plans(r, scheduled[0])[0]["activity"] == "watch_cover"
    transition(r, "cover.test", "open", NOON + 5)
    assert plans(r, NOON + 5)[0]["activity"] != "watch_cover"


def test_active_event_keeps_its_participant(hass, monkeypatch):
    from custom_components.homelife.world_events import Scene

    now = due("airflow")
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "fan", 50, 50)],
        bind={"m": ("fan.test", "on", 2)},
    )
    assert plans(r, now)[0]["activity"] == "airflow"
    r.events.active.append(
        Scene(
            "event",
            "parcel",
            "home",
            "home",
            (1, 1),
            now - 2,
            now + 60,
            1,
            roles={"lead": "a"},
        )
    )
    assert plans(r, now)[0]["activity"] != "airflow"


@pytest.mark.parametrize("kind", ["mori", "robot"])
def test_human_gestures_are_not_given_to_other_rigs(hass, monkeypatch, kind):
    r = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "oven", 50, 50)],
        residents=[ResidentMember("r", "R", kind, "home")],
        bind={"m": ("switch.cook", "off", 1)},
    )
    devices.refresh(r)
    now = due("wait_cooking")
    transition(r, "switch.cook", "on", now)
    assert plans(r, now)[0]["activity"] != "device_start"
    assert plans(r, now + 14)[0]["activity"] != "wait_cooking"
    transition(r, "switch.cook", "off", now + 15)
    assert plans(r, now + 16)[0]["activity"] != "cooking_done"


def test_cover_follows_light(hass, monkeypatch):
    from custom_components.homelife.apartment import Opening

    r = _scene(hass, monkeypatch, [])
    r.apartment.openings["w"] = Opening("w", "home", "north", 1, "window")
    r.apartment.bindings["opening:w"] = "cover.shade"
    devices.refresh(r)
    monkeypatch.setattr(
        r, "_exposure_context", lambda *_: {"bright": True, "music": False}
    )
    transition(r, "cover.shade", "closed", NOON)
    transition(r, "cover.shade", "opening", NOON + 1)
    assert plans(r, NOON + 3)[0]["shade_eyes"]
    transition(r, "cover.shade", "open", NOON + 7)
    assert plans(r, NOON + 8)[0]["activity"] == "window"
    transition(r, "cover.shade", "closing", NOON + 10)
    assert not plans(r, NOON + 11)[0]["shade_eyes"]


def test_notice_proposal_leaves_the_seat_free_until_accepted():
    from custom_components.homelife.planner.rules import devices as rules
    from custom_components.homelife.planner.seats import _Seats

    bell = SimpleNamespace(id="bell", kind="doorbell")
    who = SimpleNamespace(
        member=_person("a", HOMEBODY), items=[bell], room_id="home", device_turn=True
    )
    tick = SimpleNamespace(notices={"ring": {"bell"}})
    seats = _Seats()
    proposal = rules.notice(tick, who, seats)
    assert (proposal.activity, proposal.target_id) == ("answer_door", "bell")
    assert seats.empty(bell)
    seats.take(bell, "b", whole=True)
    assert rules.notice(tick, who, seats) is None
