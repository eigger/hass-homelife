"""Appliance cycles: washer, dryer, dishwasher, fridge door and water purifier."""

import pytest

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Furniture,
    ResidentMember,
)
from custom_components.homelife.appliances import (
    FRIDGE_PEEK_WINDOW,
    UNLOAD_WINDOW,
    appliance_phase,
    door_open,
)
from custom_components.homelife.room_snapshot import (
    CHORES,
    SnapshotMixin,
    _ambient_due,
    _leisure_target,
    _Seats,
)

from .test_coping import HOMEBODY, NOON, _by_id, _person, _readings, _runtime

TICK = 55
REACTIONS = {
    "watch_machine",
    "unload_laundry",
    "unload_dishes",
    "peek_fridge",
}  # fold_laundry is also the dryer's virtual chore, so it is compared to the unbound home


def test_appliances_have_sizes():
    assert FURNITURE_SIZES["dryer"] == (22, 22)
    assert FURNITURE_SIZES["dishwasher"] == (20, 20)
    assert FURNITURE_SIZES["water_purifier"] == (10, 10)


# -- The phase of a bound appliance ---------------------------------------------------------


WASHER_OPTIONS = {
    "initial": None,
    "prewash": "running",
    "add_drain": "running",
    "detecting": "running",
    "pause": None,
    "dispensing": "running",
    "spinning": "running",
    "refreshing": "running",
    "reserved": None,
    "drying": "running",
    "error": None,
    "end": "done",
    "detergent_amount": None,
    "steam_softening": "running",
    "rinse_hold": "running",
    "running": "running",
    "power_off": None,
    "frozen_prevent_initial": None,
    "frozen_prevent_running": None,
    "frozen_prevent_pause": None,
}
DRYER_OPTIONS = {
    "running": "running",
    "error": None,
    "detecting": "running",
    "reserved": None,
    "pause": None,
    "power_off": None,
    "end": "done",
    "wrinkle_care": "running",
    "initial": None,
    "cooling": "running",
}
DISHWASHER_OPTIONS = {
    "pause": None,
    "end": "done",
    "drying": "running",
    "cancel": None,
    "reserved": None,
    "rinsing": "running",
    "power_fail": None,
    "night_dry": "running",
    "power_off": None,
    "initial": None,
    "running": "running",
    "error": None,
}


@pytest.mark.parametrize(
    "options", [WASHER_OPTIONS, DRYER_OPTIONS, DISHWASHER_OPTIONS], ids=str
)
def test_lg_status_options_map_to_a_phase(options):
    for state, phase in options.items():
        assert appliance_phase("sensor", state, "lg_thinq") == (
            {"pause": "paused", "error": "error"}.get(state, phase)
        ), state
    # Case and stray spaces do not matter.
    assert appliance_phase("sensor", " Running ") == "running"


@pytest.mark.parametrize(
    ("domain", "state", "phase"),
    [
        ("switch", "on", "running"),
        ("switch", "off", None),
        ("switch", "unavailable", None),
        ("switch", "unknown", None),
        ("sensor", "unavailable", None),
        ("sensor", "unknown", None),
        ("sensor", "", None),
        ("sensor", "something_new", None),
        ("sensor", "12.5", None),
        ("binary_sensor", "on", None),
        ("fan", "on", None),
    ],
)
def test_power_switch_and_odd_states(domain, state, phase):
    assert appliance_phase(domain, state) == phase


def test_a_door_is_open_only_when_it_says_so():
    assert door_open("binary_sensor", "on") and door_open("binary_sensor", "open")
    for state in ("off", "closed", "unavailable", "unknown", ""):
        assert not door_open("binary_sensor", state)
    # Another entity of the fridge (an express-mode switch) says nothing about the door.
    assert not door_open("switch", "on")


# -- Reactions to a bound appliance ----------------------------------------------------------


def _scene(hass, monkeypatch, items, residents=None, bind=None):
    """A quiet home; ``bind`` maps furniture ID to (entity, state, age, attributes)."""
    runtime = _runtime(
        hass, furniture=items, residents=residents or [_person("a", HOMEBODY)]
    )
    _readings(monkeypatch, runtime, {})
    for member in runtime.apartment.residents.values():
        member.energy, member.hunger, member.fun = 90, 95, 90
    for item_id, (entity, state, age, *rest) in (bind or {}).items():
        runtime.apartment.bindings[f"furniture:{item_id}"] = entity
        hass.states.async_remove(
            entity
        )  # a fresh state, so ``last_changed`` is the age
        hass.states.async_set(
            entity, state, rest[0] if rest else {}, timestamp=NOON - age
        )
    # Model a previously witnessed transition, not a cold start at end.
    from custom_components.homelife.cycles import Cycle

    for item_id, (entity, value, age, *_) in (bind or {}).items():
        if entity.startswith("sensor."):
            cycle = runtime._cycles[f"furniture:{item_id}"] = Cycle()
            if value == "end":
                cycle.reading(NOON - age - 1, "running")
            cycle.reading(NOON - age, appliance_phase("sensor", value, "lg_thinq"))
    return runtime


def _after_meals(runtime):
    """Enough has been eaten that the dishes are due; reads do not use it up."""
    runtime._chore_log.meals = [0, 0]
    return runtime


def _views(runtime, now=NOON):
    return _by_id(runtime._resident_members_snapshot(now, {"home"}))


def _watch_time(item_id="m", due=True):
    now = NOON
    while _ambient_due(item_id, now, "watch_machine") != due:
        now += 110
    return now


@pytest.mark.parametrize(
    ("kind", "entity", "state"),
    [
        ("washer", "sensor.washer_current_status", "spinning"),
        ("dryer", "sensor.dryer_current_status", "cooling"),
        ("dishwasher", "sensor.dishwasher_current_status", "rinsing"),
        ("washer", "switch.washer_power", "on"),
    ],
)
def test_a_running_cycle_is_watched_only_in_a_share_of_the_time(
    hass, monkeypatch, kind, entity, state
):
    now = _watch_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", kind, 50, 50)],
        bind={"m": (entity, state, now - NOON + 7200)},
    )
    view = _views(runtime, now)["a"]
    assert (view["activity"], view["furniture_kind"]) == ("watch_machine", kind)
    assert _views(runtime, now)["a"] == view  # a read again says the same
    quiet = _watch_time(due=False)
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", kind, 50, 50)],
        bind={"m": (entity, state, quiet - NOON + 7200)},
    )
    assert _views(runtime, quiet)["a"]["activity"] not in REACTIONS
    turns = range(8 * 50)
    assert sum(_ambient_due("m", NOON + t * 110, "watch_machine") for t in turns) == 50


@pytest.mark.parametrize(
    ("kind", "entity", "activity"),
    [
        ("washer", "sensor.washer_current_status", "unload_laundry"),
        ("dryer", "sensor.dryer_current_status", "fold_laundry"),
        ("dishwasher", "sensor.dishwasher_current_status", "unload_dishes"),
    ],
)
def test_a_finished_machine_is_unloaded_within_the_window_only(
    hass, monkeypatch, kind, entity, activity
):
    def view_at(age):
        runtime = _scene(
            hass,
            monkeypatch,
            [Furniture("m", "home", kind, 50, 50)],
            bind={"m": (entity, "end", age)},
        )
        return _views(runtime)["a"]

    for age in (0, 60, UNLOAD_WINDOW - 5):
        view = view_at(age)
        assert (view["activity"], view["furniture_kind"]) == (activity, kind), age
    unbound = _views(_scene(hass, monkeypatch, [Furniture("m", "home", kind, 50, 50)]))[
        "a"
    ]
    for age in (UNLOAD_WINDOW + 5, 3 * 3600):
        # After the window the finished machine is ignored: the home goes on as if unbound.
        assert view_at(age)["activity"] == unbound["activity"], age


@pytest.mark.parametrize(
    "state", ["power_off", "initial", "reserved", "pause", "error"]
)
def test_other_states_do_not_get_unloaded(hass, monkeypatch, state):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        bind={"m": ("sensor.w", state, 30)},
    )
    assert _views(runtime)["a"]["activity"] not in REACTIONS


def test_one_person_unloads_and_the_other_does_something_else(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
        bind={"m": ("sensor.w", "end", 30)},
    )
    views = _views(runtime)
    assert views["a"]["activity"] == "unload_laundry"
    assert views["b"]["activity"] not in REACTIONS
    assert views["b"]["furniture_id"] != "m" or views["b"]["activity"] == "rest"
    # Reading it again, or one plan turn later, gives the same person the chore.
    assert _views(runtime)["a"]["activity"] == "unload_laundry"


def test_pets_never_unload_or_peek(hass, monkeypatch):
    cat = ResidentMember(
        "p", "p", "cat", "home", needs_updated_at=NOON, traits=HOMEBODY
    )
    runtime = _scene(
        hass,
        monkeypatch,
        [
            Furniture("m", "home", "washer", 50, 50),
            Furniture("f", "home", "fridge", 20, 20),
        ],
        residents=[cat],
        bind={"m": ("sensor.w", "end", 30), "f": ("binary_sensor.door", "on", 30)},
    )
    assert _views(runtime)["p"]["activity"] not in REACTIONS
    # With a person around, it is the person.
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "washer", 50, 50)],
        residents=[cat, _person("a", HOMEBODY)],
        bind={"m": ("sensor.w", "end", 30)},
    )
    views = _views(runtime)
    assert views["a"]["activity"] == "unload_laundry"
    assert views["p"]["activity"] != "unload_laundry"


def test_a_pet_may_watch_a_running_machine(hass, monkeypatch):
    cat = ResidentMember(
        "p", "p", "cat", "home", needs_updated_at=NOON, traits=HOMEBODY
    )
    now = _watch_time()
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "dryer", 50, 50)],
        residents=[cat],
        bind={"m": ("sensor.d", "running", now - NOON + 600)},
    )
    assert _views(runtime, now)["p"]["activity"] == "watch_machine"


# -- The fridge door --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("state", "age", "peeking"),
    [
        ("on", 5, True),
        ("open", 5, True),
        ("on", FRIDGE_PEEK_WINDOW - 5, True),
        ("on", FRIDGE_PEEK_WINDOW + 5, False),
        ("on", 3600, False),
        ("off", 5, False),
        ("closed", 5, False),
        ("unavailable", 5, False),
        ("unknown", 5, False),
    ],
)
def test_an_open_fridge_door_is_peeked_into_for_a_few_minutes(
    hass, monkeypatch, state, age, peeking
):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("f", "home", "fridge", 50, 50)],
        bind={"f": ("binary_sensor.fridge_door", state, age)},
    )
    view = _views(runtime)["a"]
    assert (view["activity"] == "peek_fridge") is peeking
    if peeking:
        assert view["furniture_kind"] == "fridge"


def test_only_one_person_peeks_into_the_fridge(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("f", "home", "fridge", 50, 50)],
        residents=[_person("a", HOMEBODY), _person("b", HOMEBODY)],
        bind={"f": ("binary_sensor.fridge_door", "on", 5)},
    )
    views = _views(runtime)
    assert [v["activity"] for v in views.values()].count("peek_fridge") == 1


def test_a_door_that_is_not_there_changes_nothing(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("f", "home", "fridge", 50, 50)],
        bind={"f": ("binary_sensor.fridge_door", "on", 5)},
    )
    hass.states.async_remove("binary_sensor.fridge_door")
    assert _views(runtime)["a"]["activity"] not in REACTIONS


# -- Priorities ---------------------------------------------------------------------------------


def test_urgent_needs_and_other_flows_keep_their_priority(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [
            Furniture("m", "home", "washer", 50, 50),
            Furniture("bed", "home", "bed", 20, 20),
            Furniture("c", "home", "kitchen_counter", 70, 20),
        ],
        bind={"m": ("sensor.w", "end", 30)},
    )
    assert _views(runtime)["a"]["activity"] == "unload_laundry"
    member = runtime.apartment.residents["a"]
    member.energy = 5  # exhausted: sleep wins
    assert _views(runtime)["a"]["activity"] not in REACTIONS
    member.energy, member.hunger = 90, 5  # starving: the kitchen wins
    assert _views(runtime)["a"]["activity"] not in REACTIONS


# -- Virtual routines -----------------------------------------------------------------------------


def _sequence(runtime, count=240):
    start = NOON // TICK
    return [
        runtime._resident_members_snapshot((start + n) * TICK, {"home"})[0]["activity"]
        for n in range(count)
    ]


@pytest.mark.parametrize(
    ("kind", "activity"),
    [("dishwasher", "load_dishwasher"), ("dryer", "fold_laundry")],
)
@pytest.mark.parametrize("state", [None, "unavailable", "unknown", "power_off"])
def test_unusable_state_keeps_the_virtual_chore_deterministic(
    hass, monkeypatch, kind, activity, state
):
    bind = {"m": ("sensor.s", state, 30)} if state else None
    runtime = _after_meals(
        _scene(hass, monkeypatch, [Furniture("m", "home", kind, 50, 50)], bind=bind)
    )
    first = _sequence(runtime)
    assert first.count(activity) > 0
    assert not set(first) & REACTIONS
    # Exactly as often as the washer's laundry in the same lonely room.
    washer = _sequence(
        _scene(hass, monkeypatch, [Furniture("m", "home", "washer", 50, 50)])
    )
    assert first.count(activity) == washer.count("laundry")
    runtime = _after_meals(
        _scene(hass, monkeypatch, [Furniture("m", "home", kind, 50, 50)], bind=bind)
    )
    assert _sequence(runtime) == first


def test_a_dishwasher_stands_in_for_washing_up_at_the_counter(hass, monkeypatch):
    counter = Furniture("c", "home", "kitchen_counter", 70, 20)
    dishwasher = Furniture("d", "home", "dishwasher", 30, 20)
    before = _sequence(_after_meals(_scene(hass, monkeypatch, [counter])))
    assert "wash_dishes" in before
    assert "load_dishwasher" not in before
    after = _sequence(_after_meals(_scene(hass, monkeypatch, [counter, dishwasher])))
    assert "wash_dishes" not in after
    assert "load_dishwasher" in after


def test_homes_without_the_new_objects_choose_as_before():
    member = _person("a", HOMEBODY)
    washer = Furniture("w", "home", "washer", 10, 10)
    counter = Furniture("c", "home", "kitchen_counter", 70, 20)
    picks = {
        slot: _leisure_target([washer, counter], _Seats(), member, slot)
        for slot in range(0, 80, 2)
    }
    chores = [activity for activity, _ in picks.values() if activity in CHORES.values()]
    assert set(chores) == {"laundry", "wash_dishes"}


def test_water_purifier_is_preferred_for_a_drink_only_when_present():
    counter = Furniture("c", "home", "kitchen_counter", 70, 20)
    purifier = Furniture("p", "home", "water_purifier", 80, 20)
    for kind in ("water_drink", "cool_drink", "warm_drink"):
        assert SnapshotMixin._coping_target(kind, [counter]) == ("drink", counter)
        assert SnapshotMixin._coping_target(kind, [counter, purifier]) == (
            "drink",
            purifier,
        )
        assert SnapshotMixin._coping_target(kind, [purifier]) == ("drink", purifier)
        assert SnapshotMixin._coping_target(kind, []) is None


def test_a_resident_goes_to_the_water_purifier_to_drink(hass, monkeypatch):
    from custom_components.homelife import feelings

    monkeypatch.setattr(
        feelings,
        "choose_coping",
        lambda level, traits, values, options, key: "water_drink",
    )
    for items, expected in (
        ([Furniture("c", "home", "kitchen_counter", 70, 20)], "kitchen_counter"),
        (
            [
                Furniture("c", "home", "kitchen_counter", 70, 20),
                Furniture("p", "home", "water_purifier", 80, 20),
            ],
            "water_purifier",
        ),
    ):
        runtime = _runtime(hass, furniture=items, residents=[_person("a", HOMEBODY)])
        _readings(monkeypatch, runtime, {})
        monkeypatch.setattr(runtime, "_room_humidity_readings", lambda now: {})
        from custom_components.homelife.room_perception import Reading

        monkeypatch.setattr(
            runtime,
            "_room_humidity_readings",
            lambda now: {"home": Reading(12.0, "real", 0.0, True)},
        )
        view = runtime._resident_members_snapshot(NOON, {"home"})[0]
        assert view["coping"] == {"axis": "dry", "kind": "water_drink"}
        assert view["furniture_kind"] == expected


def test_no_appliance_path_calls_a_service(hass, monkeypatch):
    calls = []
    monkeypatch.setattr(
        type(hass.services), "async_call", lambda *args, **kwargs: calls.append(args)
    )
    runtime = _scene(
        hass,
        monkeypatch,
        [
            Furniture("m", "home", "washer", 50, 50),
            Furniture("f", "home", "fridge", 20, 20),
            Furniture("d", "home", "dishwasher", 30, 30),
        ],
        bind={
            "m": ("sensor.w", "end", 30),
            "f": ("binary_sensor.door", "on", 30),
            "d": ("switch.d", "on", 30),
        },
    )
    _sequence(runtime, 40)
    assert calls == []


def test_folding_a_real_dryer_load_is_not_a_days_chore(hass, monkeypatch):
    runtime = _scene(
        hass,
        monkeypatch,
        [Furniture("m", "home", "dryer", 50, 50)],
        bind={"m": ("sensor.s", "end", 30)},
    )
    seen = []
    for n in range(int(UNLOAD_WINDOW // TICK) + 3):
        views = runtime._evaluate_residents(NOON + n * TICK, {"home"}, update_plan=True)
        seen.append(views[0]["activity"])
        if n == 0:
            assert not runtime._chore_log.claims
    assert seen[0] == "fold_laundry"
    # Only the folding chosen as a chore later is written down.
    done = runtime._chore_log.done.get("m", [])
    assert all(at * TICK > NOON + UNLOAD_WINDOW for _, at in done)
