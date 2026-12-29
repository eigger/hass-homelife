"""The snowman (PLAY-03): when it is built, by whom, how it melts and what is kept."""

import contextlib
import itertools
from datetime import UTC, datetime
from uuid import UUID

import pytest
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util
from pytest_homeassistant_custom_component.common import async_mock_service

from custom_components.homelife import apartment, outings, room, room_storage, snowman
from custom_components.homelife.const import MOVEMENT_SECONDS, ROOM_ID
from custom_components.homelife.diagnostic_world import observe, query
from custom_components.homelife.room import RoomRuntime

WEATHER = "weather.home"


@pytest.fixture(autouse=True)
async def utc(hass):
    previous = dt_util.DEFAULT_TIME_ZONE
    dt_util.set_default_time_zone(UTC)
    yield
    dt_util.set_default_time_zone(previous)


@pytest.fixture(autouse=True)
def fixed_ids(monkeypatch):
    count = itertools.count(1)
    for module in (apartment, room_storage):
        monkeypatch.setattr(module, "uuid4", lambda: UUID(int=next(count) << 64))


def at(hour, day=6, month=1, year=2026):
    return datetime(year, month, day, hour, tzinfo=UTC).timestamp()


class Home:
    """A home with a yard, friends and a snowy sky, on a clock of its own."""

    def __init__(
        self,
        hass,
        monkeypatch,
        *,
        people=("Anna", "Ben"),
        others=(),
        hour=10,
        sky="snowy",
        celsius=-3,
        snowing_for=3600,
    ):
        self.hass = hass
        self.now = at(hour)
        monkeypatch.setattr(
            dt_util, "utcnow", lambda: datetime.fromtimestamp(self.now, UTC)
        )
        monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *a: None)
        self.weather(sky, celsius, snowing_for)
        self.runtime = RoomRuntime(hass)
        monkeypatch.setattr(self.runtime.store, "async_delay_save", lambda *a: None)
        self.home = self.runtime.apartment
        self.home.furniture.clear()
        self.out = self.home.add_space(ROOM_ID, "yard", "south", 6, 3)
        self.ids = [
            self.home.add_resident(name, "person_casual", ROOM_ID).id for name in people
        ]
        for name, kind in others:
            self.home.add_resident(name, kind, ROOM_ID)
        for one in self.ids:
            for other in self.ids:
                if one != other:
                    self.home.residents[one].affinity[other] = 9999
        self.rest()

    def weather(self, sky, celsius=-3, age=0):
        attributes = {} if celsius is None else {"temperature": celsius}
        self.hass.states.async_set(
            WEATHER, sky, attributes, force_update=True, timestamp=self.now - age
        )

    def rest(self):
        for member in self.home.residents.values():
            member.energy = member.hunger = member.fun = 90.0
            member.planned_activity = "rest"
            member.needs_updated_at = self.now
            member.outing = {}

    def tick(self, seconds=MOVEMENT_SECONDS, rest=True):
        self.now += seconds
        if rest:
            self.rest()
        self.runtime._tick(dt_util.utcnow())
        return self.views()

    def views(self):
        return {view["id"]: view for view in self.runtime._yard_views(self.now)}

    def builders(self):
        return self.runtime._snow_session()

    @property
    def figure(self):
        return self.runtime._snow["figure"]

    def start(self, ticks=20):
        for _ in range(ticks):
            self.tick()
            if self.builders():
                return
        raise AssertionError("nobody set out")

    def finish(self, ticks=30):
        for _ in range(ticks):
            self.tick()
            if self.figure["done"] and not self.builders():
                return
        raise AssertionError("never finished")

    def journal(self):
        return [
            row
            for row in self.runtime.journal
            if row["event"].startswith("resident_snowman")
        ]


def test_two_friends_build_one_and_it_is_recorded_once(hass, monkeypatch):
    calls = async_mock_service(hass, "light", "turn_on")
    home = Home(hass, monkeypatch, others=(("Nabi", "cat"), ("R", "robot")))
    home.start()
    assert sorted(home.builders()) == sorted(home.ids)
    seen = {who: [] for who in home.ids}
    ticks = 0
    while home.builders():
        for who, view in home.views().items():
            assert view["furniture_id"] == snowman.PROP
            assert view["furniture_kind"] == "snowman"
            assert view["shared_peer_id"] != who
            seen[who].append(view["shared_step"])
        ticks += 1
        home.tick()
    assert ticks == 8
    pair = home.runtime._snow_trail
    assert len(pair) == 8
    first, second = (cast["id"] for cast in pair[0]["cast"])
    assert seen[first] == [step[0] for step in snowman.PAIR_STEPS]
    assert seen[second] == [step[1] for step in snowman.PAIR_STEPS]
    assert home.figure["built"] == snowman.BUILD and home.figure["done"]
    assert home.figure["solo"] is False
    assert [row["event"] for row in home.journal()] == ["resident_snowman"]
    card = home.runtime.memory_book.cards["snowman"]
    assert card["count"] == 1
    scene = card["scene"]
    assert len(scene["steps"]) == 8 and scene["extra"]["snow"].count("|") == 3
    assert [piece["kind"] for piece in scene["furniture"]] == ["snowman"]
    home.tick(3600)
    assert len(home.journal()) == 1
    assert not calls


def test_one_alone_builds_a_small_one(hass, monkeypatch):
    home = Home(hass, monkeypatch, people=("Anna",))
    home.start()
    steps = []
    while home.builders():
        steps.append(home.views()[home.ids[0]]["shared_step"])
        home.tick()
    assert steps == list(snowman.SOLO_STEPS)
    assert home.figure["solo"] and home.figure["done"]
    assert [row["event"] for row in home.journal()] == ["resident_snowman_alone"]


def test_two_who_do_not_know_each_other_do_not_pair(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    for one in home.ids:
        home.home.residents[one].affinity.clear()
    home.start()
    assert len(home.builders()) == 1 and home.figure["solo"]


def test_only_builders_go_out_while_building_then_friends_can_play(hass, monkeypatch):
    home = Home(hass, monkeypatch, people=("Anna", "Ben", "Cho", "Dee"))
    home.start()
    assert len(home.builders()) == 2
    for _ in range(12):
        home.tick()
        if home.builders() or not home.figure["done"]:
            assert set(home.views()) <= set(home.builders())
        elif home.views():
            assert {v["yard_step"] for v in home.views().values()} == {
                "snow_throw",
                "snow_dodge",
            }


@pytest.mark.parametrize(
    "change",
    [
        {"sky": "rainy"},
        {"sky": "snowy-rainy"},
        {"sky": "windy"},
        {"sky": "windy-variant"},
        {"sky": "fog"},
        {"celsius": -11},
        {"celsius": 4},
        {"celsius": None},
        {"snowing_for": 600},
        {"sky": "cloudy"},  # and it never snowed
        {"hour": 7},
        {"hour": 16},
    ],
)
def test_no_snowman_when_a_condition_is_off(hass, monkeypatch, change):
    home = Home(hass, monkeypatch, **change)
    for _ in range(12):
        home.tick()
    assert home.figure is None and not home.views()


@pytest.mark.parametrize("celsius", [-10, 3])
def test_the_edges_of_the_temperature_are_in(hass, monkeypatch, celsius):
    home = Home(hass, monkeypatch, celsius=celsius)
    home.start()


def test_not_in_summer(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.now = at(10, month=7)
    home.weather("snowy", -3, 3600)
    for _ in range(12):
        home.tick()
    assert home.figure is None


def test_nothing_starts_too_late_to_finish(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.now = at(16) - 7 * MOVEMENT_SECONDS
    home.weather("snowy", -3, 3600)
    home.tick()
    assert home.figure is None


def test_after_the_snow_stops_a_calm_day_will_do(hass, monkeypatch):
    home = Home(hass, monkeypatch, hour=6)
    home.tick()
    assert home.runtime._snow["ready"] and home.figure is None
    home.now = at(10)
    home.weather("sunny", -2)
    home.start()


def test_a_snow_of_long_ago_is_not_one(hass, monkeypatch):
    home = Home(hass, monkeypatch, hour=6)
    home.tick()
    home.now = at(10, day=7)
    home.weather("sunny", -2)
    home.tick()
    assert home.figure is None


def test_a_warning_and_a_low_sun_keep_them_in(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.runtime.notice_state["hazards"] = {"binary_sensor.gas": {}}
    home.tick()
    assert home.figure is None
    home.runtime.notice_state["hazards"] = {}
    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 3.0})
    home.tick()
    assert home.figure is None


@pytest.mark.parametrize("need", ["energy", "hunger"])
def test_whoever_is_needy_does_not_go(hass, monkeypatch, need):
    home = Home(hass, monkeypatch, people=("Anna",))
    setattr(home.home.residents[home.ids[0]], need, 10.0)
    home.tick(rest=False)
    assert home.figure is None


def test_a_full_yard_has_no_place_for_it(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    for x in (10, 30, 50, 70, 90):
        for y in (25, 75):
            with contextlib.suppress(HomeAssistantError):
                home.home.add_furniture(home.out, "pyeongsang", x, y)
    home.tick()
    assert home.figure is None


def test_one_at_a_time_three_a_winter_and_three_days_apart(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.finish()
    started = []
    for day in range(7, 29):
        home.now = at(10, day=day)
        if day % 2:
            # The last one is cleared away, as melting would.
            home.runtime._drop_snowman(home.now)
        home.weather("snowy", -3, 3600)
        home.tick()
        if home.builders():
            started.append(day)
            for _ in range(10):
                home.tick()
    assert len(started) == 2
    assert home.runtime._snow["count"] == 3
    assert started[0] >= 9 and started[1] - started[0] >= 3
    # A new winter counts again.
    home.runtime._drop_snowman(home.now)
    home.now = at(10, month=12)
    home.weather("snowy", -3, 3600)
    home.start()
    assert home.runtime._snow["count"] == 1


def test_a_clock_set_far_back_does_not_block_snowmen(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.runtime._snow["last_day"] = 999999
    home.start()


@pytest.mark.parametrize("stop", ["hungry", "tired", "rain", "hazard", "warm", "gone"])
def test_an_interrupted_one_waits_and_is_gone_on_with(hass, monkeypatch, stop):
    home = Home(hass, monkeypatch, people=("Anna", "Ben"))
    home.start()
    for _ in range(3):
        home.tick()
    who = home.ids[0]
    if stop in ("hungry", "tired"):
        setattr(
            home.home.residents[who], "hunger" if stop == "hungry" else "energy", 5.0
        )
        home.tick(rest=False)
    elif stop == "rain":
        home.weather("rainy", -1)
        home.tick()
    elif stop == "hazard":
        home.runtime.notice_state["hazards"] = {"binary_sensor.gas": {}}
        home.tick()
        home.runtime.notice_state["hazards"] = {}
    elif stop == "warm":
        home.weather("sunny", 6)
        home.tick()
    else:
        home.home.residents[who].outing = {
            "at": home.now - outings.PREPARE_SECONDS - 60,
            "book": None,
        }
        home.tick(rest=False)
    assert not home.builders() and not home.views()
    built = home.figure["built"]
    assert 1 <= built < snowman.BUILD and not home.figure["done"]
    assert home.runtime.apartment.props[snowman.PROP].room_id == home.out
    assert not home.journal()
    home.weather("cloudy", -2)
    home.runtime._yard_rest.clear()
    home.start()
    first = home.views()
    home.tick()
    steps = [view["shared_step"] for view in home.views().values()]
    assert first and all(view["shared_step"] == "snow_warm" for view in first.values())
    assert set(steps) == set(
        snowman.steps_for(False, built)[1]
        if built < snowman.BUILD
        else ("snow_admire",)
    )
    home.finish()
    assert len(home.journal()) == 1 and home.runtime._snow["count"] == 1


def test_a_small_one_is_gone_on_with_alone_and_a_big_one_by_two(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.tick()
    home.tick()
    home.runtime._end_snow_visit(home.ids[0], home.now)
    home.tick()
    home.runtime._yard_rest = {home.ids[0]: home.now + 3600}
    for _ in range(5):
        home.tick()
    assert not home.builders() and not home.figure["done"]


def test_a_removed_builder_brings_the_other_in(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.tick()
    home.runtime.apartment.residents.pop(home.ids[0])
    home.tick()
    assert not home.builders() and home.figure is not None


@pytest.mark.parametrize("change", ["furniture", "yard"])
def test_an_edit_on_its_spot_clears_it_away(hass, monkeypatch, change):
    home = Home(hass, monkeypatch)
    home.start()
    spot = home.figure["x"], home.figure["y"]
    if change == "furniture":
        home.home.add_furniture(home.out, "chair", *spot)
    else:
        home.home.remove_space(home.out)
    home.tick()
    assert home.figure is None and snowman.PROP not in home.home.props
    assert not home.builders()


def test_nobody_else_stands_on_it(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.finish()
    yard_space = home.home.yard
    item = home.home.props[snowman.PROP]
    # Somebody out later on a fair day stands clear of it.
    for index in range(6):
        x, y = home.runtime._yard_beside_snowman(yard_space, item.x, item.y, index)
        assert not home.runtime._snow_keeps_off(x, y, yard_space)


def test_melting_follows_the_temperature():
    base = {"melt": 0.0, "melt_at": 0.0, "gone": None}

    def after(celsius, days, step=600):
        figure = dict(base)
        now = 0
        while now < days * 86400:
            now += step
            snowman.melted(figure, now, celsius)
        return figure

    assert after(-5, 10)["melt"] == 0 and after(0, 10)["melt"] == 0
    assert after(5, 1.0)["melt"] == pytest.approx(0.5, abs=0.01)
    assert after(5, 2.01)["gone"] and not after(5, 1.99)["gone"]
    assert after(None, 2.99)["gone"] is None and after(None, 3.01)["gone"]
    assert after(2.5, 2)["melt"] == pytest.approx(0.5, abs=0.01)
    # A long gap is not known, whatever the temperature is now.
    figure = dict(base)
    snowman.melted(figure, 86400, 30)
    assert figure["melt"] == pytest.approx(1 / 3)
    # A clock set back melts nothing and does not stop the next tick.
    snowman.melted(figure, 40000, 5)
    assert figure["melt"] == pytest.approx(1 / 3) and figure["melt_at"] == 40000


def test_props_lie_for_a_day_after_it_has_melted(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.finish()
    home.weather("sunny", 10)
    for _ in range(30):
        home.tick(3600)
        if home.figure["gone"]:
            break
    gone = home.figure["gone"]
    assert gone and home.runtime._snowman_view()["gone"]
    with pytest.raises(HomeAssistantError, match="no_snowman"):
        home.runtime.async_decorate_snowman({"hat": "straw"})
    home.tick(gone + 86400 - 60 - home.now)
    assert home.figure
    home.tick(120)
    assert home.figure is None and snowman.PROP not in home.home.props


def test_an_unfinished_one_that_melts_is_simply_gone(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.weather("sunny", 10)
    for _ in range(100):
        home.tick(3600)
    assert home.figure is None


def test_it_is_saved_and_put_back_and_a_bad_value_is_dropped(hass, monkeypatch):
    home = Home(hass, monkeypatch, snowing_for=0, sky="sunny")
    assert "snowman" not in home.runtime._storage_data()
    home.weather("snowy", -3, 3600)
    home.start()
    home.tick()
    home.tick()
    saved = home.runtime._storage_data()["snowman"]
    assert saved["count"] == 1 and saved["figure"]["built"] == 1

    home.runtime._reset_snowman()
    home.runtime.apartment.props.clear()
    home.runtime._restore_snowman(saved)
    assert home.figure["built"] == 1
    assert home.runtime.apartment.props[snowman.PROP].x == home.figure["x"]

    for bad in (
        {"x": 200},
        {"built": 9},
        {"melt": "half"},
        {"who": []},
        {"room": 3},
        {"started": None},
    ):
        raw = {**saved, "figure": {**saved["figure"], **bad}}
        assert snowman.restore(raw)["figure"] is None, bad
        assert snowman.restore(raw)["count"] == 1
    raw = {**saved, "figure": {**saved["figure"], "hat": "crown"}}
    assert snowman.restore(raw)["figure"]["hat"] is None
    for bad in (None, [], {"count": "3", "ready": -1, "last_day": "x"}):
        assert snowman.restore(bad) == snowman.empty()


def test_reading_changes_nothing(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.tick()
    before = repr((home.runtime._snow, home.runtime._yard_visits, home.home.dump()))
    for _ in range(3):
        home.runtime.snapshot(home.now)
    assert before == repr(
        (home.runtime._snow, home.runtime._yard_visits, home.home.dump())
    )


def test_the_screen_is_told_of_it_and_the_hat_can_be_chosen(hass, monkeypatch):
    home = Home(hass, monkeypatch, sky="sunny")
    plain = home.runtime.snapshot(home.now)["apartment"]
    assert "event_props" not in plain
    home.weather("snowy", -3, 3600)
    home.start()
    apartment_view = home.runtime.snapshot(home.now)["apartment"]
    (prop,) = [p for p in apartment_view["event_props"] if p["kind"] == "snowman"]
    assert prop["snow"]["hat"] in snowman.HATS
    assert apartment_view["furniture_sizes"]["snowman"] == (34, 34)
    home.runtime.async_decorate_snowman({"hat": "straw", "nose": "button"})
    view = home.runtime._snowman_view()
    assert (view["hat"], view["nose"]) == ("straw", "button")
    assert view["chosen"] == {"hat": "straw", "scarf": None, "nose": "button"}
    with pytest.raises(HomeAssistantError, match="invalid_snowman"):
        home.runtime.async_decorate_snowman({"hat": "crown"})


def test_it_is_not_furniture():
    # What may be placed by hand, over the socket or by an edit, is what has a size here.
    assert "snowman" not in apartment.FURNITURE_SIZES


def test_a_home_without_snow_is_as_it_was(hass, monkeypatch):
    calls = async_mock_service(hass, "light", "turn_on")
    home = Home(hass, monkeypatch, sky="rainy", celsius=8)
    for _ in range(12):
        home.tick()
    view = home.runtime.snapshot(home.now)["apartment"]
    assert "event_props" not in view
    assert home.runtime._snowman_data() is None
    assert "snowman" not in home.runtime._storage_data()
    assert not home.journal() and not calls


def test_a_clock_that_goes_back_melts_nothing(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.finish()
    home.weather("sunny", 3)
    home.tick()
    before = home.figure["melt"]
    home.tick(-7200)
    home.weather("sunny", 3)
    assert home.figure["melt"] == before
    home.tick()
    assert before <= home.figure["melt"] < 1


def _rain(home):
    home.weather("rainy", -1)


def _hazard(home):
    home.runtime.notice_state["hazards"] = {"binary_sensor.gas": {}}


def _hungry(home):
    home.home.residents[home.ids[0]].hunger = 5.0


def _removed(home):
    home.runtime.async_remove_resident(home.ids[-1])


@pytest.mark.parametrize("people", [("Anna", "Ben"), ("Anna",)])
@pytest.mark.parametrize("seconds", [MOVEMENT_SECONDS, 0], ids=["next", "during"])
@pytest.mark.parametrize("stop", [_rain, _hazard, _hungry, _removed])
def test_nothing_shown_of_a_step_is_lost_when_it_is_broken_off(
    hass, monkeypatch, people, seconds, stop
):
    """Every step, broken off for every reason, at its end or while it is acted."""
    if stop is _removed and len(people) == 1:
        pytest.skip("nobody is left")
    for shown in range(len(snowman.PAIR_STEPS)):
        home = Home(hass, monkeypatch, people=("Zed", *people))
        home.home.residents[home.ids[0]].kind = "robot"
        home.ids = home.ids[1:]
        home.start()
        for _ in range(shown):
            home.tick()
        step = next(iter(home.views().values()))["shared_step"]
        stop(home)
        home.tick(seconds, rest=False)
        assert not home.builders(), (shown, step)
        # The step on screen counts: warming the hands is not one of building.
        assert home.figure["built"] == min(snowman.BUILD, shown), (shown, step)


def test_a_clock_set_back_brings_the_builders_in(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.tick()
    home.tick()
    built = home.figure["built"]
    home.tick(-3600)
    assert not home.builders() and not home.views()
    assert home.figure["built"] >= built


def test_snow_over_a_home_with_no_yard_is_not_noted(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.home.remove_space(home.out)
    for _ in range(3):
        home.tick()
    assert "snowman" not in home.runtime._storage_data()


def test_a_time_left_far_ahead_does_not_make_snow(hass, monkeypatch):
    home = Home(hass, monkeypatch, sky="sunny")
    home.runtime._snow["ready"] = home.now + 30 * 86400
    for _ in range(12):
        home.tick()
    assert home.figure is None


def test_who_goes_on_with_it_does_not_restyle_it():
    figure = {"started": 1000.0, "who": ["a", "b"], "hat": None, "scarf": None}
    figure["nose"] = None
    first = snowman.look_of(figure)
    for who in (["b", "a"], ["c", "d"], ["a"]):
        assert snowman.look_of({**figure, "who": who}) == first


def test_rain_walk_only_in_plain_rain_once_a_day(hass, monkeypatch):
    home = Home(hass, monkeypatch, sky="rainy", celsius=16)
    for _ in range(11):
        assert not home.tick()
    first = home.tick()
    assert len(first) == 1
    who = next(iter(first))
    assert first[who]["yard_step"] == "rain_walk"
    assert home.tick()[who]["x"] != first[who]["x"]
    assert home.views()[who]["furniture_id"] is None
    home.weather("pouring", 16)
    assert not home.tick()
    home.weather("rainy", 16)
    for _ in range(50):
        assert not home.tick()
    assert [v["activities"] for v in home.runtime.yard_history] == [["rain_walk"]]


def test_snowball_game_after_snowman_and_cancel_together(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    home.finish()
    for _ in range(55):
        views = home.tick()
        if views:
            break
    assert set(views) == set(home.ids)
    a, b = home.ids
    assert views[a]["yard_peer_id"] == b and views[b]["yard_peer_id"] == a
    assert {v["yard_step"] for v in views.values()} == {"snow_throw", "snow_dodge"}
    following = home.tick()
    assert following[a]["yard_step"] == views[b]["yard_step"]
    assert following[a]["x"] == views[a]["x"]
    home.home.residents[a].energy = 3
    assert not home.tick(rest=False)
    assert all(
        set(v["activities"]) == {"snow_throw", "snow_dodge"}
        for v in home.runtime.yard_history[-2:]
    )


@pytest.mark.parametrize(
    "sky,celsius",
    [("rainy", 1), ("pouring", 14), ("lightning-rainy", 20), ("snowy-rainy", 1)],
)
def test_no_weather_play_in_unsafe_conditions(hass, monkeypatch, sky, celsius):
    home = Home(hass, monkeypatch, sky=sky, celsius=celsius)
    for _ in range(20):
        assert not home.tick()


def test_snowman_has_two_places_in_diagnostics(hass, monkeypatch):
    home = Home(hass, monkeypatch)
    home.start()
    sample = observe(home.runtime, home.now, list(home.views().values()), {})
    seats = query(sample, "get_occupancy", {"furniture_id": snowman.PROP})["items"]
    assert {r["resident_id"] for seat in seats for r in seat["occupants"]} == set(
        home.ids
    )
    assert not query(sample, "validate_world", {"room_id": home.out})["items"]


def test_rain_walk_ends_if_furniture_blocks_the_path(hass, monkeypatch):
    home = Home(hass, monkeypatch, sky="rainy", celsius=18)
    home.tick()
    assert home.tick(660)
    home.home.add_furniture(home.out, "chair", 50, 50)
    assert not home.tick()


def test_no_walk_when_sun_is_on_the_horizon(hass, monkeypatch):
    home = Home(hass, monkeypatch, sky="rainy", celsius=18)
    hass.states.async_set(
        "sun.sun", "above_horizon", {"elevation": 0}, timestamp=home.now
    )
    assert not home.tick()
    assert not home.tick(660)


def test_rain_walk_stops_for_warning_and_does_not_restart_today(hass, monkeypatch):
    home = Home(hass, monkeypatch, sky="rainy", celsius=15)
    home.tick()
    assert home.tick(660)
    _hazard(home)
    assert not home.tick()
    home.runtime.notice_state["hazards"] = {}
    restored = RoomRuntime(hass)
    restored._restore_world(home.runtime._storage_data(), home.now)
    monkeypatch.setattr(restored.store, "async_delay_save", lambda *a: None)
    home.runtime = restored
    home.home = restored.apartment
    home.tick()
    assert not home.tick(660)
    assert len(restored.yard_history) == 1
