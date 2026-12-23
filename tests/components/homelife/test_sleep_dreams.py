"""The dream of a sleeper (LIFE-09): one of today's experiences, shown once."""

from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import room
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import Onboarding, OnboardingStep
from custom_components.homelife.sleep_dreams import (
    DREAM_SECONDS,
    MAX_GAP,
    MAX_RECALL_AGE,
    ONSET_SECONDS,
    RECALL_SECONDS,
    SleepDreamMixin,
    advance,
    choose,
    clean,
    dream_day,
    view,
)


@pytest.fixture(autouse=True)
async def seoul(hass):
    """A zone ahead of UTC, so a UTC day would differ from the local one."""
    zone = await dt_util.async_get_time_zone("Asia/Seoul")
    previous = dt_util.DEFAULT_TIME_ZONE
    dt_util.set_default_time_zone(zone)
    yield
    dt_util.set_default_time_zone(previous)


def at(day, hour=12, minute=0):
    return datetime(
        2026, 11, day, hour, minute, tzinfo=dt_util.DEFAULT_TIME_ZONE
    ).timestamp()


def memory(kind, when, resident="mori", **extra):
    return {
        "id": f"{kind}-{resident}",
        "kind": kind,
        "at": when,
        "resident_id": resident,
        "resident_ids": [resident],
        **extra,
    }


def line(event, when, resident="mori", **extra):
    return {"at": when, "event": event, "resident_id": resident, **extra}


def sleep(record, when, memories=(), journal=()):
    return advance(record, True, when, memories, journal, "mori")[0]


def wake(record, when, memories=(), journal=()):
    return advance(record, False, when, memories, journal, "mori")[0]


def test_a_night_across_midnight_belongs_to_the_day_before():
    assert dream_day(at(2, 23, 50)) == dream_day(at(3, 1)) == dream_day(at(3, 5, 59))
    assert dream_day(at(3, 6)) == "2026-11-03"
    news = [memory("first_snow", at(2, 15))]
    assert choose(news, [], "mori", at(3, 2)) == ("m:first_snow-mori", "snow")
    assert choose(news, [], "mori", at(3, 23)) is None
    # Before 06:00 is still the night before, not a new day's experience.
    early = [memory("first_music", at(3, 1))]
    assert choose(early, [], "mori", at(3, 2)) == ("m:first_music-mori", "music")
    assert choose(early, [], "mori", at(3, 14)) is None


def test_only_the_residents_own_experience_of_the_day_is_chosen():
    memories = [
        memory("first_music", at(3, 10), resident="luna"),
        memory("rain_window", at(2, 10)),
        memory("tropical_night", at(3, 9), activity="sleep"),
        memory("request_unknown", at(3, 9)),
    ]
    journal = [
        line("resident_saw_rainbow", at(3, 11), resident="luna"),
        line("resident_joined", at(3, 11)),
        line("habit_memory", at(3, 11)),
        line("resident_lesson", "broken"),
    ]
    assert choose(memories, journal, "mori", at(3, 23)) is None
    # Being the other half of a lesson or a present counts.
    journal.append(line("resident_lesson", at(3, 8), resident="luna", peer_id="mori"))
    assert choose(memories, journal, "mori", at(3, 23))[1] == "book"
    memories.append(memory("gift", at(3, 7), resident="luna"))
    memories[-1]["resident_ids"] = ["luna", "mori"]
    assert choose(memories, journal, "mori", at(3, 23))[1] == "gift"
    # A later repeat of an old memory counts by its latest time.
    memories.append(memory("ball_help", at(1, 9), last_at=at(3, 12)))
    assert choose(memories, journal, "mori", at(3, 23))[1] == "gift"


def test_dream_then_one_recall_and_no_second_dream_that_day():
    memories = [memory("first_snow", at(3, 9))]
    nap = sleep({}, at(3, 14), memories)
    begins = at(3, 14) + ONSET_SECONDS
    assert view(nap, begins - 1, memories, [], "mori") is None
    shown = view(nap, begins, memories, [], "mori")
    assert shown == {
        "symbol": "snow",
        "phase": "dream",
        "from": begins,
        "until": begins + DREAM_SECONDS,
    }
    assert view(nap, begins + DREAM_SECONDS, memories, [], "mori") is None
    # Further ticks asleep neither restart the dream nor ask to save.
    again, changed = advance(nap, True, at(3, 14, 2), memories, [], "mori")
    assert not changed and again["from"] == begins

    up = wake(again, at(3, 14, 20), memories)
    recall = view(up, at(3, 14, 21), memories, [], "mori")
    assert recall["phase"] == "recall" and recall["symbol"] == "snow"
    assert view(up, at(3, 14, 20) + RECALL_SECONDS, memories, [], "mori") is None

    night = sleep(up, at(3, 22), memories)
    assert view(night, at(3, 22, 1), memories, [], "mori") is None
    morning = wake(night, at(4, 7), memories)
    assert view(morning, at(4, 7), memories, [], "mori") is None

    tomorrow = [memory("first_music", at(4, 9))]
    later = sleep(morning, at(4, 13), tomorrow)
    assert view(later, at(4, 13, 1), tomorrow, [], "mori")["symbol"] == "music"


def test_waking_in_the_middle_of_a_dream_and_right_away():
    memories = [memory("first_snow", at(3, 9))]
    dozing = sleep({}, at(3, 14), memories)
    # Up again before it began: nothing was shown, and a later sleep may dream.
    up = wake(dozing, at(3, 14) + 30, memories)
    assert view(up, at(3, 14) + 31, memories, [], "mori") is None
    night = sleep(up, at(3, 22), memories)
    assert view(night, at(3, 22, 1), memories, [], "mori")["phase"] == "dream"
    woken = wake(night, at(3, 22, 2), memories)
    assert view(woken, at(3, 22, 2), memories, [], "mori")["phase"] == "recall"
    # Asleep again at once: the recall is not shown, nor repeated later.
    back = sleep(woken, at(3, 22, 3), memories)
    assert view(back, at(3, 22, 3), memories, [], "mori") is None
    assert wake(back, at(4, 7), memories)["woke"] == woken["woke"]


def test_no_experience_no_dream_and_a_forgotten_one_takes_it_along():
    assert "from" not in sleep({}, at(3, 22))
    memories = [memory("first_snow", at(3, 9))]
    night = sleep({}, at(3, 22), memories)
    assert view(night, at(3, 22, 1), [], [], "mori") is None
    up = wake(night, at(3, 23))
    assert view(up, at(3, 23), [], [], "mori") is None
    journal = [line("resident_picked_paper", at(3, 9))]
    night = sleep({}, at(3, 22), [], journal)
    assert view(night, at(3, 22, 1), [], journal, "mori")["symbol"] == "feather"
    assert view(night, at(3, 22, 1), [], journal[1:], "mori") is None


def test_a_gap_in_time_does_not_bring_back_an_old_dream():
    memories = [memory("first_snow", at(3, 9))]
    night = sleep({}, at(3, 22), memories)
    # Stopped for days and found asleep again: that is another sleep.
    later = sleep(night, at(6, 23), memories)
    assert "from" not in later
    old = night["from"] + MAX_RECALL_AGE + 1
    assert view(wake(night, old, memories), old, memories, [], "mori") is None
    # A short restart in the night continues the same dream.
    assert (
        sleep(night, at(3, 22) + MAX_GAP - 1, memories)["from"]
        == at(3, 22) + ONSET_SECONDS
    )


@pytest.mark.parametrize(
    "value",
    [
        None,
        "dream",
        [],
        {"day": "2026-11-03", "symbol": [], "ref": "x", "from": 1},
        {"day": "2026-11-03", "symbol": "nightmare", "ref": "x", "from": 1},
        {"day": "2026-11-03", "symbol": "snow", "ref": "x" * 500, "from": 1},
        {"day": "2026-11-03", "symbol": "snow", "ref": "x", "from": "soon"},
        {"asleep": "yes", "seen": float("nan"), "woke": 1},
    ],
)
def test_damaged_records_are_no_dream(value):
    assert clean(value) == {}


def test_an_older_save_and_a_restart(hass):
    runtime = RoomRuntime(hass)
    saved = runtime._storage_data()
    del saved["apartment"]["residents"][0]["sleep_dream"]
    restored = RoomRuntime(hass)
    restored._restore_world(saved, at(3, 9))
    assert restored.apartment.residents["mori"].sleep_dream == {}

    member = runtime.apartment.residents["mori"]
    runtime.memories = [memory("first_snow", at(3, 9))]
    member.sleep_dream = sleep({}, at(3, 22), runtime.memories)
    again = RoomRuntime(hass)
    again._restore_world(runtime._storage_data(), at(3, 22, 1))
    assert again.apartment.residents["mori"].sleep_dream == member.sleep_dream


def test_snapshot_shows_only_the_public_dream(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    monkeypatch.setattr(
        dt_util, "utcnow", lambda: datetime.fromtimestamp(at(3, 23), UTC)
    )
    member = runtime.apartment.residents["mori"]
    member.energy = 1
    runtime.onboarding = Onboarding(OnboardingStep.DONE, None)
    runtime.memories = [memory("first_snow", at(3, 9))]
    asleep = runtime.snapshot(at(3, 23))["apartment"]["residents"][0]
    assert asleep["activity"] in ("sleep", "nap") and "sleep_dream" not in asleep
    now = at(3, 23) + ONSET_SECONDS
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    first = runtime.snapshot(now)["apartment"]["residents"][0]
    assert set(first["sleep_dream"]) == {"symbol", "phase", "from", "until"}
    # A second screen reads the very same dream.
    second = runtime.snapshot(now + 5)["apartment"]["residents"][0]
    assert second["sleep_dream"] == first["sleep_dream"]


def run_days(hass, monkeypatch, saved, *, dreams):
    """Tick a world through a day, a night and the next morning."""
    now = at(3, 7)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    observe = SleepDreamMixin._observe_sleep_dreams
    if not dreams:
        monkeypatch.setattr(
            SleepDreamMixin, "_observe_sleep_dreams", lambda *args: None
        )
    runtime = RoomRuntime(hass)
    runtime._restore_world(saved, now)
    monkeypatch.setattr(runtime.store, "async_delay_save", lambda *args: None)
    seen = []
    while now < at(4, 11):
        runtime._tick(dt_util.utcnow())
        for plan in runtime._resident_members_snapshot(now, runtime._lit_rooms()):
            if shown := runtime._sleep_dream_view(plan["id"], now):
                key = (plan["id"], shown["phase"], shown["from"])
                if key not in seen:
                    seen.append(key)
        now += 55
    monkeypatch.setattr(SleepDreamMixin, "_observe_sleep_dreams", observe)
    return runtime, seen


def test_dreams_change_nothing_else(hass, monkeypatch):
    start = at(3, 7)
    source = RoomRuntime(hass)
    source.onboarding = Onboarding(OnboardingStep.DONE, None)
    member = source.apartment.residents["mori"]
    member.needs_updated_at = member.social_updated_at = start
    member.energy = 30
    source.memories = [memory("first_snow", start - 60)]
    saved = source._storage_data()

    plain, none = run_days(hass, monkeypatch, saved, dreams=False)
    dreaming, seen = run_days(hass, monkeypatch, saved, dreams=True)

    assert not none
    phases = [phase for _, phase, _ in seen]
    # At most one dream a day (two days here), each recalled no more than once.
    assert 1 <= phases.count("dream") <= 2 and "recall" in phases
    assert phases.count("recall") <= phases.count("dream")

    def state(runtime):
        data = runtime._storage_data()
        residents = data["apartment"]["residents"]
        for row in residents:
            row.pop("sleep_dream")
        return (
            residents,
            data["apartment"]["works"],
            data["memories"],
            data["journal"],
            data["newsletters"],
        )

    assert state(dreaming) == state(plain)
