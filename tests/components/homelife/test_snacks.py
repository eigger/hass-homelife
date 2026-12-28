"""PLAY-05: hand over a snack without making it a meal or taking over an activity."""

from copy import deepcopy
from datetime import UTC, datetime

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife.const import DOMAIN
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_snacks import (
    DAILY_SNACKS,
    KEEP_SECONDS,
    SNACK_SECONDS,
    WAIT_LIMIT,
    favorite_snack,
    snacks_for,
)
from custom_components.homelife.world_events import Scene

from .helpers import _command
from .test_memo_board import clock as memo_clock  # noqa: F401
from .test_memo_board import linked, put
from .test_memo_board import person as memo_person
from .test_memo_board import views as memo_views
from .test_pet_bed import _person, _runtime
from .test_room_photos import _plan
from .test_storage import _setup
from .test_sunbathe import clock as sun_clock  # noqa: F401
from .test_sunbathe import napping, shown
from .test_sunbathe import ready as sunny

AT = datetime(2026, 6, 1, 12, tzinfo=UTC)
NOW = AT.timestamp()


@pytest.fixture
def staged(hass, freezer, monkeypatch):
    """Residents with plans the test controls; `views` is what is on screen."""
    freezer.move_to(AT)
    views = [_plan("a"), _plan("b", "cat"), _plan("c", "robot"), _plan("d", "mori")]
    people = [_person(v["id"], v["kind"], energy=85) for v in views]
    for member in people:
        member.hunger, member.fun = 60, 50
    runtime = _runtime(hass, people, kinds=("sofa",))
    runtime._stopped = True
    runtime._plan = (views, set(), None)
    monkeypatch.setattr(
        runtime, "snapshot", lambda *_, **__: {"apartment": {"residents": views}}
    )
    return runtime, {view["id"]: view for view in views}


def _tick(runtime, views, now):
    runtime._advance_snacks(now, list(views.values()))


def _shown(runtime, views, who, now):
    screen = deepcopy(list(views.values()))
    runtime._show_snacks(screen, now)
    return next(view for view in screen if view["id"] == who)


def _state(runtime, who):
    member = runtime.apartment.residents[who]
    return (
        member.hunger,
        member.planned_activity,
        dict(member.habits),
        dict(member.habit_progress),
        len(runtime.journal),
        len(runtime.memories),
    )


def test_each_kind_has_its_own_snacks_and_a_fixed_favorite():
    assert (
        snacks_for("person_casual") == snacks_for("mori") == ("cookie", "fruit", "tea")
    )
    assert snacks_for("cat") == snacks_for("fox") == ("pet_treat",)
    assert snacks_for("robot") == ("battery",)
    ids = [f"resident{n}" for n in range(40)]
    favorites = [favorite_snack(who, "person_casual") for who in ids]
    assert favorites == [favorite_snack(who, "person_casual") for who in ids]
    assert set(favorites) == {"cookie", "fruit", "tea"}


@pytest.mark.parametrize(
    ("who", "snack"), [("a", "cookie"), ("b", "pet_treat"), ("c", "battery")]
)
def test_a_gift_is_fun_but_no_meal(staged, who, snack):
    runtime, views = staged
    before = _state(runtime, who)
    assert runtime.async_give_snack(who, snack) == {"waiting": False, "full": False}
    assert runtime.apartment.residents[who].fun == 55
    assert _state(runtime, who) == before
    shown = _shown(runtime, views, who, NOW + 1)
    assert shown["snack"]["kind"] == snack
    assert shown["snack"]["at"] == NOW
    assert shown["snack"]["until"] == NOW + SNACK_SECONDS
    assert shown["activity"] == views[who]["activity"]
    _tick(runtime, views, NOW + SNACK_SECONDS)
    assert "gift" not in runtime._treats[who]
    assert "snack" not in _shown(runtime, views, who, NOW + SNACK_SECONDS)
    assert _state(runtime, who) == before


@pytest.mark.parametrize(
    ("who", "snack"), [("a", "pet_treat"), ("b", "cookie"), ("c", "tea")]
)
def test_the_wrong_snack_is_refused(staged, who, snack):
    runtime, _ = staged
    with pytest.raises(HomeAssistantError, match="invalid_snack"):
        runtime.async_give_snack(who, snack)
    assert not runtime._treats


@pytest.mark.parametrize(
    ("changed", "reason"),
    [
        ({"activity": "sleep"}, "snack_asleep"),
        ({"activity": "nap"}, "snack_asleep"),
        ({"activity": "charge"}, "snack_asleep"),
        ({"activity": "tired_rest"}, "snack_asleep"),
        ({"away": True}, "snack_away"),
        ({"coping": {"kind": "blanket"}}, "snack_urgent"),
    ],
)
def test_the_reason_for_refusing_is_given(staged, changed, reason):
    runtime, views = staged
    views["a"].update(changed)
    with pytest.raises(HomeAssistantError, match=reason):
        runtime.async_give_snack("a", "cookie")
    assert not runtime._treats
    assert runtime.apartment.residents["a"].fun == 50


@pytest.mark.parametrize("block", ["urgent", "hazard"])
def test_urgent_needs_and_safety_come_first(staged, block):
    runtime, views = staged
    if block == "urgent":
        runtime._plan[1].add("a")
    else:
        runtime.notice_state["hazards"]["binary_sensor.smoke"] = {"room_id": "home"}
    with pytest.raises(HomeAssistantError, match="snack_urgent"):
        runtime.async_give_snack("a", "cookie")


@pytest.mark.parametrize(
    "busy",
    [
        {"activity": "cook"},
        {"activity": "read"},
        {"activity": "create"},
        {"event_id": "party"},
        {"social_peer_id": "d"},
        {"shared_step": "roll"},
        {"household_step": "piano"},
        {"listening_to": "it"},
        {"player": {"reaction": "greet"}},
        {"idle_step": "stretch"},
    ],
)
def test_busy_hands_take_it_later(staged, busy):
    runtime, views = staged
    free = deepcopy(views["a"])
    views["a"].update(busy)
    assert runtime.async_give_snack("a", "cookie")["waiting"]
    shown = _shown(runtime, views, "a", NOW + 1)
    assert "snack" not in shown
    assert shown["treats"] == {"waiting": True}
    _tick(runtime, views, NOW + 60)
    assert runtime._treats["a"]["gift"]["start"] is None
    views["a"] = free
    _tick(runtime, views, NOW + 120)
    assert _shown(runtime, views, "a", NOW + 121)["snack"]["at"] == NOW + 120


def test_interruption_waits_and_resumes_without_counting_twice(staged):
    runtime, views = staged
    runtime.async_give_snack("a", "cookie")
    free = deepcopy(views["a"])
    views["a"]["activity"] = "sleep"
    assert "snack" not in _shown(runtime, views, "a", NOW + 3)
    # Reading alone changes nothing.
    assert runtime._treats["a"]["gift"]["start"] == NOW
    _tick(runtime, views, NOW + 3)
    assert runtime._treats["a"]["gift"]["start"] is None
    views["a"] = free
    _tick(runtime, views, NOW + 500)
    assert runtime._treats["a"]["gift"]["start"] == NOW + 500
    assert runtime._treats["a"]["count"] == 1
    assert runtime.apartment.residents["a"].fun == 55


def test_a_sun_nap_shown_over_the_plan_is_not_disturbed(staged, monkeypatch):
    runtime, views = staged
    runtime._sun_naps = {"a": {"at": (50, 50), "room": "home", "yaw": 0}}
    monkeypatch.setattr(runtime, "_may_sunbathe", lambda *_: True)
    assert runtime.async_give_snack("a", "cookie")["waiting"]
    _tick(runtime, views, NOW + 60)
    assert runtime._treats["a"]["gift"]["start"] is None


@pytest.mark.parametrize("furniture", [None, "piece"])
@pytest.mark.parametrize("activity", ["rest", "sit", "fresh_air", "window", "tv"])
@pytest.mark.parametrize(
    ("who", "snack"),
    [("a", "cookie"), ("b", "pet_treat"), ("c", "battery"), ("d", "tea")],
)
def test_only_who_eats_off_the_floor_waits_on_furniture(
    staged, who, snack, activity, furniture
):
    runtime, views = staged
    views[who].update(activity=activity, furniture_id=furniture)
    floor_eater = who in ("b", "d")
    assert runtime.async_give_snack(who, snack)["waiting"] == bool(
        floor_eater and furniture
    )


def test_photo_and_ball_wait_their_turn(staged):
    runtime, views = staged
    runtime._live_photo = {"at": NOW, "end_clock": 1e12, "poses": {"a": "peace"}}
    assert runtime.async_give_snack("a", "cookie")["waiting"]
    runtime._throw = {"pet": "b", "started": NOW, "ends": NOW + 9}
    assert runtime.async_give_snack("b", "pet_treat")["waiting"]


def test_a_full_resident_keeps_it_for_later(staged):
    runtime, views = staged
    member = runtime.apartment.residents["a"]
    member.hunger = 95
    favorite = favorite_snack("a", "person_casual")
    assert runtime.async_give_snack("a", favorite) == {"waiting": False, "full": True}
    assert _shown(runtime, views, "a", NOW + 1)["snack"]["full"]
    _tick(runtime, views, NOW + KEEP_SECONDS)
    assert runtime._treats["a"]["gift"]["kept"]
    assert "known" not in runtime._treats["a"]
    _tick(runtime, views, NOW + 600)
    assert runtime._treats["a"]["gift"]["start"] is None
    member.hunger = 60
    _tick(runtime, views, NOW + 1200)
    assert not _shown(runtime, views, "a", NOW + 1201)["snack"]["full"]
    _tick(runtime, views, NOW + 1200 + SNACK_SECONDS)
    assert "gift" not in runtime._treats["a"]
    assert runtime._treats["a"]["known"]
    assert member.hunger == 60


def test_one_at_a_time_and_three_effects_a_day(staged, freezer):
    runtime, views = staged
    runtime.async_give_snack("a", "cookie")
    with pytest.raises(HomeAssistantError, match="snack_already"):
        runtime.async_give_snack("a", "cookie")
    for n in range(1, DAILY_SNACKS + 2):
        _tick(runtime, views, NOW + 100 * n)
        freezer.tick(100)
        runtime.async_give_snack("a", "cookie")
    assert runtime.apartment.residents["a"].fun == 50 + 5 * DAILY_SNACKS
    # The next day counts anew; a clock that went back does not.
    _tick(runtime, views, NOW + 1000)
    freezer.move_to(datetime(2026, 6, 3, 12, tzinfo=UTC))
    _tick(runtime, views, NOW + 2 * 86400)
    runtime.async_give_snack("a", "cookie")
    assert runtime._treats["a"]["count"] == 1
    _tick(runtime, views, NOW + 2 * 86400 + 100)
    freezer.move_to(AT)
    runtime.async_give_snack("a", "cookie")
    assert runtime._treats["a"]["count"] == 2


def test_unknown_favorite_is_hidden_until_eaten(staged, freezer):
    runtime, views = staged
    favorite = favorite_snack("a", "person_casual")
    other = next(s for s in snacks_for("person_casual") if s != favorite)
    runtime.async_give_snack("a", other)
    assert not _shown(runtime, views, "a", NOW + 1)["snack"]["liked"]
    _tick(runtime, views, NOW + 100)
    assert "treats" not in _shown(runtime, views, "a", NOW + 101)
    freezer.tick(100)
    runtime.async_give_snack("a", favorite)
    assert _shown(runtime, views, "a", NOW + 101)["snack"]["liked"]
    _tick(runtime, views, NOW + 200)
    assert _shown(runtime, views, "a", NOW + 201)["treats"] == {"favorite": favorite}


def test_long_wait_clock_and_removal_put_it_away(staged):
    runtime, views = staged
    views["a"]["activity"] = "cook"
    runtime.async_give_snack("a", "cookie")
    _tick(runtime, views, NOW - 30)
    assert "gift" in runtime._treats["a"]
    _tick(runtime, views, NOW + WAIT_LIMIT)
    assert "gift" not in runtime._treats["a"]
    runtime.async_give_snack("a", "cookie")
    _tick(runtime, views, NOW - 3600)
    assert "gift" not in runtime._treats["a"]
    runtime.apartment.residents.pop("a")
    del views["a"]
    _tick(runtime, views, NOW + 1)
    assert "a" not in runtime._treats


def test_saved_rows_survive_restart_and_bad_values_are_dropped(hass, staged):
    runtime, views = staged
    runtime.async_give_snack("a", "cookie")
    saved = deepcopy(runtime._storage_data())
    restored = RoomRuntime(hass)
    restored._restore_world(saved, NOW + 1)
    assert restored._treats == runtime._treats
    saved["snacks"] = {
        "a": {"known": "yes", "date": 4, "count": 99, "gift": {"kind": "soup"}},
        "b": {"date": "2026-06-01", "count": 99, "gift": {"kind": "pet_treat"}},
        "c": "bad",
        "gone": {"known": True},
    }
    restored._restore_world(saved, NOW + 1)
    assert restored._treats == {"b": {"date": "2026-06-01", "count": DAILY_SNACKS}}
    del saved["snacks"]
    restored._restore_world(saved, NOW + 1)
    assert restored._treats == {}


def test_a_home_that_never_gave_a_snack_is_unchanged(staged):
    runtime, views = staged
    screen = deepcopy(list(views.values()))
    runtime._show_snacks(screen, NOW)
    assert screen == list(views.values())
    assert "snacks" not in runtime._storage_data()
    assert not runtime._advance_snacks(NOW, list(views.values()))


def test_a_yard_scene_does_not_stop_a_gift(staged):
    runtime, views = staged
    runtime.events.active = [
        Scene("x", "parcel", "home", "door", (1, 2), NOW - 1, NOW + 9, 1)
    ]
    assert not runtime.async_give_snack("a", "cookie")["waiting"]


@pytest.mark.freeze_time("2026-01-15 03:00:00+00:00")
async def test_command_is_admin_only_validated_and_changes_no_meal_or_device(
    hass, hass_ws_client, hass_read_only_access_token
):
    await _setup(hass, hass_ws_client)
    admin = await hass_ws_client()
    guest = await hass_ws_client(access_token=hass_read_only_access_token)
    runtime = hass.data[DOMAIN]["room"]
    mori = runtime.apartment.residents["mori"]
    services = []
    hass.bus.async_listen("call_service", services.append)
    refused = await _command(guest, "give_snack", resident_id="mori", snack="cookie")
    assert refused["error"]["code"] == "unauthorized"
    bad = await _command(admin, "give_snack", resident_id="mori", snack="soup")
    assert not bad["success"]
    assert not runtime._treats
    hunger, activity = mori.hunger, mori.planned_activity
    result = await _command(admin, "give_snack", resident_id="mori", snack="cookie")
    assert result["success"], result
    again = await _command(admin, "give_snack", resident_id="mori", snack="cookie")
    assert not again["success"]
    assert mori.hunger == hunger
    assert mori.planned_activity == activity
    assert not services


def _gift(runtime, who, snack, start):
    gift = {"kind": snack, "given": NOW if start is None else start}
    runtime._treats[who] = {"gift": {**gift, "start": start, "full": False}}


@pytest.mark.parametrize(
    ("who", "snack", "chooser"),
    [
        ("a", "cookie", "look"),
        ("b", "pet_treat", "pet_look"),
        ("a", "cookie", "yard"),
        ("b", "pet_treat", "yard"),
        ("d", "tea", "yard"),
    ],
)
@pytest.mark.parametrize(
    ("elapsed", "held"),
    [(None, False), (0, True), (SNACK_SECONDS - 1, True), (SNACK_SECONDS, False)],
)
def test_nothing_shown_calls_a_resident_off_a_snack(
    staged, who, snack, chooser, elapsed, held
):
    """Each chooser of a display against a gift waiting, being eaten and over."""
    runtime, views = staged
    view = views[who]
    view.update(player={"reaction": None}, needs={"energy": 80, "hunger": 80})
    _gift(runtime, who, snack, None if elapsed is None else NOW - elapsed)
    free = {
        "look": lambda: runtime._available_for_look(view, NOW),
        "pet_look": lambda: runtime._available_for_pet_look(view, NOW),
        "yard": lambda: not runtime._yard_held_indoors(who, NOW),
    }[chooser]
    assert free() is not held


async def test_a_pet_with_a_treat_is_not_laid_into_the_sun(
    hass,
    entry,
    sun_clock,  # noqa: F811
):
    runtime = entry.runtime_data
    sunny(hass, runtime)
    plan = napping(runtime)
    _gift(runtime, "a", "pet_treat", dt_util.utcnow().timestamp())
    assert shown(runtime) == plan
    sun_clock.tick(SNACK_SECONDS)
    assert shown(runtime) != plan


async def test_a_memo_change_does_not_hide_a_snack_being_eaten(
    hass,
    entry,
    memo_clock,  # noqa: F811
    monkeypatch,
):
    monkeypatch.setattr(
        "custom_components.homelife.room._subscribers", lambda hass: True
    )
    runtime = entry.runtime_data
    who = memo_person(runtime)
    await linked(hass, runtime)
    memo_clock.tick(700)
    await put(hass, 5)
    for _ in range(600):
        member = runtime.apartment.residents[who]
        member.hunger = member.energy = 70
        if runtime._snack_ready(memo_views(runtime)[who], dt_util.utcnow().timestamp()):
            break
        memo_clock.tick(60)
    assert not runtime.async_give_snack(who, "cookie")["waiting"]
    memo_clock.tick(3)
    await put(hass, 4)
    for _ in range(SNACK_SECONDS - 4):
        assert "snack" in memo_views(runtime)[who]
        memo_clock.tick(1)
