"""Household routes are driven by plan ticks, never by panel reads."""

from custom_components.homelife import housework
from custom_components.homelife.room_snapshot import _Seats

from .test_pet_bed import TICK, _at, _evaluate, _person, _pet, _runtime

STATIONS = ("vacuum_stand", "laundry_basket", "washer", "drying_rack", "wardrobe")


def test_routes(hass):
    runtime = _runtime(
        hass, [_person("a", energy=90), _pet("cat", energy=90)], STATIONS
    )
    steps = []
    for tick in range(180):
        now = _at(10) + tick * TICK
        views = _evaluate(runtime, now, update_plan=True)
        assert not views["cat"]["household_step"]
        view = views["a"]
        step = view["household_step"]
        assert _evaluate(runtime, now)["a"]["household_step"] == step
        if step:
            steps.append((step, view["furniture_kind"]))
    start = steps.index(("take_tool", "vacuum_stand"))
    assert steps[start : start + 9] == [
        ("take_tool", "vacuum_stand"),
        ("clean_floor", "vacuum_stand"),
        ("return_tool", "vacuum_stand"),
        ("collect", "laundry_basket"),
        ("load", "washer"),
        ("hang", "drying_rack"),
        ("fold", "drying_rack"),
        ("store", "wardrobe"),
        ("choose_outfit", "wardrobe"),
    ], steps


def _start(who, phase):
    tick = _at(10) // TICK
    return (tick + (phase - tick - sum(map(ord, who))) % 53) * TICK


def test_station_loss_and_skipped_ticks_cancel(hass):
    now = _start("a", 14)
    for reason in ("delete", "rotate", "skip", "bound", "hungry"):
        person = _person("a", energy=90)
        runtime = _runtime(hass, [person], STATIONS)
        assert (
            _evaluate(runtime, now, update_plan=True)["a"]["household_step"]
            == "collect"
        )
        if reason == "delete":
            del runtime.apartment.furniture["wardrobe4"]
        elif reason == "rotate":
            runtime.apartment.rotations["drying_rack3"] = 90
        elif reason == "bound":
            runtime.apartment.bindings["furniture:washer2"] = "sensor.washer"
        elif reason == "hungry":
            person.hunger = 0
        for tick in range(2 if reason == "skip" else 1, 5):
            view = _evaluate(runtime, now + tick * TICK, update_plan=True)["a"]
            assert view["household_step"] is None, reason


def test_simultaneous_users(hass):
    runtime = _runtime(
        hass, [_person(who, energy=90) for who in ("ab", "ba")], ("vacuum_stand",)
    )
    for index, step in enumerate(("take_tool", "clean_floor", "return_tool")):
        views = _evaluate(runtime, _start("ab", 5) + index * TICK, update_plan=True)
        assert [v["household_step"] for v in views.values() if v["household_step"]] == [
            step
        ]


def test_shades_once_each_morning_and_evening(hass):
    runtime = _runtime(
        hass, [_person(who, energy=90) for who in ("a", "b")], ("curtain", "blinds")
    )
    for hour, expected in ((7, "open_shade"), (19, "close_shade")):
        seen = []
        for tick in range(60):
            now = _at(hour, 1) + tick * TICK
            views = _evaluate(runtime, now, update_plan=True)
            read = _evaluate(runtime, now)
            for who, view in views.items():
                assert read[who]["household_step"] == view["household_step"]
                if view["household_step"]:
                    assert view["household_step"] == expected
                    seen.append(view["furniture_kind"])
        assert sorted(seen) == ["blinds", "curtain"]
        assert all(
            item["shade_open"] == (hour == 7)
            for item in runtime._apartment_snapshot(now)["furniture"]
        )


def test_only_current_station_must_remain_free(hass):
    home = _runtime(hass, [_person("a", energy=90)], STATIONS).apartment
    slot = int(_start("a", 14) // TICK)
    seats = _Seats()
    run = None
    for index, (_, expected) in enumerate(housework.LAUNDRY):
        if expected == "hang":
            seats.take(home.furniture["washer2"], "b")
        if expected == "store":
            seats.take(home.furniture["wardrobe4"], "b")
            assert (
                housework.choose(
                    home, home.furniture.values(), seats, "a", slot + index, run
                )
                is None
            )
            break
        _, step, run = housework.choose(
            home, home.furniture.values(), seats, "a", slot + index, run
        )
        assert step == expected


def test_unattended_shades_follow_local_time(hass):
    runtime = _runtime(hass, [_person("a", energy=90)], ("curtain",))
    for tick in range(10):
        _evaluate(runtime, _at(7, 1) + tick * TICK, update_plan=True)
    assert runtime._shades
    for hour in (8, 19, 20, 23):
        assert runtime._apartment_snapshot(_at(hour, 2))["furniture"][0][
            "shade_open"
        ] == (hour < 20)
