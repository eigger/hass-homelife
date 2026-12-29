"""Long-run growth and routine behavior through production rules."""

from dataclasses import asdict
from datetime import UTC, date, datetime, timedelta

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import growth
from custom_components.homelife.apartment import Apartment, ResidentMember
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_perception import Reading
from custom_components.homelife.routine import choose_activity

from .test_coping import HOMEBODY, _lit, _person, _readings, _runtime


def test_90_day_household_traces_diverge_in_preference_and_behavior(hass, monkeypatch):
    """Identical residents experience distinct real homes; compare under the same probe."""
    # 14:00 local: the daytime window in which a sampled axis learns (P13).
    start = datetime(2026, 1, 1, 14, tzinfo=dt_util.get_default_time_zone()).timestamp()
    homes = []
    for temperature in (15.0, 30.0):
        member = _person("a", HOMEBODY)
        runtime = _runtime(hass, residents=[member])
        temps = {"home": temperature}
        _readings(monkeypatch, runtime, temps)
        _lit(monkeypatch, runtime, {"home"})
        for day in range(90):
            now = start + day * 86400
            runtime._plan_residents(now)
            if day == 44:
                saved = runtime.apartment.dump()
                runtime.apartment = Apartment.restore(saved)
                member = runtime.apartment.residents["a"]
        homes.append((runtime, temps, member))
    cold, warm = (home[2] for home in homes)
    assert (
        warm.preferences["temperature"]["ideal"]
        - cold.preferences["temperature"]["ideal"]
        > 2.5
    )
    results = []
    for runtime, temps, member in homes:
        temps["home"] = 26.0
        member.energy = member.hunger = member.fun = 100
        member.planned_activity = "rest"
        member.discomfort = {}
        plans = runtime._plan_residents(start + 89 * 86400 + 60)
        results.append(plans[0]["activity"])
    assert results[0] == "hot_rest"
    assert results[1] != "hot_rest"


def test_monthly_anchor_invalid_inputs_and_restart():
    member = ResidentMember("a", "A", "person_casual", "home")
    initial = member.preferences["temperature"]["ideal"]
    real = Reading(35.0, "real", 0, True)
    for n in range(31):
        growth.learn_temperature(member, real, date(2026, 1, 1) + timedelta(days=n))
    assert (
        member.preferences["temperature"]["ideal"] - initial
        <= growth.MONTHLY_LIMIT + 1e-6
    )
    assert member.growth["used"] <= growth.MONTHLY_LIMIT
    assert member.growth["used"] == pytest.approx(
        member.preferences["temperature"]["ideal"] - initial
    )
    saved = Apartment.starter().dump()
    saved["residents"] = [asdict(member)]
    restored = Apartment.restore(saved).residents["a"]
    assert restored.preferences == member.preferences
    assert restored.growth == member.growth
    before = (dict(restored.growth), restored.preferences["temperature"]["ideal"])
    for invalid in (
        None,
        Reading(30, "virtual", 0, True),
        Reading(30, "real", 30000, True),
        Reading(float("nan"), "real", 0, True),
    ):
        assert not growth.learn_temperature(restored, invalid, date(2026, 2, 1))
    assert (restored.growth, restored.preferences["temperature"]["ideal"]) == before
    assert not growth.learn_temperature(restored, real, date(2026, 1, 20))
    for n in range(200):
        growth.learn_temperature(restored, real, date(2026, 2, 1) + timedelta(days=n))
    assert restored.preferences["temperature"]["ideal"] <= initial + growth.ANCHOR_LIMIT


def test_p6_defaults_and_onboarding_pin(hass, monkeypatch):
    member = _person("mori", HOMEBODY)
    runtime = _runtime(hass, residents=[member])
    saved = runtime.apartment.dump()
    saved["residents"][0].pop("growth")
    runtime.apartment = Apartment.restore(saved)
    member = runtime.apartment.residents["mori"]
    assert member.growth["anchor"] == member.preferences["temperature"]["ideal"]
    runtime.onboarding.state = OnboardingStep.GAME_ON
    _readings(monkeypatch, runtime, {"home": 30})
    _lit(monkeypatch, runtime, {"home"})
    runtime._plan_residents(datetime(2026, 1, 1, 12, tzinfo=UTC).timestamp())
    assert member.growth["last_date"] == ""


def test_habits_are_bounded_and_urgent_needs_win():
    choices = [
        choose_activity(90, 45, 90, 16, "calm", {"cook": 9999}, habit_slot=i)
        for i in range(8)
    ]
    assert choices.count("cook") == 4
    assert choices.count("rest") == 4
    assert choose_activity(5, 5, 5, 16, "calm", {"cook": 9999}, habit_slot=0) == "sleep"
    assert (
        choose_activity(90, 5, 90, 16, "calm", {"play": 9999}, habit_slot=0) == "cook"
    )
    assert (
        choose_activity(90, 90, 5, 16, "calm", {"cook": 9999}, habit_slot=0) == "play"
    )


def test_offline_uses_same_local_day_habit_slot(monkeypatch):
    from custom_components.homelife import routine

    member = ResidentMember("a", "A", "person_casual", "home", needs_updated_at=0)
    seen = []
    original = routine.choose_activity

    def capture(*args, **kwargs):
        seen.append(kwargs["habit_slot"])
        return original(*args, **kwargs)

    monkeypatch.setattr(routine, "choose_activity", capture)
    local_ordinal = date(2026, 1, 2).toordinal()
    routine.advance_needs(
        member, 900, lambda _: 16, offline=True, local_day=lambda _: local_ordinal
    )
    assert seen == [routine.habit_slot(local_ordinal, member.id)]


# -- P11: growth beyond temperature ------------------------------------------------


def _member():
    return ResidentMember("a", "A", "person_casual", "home")


def test_humidity_ideal_grows_like_temperature_within_its_caps():
    member = _member()
    initial = member.preferences["humidity"]["ideal"]
    tolerance = member.preferences["humidity"]["tolerance"]
    real = Reading(85.0, "real", 0, True)
    assert growth.learn_humidity(member, real, date(2026, 1, 1))
    assert not growth.learn_humidity(member, real, date(2026, 1, 1))  # one a day
    for n in range(1, 31):
        growth.learn_humidity(member, real, date(2026, 1, 1) + timedelta(days=n))
    state = member.growth["humidity"]
    assert state["used"] <= growth.HUMIDITY_MONTHLY_LIMIT + 1e-9
    assert member.preferences["humidity"]["ideal"] - initial == pytest.approx(
        growth.HUMIDITY_MONTHLY_LIMIT, abs=1e-3
    )
    for n in range(300):
        growth.learn_humidity(member, real, date(2026, 3, 1) + timedelta(days=n))
    assert member.preferences["humidity"]["ideal"] == pytest.approx(
        initial + growth.HUMIDITY_ANCHOR_LIMIT, abs=0.01
    )
    assert member.preferences["humidity"]["tolerance"] == tolerance
    assert member.growth["anchor"] == member.preferences["temperature"]["ideal"]
    for bad in (
        None,
        Reading(85.0, "estimated", 0, True),
        Reading(85.0, "virtual", 0, True),
        Reading(85.0, "real", 30000, True),
        Reading(None, "real", 0, False),
    ):
        before = (dict(member.growth["humidity"]), member.preferences["humidity"])
        assert not growth.learn_humidity(member, bad, date(2030, 1, 1))
        assert (
            dict(member.growth["humidity"]),
            member.preferences["humidity"],
        ) == before


def _day_of(member, day, hours, *, light=None, sun=None, music=None, start=9):
    """Spend a day in 15 minute ticks, as the real clock does."""
    changed = False
    for tick in range(hours * 4 + 1):
        now = (
            datetime(2026, 1, 1, start, tzinfo=UTC)
            + timedelta(days=day, seconds=tick * 900)
        ).timestamp()
        local = datetime.fromtimestamp(now, UTC).date()
        for axis, level in (("light", light), ("sunlight", sun), ("music", music)):
            if level is not None:
                changed |= growth.observe(member, axis, local, now, True, level)
    return changed


def test_exposure_settles_one_nudge_a_day_and_within_the_caps():
    member = _member()
    start = {axis: member.preferences[axis] for axis in growth.EXPOSURE_AXES}
    _day_of(member, 0, 8, light=1.0, sun=1.0, music=1.0)
    # Nothing is learned while the day is still going on.
    assert {a: member.preferences[a] for a in growth.EXPOSURE_AXES} == start
    _day_of(member, 1, 8, light=1.0, sun=1.0, music=1.0)
    for axis in growth.EXPOSURE_AXES:
        gained = member.preferences[axis] - start[axis]
        assert 0 < gained <= growth.UNIT_MONTHLY_LIMIT + 1e-9, axis
        assert member.growth[axis]["last_date"] == "2026-01-01"
    for day in range(2, 120):
        _day_of(member, day, 8, light=1.0, sun=1.0, music=1.0)
    for axis in growth.EXPOSURE_AXES:
        assert (
            member.preferences[axis]
            <= min(1.0, start[axis] + growth.UNIT_ANCHOR_LIMIT) + 1e-9
        )
        assert member.growth[axis]["used"] <= growth.UNIT_MONTHLY_LIMIT + 1e-9
    # And the other way, from an equally long dull life.
    other = _member()
    for day in range(120):
        _day_of(other, day, 8, light=0.0, sun=0.0, music=0.0)
    for axis in growth.EXPOSURE_AXES:
        assert (
            other.preferences[axis]
            >= max(0.0, start[axis] - growth.UNIT_ANCHOR_LIMIT) - 1e-9
        )
        assert other.preferences[axis] < start[axis] or start[axis] == 0


def test_exposure_ignores_gaps_short_days_and_nothing_to_experience():
    member = _member()
    start = dict(member.preferences)
    # One tick a day (or a restart in between) is a gap, not time spent.
    for day in range(10):
        now = datetime(2026, 1, 1, 12, tzinfo=UTC) + timedelta(days=day)
        growth.observe(member, "music", now.date(), now.timestamp(), True, 1.0)
    assert member.growth["music"]["seen"] == 0
    # Less than half an hour of opportunity in a day teaches nothing.
    for day in range(10, 15):
        _day_of(member, day, 0, music=1.0)
        member.growth["music"].update(day=member.growth["music"]["day"])
    _day_of(member, 20, 8, music=None)  # no opportunity at all (not counted)
    assert member.preferences == start
    assert member.growth["music"]["last_date"] == ""
    # An opportunity that is not taken at this tick adds no time.
    now = datetime(2026, 2, 1, 9, tzinfo=UTC).timestamp()
    growth.observe(
        member, "light", datetime.fromtimestamp(now, UTC).date(), now, False, 1
    )
    growth.observe(
        member,
        "light",
        datetime.fromtimestamp(now + 600, UTC).date(),
        now + 600,
        False,
        1,
    )
    assert member.growth["light"]["seen"] == 0


def test_huge_integers_in_a_saved_growth_state_fall_back():
    member = _member()
    saved = Apartment.starter().dump()
    saved["residents"] = [asdict(member)]
    saved["residents"][0]["growth"] = {
        "anchor": 10**400,
        "used": 10**400,
        "humidity": {"anchor": 10**400, "seen": 10**400, "day": "2026-01-01"},
    }
    old = Apartment.restore(saved).residents["a"]
    assert old.growth["anchor"] == old.preferences["temperature"]["ideal"]
    assert old.growth["humidity"]["anchor"] == old.preferences["humidity"]["ideal"]
    assert not growth.learn_humidity(
        old, Reading(10**400, "real", 0, True), date(2026, 1, 1)
    )


def test_days_missed_while_offline_are_not_settled():
    """After a long absence only the last day seen is settled, once, on its own date."""
    member = _member()
    start = member.preferences["music"]
    _day_of(member, 29, 8, music=1.0)  # 2026-01-30, in January
    assert member.growth["music"]["last_date"] == ""
    # Back after a week: one tick on 2026-02-06 settles January 30 and nothing more.
    now = datetime(2026, 2, 6, 9, tzinfo=UTC).timestamp()
    assert growth.observe(member, "music", date(2026, 2, 6), now, True, 1.0)
    state = member.growth["music"]
    assert state["last_date"] == "2026-01-30" and state["month"] == "2026-01"
    gained = member.preferences["music"] - start
    assert 0 < gained <= growth.UNIT_MONTHLY_LIMIT + 1e-9
    assert state["used"] == pytest.approx(gained, abs=1e-6)
    # The new day starts fresh; the days in between were never replayed.
    assert state["day"] == "2026-02-06" and state["seen"] == 0
    after = member.preferences["music"]
    growth.observe(member, "music", date(2026, 2, 6), now + 900, True, 1.0)
    assert member.preferences["music"] == after


def test_p10_era_saves_load_with_every_new_axis_at_the_current_preference():
    member = _member()
    member.preferences["light"] = 0.7
    member.preferences["humidity"]["ideal"] = 44.0
    saved = Apartment.starter().dump()
    saved["residents"] = [asdict(member)]
    # A P10 save knows only the temperature fields.
    saved["residents"][0]["growth"] = {
        "anchor": 21.0,
        "month": "2026-01",
        "used": 0.3,
        "last_date": "2026-01-09",
    }
    old = Apartment.restore(saved).residents["a"]
    assert old.growth["anchor"] == 21.0 and old.growth["used"] == 0.3
    assert old.growth["humidity"]["anchor"] == 44.0
    for axis in growth.EXPOSURE_AXES:
        assert old.growth[axis]["anchor"] == old.preferences[axis]
        assert old.growth[axis]["last_date"] == "" and old.growth[axis]["seen"] == 0
    # Garbage in the new fields falls back to the same defaults and stays bounded.
    saved["residents"][0]["growth"].update(
        light={
            "anchor": 0.0,
            "used": 5,
            "day": "x",
            "seen": "no",
            "total": float("nan"),
        },
        music="junk",
        humidity={"anchor": 90.0, "month": "2026-01", "used": -3},
    )
    broken = Apartment.restore(saved).residents["a"]
    assert broken.growth["light"]["anchor"] == broken.preferences["light"]
    assert broken.growth["light"]["used"] == 0 and broken.growth["light"]["day"] == ""
    assert broken.growth["music"]["anchor"] == broken.preferences["music"]
    assert broken.growth["humidity"]["anchor"] == 44.0
    # Round trip keeps everything, including the day in progress.
    _day_of(old, 0, 3, light=1.0)
    again = Apartment.restore({**saved, "residents": [asdict(old)]}).residents["a"]
    assert again.growth == old.growth and again.preferences == old.preferences


def test_preferences_set_from_outside_become_the_new_anchor():
    member = _member()
    member.preferences["humidity"]["ideal"] = 20.0  # far from the anchor it started at
    # Saved and read back: the load-time cleanup adopts it as the new starting point.
    saved = Apartment.starter().dump()
    saved["residents"] = [asdict(member)]
    member = Apartment.restore(saved).residents["a"]
    assert member.growth["humidity"]["anchor"] == 20.0
    growth.learn_humidity(member, Reading(60.0, "real", 0, True), date(2026, 1, 1))
    assert member.growth["humidity"]["anchor"] == 20.0
    assert 20.0 < member.preferences["humidity"]["ideal"] <= 20.0 + 1.5


def test_homes_with_different_light_music_and_sun_make_different_residents(
    hass, monkeypatch
):
    """Two real homes, 75 days: same resident, measurably different tastes, within the caps."""
    from custom_components.homelife.apartment import Furniture

    from .test_humidity_light import _lux

    start = datetime(2026, 1, 1, 8, tzinfo=UTC).timestamp()
    homes = []
    for bright_home in (False, True):
        member = _person("a", HOMEBODY)
        runtime = _runtime(
            hass,
            furniture=[
                Furniture("desk", "home", "desk", 40, 40),
                Furniture("speaker", "home", "plant", 60, 40),
            ],
            residents=[member],
        )
        runtime.apartment.bindings = {"furniture:speaker": "media_player.speaker"}
        _cover(runtime, "curtain", "home", "cover.curtain")
        hass.states.async_set("sun.sun", "above_horizon", {"elevation": 50})
        hass.states.async_set("cover.curtain", "open" if bright_home else "closed")
        hass.states.async_set(
            "media_player.speaker", "playing" if bright_home else "idle"
        )
        _readings(monkeypatch, runtime, {"home": 21.0})  # also: weather is sunny
        _lit(monkeypatch, runtime, {"home"})
        _lux(monkeypatch, runtime, {"home": 400.0 if bright_home else 15.0})
        for day in range(75):
            for tick in range(0, 13 * 4):  # 08:00-21:00 in routine steps
                now = start + day * 86400 + tick * 900
                runtime._plan_residents(now)
            if day == 30:
                saved = runtime.apartment.dump()
                runtime.apartment = type(runtime.apartment).restore(saved)
                member = runtime.apartment.residents["a"]
        homes.append(member)
    dull, vivid = homes
    for axis in growth.EXPOSURE_AXES:
        start_value = dull.growth[axis]["anchor"]
        assert vivid.growth[axis]["anchor"] == start_value
        assert vivid.preferences[axis] - dull.preferences[axis] > 0.05, axis
        for member in homes:
            assert (
                abs(member.preferences[axis] - start_value)
                <= growth.UNIT_ANCHOR_LIMIT + 1e-6
            ), axis
            assert member.growth[axis]["used"] <= growth.UNIT_MONTHLY_LIMIT + 1e-6
    # A real sample of the day: neither home has a humidity sensor, so none moved.
    assert dull.preferences["humidity"] == vivid.preferences["humidity"]


def _cover(runtime, name, room, entity_id):
    """A window in a room with a curtain linked to ``entity_id``."""
    from custom_components.homelife.apartment import Opening

    runtime.apartment.openings[name] = Opening(name, room, "north", 1, "window")
    runtime.apartment.shades[name] = "curtain"
    runtime.apartment.bindings[f"shade:{name}:curtain"] = entity_id


def _home_run(hass, monkeypatch, lux, covers, days=60, *, in_study=False):
    """One resident's 60 days in a home with the given brightness and covers."""
    from custom_components.homelife.apartment import Furniture

    from .test_humidity_light import _lux

    member = _person("a", HOMEBODY)
    furniture = [Furniture("desk", "home", "desk", 40, 40)]
    runtime = _runtime(hass, furniture=furniture, residents=[member])
    runtime.apartment.bindings = {}
    for name, room in covers:
        _cover(runtime, name, room, f"cover.{name}")
        hass.states.async_set(f"cover.{name}", "closed")
    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 50})
    _readings(monkeypatch, runtime, {"home": 21.0})
    _lit(monkeypatch, runtime, {"home"})
    _lux(monkeypatch, runtime, {"home": lux})
    start = datetime(2026, 1, 1, 8, tzinfo=UTC).timestamp()
    for day in range(days):
        for tick in range(13 * 4):
            runtime._plan_residents(start + day * 86400 + tick * 900)
    return member


def test_sunlight_only_counts_in_rooms_whose_cover_can_say(hass, monkeypatch):
    """A blind in another room must not teach a resident in a cover-less room."""
    member = _home_run(hass, monkeypatch, 150.0, [("blind", "elsewhere")])
    assert member.growth["sunlight"]["seen"] == 0
    assert member.growth["sunlight"]["last_date"] == ""
    assert member.preferences["sunlight"] == member.growth["sunlight"]["anchor"]


def test_light_growth_tells_a_normal_room_from_a_bright_one(hass, monkeypatch):
    dim = _home_run(hass, monkeypatch, 150.0, [])
    bright = _home_run(hass, monkeypatch, 600.0, [])
    start = dim.growth["light"]["anchor"]
    assert bright.growth["light"]["anchor"] == start
    # 150 lx is plenty to see by (discomfort) but not a bright diet: it pulls down.
    assert dim.preferences["light"] < start
    assert bright.preferences["light"] > start or start >= 1.0 - 1e-9


def test_nothing_is_learned_from_estimates_or_a_home_that_cannot_say(hass, monkeypatch):
    from custom_components.homelife.apartment import Furniture

    from .test_humidity_light import _lux

    member = _person("a", HOMEBODY)
    runtime = _runtime(
        hass, furniture=[Furniture("desk", "home", "desk", 40, 40)], residents=[member]
    )
    _readings(monkeypatch, runtime, {"home": 21.0})
    _lit(monkeypatch, runtime, {"home"})
    hass.states.async_set("sun.sun", "above_horizon", {"elevation": 50})
    for source in ("estimated", "virtual"):
        monkeypatch.setattr(
            runtime,
            "_room_illuminance_readings",
            lambda now, source=source: {"home": Reading(300.0, source, 0.0, True)},
        )
        for tick in range(12):
            runtime._plan_residents(
                datetime(2026, 1, 1, 9, tzinfo=UTC).timestamp() + tick * 900
            )
        assert member.growth["light"]["seen"] == 0
    # A stale real reading is no experience either.
    _lux(monkeypatch, runtime, {"home": 300.0}, age=30000.0)
    for tick in range(12):
        runtime._plan_residents(
            datetime(2026, 1, 1, 12, tzinfo=UTC).timestamp() + tick * 900
        )
    assert member.growth["light"]["seen"] == 0
    # No curtain and no player in the home: a sunny, quiet day is not an experience.
    assert (
        member.growth["sunlight"]["seen"] == 0 and member.growth["music"]["seen"] == 0
    )
    # With a real lux sensor the same ticks do count.
    _lux(monkeypatch, runtime, {"home": 300.0})
    for tick in range(12):
        runtime._plan_residents(
            datetime(2026, 1, 1, 15, tzinfo=UTC).timestamp() + tick * 900
        )
    assert member.growth["light"]["seen"] > 0
    # Pinned onboarding residents learn nothing at all.
    other = _person("mori", HOMEBODY)
    pinned = _runtime(hass, residents=[other])
    pinned.onboarding.state = OnboardingStep.GAME_ON
    _lux(monkeypatch, pinned, {"home": 300.0})
    _readings(monkeypatch, pinned, {"home": 21.0})
    for tick in range(12):
        pinned._plan_residents(
            datetime(2026, 1, 1, 9, tzinfo=UTC).timestamp() + tick * 900
        )
    assert other.growth["light"]["seen"] == 0
