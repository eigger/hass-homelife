"""Today's story (P10): one thing that happened today, told once."""

from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife import feelings, memory_rules, stories
from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_relationship import (
    clean_relationship,
    local_date,
)

MORNING = "2026-03-04 09:30:00+00:00"


def _setup(runtime, freezer, *others):
    """Mid-hour, with a learned hour, onboarding done, and optional extra residents."""
    freezer.move_to(MORNING)
    now = datetime.now(UTC).timestamp()
    local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
    runtime.onboarding.state = OnboardingStep.DONE
    runtime.user_rhythm = [20000.0] * 24  # every hour is a learned one
    runtime._observed_at = now
    for name in others:
        runtime.apartment.residents[name] = ResidentMember(
            name, name, "cat", "study", personality="calm"
        )
    return now, local.date().isoformat()


def _memory(runtime, kind, member, now, date, **extra):
    episode = memory_rules.candidate(
        kind, member.id, now, "study", season="spring", date=date, mood=0.5
    )
    episode.update(extra)
    runtime.memories.append(episode)
    return episode


def _request(
    runtime, member, now, kind="heat", state="resolved", resolution="verified"
):
    runtime.requests.append(
        {
            "id": f"rq_{kind}_{state}",
            "resident_id": member.id,
            "kind": kind,
            "state": state,
            "resolution": resolution,
            "updated_at": now - 600,
        }
    )


async def test_no_story_falls_back_to_the_plain_greeting(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, _date = _setup(runtime, freezer)
    assert runtime._relationship_talk(mori, now) == "new"
    assert runtime._daily_story(mori, now) is None
    assert mori.relationship["story"] is None
    assert "told" not in mori.relationship


async def test_a_memory_made_today_is_told_with_kind_key_and_params_only(
    hass, entry, freezer
):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    _memory(runtime, "first_snow", mori, now - 3600, date)
    assert runtime._relationship_talk(mori, now) == "new"  # the greeting is unchanged
    assert runtime._daily_story(mori, now) == {
        "kind": "memory",
        "key": "memory_first_snow",
        "params": {},
    }
    # The frontend gets it in the resident snapshot, only inside the talk window.
    [snap] = [
        s
        for s in runtime._resident_members_snapshot(now + 10, set())
        if s["id"] == "mori"
    ]
    assert snap["daily_story"]["key"] == "memory_first_snow"
    assert runtime._daily_story(mori, now + 120) is None


async def test_old_memories_are_not_news(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    _memory(runtime, "first_music", mori, now - 3 * 86400, "2026-03-01")
    _memory(runtime, "rain_window", mori, now - 3 * 86400, "2026-03-01")
    runtime._relationship_talk(mori, now)
    assert runtime._daily_story(mori, now) is None
    # The same kind of event counted again today is news again.
    runtime.memories[-1]["last_date"] = date
    mori.relationship.update(talk_date="")
    runtime._relationship_talk(mori, now)
    assert runtime._daily_story(mori, now)["key"] == "memory_rain_window"


async def test_the_most_salient_episode_wins_and_ties_break_by_hash(
    hass, entry, freezer
):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    _memory(runtime, "rain_window", mori, now, date)  # salience 2.5
    _memory(runtime, "first_music", mori, now, date)  # salience 3.5
    _request(runtime, mori, now)  # verified: 2.6
    runtime._relationship_talk(mori, now)
    assert runtime._daily_story(mori, now)["key"] == "memory_first_music"

    # Equal salience: the same (date, resident, episode) always gives the same pick.
    found = stories.candidates(
        "mori",
        date,
        local_date,
        memories=[],
        requests=[],
        events=[
            {"key": "coped_cold", "at": now, "salience": 1.4, "params": {}},
            {"key": "coped_hot", "at": now + 1, "salience": 1.4, "params": {}},
        ],
    )
    first = stories.best(found, f"{date}:mori")
    assert first == stories.best(list(reversed(found)), f"{date}:mori")
    assert stories.best([], "x") is None


async def test_request_outcomes_today(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, _date = _setup(runtime, freezer)
    _request(runtime, mori, now, "cool", "resolved", "naturally")
    runtime._relationship_talk(mori, now)
    assert runtime._daily_story(mori, now) == {
        "kind": "request",
        "key": "request_naturally",
        "params": {"request_kind": "cool"},
    }
    # Declined (then coped), expired and old requests: only the first is a story.
    stale = {**runtime.requests[0], "id": "old", "updated_at": now - 4 * 86400}
    expired = {
        **runtime.requests[0],
        "id": "x",
        "state": "expired",
        "resolution": "timeout",
    }
    declined = {
        **runtime.requests[0],
        "id": "d",
        "state": "declined",
        "resolution": None,
    }

    def told(events):
        return [
            c["key"]
            for c in stories.candidates(
                "mori",
                _date,
                local_date,
                memories=[],
                requests=[stale, expired, declined],
                events=events,
            )
            if c["kind"] == "request"
        ]

    def coped(key, at):
        return {"key": key, "at": at, "salience": 1.4, "params": {}}

    # A no leaves the resident possibly still cold: no story until they got through it
    # (a matching coped_/moved_ event for the request's axis after the decline).
    assert told([]) == []
    assert told([coped("coped_cold", now)]) == []  # another axis
    assert told([coped("coped_hot", now - 3600)]) == []  # before the decline
    assert told([coped("coped_hot", now)]) == ["request_declined"]
    assert told([coped("moved_hot", now)]) == ["request_declined"]


def test_unusable_saved_times_skip_the_candidate_instead_of_crashing():
    for bad in (5e11, 1e300, -1e300, float("nan"), "x", True):
        found = stories.candidates(
            "mori",
            "2026-03-04",
            local_date,
            memories=[
                {"resident_id": "mori", "kind": "first_snow", "id": "m", "at": bad}
            ],
            requests=[
                {
                    "resident_id": "mori",
                    "id": "r",
                    "kind": "heat",
                    "state": "resolved",
                    "resolution": "verified",
                    "updated_at": bad,
                }
            ],
            events=[{"key": "coped_cold", "at": bad, "salience": 1.4, "params": {}}],
        )
        assert found == [], bad
    # Saved events are capped well inside what a date can be.
    cleaned = clean_relationship({"events": [{"key": "k", "at": 5e11}]})["events"]
    assert cleaned[0]["at"] <= 1e11
    local_date(cleaned[0]["at"])


async def test_coping_that_took_a_while_becomes_an_event(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, _date = _setup(runtime, freezer)
    episode = {
        "level": 50.0,
        "since": now - 3000,
        "at": now,
        "active": True,
        "coping": "move_warmer",
        "coping_at": now - 2900,
    }
    feelings.close_episode(mori, episode, now, "cold")
    assert [e["key"] for e in mori.relationship["events"]] == ["moved_cold"]
    # A flap shorter than the minimum, plain putting-up-with-it, and an
    # escalated episode are not stories.
    short = {**episode, "since": now - 60}
    feelings.close_episode(mori, short, now, "cold")
    feelings.close_episode(mori, {**episode, "coping": "cold_rest"}, now, "cold")
    feelings.close_episode(mori, {**episode, "escalated": True}, now, "cold")
    assert len(mori.relationship["events"]) == 1
    runtime._relationship_talk(mori, now)
    story = runtime._daily_story(mori, now)
    assert (story["kind"], story["key"]) == ("coping", "moved_cold")
    assert story["params"] == {"axis": "cold", "coping": "move_warmer"}


async def test_a_story_is_not_retold_and_there_is_one_a_day(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    _memory(runtime, "first_snow", mori, now, date)
    runtime._relationship_talk(mori, now)
    assert runtime._daily_story(mori, now)
    # Later the same day (another hour, a new episode): nothing more is told.
    _request(runtime, mori, now + 7200)
    later = now + 7200
    assert runtime._relationship_talk(mori, later) is None
    assert runtime._daily_story(mori, later) is None
    # Tomorrow a new talk starts and what was told is not told again.
    tomorrow = now + 86400
    _memory(runtime, "first_music", mori, tomorrow, "2026-03-05")
    freezer.move_to(datetime.fromtimestamp(tomorrow, UTC))
    assert runtime._relationship_talk(mori, tomorrow) in ("new", "familiar")
    assert runtime._daily_story(mori, tomorrow)["key"] == "memory_first_music"


async def test_one_storyteller_per_household_per_hour(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer, "tama", "nabi")
    tama, nabi = (
        runtime.apartment.residents["tama"],
        runtime.apartment.residents["nabi"],
    )
    for member in (mori, tama, nabi):
        _memory(runtime, "first_snow", member, now, date)
    _memory(runtime, "first_music", nabi, now, date)  # nabi has the best story
    # Whoever is asked first, the same resident tells and the others only greet.
    for member in (mori, tama, nabi):
        assert runtime._relationship_talk(member, now) in ("new", "familiar")
    told = [m.id for m in (mori, tama, nabi) if runtime._daily_story(m, now)]
    assert told == ["nabi"]
    assert all(m.relationship["story"] is None for m in (mori, tama))
    # The decision does not depend on who asks first.
    for member in (mori, tama, nabi):
        member.relationship.update(talk_date="", story=None)
    for member in (nabi, tama, mori):
        runtime._relationship_talk(member, now)
    assert [m.id for m in (mori, tama, nabi) if runtime._daily_story(m, now)] == [
        "nabi"
    ]


async def test_equal_stories_share_the_days_fairly_and_stably(hass, entry, freezer):
    """Everyone enters the talk window at once, yet each gets their turn that day."""
    runtime = entry.runtime_data
    now, _date = _setup(runtime, freezer, "tama", "nabi")
    residents = list(runtime.apartment.residents.values())
    first_winners = set()
    for day in range(1, 8):
        stamp = now + day * 86400
        local = dt_util.as_local(datetime.fromtimestamp(stamp, UTC))
        date = local.date().isoformat()
        for member in residents:
            _memory(
                runtime,
                "first_snow",
                member,
                stamp,
                date,
                dedupe_key=f"{member.id}{day}",
                id=f"{member.id}{day}",
            )
        told_at: dict[str, list[int]] = {m.id: [] for m in residents}
        for hour in range(9, 15):
            moment = stamp + (hour - local.hour) * 3600 + 60
            freezer.move_to(datetime.fromtimestamp(moment, UTC))
            for member in residents:
                runtime._relationship_talk(member, moment)
            speakers = [m.id for m in residents if runtime._daily_story(m, moment)]
            assert len(speakers) <= 1  # one storyteller per household per hour
            for who in speakers:
                told_at[who].append(hour)
        # Greeting did not use up anyone's story: all three told, once, on their day.
        assert all(len(hours) == 1 for hours in told_at.values()), told_at
        first_winners.add(min(told_at, key=lambda who: told_at[who][0]))
    assert len(first_winners) >= 2  # not always the same resident goes first


async def test_a_resident_who_only_greeted_tells_in_a_later_hour(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer, "tama")
    tama = runtime.apartment.residents["tama"]
    _memory(runtime, "first_snow", mori, now, date)
    _memory(runtime, "first_music", tama, now, date)
    # Both are asked in the same hour: one tells, the other only greets.
    for member in (mori, tama):
        runtime._relationship_talk(member, now)
    speakers = [m for m in (mori, tama) if runtime._daily_story(m, now)]
    assert len(speakers) == 1
    loser = mori if speakers[0] is tama else tama
    assert loser.relationship["talk_date"] == date
    assert loser.relationship["story"] is None
    # The next learned hour the loser still has their chance; the winner does not.
    later = now + 3600
    freezer.move_to(datetime.fromtimestamp(later, UTC))
    for member in (mori, tama):
        runtime._relationship_talk(member, later)
    assert runtime._daily_story(loser, later) is not None
    assert runtime._daily_story(speakers[0], later) is None
    # Nothing more is told that day, in any hour.
    for extra in (7200, 10800):
        moment = now + extra
        freezer.move_to(datetime.fromtimestamp(moment, UTC))
        for member in (mori, tama):
            runtime._relationship_talk(member, moment)
            assert runtime._daily_story(member, moment) is None


async def test_a_competitor_that_already_tried_this_hour_does_not_block_others(
    hass, entry, freezer
):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer, "tama")
    tama = runtime.apartment.residents["tama"]
    hour = dt_util.as_local(datetime.fromtimestamp(now, UTC)).hour
    _memory(runtime, "first_snow", mori, now, date)
    _memory(runtime, "first_music", tama, now, date)  # the better story
    assert runtime._pick_story(mori, date, hour) is None  # tama would win
    runtime._story_tried.add(("tama", f"{date}:{hour}"))
    assert runtime._pick_story(mori, date, hour)["key"] == "memory_first_snow"


async def test_the_story_slot_stays_unspent_without_a_story(hass, entry, freezer):
    """A greeting in an hour with nothing to tell leaves the story open for later."""
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    assert runtime._relationship_talk(mori, now) == "new"
    assert mori.relationship["story"] is None
    _memory(runtime, "first_snow", mori, now + 600, date)
    later = now + 7200
    freezer.move_to(datetime.fromtimestamp(later, UTC))
    assert runtime._relationship_talk(mori, later) in ("new", "familiar")
    assert runtime._daily_story(mori, later)["key"] == "memory_first_snow"


async def test_the_pinned_onboarding_mori_tells_nothing(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    runtime.onboarding.state = OnboardingStep.GAME_ON
    _memory(runtime, "first_snow", mori, now, date)
    assert runtime._relationship_talk(mori, now) == "new"
    assert runtime._daily_story(mori, now) is None


async def test_telling_a_story_does_not_change_familiarity(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    _memory(runtime, "first_snow", mori, now, date)
    before = dict(mori.relationship)
    runtime._relationship_talk(mori, now)
    for key in ("familiarity", "trust", "daily_gain", "daily_date", "interaction_date"):
        assert mori.relationship[key] == before[key]


async def test_story_survives_reload_and_p9_era_saves_load(hass, entry, freezer):
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    _memory(runtime, "first_snow", mori, now, date)
    stories.record_event(mori, "coped_cold", now, 1.4, {"axis": "cold"})
    runtime._relationship_talk(mori, now)
    saved = runtime._storage_data()
    runtime._restore_world(saved, now + 10)
    restored = runtime.apartment.residents["mori"]
    assert runtime._daily_story(restored, now + 10)["key"] == "memory_first_snow"
    assert restored.relationship["events"][0]["key"] == "coped_cold"
    assert runtime._relationship_talk(restored, now + 90) is None
    # A P9-era save has none of the new fields: they default and the world runs.
    for resident in saved["apartment"]["residents"]:
        for field in ("story", "events"):
            resident["relationship"].pop(field, None)
    runtime._restore_world(saved, now + 10)
    old = runtime.apartment.residents["mori"]
    assert old.relationship["story"] is None
    assert old.relationship["events"] == []
    runtime._resident_members_snapshot(now + 20, set())
    assert (
        "story" in runtime._storage_data()["apartment"]["residents"][0]["relationship"]
    )


def test_clean_story_fields_reject_garbage():
    clean = clean_relationship(
        {
            "story": {"id": 3, "kind": "memory"},
            "told": ["a", "b"],  # saved by the first P10 builds, now ignored
            "events": [
                {"key": "coped_cold", "at": float("nan"), "salience": 1},
                {"key": 7, "at": 1.0},
                {
                    "key": "moved_hot",
                    "at": 5.0,
                    "salience": 99,
                    "params": {"a": [1], "b": "ok", "": 1},
                },
                "junk",
            ]
            + [{"key": "k", "at": float(i)} for i in range(30)],
        }
    )
    assert clean["story"] is None
    assert "told" not in clean
    assert len(clean["events"]) == stories.MAX_EVENTS
    assert clean_relationship({"events": "no", "story": []})["events"] == []
    ok = clean_relationship(
        {
            "story": {
                "id": "m:1",
                "kind": "memory",
                "key": "memory_first_snow",
                "date": "2026-03-04",
                "slot": "2026-03-04:9",
                "params": {"request_kind": "heat", "bad": [1], "n": float("inf")},
            },
            "events": [
                {
                    "key": "moved_hot",
                    "at": 5.0,
                    "salience": 99,
                    "params": {"axis": "hot"},
                }
            ],
        }
    )
    assert ok["story"]["params"] == {"request_kind": "heat"}
    assert ok["events"] == [
        {"key": "moved_hot", "at": 5.0, "salience": 10.0, "params": {"axis": "hot"}}
    ]


def test_story_date_and_slot_must_be_well_formed_and_bool_is_not_a_number():
    base = {
        "id": "m:1",
        "kind": "memory",
        "key": "memory_first_snow",
        "date": "2026-03-04",
        "slot": "2026-03-04:9",
    }
    assert stories.clean_story(base)["slot"] == "2026-03-04:9"
    for bad in (
        {"date": "yesterday"},
        {"date": "2026-03-05"},  # the slot is of another day
        {"slot": "2026-03-04:24"},
        {"slot": "2026-03-04:9" + "x" * 500},
        {"slot": "9"},
    ):
        assert stories.clean_story({**base, **bad}) is None, bad
    clean = clean_relationship({"familiarity": True, "trust": 3, "talk_until": True})
    assert clean["familiarity"] == 0.0 and clean["trust"] == 3.0
    assert clean["talk_until"] == 0.0


def test_events_are_capped_and_forgotten():
    member = ResidentMember("a", "a", "cat", "home", personality="calm")
    for index in range(30):
        stories.record_event(member, "coped_cold", 1000.0 + index, 1.4)
    assert len(member.relationship["events"]) == stories.MAX_EVENTS
    stories.record_event(member, "coped_hot", 1000.0 + stories.EVENT_KEEP + 100, 1.4)
    assert [e["key"] for e in member.relationship["events"]] == ["coped_hot"]
    assert pytest.approx(stories.unit("x")) == stories.unit("x")


async def test_milestone_memories_without_last_date_are_stories_of_their_day(
    hass, entry, freezer
):
    """Habit and friend milestones come from the journal: dated by ``at``."""
    runtime = entry.runtime_data
    mori = runtime.apartment.residents["mori"]
    now, date = _setup(runtime, freezer)
    runtime._log_journal(
        now,
        resident_id="mori",
        resident_name="Mori",
        room_id="study",
        event="habit_memory",
        detail="cook",
    )
    runtime._retain_milestone(runtime.journal[-1], "habit:cook", now)
    runtime._log_journal(
        now,
        resident_id="mori",
        resident_name="Mori",
        room_id="study",
        event="friend_memory",
        detail="Tama",
        peer_id="tama",
        peer_name="Tama",
    )
    runtime._retain_milestone(runtime.journal[-1], "friend:tama", now)
    assert all("last_date" not in m for m in runtime.memories)
    found = {c["key"]: c for c in runtime._story_candidates(mori, date)}
    assert found["milestone_habit"]["params"] == {"activity": "cook"}
    assert found["milestone_friend"]["params"] == {"peer": "Tama"}
    assert all(c["kind"] == "memory" for c in found.values())
    # Yesterday's milestone is not today's news.
    assert not runtime._story_candidates(mori, "2026-03-05")


def test_huge_integers_in_saved_data_are_garbage_not_a_crash():
    huge = 10**400
    clean = clean_relationship(
        {
            "familiarity": huge,
            "trust": -huge,
            "talk_until": huge,
            "events": [{"key": "k", "at": huge, "salience": huge}],
            "story": {
                "id": "m:1",
                "kind": "memory",
                "key": "k",
                "date": "2026-03-04",
                "slot": "2026-03-04:9",
                "params": {"n": huge, "ok": 2},
            },
        }
    )
    assert clean["familiarity"] == 0.0 and clean["trust"] == 0.0
    assert clean["events"] == []
    assert clean["story"]["params"] == {"ok": 2}
    from custom_components.homelife.room_relationship import clean_rhythm

    assert clean_rhythm([huge] + [True] + [5] * 22)[:3] == [0.0, 0.0, 5.0]
    assert feelings.clean_number(huge, 0.5) == 0.5
