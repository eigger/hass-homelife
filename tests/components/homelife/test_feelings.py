"""Pure tests for traits, preferences, discomfort and coping."""

from types import SimpleNamespace

import pytest

from custom_components.homelife import feelings
from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.room_perception import STALE_AFTER, Reading


def _reading(value, source="real", age=0.0, valid=True):
    return Reading(value, source, age, valid)


def _member(kind="person_casual", personality="social", **traits):
    member = ResidentMember("r", "R", kind, "home", personality=personality)
    member.traits.update(traits)
    return member


def _feel(member, value, now, **kwargs):
    feelings.apply_temperature(member, _reading(value, **kwargs), now)


def test_traits_and_preferences_are_deterministic():
    """The same id, personality and kind always derive the same character."""
    first = feelings.complete_traits({}, "abc", "calm", "person_casual")
    assert first == feelings.complete_traits(None, "abc", "calm", "person_casual")
    assert first != feelings.complete_traits({}, "abd", "calm", "person_casual")
    assert set(first) == set(feelings.TRAIT_KEYS)
    assert all(0 <= value <= 1 for value in first.values())
    # Presets stay recognisable under the small per-id offset.
    for personality, preset in feelings.PRESET_TRAITS.items():
        traits = feelings.complete_traits({}, "x", personality, "person_casual")
        assert all(
            abs(traits[key] - preset[key]) <= feelings.TRAIT_OFFSET + 1e-9
            for key in preset
        )
    prefs = feelings.complete_preferences({}, "abc", "cat", first)
    assert prefs == feelings.complete_preferences({}, "abc", "cat", first)
    # Saved values win, nonsense falls back to the derived default.
    assert feelings.complete_traits({"curiosity": 0.123}, "abc", "calm", "cat")[
        "curiosity"
    ] == pytest.approx(0.123)
    fallback = feelings.complete_traits({}, "abc", "calm", "cat")["curiosity"]
    assert feelings.complete_traits({"curiosity": "x"}, "abc", "calm", "cat")[
        "curiosity"
    ] == pytest.approx(fallback)


def test_kind_shapes_traits_and_preferences():
    """Mori is curious, pets lean warm and a robot hardly feels temperature."""
    mori = ResidentMember("mori", "Mori", "mori", "home", personality="calm")
    assert mori.traits["curiosity"] >= 0.9
    assert mori.preferences["light"] > 0.8
    people = _member()
    cat = _member("cat")
    robot = _member("robot")
    assert 21.4 <= people.preferences["temperature"]["ideal"] <= 22.6
    assert 22.4 <= cat.preferences["temperature"]["ideal"] <= 23.6
    assert robot.traits["sensitivity"] <= 0.15
    assert robot.preferences["temperature"]["tolerance"] >= 10
    assert cat.preferences["light"] < people.preferences["light"]
    # The comfortable band of an average person is today's 19..27 °C.
    low, high = feelings._band({"temperature": {"ideal": 22.0, "tolerance": 3.0}})
    assert (low, high) == pytest.approx((19.0, 27.0))


def test_same_cold_reading_hurts_a_sensitive_resident_not_a_robot():
    """18 °C: a low-tolerance sensitive resident is uncomfortable, a robot is not."""
    sensitive = _member(sensitivity=0.9)
    sensitive.preferences["temperature"] = {"ideal": 22.0, "tolerance": 2.0}
    hardy = _member(sensitivity=0.3)
    hardy.preferences["temperature"] = {"ideal": 20.0, "tolerance": 3.0}
    robot = _member("robot")
    for member in (sensitive, hardy, robot):
        _feel(member, 18.0, 1000.0)
    assert sensitive.discomfort["cold"]["active"]
    assert sensitive.discomfort["cold"]["level"] > 50
    assert "cold" not in hardy.discomfort
    assert robot.discomfort == {}
    assert feelings.active_temperature_axis(sensitive) == "cold"
    assert feelings.active_temperature_axis(robot) is None


def test_discomfort_grows_with_distance_and_duration():
    """Further from the band is worse, and it gets worse the longer it lasts."""
    near, far = _member(), _member()
    near.traits["sensitivity"] = far.traits["sensitivity"] = 0.5
    near.preferences["temperature"] = far.preferences["temperature"] = {
        "ideal": 22.0,
        "tolerance": 3.0,
    }
    _feel(near, 18.0, 0)
    _feel(far, 15.0, 0)
    assert far.discomfort["cold"]["level"] > near.discomfort["cold"]["level"]
    start = near.discomfort["cold"]["level"]
    _feel(near, 18.0, 1800)
    assert near.discomfort["cold"]["level"] > start
    _feel(near, 18.0, 360000)
    assert near.discomfort["cold"]["level"] <= start * (1 + feelings.DURATION_BONUS)


def test_hysteresis_keeps_a_flapping_sensor_from_flapping_the_resident():
    """Noise around the edge never starts discomfort; once started it fades slowly."""
    member = _member()
    member.traits["sensitivity"] = 0.5
    member.preferences["temperature"] = {"ideal": 22.0, "tolerance": 3.0}
    for step, value in enumerate([19.2, 18.8, 19.2, 18.8, 19.2]):
        _feel(member, value, step * 55.0)
        assert feelings.active_temperature_axis(member) is None
    _feel(member, 16.0, 300.0)
    assert feelings.active_temperature_axis(member) == "cold"
    # A brief return to a pleasant reading does not end it...
    _feel(member, 21.0, 330.0)
    assert feelings.active_temperature_axis(member) == "cold"
    # ...but a resolved room decays quickly to nothing.
    _feel(member, 21.0, 330.0 + 600)
    assert "cold" not in member.discomfort


def test_low_preference_does_not_trigger_heat_at_25():
    member = _member(sensitivity=1.0)
    member.preferences["temperature"] = {"ideal": 19.5, "tolerance": 3.0}
    _feel(member, 25.0, 0)
    assert "hot" not in member.discomfort
    _feel(member, 26.0, 55)
    assert feelings.active_temperature_axis(member) == "hot"


@pytest.mark.parametrize(
    "reading",
    [_reading(24, age=STALE_AFTER + 1), _reading(24, source="estimated"), None],
)
def test_uncertain_cooling_preserves_heat_decay(reading):
    member = _member()
    _feel(member, 34.0, 0)
    level = member.discomfort["hot"]["level"]
    assert not feelings.apply_temperature(member, reading, 55)
    assert feelings.active_temperature_axis(member) == "hot"
    assert member.discomfort["hot"]["level"] < level


def test_opposite_temperature_replaces_the_old_discomfort():
    """Being hot ends feeling cold at once."""
    member = _member()
    _feel(member, 10.0, 0)
    assert feelings.active_temperature_axis(member) == "cold"
    _feel(member, 38.0, 1)
    assert feelings.active_temperature_axis(member) == "hot"
    assert "cold" not in member.discomfort


def _stale_age():
    return STALE_AFTER + 1


def test_reading_quality_weights_discomfort():
    """Invalid counts for nothing; estimated, virtual and stale count for less."""
    outcomes = {}
    for name, reading in {
        "real": _reading(16.0),
        "virtual": _reading(16.0, source="virtual"),
        "estimated": _reading(16.0, source="estimated"),
        "stale": _reading(16.0, age=_stale_age()),
        "both": _reading(16.0, source="virtual", age=_stale_age()),
        "invalid": _reading(None, valid=False),
        "missing": None,
    }.items():
        member = _member()
        member.traits["sensitivity"] = 0.5
        member.preferences["temperature"] = {"ideal": 22.0, "tolerance": 3.0}
        feelings.apply_temperature(member, reading, 0.0)
        outcomes[name] = member.discomfort.get("cold", {}).get("level", 0.0)
    assert outcomes == {
        "real": 90.0,
        "virtual": 45.0,
        "estimated": 45.0,
        "stale": 45.0,
        "both": 22.5,
        "invalid": 0.0,
        "missing": 0.0,
    }
    # In-game axes such as the lamp do not discount their virtual source.
    assert (
        feelings.reading_weight(_reading(1.0, source="virtual"), real_world=False) == 1
    )


def test_moving_room_is_only_worth_a_real_difference():
    """A better room must be meaningfully warmer, comfortable and trustworthy."""
    prefs = _member().preferences
    readings = {
        "here": _reading(17.0),
        "a": _reading(18.5),
        "b": _reading(22.0),
        "c": _reading(30.0),
        "stale": _reading(23.0, age=_stale_age() * 10),
        "bad": _reading(None, valid=False),
    }
    assert feelings.better_room("cold", "here", readings, prefs) == "b"
    assert feelings.better_room("hot", "c", readings, prefs) == "b"
    assert (
        feelings.better_room("cold", "here", {"here": readings["here"]}, prefs) is None
    )
    assert feelings.better_room("cold", "here", {"a": readings["a"]}, prefs) is None


def test_coping_choice_is_deterministic_and_character_dependent():
    """Same inputs, same choice; different characters pick different ways."""
    options = ["blanket", "warm_drink", "move_warmer", "cold_rest"]
    value = dict.fromkeys(feelings.COPING_WEIGHTS, 0.5)
    homebody = {
        "activity": 0.1,
        "sociability": 0.1,
        "curiosity": 0.2,
        "independence": 0.9,
    }
    mixer = {
        "activity": 0.3,
        "sociability": 0.95,
        "curiosity": 0.9,
        "independence": 0.1,
    }
    runner = {
        "activity": 0.95,
        "sociability": 0.1,
        "curiosity": 0.9,
        "independence": 0.5,
    }
    picks = {
        name: feelings.choose_coping(80, traits, value, options, "k")
        for name, traits in (("home", homebody), ("mix", mixer), ("run", runner))
    }
    assert picks == {
        name: feelings.choose_coping(80, traits, value, options, "k")
        for name, traits in (("home", homebody), ("mix", mixer), ("run", runner))
    }
    assert picks["home"] == "blanket"
    assert picks["mix"] == "warm_drink"
    assert picks["run"] == "move_warmer"
    # Learned values (a placeholder until later) can tip the balance.
    assert feelings.choose_coping(
        80, homebody, {**value, "blanket": 0.0, "warm_drink": 1.0}, options, "k"
    ) in ("blanket", "warm_drink")
    # A fallback never beats a real option.
    assert feelings.choose_coping(
        10, homebody, value, ["cold_rest", "bed_rest"], "z"
    ) == ("bed_rest")


def test_offline_settling_and_wellbeing():
    """Away from home feelings fade; comfort and mood follow discomfort."""
    member = _member()
    _feel(member, 10.0, 0)
    feelings.update_wellbeing(member, 0, 80)
    assert member.comfort < 40
    assert member.mood["valence"] < 0 and member.mood["at"] == 0
    feelings.settle_offline(member, 6 * 3600)
    assert member.discomfort == {}
    assert member.comfort == pytest.approx(80, abs=10)
    feelings.update_wellbeing(member, 7 * 3600, 80)
    assert member.comfort > 70 and member.mood["valence"] >= 0


def test_malformed_saved_feelings_are_cleaned():
    """Saved feelings with the wrong shape fall back to defaults."""
    member = ResidentMember(
        "z",
        "Z",
        "cat",
        "home",
        traits={"curiosity": "x", "activity": 5},
        preferences={"temperature": {"ideal": "hot"}, "light": None},
        comfort="bad",
        discomfort={"cold": {"level": "x"}, "hot": {"level": 40, "coping": "nope"}},
        mood={"valence": 9},
        coping_value=[],
    )
    assert member.traits["activity"] == 1.0
    assert member.comfort == 80.0
    assert (
        member.discomfort["hot"]["coping"] is None and "cold" not in member.discomfort
    )
    assert member.mood["valence"] == 1.0
    assert set(member.coping_value) == set(feelings.COPING_WEIGHTS)
    assert SimpleNamespace(**member.preferences).temperature["ideal"] == pytest.approx(
        member.preferences["temperature"]["ideal"]
    )
