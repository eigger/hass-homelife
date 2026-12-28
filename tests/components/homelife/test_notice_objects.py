"""Notice objects: doorbell, mailbox, wall calendar, alarm clock, umbrella stand, battery box, smart panel."""

import json
from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import feelings
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Furniture,
    ResidentMember,
)
from custom_components.homelife.planner.const import (
    NOTICE_KINDS,
    VIRTUAL_CALENDAR_WINDOW,
    VIRTUAL_MAIL_WINDOW,
    VIRTUAL_PANEL_WINDOWS,
)
from custom_components.homelife.planner.device_inputs import (
    _ambient_due,
    notice_context,
)
from custom_components.homelife.routine import NON_HABIT_ACTIVITIES
from custom_components.homelife.signals import (
    ALARM_WINDOW,
    DOORBELL_WINDOW,
    MAIL_WINDOW,
    calendar_phase,
    day_window,
    doorbell_ringing,
    low_battery,
)

from .test_coping import HOMEBODY, NOON, _by_id, _person, _readings, _runtime

SECRET = "Dentist appointment with Dr. Kim at the secret clinic"
REACTIONS = {
    "answer_door",
    "pet_alert",
    "check_mail",
    "look_calendar",
    "wake_alarm",
    "take_umbrella",
    "check_batteries",
    "check_panel",
}


def _stamp(timestamp: float) -> str:
    return dt_util.utc_from_timestamp(timestamp).isoformat()


def _cat(name="p"):
    return ResidentMember(
        name, name, "cat", "home", needs_updated_at=NOON, traits=HOMEBODY
    )


def _scene(hass, monkeypatch, items, residents=None, bind=None, weather="sunny"):
    """A quiet home; ``bind`` maps furniture ID to (entity, state, age, attributes)."""
    runtime = _runtime(
        hass, furniture=items, residents=residents or [_person("a", HOMEBODY)]
    )
    _readings(monkeypatch, runtime, {})
    monkeypatch.setattr(runtime, "_weather_condition", lambda: weather)
    for member in runtime.apartment.residents.values():
        member.energy, member.hunger, member.fun = 90, 95, 90
    for item_id, (entity, state, age, *rest) in (bind or {}).items():
        runtime.apartment.bindings[f"furniture:{item_id}"] = entity
        hass.states.async_remove(entity)
        hass.states.async_set(
            entity, state, rest[0] if rest else {}, timestamp=NOON - age
        )
    return runtime


def _views(runtime, now=NOON):
    for member in runtime.apartment.residents.values():
        member.needs_updated_at = now
    return _by_id(runtime._resident_members_snapshot(now, {"home"}))


def _local(timestamp):
    return dt_util.as_local(datetime.fromtimestamp(timestamp, UTC))


def _in_window(item_id, timestamp, window, salt=""):
    local = _local(timestamp)
    start, spread, length = window
    return day_window(
        item_id,
        local.date().toordinal(),
        local.hour * 60 + local.minute,
        start=start,
        spread=spread,
        length=length,
        salt=salt,
    )


def _find(predicate, start=NOON, step=60, limit=3 * 24 * 60):
    for index in range(limit):
        if predicate(start + index * step):
            return start + index * step
    raise AssertionError("no such time")


def test_notice_objects_have_sizes():
    assert FURNITURE_SIZES["doorbell"] == (8, 8)
    assert FURNITURE_SIZES["mailbox"] == (10, 10)
    assert FURNITURE_SIZES["wall_calendar"] == (16, 6)
    assert FURNITURE_SIZES["alarm_clock"] == (8, 8)
    assert FURNITURE_SIZES["umbrella_stand"] == (10, 10)
    assert FURNITURE_SIZES["battery_box"] == (12, 10)
    assert FURNITURE_SIZES["smart_panel"] == (14, 6)
    assert set(NOTICE_KINDS) <= set(FURNITURE_SIZES)


def test_notice_reactions_are_not_habits():
    assert REACTIONS <= NON_HABIT_ACTIVITIES


# -- Doorbell ------------------------------------------------------------------------------


DOORBELL = {"device_class": "doorbell"}


@pytest.mark.parametrize("age", [0, 30, DOORBELL_WINDOW - 5])
def test_a_doorbell_that_just_rang_is_answered(hass, monkeypatch, age):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        bind={"d": ("event.front_door", _stamp(NOON - age), 0, DOORBELL)},
    )
    view = _views(runtime)["a"]
    assert (view["activity"], view["furniture_kind"]) == ("answer_door", "doorbell")
    assert _views(runtime)["a"] == view  # a read again says the same


@pytest.mark.parametrize("age", [DOORBELL_WINDOW + 5, 3600, 86400])
def test_an_old_ring_is_ignored(hass, monkeypatch, age):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        bind={"d": ("event.front_door", _stamp(NOON - age), 0, DOORBELL)},
    )
    assert _views(runtime)["a"]["activity"] not in REACTIONS


@pytest.mark.parametrize(
    ("entity", "attributes"),
    [
        # A phone app's door and presence events are not a doorbell.
        ("event.phone_door", {"event_types": ["entering", "entered", "exiting"]}),
        ("event.phone_door", {"device_class": "motion"}),
        ("event.button", {"device_class": "button"}),
    ],
)
def test_other_event_entities_are_not_doorbells(hass, monkeypatch, entity, attributes):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        bind={"d": (entity, _stamp(NOON - 10), 0, attributes)},
    )
    assert _views(runtime)["a"]["activity"] not in REACTIONS


@pytest.mark.parametrize(
    "state", ["unavailable", "unknown", "garbage", "2026-12-16T10:00:00", ""]
)
def test_an_unusable_doorbell_state_never_rings(hass, monkeypatch, state):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        bind={"d": ("event.front_door", state, 0, DOORBELL)},
    )
    assert _views(runtime)["a"]["activity"] not in REACTIONS


def test_a_doorbell_binary_sensor_rings_from_when_it_turned_on():
    class Fake:
        def __init__(self, domain, state, age, device_class="doorbell"):
            self.domain, self.state = domain, state
            self.attributes = {"device_class": device_class}
            self.last_changed = datetime.fromtimestamp(NOON - age, UTC)

    assert doorbell_ringing(Fake("binary_sensor", "on", 30), NOON)
    assert not doorbell_ringing(Fake("binary_sensor", "on", DOORBELL_WINDOW + 5), NOON)
    assert not doorbell_ringing(Fake("binary_sensor", "off", 30), NOON)
    assert not doorbell_ringing(Fake("binary_sensor", "on", 30, "occupancy"), NOON)
    assert not doorbell_ringing(Fake("sensor", "on", 30), NOON)
    assert not doorbell_ringing(None, NOON)


def test_an_unbound_doorbell_never_rings_on_its_own(hass, monkeypatch):
    runtime = _scene(hass, monkeypatch, [Furniture("d", "home", "doorbell", 50, 50)])
    for step in range(0, 24 * 3600, 600):
        assert _views(runtime, NOON + step)["a"]["activity"] not in REACTIONS


def test_one_person_answers_and_a_pet_looks_up(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
        bind={"d": ("event.front_door", _stamp(NOON - 20), 0, DOORBELL)},
    )
    views = _views(runtime)
    assert views["a"]["activity"] == "answer_door"
    assert views["b"]["activity"] not in REACTIONS
    assert views["p"]["activity"] == "pet_alert"
    assert views["p"]["furniture_kind"] == "doorbell"
    # A pet alone still looks up, but never answers; and a person is not blocked by it.
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        residents=[_cat("p")],
        bind={"d": ("event.front_door", _stamp(NOON - 20), 0, DOORBELL)},
    )
    assert _views(runtime)["p"]["activity"] == "pet_alert"


def test_a_ring_in_another_room_changes_nothing_here(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "other", "doorbell", 50, 50)],
        bind={"d": ("event.front_door", _stamp(NOON - 20), 0, DOORBELL)},
    )
    assert _views(runtime)["a"]["activity"] not in REACTIONS


# -- Mailbox -------------------------------------------------------------------------------


@pytest.mark.parametrize("age", [0, 60, MAIL_WINDOW - 5])
def test_new_mail_is_checked_by_one_person(hass, monkeypatch, age):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "mailbox", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
        bind={"m": ("binary_sensor.mail", "on", age)},
    )
    views = _views(runtime)
    assert (views["a"]["activity"], views["a"]["furniture_kind"]) == (
        "check_mail",
        "mailbox",
    )
    assert views["b"]["activity"] != "check_mail"


@pytest.mark.parametrize("age", [MAIL_WINDOW + 5, 6 * 3600])
def test_mail_left_for_hours_is_no_longer_checked(hass, monkeypatch, age):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "mailbox", 50, 50)],
        bind={"m": ("binary_sensor.mail", "on", age)},
    )
    assert _views(runtime)["a"]["activity"] not in REACTIONS


def test_a_usable_mailbox_that_says_empty_has_no_virtual_mail(hass, monkeypatch):
    now = _find(lambda t: _in_window("m", t, VIRTUAL_MAIL_WINDOW))
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "mailbox", 50, 50)],
        bind={"m": ("binary_sensor.mail", "off", 30)},
    )
    assert _views(runtime, now)["a"]["activity"] != "check_mail"


@pytest.mark.parametrize(
    "bind",
    [
        None,
        {"m": ("binary_sensor.mail", "unavailable", 30)},
        {"m": ("binary_sensor.mail", "unknown", 30)},
        {"m": ("switch.mail", "on", 30)},
    ],
)
def test_virtual_mail_comes_once_a_day_to_one_person(hass, monkeypatch, bind):
    items = [Furniture("m", "home", "mailbox", 50, 50)]
    now = _find(lambda t: _in_window("m", t, VIRTUAL_MAIL_WINDOW))
    runtime = _scene(
        hass,
        monkeypatch,
        items,
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
        bind=bind,
    )
    views = _views(runtime, now)
    assert views["a"]["activity"] == "check_mail"
    assert views["b"]["activity"] != "check_mail"
    assert views["p"]["activity"] not in REACTIONS
    assert _views(runtime, now)["a"] == views["a"]
    # The window is a few minutes of one morning window per day, and it is the same every time.
    day = [
        t
        for t in range(NOON, NOON + 86400, 60)
        if _in_window("m", t, VIRTUAL_MAIL_WINDOW)
    ]
    assert len(day) == VIRTUAL_MAIL_WINDOW[2]
    assert all(9 <= _local(t).hour < 12 for t in day)
    assert all(_views(runtime, t)["a"]["activity"] == "check_mail" for t in day[:3])
    assert _views(runtime, day[-1] + 600)["a"]["activity"] != "check_mail"


# -- Wall calendar ---------------------------------------------------------------------------


def _calendar_time(item_id="c"):
    now = NOON
    while not _ambient_due(item_id, now, "look_calendar"):
        now += 110
    return now


def test_a_busy_calendar_is_glanced_at_in_a_share_of_the_time(hass, monkeypatch):
    now = _calendar_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("c", "home", "wall_calendar", 50, 50)],
        bind={"c": ("calendar.family", "on", 60, {"all_day": False})},
    )
    view = _views(runtime, now)["a"]
    assert (view["activity"], view["calendar_step"]) == ("look_calendar", None)
    quiet = now
    while _ambient_due("c", quiet, "look_calendar"):
        quiet += 110
    assert _views(runtime, quiet)["a"]["activity"] != "look_calendar"
    assert (
        sum(_ambient_due("c", NOON + t * 110, "look_calendar") for t in range(400))
        == 50
    )


def test_an_all_day_event_is_a_special_day_without_any_text(hass, monkeypatch):
    now = _calendar_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("c", "home", "wall_calendar", 50, 50)],
        bind={"c": ("calendar.family", "on", 60, {"all_day": True, "message": SECRET})},
    )
    view = _views(runtime, now)["a"]
    assert (view["activity"], view["calendar_step"]) == ("look_calendar", "special")
    assert SECRET not in json.dumps(view, default=str)


@pytest.mark.parametrize(("domain", "state"), [("calendar", "off"), ("sensor", "on")])
def test_an_idle_calendar_says_nothing(hass, monkeypatch, domain, state):
    now = _calendar_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("c", "home", "wall_calendar", 50, 50)],
        bind={"c": (f"{domain}.family", state, 60)},
    )
    assert _views(runtime, now)["a"]["activity"] != "look_calendar"


def test_calendar_text_never_reaches_the_snapshot(hass, monkeypatch):
    now = _calendar_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("c", "home", "wall_calendar", 50, 50)],
        bind={
            "c": (
                "calendar.family",
                "on",
                60,
                {
                    "all_day": True,
                    "message": SECRET,
                    "description": SECRET,
                    "location": SECRET,
                    "friendly_name": "Family",
                },
            )
        },
    )
    runtime.apartment.bindings["furniture:c"] = "calendar.family"
    snapshot = runtime.snapshot(now)
    assert snapshot["apartment"]["bindings"]["furniture:c"]["state"] == "on"
    assert SECRET not in json.dumps(snapshot, default=str)
    assert "secret" not in json.dumps(snapshot, default=str).lower()
    assert calendar_phase(hass.states.get("calendar.family")) == "all_day"


def test_calendar_state_is_read_without_touching_text():
    class Strict:
        domain, state = "calendar", "on"

        @property
        def attributes(self):
            return _OnlyAllDay()

    class _OnlyAllDay:
        def get(self, key, default=None):
            assert key == "all_day", key
            return True

    assert calendar_phase(Strict()) == "all_day"


def test_an_unbound_calendar_glances_once_in_the_morning(hass, monkeypatch):
    now = _find(lambda t: _in_window("c", t, VIRTUAL_CALENDAR_WINDOW, "calendar"))
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("c", "home", "wall_calendar", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
    )
    views = _views(runtime, now)
    assert (views["a"]["activity"], views["a"]["calendar_step"]) == (
        "look_calendar",
        None,
    )
    assert views["b"]["activity"] != "look_calendar"
    assert views["p"]["activity"] not in REACTIONS
    day = [
        t
        for t in range(NOON, NOON + 86400, 60)
        if _in_window("c", t, VIRTUAL_CALENDAR_WINDOW, "calendar")
    ]
    assert len(day) == VIRTUAL_CALENDAR_WINDOW[2]
    assert all(7 <= _local(t).hour < 10 for t in day)
    assert _views(runtime, now)["a"]["activity"] == "look_calendar"


# -- Alarm clock -----------------------------------------------------------------------------


TIMESTAMP = {"device_class": "timestamp"}


def _sleepers(hass, monkeypatch, bind, extra_furniture=(), residents=None):
    runtime = _scene(
        hass,
        monkeypatch,
        [
            Furniture("bed", "home", "bed", 80, 80),
            Furniture("clock", "home", "alarm_clock", 50, 30),
            *extra_furniture,
        ],
        residents=residents or [_person("a", HOMEBODY)],
        bind=bind,
    )
    for member in runtime.apartment.residents.values():
        member.energy = 10
    return runtime


def _asleep(runtime, now=NOON):
    for member in runtime.apartment.residents.values():
        member.needs_updated_at = now
        member.energy = 10
    return _by_id(runtime._resident_members_snapshot(now, {"home"}))


@pytest.mark.parametrize("age", [0, 60, ALARM_WINDOW - 5])
def test_an_alarm_wakes_those_asleep_in_its_room(hass, monkeypatch, age):
    runtime = _sleepers(
        hass,
        monkeypatch,
        {"clock": ("sensor.next_alarm", _stamp(NOON - age), 0, TIMESTAMP)},
    )
    sleeping = _sleepers(hass, monkeypatch, None)
    assert _asleep(sleeping)["a"]["activity"] == "sleep"
    view = _asleep(runtime)["a"]
    assert (view["activity"], view["furniture_kind"]) == ("wake_alarm", "alarm_clock")


@pytest.mark.parametrize("age", [ALARM_WINDOW + 5, 3600, -3600])
def test_the_alarm_wakes_nobody_outside_its_window(hass, monkeypatch, age):
    runtime = _sleepers(
        hass,
        monkeypatch,
        {"clock": ("sensor.next_alarm", _stamp(NOON - age), 0, TIMESTAMP)},
    )
    assert _asleep(runtime)["a"]["activity"] == "sleep"


@pytest.mark.parametrize(
    ("entity", "state", "attributes"),
    [
        ("sensor.next_alarm", "unavailable", TIMESTAMP),
        ("sensor.next_alarm", "unknown", TIMESTAMP),
        ("sensor.next_alarm", "nonsense", TIMESTAMP),
        # Only a timestamp sensor is an alarm time.
        ("sensor.battery", _stamp(NOON - 30), {"device_class": "battery"}),
        ("sensor.plain", _stamp(NOON - 30), {}),
        ("binary_sensor.alarm", "on", TIMESTAMP),
    ],
)
def test_other_states_do_not_ring_the_alarm(
    hass, monkeypatch, entity, state, attributes
):
    runtime = _sleepers(hass, monkeypatch, {"clock": (entity, state, 0, attributes)})
    assert _asleep(runtime)["a"]["activity"] == "sleep"


def test_an_unbound_alarm_clock_wakes_nobody_and_the_old_times_stay(hass, monkeypatch):
    runtime = _sleepers(hass, monkeypatch, None)
    assert _asleep(runtime)["a"]["activity"] == "sleep"


def test_only_sleepers_of_that_room_wake_and_not_pets_or_the_awake(hass, monkeypatch):
    bind = {"clock": ("sensor.next_alarm", _stamp(NOON - 30), 0, TIMESTAMP)}
    runtime = _sleepers(
        hass,
        monkeypatch,
        bind,
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
    )
    runtime.apartment.residents["b"].energy = 90
    views = _asleep(runtime)
    runtime.apartment.residents["b"].energy = 90
    views["b"] = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))["b"]
    assert views["a"]["activity"] == "wake_alarm"
    assert views["b"]["activity"] != "wake_alarm"
    assert views["p"]["activity"] != "wake_alarm"


def test_the_alarm_is_a_plan_of_the_moment_and_saves_no_needs(hass, monkeypatch):
    bind = {"clock": ("sensor.next_alarm", _stamp(NOON - 30), 0, TIMESTAMP)}
    runtime = _sleepers(hass, monkeypatch, bind)
    member = runtime.apartment.residents["a"]
    before = (member.energy, dict(member.habits))
    _asleep(runtime)
    assert (member.energy, member.habits) == before
    # Past the window the usual routine decides again.
    later = NOON + ALARM_WINDOW + 60
    assert _asleep(runtime, later)["a"]["activity"] == "sleep"


# -- Umbrella stand ------------------------------------------------------------------------


def _umbrella_time(item_id="u", due=True):
    now = NOON
    while _ambient_due(item_id, now, "take_umbrella") != due:
        now += 110
    return now


@pytest.mark.parametrize("weather", sorted(feelings.WET_WEATHER))
def test_a_wet_day_has_someone_take_an_umbrella(hass, monkeypatch, weather):
    now = _umbrella_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("u", "home", "umbrella_stand", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
        weather=weather,
    )
    views = _views(runtime, now)
    assert (views["a"]["activity"], views["a"]["furniture_kind"]) == (
        "take_umbrella",
        "umbrella_stand",
    )
    assert views["b"]["activity"] != "take_umbrella"
    assert views["p"]["activity"] not in REACTIONS


@pytest.mark.parametrize("weather", ["sunny", "cloudy", "clear-night", "windy", None])
def test_a_dry_day_leaves_the_umbrellas_alone(hass, monkeypatch, weather):
    now = _umbrella_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("u", "home", "umbrella_stand", 50, 50)],
        weather=weather,
    )
    assert _views(runtime, now)["a"]["activity"] != "take_umbrella"


def test_the_umbrella_glance_is_throttled(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("u", "home", "umbrella_stand", 50, 50)],
        weather="rainy",
    )
    shown = sum(
        _views(runtime, NOON + t * 110)["a"]["activity"] == "take_umbrella"
        for t in range(160)
    )
    assert shown == 20
    quiet = _umbrella_time(due=False)
    assert _views(runtime, quiet)["a"]["activity"] != "take_umbrella"


def test_a_bound_weather_entity_decides_over_the_home_weather(hass, monkeypatch):
    now = _umbrella_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("u", "home", "umbrella_stand", 50, 50)],
        bind={"u": ("weather.garden", "pouring", 30)},
        weather="sunny",
    )
    assert _views(runtime, now)["a"]["activity"] == "take_umbrella"
    hass.states.async_set("weather.garden", "sunny")
    runtime.apartment.bindings["furniture:u"] = "weather.garden"
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "rainy")
    # The bound weather says dry, so the rain of the home weather does not count.
    assert _views(runtime, now)["a"]["activity"] != "take_umbrella"
    # With nothing usable bound, the home weather is used.
    hass.states.async_set("weather.garden", "unavailable")
    assert _views(runtime, now)["a"]["activity"] == "take_umbrella"


# -- Battery box ---------------------------------------------------------------------------


BATTERY = {"device_class": "battery", "unit_of_measurement": "%"}


def _battery_time(item_id="b", due=True):
    now = NOON
    while _ambient_due(item_id, now, "check_batteries") != due:
        now += 110
    return now


def _with_battery(hass, entity, state, attributes=BATTERY):
    hass.states.async_set(entity, state, attributes)


@pytest.mark.parametrize("value", ["15", "9.5", "0", "1"])
def test_a_low_battery_anywhere_gets_checked(hass, monkeypatch, value):
    now = _battery_time()
    _with_battery(hass, "sensor.remote_battery", value)
    runtime = _scene(hass, monkeypatch, [Furniture("b", "home", "battery_box", 50, 50)])
    view = _views(runtime, now)["a"]
    assert (view["activity"], view["furniture_kind"]) == (
        "check_batteries",
        "battery_box",
    )
    assert runtime._environment_snapshot()["low_batteries"] == 1


@pytest.mark.parametrize(
    ("state", "attributes"),
    [
        ("16", BATTERY),
        ("80", BATTERY),
        ("100", BATTERY),
        ("unavailable", BATTERY),
        ("unknown", BATTERY),
        ("low", BATTERY),
        ("nan", BATTERY),
        ("-5", BATTERY),
        ("5", {"unit_of_measurement": "%"}),
        ("5", {"device_class": "temperature", "unit_of_measurement": "°C"}),
        ("5", {"device_class": "battery", "unit_of_measurement": "V"}),
    ],
)
def test_other_batteries_and_readings_do_not_count(
    hass, monkeypatch, state, attributes
):
    now = _battery_time()
    _with_battery(hass, "sensor.something", state, attributes)
    runtime = _scene(hass, monkeypatch, [Furniture("b", "home", "battery_box", 50, 50)])
    assert _views(runtime, now)["a"]["activity"] != "check_batteries"
    assert runtime._environment_snapshot()["low_batteries"] == 0


def test_the_threshold_and_the_count(hass, monkeypatch):
    for index, value in enumerate(["14", "15", "16", "3"]):
        _with_battery(hass, f"sensor.dev{index}_battery", value)
    runtime = _scene(hass, monkeypatch, [Furniture("b", "home", "battery_box", 50, 50)])
    assert runtime._environment_snapshot()["low_batteries"] == 3
    assert low_battery(hass.states.get("sensor.dev1_battery"))
    assert not low_battery(hass.states.get("sensor.dev2_battery"))


def test_the_battery_check_is_throttled_single_and_for_people(hass, monkeypatch):
    _with_battery(hass, "sensor.remote_battery", "5")
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("b", "home", "battery_box", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
    )
    shown = [
        _views(runtime, NOON + t * 110)["a"]["activity"] == "check_batteries"
        for t in range(160)
    ]
    assert sum(shown) == 20
    now = _battery_time()
    views = _views(runtime, now)
    assert views["a"]["activity"] == "check_batteries"
    assert views["b"]["activity"] != "check_batteries"
    assert views["p"]["activity"] not in REACTIONS


def test_no_names_or_other_detail_of_a_battery_are_sent(hass, monkeypatch):
    hass.states.async_set(
        "sensor.secret_remote_battery",
        "4",
        {**BATTERY, "friendly_name": "Secret Remote Battery"},
    )
    runtime = _scene(hass, monkeypatch, [Furniture("b", "home", "battery_box", 50, 50)])
    text = json.dumps(runtime.snapshot(NOON), default=str)
    assert "secret_remote" not in text.lower()
    assert "Secret Remote" not in text
    assert runtime._environment_snapshot()["low_batteries"] == 1


def test_without_a_battery_box_nothing_is_scanned_or_sent(hass, monkeypatch):
    _with_battery(hass, "sensor.remote_battery", "5")
    runtime = _scene(hass, monkeypatch, [Furniture("s", "home", "sofa", 50, 50)])
    assert "low_batteries" not in runtime._environment_snapshot()


# -- Smart panel ---------------------------------------------------------------------------


def test_the_smart_panel_is_checked_once_in_the_morning_and_once_in_the_evening(
    hass, monkeypatch
):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("s", "home", "smart_panel", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY), _cat("p")],
    )
    times = [
        t
        for t in range(NOON, NOON + 86400, 60)
        if any(
            _in_window("s", t, window, str(index))
            for index, window in enumerate(VIRTUAL_PANEL_WINDOWS)
        )
    ]
    assert len(times) == sum(window[2] for window in VIRTUAL_PANEL_WINDOWS)
    hours = {_local(t).hour for t in times}
    assert any(7 <= hour < 10 for hour in hours)
    assert any(18 <= hour < 22 for hour in hours)
    for t in (times[0], times[-1]):
        views = _views(runtime, t)
        assert views["a"]["activity"] == "check_panel"
        assert views["b"]["activity"] != "check_panel"
        assert views["p"]["activity"] not in REACTIONS
        assert _views(runtime, t)["a"] == views["a"]
    outside = _find(
        lambda t: (
            not any(
                _in_window("s", t + d, window, str(index))
                for d in (0, 60, -60)
                for index, window in enumerate(VIRTUAL_PANEL_WINDOWS)
            )
        )
    )
    assert _views(runtime, outside)["a"]["activity"] != "check_panel"


# -- Priorities, safety, and homes without the objects ------------------------------------------


def test_urgent_needs_keep_their_priority_over_a_ring(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [
            Furniture("d", "home", "doorbell", 50, 50),
            Furniture("bed", "home", "bed", 20, 20),
            Furniture("c", "home", "kitchen_counter", 70, 20),
        ],
        bind={"d": ("event.front_door", _stamp(NOON - 20), 0, DOORBELL)},
    )
    assert _views(runtime)["a"]["activity"] == "answer_door"
    member = runtime.apartment.residents["a"]
    member.energy = 5
    assert _views(runtime)["a"]["activity"] not in REACTIONS
    member.energy, member.hunger = 90, 5
    view = _by_id(runtime._resident_members_snapshot(NOON, {"home"}))["a"]
    assert view["activity"] not in REACTIONS


def test_a_resident_is_not_pinned_by_a_ring_beyond_its_window(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("d", "home", "doorbell", 50, 50)],
        bind={"d": ("event.front_door", _stamp(NOON - 30), 0, DOORBELL)},
    )
    plan = [_views(runtime, NOON + step)["a"]["activity"] for step in range(0, 600, 55)]
    assert plan[0] == "answer_door"
    assert plan.count("answer_door") <= 3
    assert plan[-1] != "answer_door"


def test_notice_objects_are_not_leisure_destinations(hass, monkeypatch):
    items = [
        Furniture(f"n{n}", "home", kind, 20 + n * 8, 50)
        for n, kind in enumerate(NOTICE_KINDS)
    ]
    runtime = _scene(hass, monkeypatch, items)
    seen = {_views(runtime, NOON + t * 55)["a"]["furniture_kind"] for t in range(300)}
    # Nothing but a reaction (an unbound mailbox, calendar or panel in its window) takes them.
    assert not seen & {"doorbell", "alarm_clock", "umbrella_stand", "battery_box"}


def test_homes_without_notice_objects_choose_as_before(hass, monkeypatch):
    runtime = _scene(hass, monkeypatch, [Furniture("s", "home", "sofa", 50, 50)])
    assert notice_context(runtime, NOON, "rainy", 1, 600) is None
    views = [_views(runtime, NOON + t * 55)["a"] for t in range(200)]
    assert not {view["activity"] for view in views} & REACTIONS
    assert all(view["calendar_step"] is None for view in views)
    assert "low_batteries" not in runtime._environment_snapshot()


def test_no_notice_path_calls_a_service(hass, monkeypatch):
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )
    _with_battery(hass, "sensor.remote_battery", "5")
    items = [
        Furniture(f"n{n}", "home", kind, 20 + n * 8, 50)
        for n, kind in enumerate((*NOTICE_KINDS, "bed"))
    ]
    runtime = _scene(
        hass,
        monkeypatch,
        items,
        weather="rainy",
        bind={
            "n0": ("event.front_door", _stamp(NOON - 20), 0, DOORBELL),
            "n1": ("binary_sensor.mail", "on", 30),
            "n2": ("calendar.family", "on", 30, {"all_day": True}),
            "n3": ("sensor.next_alarm", _stamp(NOON - 30), 0, TIMESTAMP),
        },
    )
    for step in range(60):
        _views(runtime, NOON + step * 55)
        runtime.snapshot(NOON + step * 55)
    assert calls == []
