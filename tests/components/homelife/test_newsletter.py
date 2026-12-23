"""The monthly household newsletter: what is collected, and how much is claimed."""

from datetime import datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife.newsletter import (
    MAX_ISSUES,
    PER_SECTION,
    Newsletters,
)
from custom_components.homelife.room import RoomRuntime


@pytest.fixture(autouse=True)
async def seoul(hass):
    """A zone ahead of UTC, so a UTC month would differ from the local one."""
    zone = await dt_util.async_get_time_zone("Asia/Seoul")
    previous = dt_util.DEFAULT_TIME_ZONE
    dt_util.set_default_time_zone(zone)
    yield
    dt_util.set_default_time_zone(previous)


def at(month, day, hour=12, minute=0, *, year=2026):
    return datetime(
        year, month, day, hour, minute, tzinfo=dt_util.DEFAULT_TIME_ZONE
    ).timestamp()


def record(event, when, resident="mori", **extra):
    return {
        "at": when,
        "event": event,
        "resident_id": resident,
        "resident_name": resident.title(),
        "room_id": "home",
        **extra,
    }


def events(issue, section):
    return [row["event"] for row in issue[section]]


def log(runtime, when, event, **extra):
    extra.setdefault("resident_id", "mori")
    extra.setdefault("resident_name", "Mori")
    runtime._log_journal(when, room_id="home", event=event, **extra)


def test_month_follows_local_time_and_comes_out_on_its_last_day():
    news = Newsletters()
    news.observe(at(11, 1, 0))
    # 23:59 local on November 30 is still November; a minute later is December,
    # although both are November in UTC.
    news.add(record("friend_memory", at(11, 30, 23, 59), peer_id="luna"))
    news.add(record("resident_gift", at(12, 1, 0), peer_id="luna"))
    assert events(news.issues["2026-11"], "together") == ["friend_memory"]
    assert events(news.issues["2026-12"], "together") == ["resident_gift"]

    assert news.view(at(11, 29, 23, 59)) == []
    [november] = news.view(at(11, 30, 0))
    assert november["month"] == "2026-11"
    assert not november["final"] and not november["partial"]
    [november] = news.view(at(12, 15))
    assert november["final"]
    assert [row["month"] for row in news.view(at(12, 31))] == ["2026-12", "2026-11"]


def test_partial_months_say_so():
    news = Newsletters()
    news.observe(at(11, 10))
    news.observe(at(11, 30))
    [issue] = news.view(at(12, 1))
    assert issue["partial"] and issue["from"] == at(11, 10)
    # Stopped before the month ended: the rest of it was never collected.
    stopped = Newsletters()
    stopped.observe(at(11, 1, 0))
    stopped.observe(at(11, 20))
    [issue] = stopped.view(at(12, 5))
    assert issue["partial"] and issue["until"] == at(11, 20)


def test_picks_are_bounded_and_repeating_a_record_changes_nothing():
    news = Newsletters()
    for day in range(1, 8):
        news.add(
            record(
                "resident_work_finished",
                at(11, day),
                work_id=f"mori:{day}",
                detail="novel",
            )
        )
    news.add(
        record("resident_work_finished", at(11, 1, 8), work_id="mori:0"),
        first_work=True,
    )
    picks = [row["work_id"] for row in news.issues["2026-11"]["works"]]
    assert picks == ["mori:0", "mori:7", "mori:6"]
    assert len(picks) == PER_SECTION

    # The same season experience by two residents is one line, and so is a pair's.
    for resident in ("mori", "luna"):
        news.add(record("memory_first_snow", at(11, 9), resident))
    news.add(record("resident_yutnori", at(11, 9), peer_id="luna"))
    news.add(record("resident_yutnori", at(11, 10), "luna", peer_id="mori"))
    issue = news.issues["2026-11"]
    assert len(issue["season"]) == len(issue["together"]) == 1
    before = news.dump()
    news.add(record("memory_first_snow", at(11, 9)))
    news.add(record("resident_yutnori", at(11, 10), "luna", peer_id="mori"))
    assert news.dump() == before
    assert list(news.issues) == ["2026-11"]


def test_only_listed_events_and_fields_reach_an_issue():
    news = Newsletters()
    news.observe(at(11, 2))
    news.add(record("lights_scene", at(11, 2), detail="scene.private"))
    news.add(
        record(
            "resident_gift",
            at(11, 2),
            peer_id="luna",
            entity_id="light.bedroom",
        )
    )
    issue = news.issues["2026-11"]
    assert issue["works"] == issue["season"] == []
    assert set(issue["together"][0]) == {
        "event",
        "at",
        "resident_id",
        "resident_name",
        "peer_id",
        "rank",
        "key",
    }
    assert "light.bedroom" not in str(news.dump())


def test_only_the_latest_year_is_kept():
    news = Newsletters()
    for month in range(1, 13):
        news.observe(at(month, 1))
    news.observe(at(1, 1, year=2027))
    assert len(news.issues) == MAX_ISSUES
    assert min(news.issues) == "2026-02"
    news.add(record("friend_memory", at(1, 1), peer_id="luna"))
    assert "2026-01" not in news.issues


def test_damaged_saved_issues_are_dropped_line_by_line():
    good = record("friend_memory", at(11, 3), peer_id="luna")
    news = Newsletters.restore(
        {
            "2026-11": {
                "from": at(11, 1),
                "until": at(11, 4),
                "together": [
                    good,
                    good,
                    "text",
                    {**good, "at": "yesterday"},
                    {**good, "at": float("nan")},
                    {**good, "event": ["friend_memory"]},
                    {**good, "event": "resident_tent"},
                ],
                "works": "none",
            },
            "2026-13": {"from": 1, "until": 2},
            "20261": {"from": 1, "until": 2},
            "2026-10": {"from": "x", "until": 2},
            "2026-09": {"from": 5, "until": 2},
            "2026-08": [],
        }
    )
    assert list(news.issues) == ["2026-11"]
    assert len(news.issues["2026-11"]["together"]) == 1
    assert news.issues["2026-11"]["works"] == []
    assert news.issues["2026-11"]["season"] == []


def test_a_saved_range_of_another_month_is_not_restored():
    news = Newsletters.restore({"2020-01": {"from": 1.79e9, "until": 1.791e9}})
    assert news.issues == {}
    # Impossible future months must not crowd out the month being lived.
    future = {
        f"99{year:02d}-01": {"from": at(11, 1), "until": at(11, 2)}
        for year in range(MAX_ISSUES)
    }
    news = Newsletters.restore(future)
    assert news.observe(at(11, 3))
    assert list(news.issues) == ["2026-11"]


def test_unrepresentable_years_do_not_stop_the_restore():
    good = {"from": at(11, 1), "until": at(11, 2)}
    news = Newsletters.restore(
        {"0001-01": good, "9999-12": good, "0000-01": good, "2026-11": good}
    )
    assert list(news.issues) == ["2026-11"]


async def test_a_new_time_zone_cuts_the_range_and_keeps_the_picks(hass):
    news = Newsletters()
    news.observe(at(11, 1, 0))
    news.add(record("friend_memory", at(11, 30, 23), peer_id="luna"))
    # A month seen only in its first hours is wholly the month before in New York.
    news.observe(at(12, 1, 1))
    saved = news.dump()

    zone = await dt_util.async_get_time_zone("America/New_York")
    dt_util.set_default_time_zone(zone)
    restored = Newsletters.restore(saved)

    november = restored.issues["2026-11"]
    assert november["from"] == at(11, 1, 0)
    assert november["until"] == saved["2026-11"]["until"]
    assert saved["2026-11"]["from"] < november["from"]
    assert events(november, "together") == ["friend_memory"]
    assert restored.issues["2026-12"] == {
        "from": at(12, 1, 0),
        "until": at(12, 1, 0),
        "works": [],
        "together": [],
        "season": [],
    }


def test_the_journal_limit_and_a_restart_lose_no_pick(hass):
    runtime = RoomRuntime(hass)
    runtime.journal = []
    runtime.newsletters = Newsletters()
    log(runtime, at(11, 1, 9), "friend_memory", peer_id="luna", peer_name="Luna")
    for minute in range(150):
        log(runtime, at(11, 2, 0) + minute * 60, "interaction")
    assert all(row["event"] == "interaction" for row in runtime.journal)

    saved = runtime._storage_data()
    restored = RoomRuntime(hass)
    restored._restore_world(saved, at(11, 20))
    again = restored._storage_data()
    assert again["newsletters"] == saved["newsletters"]
    assert events(again["newsletters"]["2026-11"], "together") == ["friend_memory"]
    log(restored, at(11, 1, 9), "friend_memory", peer_id="luna", peer_name="Luna")
    assert len(restored.newsletters.issues["2026-11"]["together"]) == 1


def test_an_older_save_claims_no_more_than_its_journal_holds(hass):
    runtime = RoomRuntime(hass)
    saved = runtime._storage_data()
    del saved["newsletters"]
    saved["saved_at"] = at(11, 30, 23, 50)
    saved["journal"] = [
        record("interaction", at(10, 20)),
        record("friend_memory", at(11, 5), peer_id="luna", peer_name="Luna"),
        record("resident_saw_rainbow", "broken"),
    ]
    saved["memories"] = [
        # Older than the journal reaches: that stretch is not claimed.
        {**record("memory_first_snow", at(10, 2)), "kind": "first_snow"},
        {**record("memory_rain_window", at(11, 6)), "kind": "rain_window"},
    ]
    restored = RoomRuntime(hass)
    restored._restore_world(saved, at(12, 3))
    issues = {row["month"]: row for row in restored.newsletters.view(at(12, 3))}
    assert issues["2026-10"]["from"] == at(10, 20)
    assert issues["2026-10"]["partial"]
    assert issues["2026-10"]["season"] == []
    assert not issues["2026-11"]["partial"]
    assert events(issues["2026-11"], "together") == ["friend_memory"]
    assert events(issues["2026-11"], "season") == ["memory_rain_window"]
    # Restoring the upgraded save again does not rebuild or double anything.
    once = restored.newsletters.dump()
    twice = RoomRuntime(hass)
    twice._restore_world(restored._storage_data(), at(12, 3))
    assert twice.newsletters.dump() == once


def test_an_older_save_without_a_journal_starts_empty(hass):
    saved = RoomRuntime(hass)._storage_data()
    del saved["newsletters"]
    saved["journal"] = "broken"
    restored = RoomRuntime(hass)
    restored._restore_world(saved, at(11, 3))
    assert restored.newsletters.issues == {}


def test_a_repeated_first_memory_is_not_news_again(hass):
    runtime = RoomRuntime(hass)
    member = runtime.apartment.residents["mori"]
    runtime.newsletters = Newsletters()
    runtime._remember(member, "first_music", at(11, 3), "home")
    runtime._remember(member, "first_music", at(12, 3), "home")
    runtime._remember(member, "rain_window", at(11, 4), "home")
    runtime._remember(member, "rain_window", at(11, 5), "home")
    assert sorted(runtime.newsletters.issues) == ["2026-11"]
    issue = runtime.newsletters.issues["2026-11"]
    assert events(issue, "together") == ["memory_first_music"]
    assert events(issue, "season") == ["memory_rain_window"]


def test_advancing_the_world_opens_the_month(hass):
    runtime = RoomRuntime(hass)
    runtime.newsletters = Newsletters()
    runtime._advance_world(at(11, 1, 0, 0), schedule_save=False)
    runtime._advance_world(at(11, 30, 23, 0), schedule_save=False)
    [issue] = runtime.newsletters.view(at(12, 1))
    assert not issue["partial"]
