"""Fixed-clock tests for the event engine and window visits."""

import json
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from homeassistant.core import Context, State
from homeassistant.util import dt as dt_util

from custom_components.homelife import room
from custom_components.homelife.apartment import Apartment, Furniture, ResidentMember
from custom_components.homelife.paper import paper_sites
from custom_components.homelife.parcel import parcel_sites
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.world_events import (
    DAY,
    HALF_HOUR,
    Opportunity,
    WorldEvents,
)

from .helpers import _command, _room

WINDOW = "starter_win_bed_n"
BIRD = Opportunity("bird", "home", WINDOW, (0.1, 0.2))


def local(hour=10):
    return datetime(
        2026, 5, 1, hour, tzinfo=dt_util.get_default_time_zone()
    ).timestamp()


def paper(now):
    return Opportunity(
        "paper", "home", "starter_desk", signal="sensor.private", observed=now
    )


def bird_home(home, now):
    for i in range(1000):
        state = WorldEvents()
        state.offer(home, str(i), now, [BIRD])
        if state.active and not state.active[0].seed % 3:
            return str(i), state
    pytest.fail("no feather")


def test_slot_and_signal_priority():
    home = Apartment.starter()
    now = local()
    key, expected = bird_home(home, now)
    state = WorldEvents()
    state.offer(home, key, now, [BIRD, BIRD])
    assert state == expected
    state.offer(home, key, now + 1, [BIRD])
    assert state == expected
    for sites in ([BIRD, paper(now)], [paper(now), BIRD]):
        state = WorldEvents()
        state.offer(home, key, now, sites)
        assert [s.kind for s in state.active] == ["paper"]
        assert "sensor.private" not in json.dumps(state.dump())
        state.advance(home, now + 601)
        assert not state.active
        state.offer(home, key, now + 602, sites)
        assert not state.active
    restored = WorldEvents.restore({}, home, now)
    restored.offer(home, key, now + 1, [BIRD])
    assert not restored.active


def test_failed_draw_consumed_and_background_independent():
    home = Apartment.starter()
    now = local()
    state = WorldEvents()
    state.offer(home, "world", now, [paper(now)])
    for i in range(100):
        site = Opportunity("rainbow", "home", "home", signal=str(i), observed=now)
        sample = WorldEvents()
        sample.offer(home, "world", now, [site])
        if not sample.active:
            assert sample.consumed
            again = WorldEvents.restore(sample.dump(), home, now)
            again.offer(home, "world", now + 1, [site])
            assert again == sample
            break
    else:
        pytest.fail("expected a failed draw")
    state.offer(
        home,
        "world",
        now,
        [
            Opportunity("rainbow", "home", "home", signal=str(i), observed=now)
            for i in range(25)
        ],
    )
    assert [s.kind for s in state.active] == ["paper", "rainbow"]
    assert state.count == 1
    state.advance(home, now + 800)
    assert not state.active and not state.consumed
    assert state.rainbow


def test_local_limits_and_cooldown():
    home = Apartment.starter()
    state = WorldEvents()
    for hour in (6, 7, 13, 19, 22):
        now = local(hour)
        state.advance(home, now)
        state.offer(home, "w", now, [paper(now)])
        assert bool(state.active) == (hour in (7, 13, 19))
    assert state.count == 3
    now = local(7) + DAY
    state.advance(home, now)
    state.offer(home, "w", now, [paper(now)])
    assert state.count == 1 and state.next_response == now + HALF_HOUR
    state.advance(home, now + 700)
    state.offer(home, "w", now + 700, [paper(now + 700)])
    assert not state.active


def test_roles_journal_and_trace(hass):
    runtime = RoomRuntime(hass)
    now = local()
    _, runtime.events = bird_home(runtime.apartment, now)
    state = runtime.events
    scene = state.active[0]
    plan = dict(id="mori", current_room_id="home", event_id=scene.id, event_role="lead")
    state.confirm(now, [plan])
    assert not scene.witnesses
    runtime._advance_events(now + 5)
    state.confirm(now + 5, [dict(plan, event_id="other")])
    assert not scene.witnesses
    state.confirm(now + 6, [plan, dict(plan, event_role="companion")])
    assert scene.roles == {"lead": "mori"}
    state.confirm(now + 7, [plan])
    state.confirm(now + 8, [])
    assert not scene.roles and scene.witnesses == {"mori": now + 6}
    runtime._advance_events(scene.ends)
    runtime._advance_events(scene.ends)
    assert [e["detail"] for e in runtime.journal] == [scene.id]
    assert len(state.traces) == 1
    assert list(state.sightings()) == [(scene.id, "mori", "bird", now + 6)]
    saved = json.loads(json.dumps(runtime._storage_data()))
    again = RoomRuntime(hass)
    again._restore_world(saved, scene.ends + 10)
    assert again.events.traces == state.traces
    legacy = state.dump()
    del legacy["recent"]
    restored = WorldEvents.restore(legacy, runtime.apartment, scene.ends + 10)
    assert restored.recent == state.recent
    again._advance_events(scene.ends + 6 * 3600)
    assert not again.events.traces
    assert len(again.journal) == 1


async def test_two_subscribers_share_recall_until_reset(entry, hass_ws_client, freezer):
    clients = [await hass_ws_client(), await hass_ws_client()]
    admin = await hass_ws_client()
    runtime = entry.runtime_data
    now = local()
    freezer.move_to(datetime.fromtimestamp(now + 6, UTC))
    runtime.onboarding.state = OnboardingStep.DONE
    _, runtime.events = bird_home(runtime.apartment, now)
    scene = runtime.events.active[0]
    runtime._advance_events(now + 5)
    plan = dict(id="mori", current_room_id="home", event_id=scene.id, event_role="lead")
    runtime.events.confirm(now + 6, [plan])
    before = runtime.events.dump()
    expected = json.loads(json.dumps(runtime.events.view(now + 6)))
    for client in clients:
        assert (await _room(client))["events"] == expected
    assert runtime.events.dump() == before
    freezer.move_to(datetime.fromtimestamp(scene.ends, UTC))
    runtime._changed(scene.ends)
    for client in clients:
        snapshot = (await client.receive_json())["event"]
        events = snapshot["events"]
        assert not events["active"]
        assert events["recent"]["mori"]["id"] == events["traces"][0]["id"] == scene.id
        assert sum(row.get("detail") == scene.id for row in snapshot["journal"]) == 1
    result = await _command(admin, "reset_world", preset="minimal")
    assert result["success"]
    for client in clients:
        assert (await client.receive_json())["event"]["events"] == {
            "active": [],
            "recent": {},
            "traces": [],
        }


def test_recall_without_feather_survives_restart_and_expires(hass):
    runtime = RoomRuntime(hass)
    home = runtime.apartment
    now = local()
    _, state = bird_home(home, now)
    scene = state.active[0]
    scene.seed += 1
    state.advance(home, now + 5)
    plan = dict(id="mori", current_room_id="home", event_id=scene.id, event_role="lead")
    state.confirm(now + 6, [plan])
    state.confirm(now + 9, [plan])
    saved = json.loads(json.dumps(state.dump()))
    legacy = state.dump()
    del legacy["recent"]
    assert WorldEvents.restore(legacy, home, now + 10).recent == state.recent
    assert WorldEvents.restore(legacy, home, scene.ends + 1).recent == state.recent
    saved["recent"]["unknown"] = saved["recent"]["mori"]
    restored = WorldEvents.restore(saved, home, scene.ends + 1)
    view = restored.view(scene.ends + 1)
    assert not view["active"] and not view["traces"]
    assert view["recent"] == {"mori": {"id": scene.id, "kind": "bird", "at": now + 6}}
    view["recent"]["mori"].clear()
    expiry = now + 6 + 6 * 3600
    assert expiry in restored.deadlines(scene.ends + 1)
    assert not restored.view(expiry)["recent"]
    restored.advance(home, expiry)
    assert not restored.recent
    saved["active"] = []
    saved["recent"]["mori"]["kind"] = []
    assert not WorldEvents.restore(saved, home, scene.ends + 1).recent


def test_snapshot_and_recovery(hass):
    runtime = RoomRuntime(hass)
    now = local()
    _, runtime.events = bird_home(runtime.apartment, now)
    before = runtime.events.dump()
    for offset in (0, 0, 10, 500):
        view = runtime.snapshot(now + offset)["events"]
        assert "consumed" not in view
        if offset < 500:
            view["active"][0]["roles"]["lead"] = "invented"
        else:
            assert not view["active"]
    assert runtime.events.dump() == before
    saved = json.loads(json.dumps(runtime._storage_data()))
    again = RoomRuntime(hass)
    again._restore_world(saved, now + 10)
    assert again.events.active[0].phase == "active"
    assert again.events.active[0].ends == runtime.events.active[0].ends
    again._restore_world(saved, now + DAY)
    assert not again.events.active and not again.events.traces
    assert not again.events.cooldowns
    del runtime.apartment.openings[WINDOW]
    runtime._advance_events(now + 15)
    assert not runtime.events.active and not runtime.events.cooldowns
    assert not runtime.events.traces


@pytest.mark.parametrize(
    "raw",
    [
        None,
        [],
        {
            "active": [None, {}, {"kind": []}],
            "traces": [2],
            "cooldowns": {"bird:a": True},
        },
    ],
)
def test_legacy_and_bad_state(hass, raw):
    runtime = RoomRuntime(hass)
    saved = runtime._storage_data()
    if raw is None:
        del saved["events"]
    else:
        saved["events"] = raw
    runtime._restore_world(saved, local())
    assert runtime.events.view(local()) == {"active": [], "traces": [], "recent": {}}
    assert WINDOW in runtime.apartment.openings


def test_server_timer_without_subscribers(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    now = local()
    calls = []
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda hass, fn, at: calls.append(at.timestamp()),
    )
    home = runtime.apartment
    desk = home.furniture["starter_desk"]
    home.furniture = {desk.id: desk}
    note, _ = next(paper_sites(home, desk, None))
    site = Opportunity("paper", "home", desk.id, note, "signal", now)
    monkeypatch.setattr(runtime, "_event_opportunities", lambda ts: [site])
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    runtime._tick(dt_util.utcnow())
    scene = runtime.events.active[0]
    assert calls[-1] <= scene.transition
    runtime._tick(datetime.fromtimestamp(scene.transition, UTC))
    assert scene.phase in ("active", "collecting")
    runtime._tick(datetime.fromtimestamp(scene.ends, UTC))
    assert not runtime.events.active and not runtime.events.traces
    assert runtime.events.count == 1


def test_empty_house_wakes_for_daytime_slots_and_active_events(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    runtime.apartment.residents.clear()
    wakes = []
    monkeypatch.setattr(
        room,
        "async_track_point_in_utc_time",
        lambda hass, fn, at: wakes.append(at.timestamp()),
    )
    runtime._schedule_and_publish(local(6))
    assert wakes[-1] == local(8)
    now = local()
    runtime._schedule_and_publish(now)
    assert wakes[-1] == now + HALF_HOUR
    _, runtime.events = bird_home(runtime.apartment, now)
    scene = runtime.events.active[0]
    runtime._schedule_and_publish(now)
    assert wakes[-1] == scene.transition
    runtime._advance_events(scene.transition)
    runtime._schedule_and_publish(scene.transition)
    assert wakes[-1] == scene.ends


def test_cancel_after_confirmed_sighting(hass):
    runtime = RoomRuntime(hass)
    now = local()
    _, runtime.events = bird_home(runtime.apartment, now)
    scene = runtime.events.active[0]
    runtime._advance_events(now + 5)
    plan = dict(id="mori", current_room_id="home", event_id=scene.id, event_role="lead")
    runtime.events.confirm(now + 5, [dict(plan, activity="sleep")])
    assert not scene.witnesses
    runtime.events.confirm(now + 6, [plan])
    opening = runtime.apartment.openings.pop(WINDOW)
    runtime._advance_events(now + 7)
    runtime.apartment.openings[WINDOW] = opening
    assert runtime.events.view(now + 7)["recent"]["mori"]["id"] == scene.id
    runtime._advance_events(now + 8)
    assert not runtime.events.active and not runtime.events.traces and not scene.roles
    assert [(row["at"], row["detail"]) for row in runtime.journal] == [
        (now + 7, scene.id)
    ]


def test_one_week_replay_with_extra_views():
    home = Apartment.starter()
    results = []
    for viewers in (0, 1, 2):
        state = WorldEvents()
        seen = []
        for step in range(7 * 48):
            now = local(0) + step * HALF_HOUR
            state.advance(home, now)
            state.offer(
                home, "weekly", now, [BIRD, Opportunity("parcel", "home", "home")]
            )
            for _ in range(viewers):
                state.view(now + 10)
            if state.active:
                scene = state.active[0]
                seen.append((scene.id, scene.kind, scene.started))
            assert state.count <= 3
        results.append(seen)
    assert results[0] == results[1] == results[2]
    for kind, interval in (("bird", DAY), ("parcel", 3 * DAY)):
        starts = [at for _, k, at in results[0] if k == kind]
        assert starts and all(
            b - a >= interval for a, b in zip(starts, starts[1:], strict=False)
        )


@pytest.mark.parametrize("population", [0, 1, 3])
def test_weekly_house_profiles(hass, population):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    home = runtime.apartment
    home.furniture.clear()
    home.openings = {WINDOW: home.openings[WINDOW]} if population else {}
    if not population:
        home.residents.clear()
    home.spaces["home"].kind = "living"
    if population == 3:
        home.residents["cat"] = ResidentMember("cat", "Cat", "cat", "home")
        home.residents["amy"] = ResidentMember("amy", "Amy", "mori", "home")
    events = runtime.events
    kinds = []
    shared = empty = cooldown = missed = 0
    for step in range(7 * 48):
        now = local(0) + step * HALF_HOUR
        runtime._advance_events(now)
        sites = runtime._event_opportunities(now)
        if sites is None:
            continue
        if not sites:
            empty += 1
        elif all(events.cooldowns.get(site.key, 0) > now for site in sites):
            cooldown += 1
        events.offer(home, "weekly", now, sites)
        if not events.active:
            continue
        scene = events.active[0]
        kinds.append(scene.kind)
        runtime._advance_events(now + 5)
        plans = runtime._evaluate_residents(
            now + 5, runtime._lit_rooms(), event_tick=True
        )
        events.confirm(now + 5, plans)
        shared += len(scene.witnesses) > 1
        missed += not scene.witnesses
        assert set(scene.witnesses) <= home.residents.keys()
    repeats = sum(a == b for a, b in zip(kinds, kinds[1:], strict=False))
    # Fixed half-hour draws. Count first responses, not later arrivals.
    assert (len(kinds), shared, missed, empty, cooldown, repeats) == {
        0: (0, 0, 0, 168, 0, 0),
        # In one of them nobody stands where a parcel would go.
        1: (8, 0, 0, 0, 108, 3),
        3: (8, 6, 0, 0, 108, 3),
    }[population]


def test_weekly_separate_window_and_weather_edges():
    home = Apartment.starter()
    events = WorldEvents()
    kinds = []
    for day in range(7):
        now = local() + day * DAY
        events.advance(home, now)
        edges = [
            paper(now),
            Opportunity("rainbow", "home", "home", signal=str(day), observed=now),
        ]
        events.offer(home, "weekly", now, edges)
        before = events.dump()
        events.offer(home, "weekly", now + 1, edges)
        assert events.dump() == before
        kinds.extend(scene.kind for scene in events.active)
    assert kinds.count("paper") == 7
    assert 0 < kinds.count("rainbow") < 7


def test_malformed_scene_and_duplicate_restore():
    home = Apartment.starter()
    now = local()
    _, state = bird_home(home, now)
    raw = state.dump()
    scene = raw["active"][0]
    raw["active"] = [
        dict(scene, ends=float("nan")),
        dict(scene, kind=["bird"]),
        dict(scene, offset=[None, []]),
        dict(scene, target="sensor.missing"),
        dict(
            scene,
            witnesses={"mori": now + 6, "missing": now + 6},
            roles={"lead": "missing"},
        ),
        scene,
    ]
    again = WorldEvents.restore(raw, home, now + 10)
    assert len(again.active) == 1
    assert not again.active[0].roles and again.active[0].witnesses == {"mori": now + 6}


@pytest.mark.parametrize(
    "weather", ["rainy", "lightning", "windy", "exceptional", "snowy"]
)
def test_bird_needs_a_fair_weather_window(hass, monkeypatch, weather):
    runtime = RoomRuntime(hass)
    now = local()
    monkeypatch.setattr(runtime, "_weather_condition", lambda: weather)
    assert not runtime._event_opportunities(now)
    monkeypatch.setattr(runtime, "_weather_condition", lambda: None)
    sites = runtime._event_opportunities(now)
    assert {site.target for site in sites} == {
        op.id for op in runtime.apartment.openings.values() if op.kind == "window"
    }
    runtime.apartment.openings.clear()
    assert not runtime._event_opportunities(now)


@pytest.mark.parametrize("present", [("cat", "mori"), ("cat",), ("mori",), ()])
def test_bird_watchers_and_feather(hass, monkeypatch, present):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    home = runtime.apartment
    home.furniture.clear()
    home.openings = {WINDOW: home.openings[WINDOW]}
    home.residents["cat"] = ResidentMember("cat", "Cat", "cat", "home")
    if present == ("cat",):
        del home.residents["mori"]
    if present == ("mori",):
        home.residents["cat"].energy = 5
    if not present:
        for member in home.residents.values():
            member.energy = 5
    now = local() + 1080
    runtime.world_id, _ = bird_home(home, now)
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    runtime._tick(dt_util.utcnow())
    scene = runtime.events.active[0]
    assert not scene.witnesses
    now = scene.transition
    runtime._tick(dt_util.utcnow())
    assert set(scene.witnesses) == set(present)
    plans = runtime._resident_members_snapshot(now, set())
    watching = [p for p in plans if p.get("event_id") == scene.id]
    assert {p["id"] for p in watching} == set(present)
    assert all(p["opening_id"] == WINDOW for p in watching)
    assert len({(p["x"], p["y"]) for p in watching}) == len(present)
    now = scene.ends
    runtime._tick(dt_util.utcnow())
    (trace,) = runtime.events.view(now)["traces"]
    assert set(trace["witnesses"]) == set(present)
    assert trace["expires"] == now + 6 * 3600
    del home.openings[WINDOW]
    runtime._advance_events(now + 1)
    assert not runtime.events.traces


def test_storm_consumes_slot_even_when_sky_clears(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    now = local()
    runtime.world_id, _ = bird_home(runtime.apartment, now)
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "pouring")
    runtime._tick(dt_util.utcnow())
    now += 60
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
    runtime._tick(dt_util.utcnow())
    assert runtime.events.slot == local()
    assert not runtime.events.active


def test_bird_requires_a_free_spot_and_an_available_nearby_cat(hass):
    from custom_components.homelife.planner.joint_events import watch_bird

    runtime = RoomRuntime(hass)
    home = runtime.apartment
    home.furniture.clear()
    cat = ResidentMember("cat", "Cat", "cat", "home")
    home.residents[cat.id] = cat
    now = local()
    _, runtime.events = bird_home(home, now)
    runtime._advance_events(now + 5)
    scene = runtime.events.active[0]
    plan = dict(
        id="cat",
        current_room_id="home",
        x=50,
        y=95,
        activity="play",
        social_peer_id=None,
        player={"reaction": None},
        furniture_id=None,
    )

    def watch(urgent=False, commit=True):
        watch_bird(
            runtime.apartment,
            runtime._placed_lamp(),
            scene,
            [(cat, plan)],
            {"cat"} if urgent else set(),
            [plan],
            commit,
        )
        return plan.get("event_role")

    assert not watch()
    plan["y"] = 35
    assert not watch(urgent=True)
    assert not watch(commit=False)
    plan["social_peer_id"] = "mori"
    assert not watch()
    plan["social_peer_id"] = None
    home.furniture["sofa"] = Furniture("sofa", "home", "sofa", 50, 22)
    assert not watch()
    home.furniture.clear()
    assert watch() == "lead"
    assert not scene.witnesses


@pytest.mark.parametrize("pet", ["cat", "dog_shiba", None])
def test_parcel_lifecycle(hass, monkeypatch, pet):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    home = runtime.apartment
    home.furniture.clear()
    home.spaces["home"].kind = "living"
    if pet:
        home.residents[pet] = ResidentMember(pet, "Pet", pet, "home")
    now = local() + 1080
    runtime.world_id, _ = bird_home(home, now)
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "pouring")
    runtime._tick(dt_util.utcnow())
    (scene,) = runtime.events.active
    assert scene.kind == "parcel" and not scene.roles
    assert runtime.events.cooldowns["parcel"] == now + DAY * 3
    now = scene.transition
    runtime._tick(dt_util.utcnow())
    assert scene.roles == {"lead": "mori"}
    before = runtime.events.dump()
    runtime._resident_members_snapshot(now + 16, set())
    assert before == runtime.events.dump()
    now = scene.transition
    runtime._tick(dt_util.utcnow())
    assert scene.opened == now
    restored = WorldEvents.restore(runtime.events.dump(), home, now + 1)
    assert restored.active[0].opened == now
    assert restored.active[0].witnesses == scene.witnesses
    now = scene.transition
    runtime._tick(dt_util.utcnow())
    assert scene.phase == ("playing" if pet else "folding")
    assert scene.roles == ({"companion": pet} if pet else {"lead": "mori"})
    resumed = WorldEvents.restore(runtime.events.dump(), home, now + 1)
    assert resumed.active[0].roles == scene.roles
    assert resumed.active[0].ends == scene.ends
    plans = runtime._resident_members_snapshot(now, set())
    (actor,) = [p for p in plans if p.get("event_id") == scene.id]
    assert actor["id"] == (pet or "mori")
    assert (tuple(round(actor[k] * 0.03, 3) for k in ("x", "y")) == scene.offset) == (
        pet == "cat"
    )
    now = scene.ends
    runtime._tick(dt_util.utcnow())
    assert not runtime.events.active and not runtime.events.traces
    assert [r["event"] for r in runtime.journal if r.get("detail") == scene.id] == [
        "resident_saw_parcel"
    ]


def test_parcel_opener_leaves_and_site_blocked(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    home = runtime.apartment
    home.furniture.clear()
    monkeypatch.setattr(runtime, "_weather_condition", lambda: "pouring")
    now = local() + 1080
    assert not runtime._event_opportunities(now)
    space = home.spaces["home"]
    space.kind = "living"
    space.width = 1
    assert not runtime._event_opportunities(now)
    space.width = 3
    runtime.world_id, _ = bird_home(home, now)
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    runtime._tick(dt_util.utcnow())
    (scene,) = runtime.events.active
    now += 5
    runtime._tick(dt_util.utcnow())
    assert scene.approaching == now
    mori = home.residents["mori"]
    mori.player_reaction = "greet"
    mori.player_reaction_until = now + 30
    now += 15
    runtime._tick(dt_util.utcnow())
    assert not scene.roles and scene.approaching is None and scene.opened is None
    home.residents.clear()
    now += 15
    runtime._tick(dt_util.utcnow())
    assert not scene.roles and scene.opened is None and scene.approaching is None
    now = scene.started + 1200
    runtime._tick(dt_util.utcnow())
    assert not runtime.events.active and not runtime.events.traces


def test_parcel_avoids_entrances_blocked_routes_and_new_furniture(hass):
    runtime = RoomRuntime(hass)
    home = runtime.apartment
    space = home.spaces["home"]
    home.furniture.clear()
    entry = home.openings["starter_entry_hall"]
    entry.room_id = space.id
    assert list(parcel_sites(home, space, None))
    assert all(box != (0.5, 2.6) for box, _ in parcel_sites(home, space, None))
    for x in (25, 75):
        home.furniture[str(x)] = Furniture(str(x), space.id, "sofa", x, 55)
    assert not any(
        box[1] == 0.4 for box, _ in parcel_sites(home, space, None, (1.5, 2.5))
    )
    home.furniture.clear()
    now = local()
    key, _ = bird_home(home, now)
    runtime.events.offer(
        home, key, now, [Opportunity("parcel", space.id, space.id, (0.5, 0.4))]
    )
    assert runtime.events.active
    home.furniture["chair"] = Furniture("chair", space.id, "chair", 17, 14)
    runtime._advance_events(now + 3)
    assert not runtime.events.active
    assert "chair" in home.furniture


@pytest.mark.parametrize("pet", [None, "cat", "dog_shiba"])
def test_window_note(hass, monkeypatch, pet):
    runtime = RoomRuntime(hass)
    runtime.onboarding.state = OnboardingStep.DONE
    home = runtime.apartment
    desk = home.furniture["starter_desk"]
    home.furniture = {desk.id: desk}
    home.spaces["home"].kind = "living"
    home.residents["amy"] = ResidentMember("amy", "Amy", "mori", "home")
    monkeypatch.setattr(runtime, "_lit_rooms", lambda: {"home"})
    desk.x = 20
    desk.y = 75
    if pet:
        home.residents[pet] = ResidentMember(pet, "Pet", pet, "home")
    now = local() + 1080
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    entity = "binary_sensor.window"
    home.bindings[f"opening:{WINDOW}"] = entity
    runtime._bound_entities = {entity}

    def change(old, new):
        def state(value):
            return State(entity, value, {"device_class": "window"}) if value else None

        runtime._light_changed(
            SimpleNamespace(
                context=Context(),
                time_fired=dt_util.utcnow(),
                data={
                    "entity_id": entity,
                    "old_state": state(old),
                    "new_state": state(new),
                },
            )
        )

    for old in (None, "unknown", "unavailable", "on"):
        change(old, "on")
    assert not runtime.events.active
    change("off", "on")
    change("off", "on")
    (scene,) = runtime.events.active
    assert scene.kind == "paper" and len(runtime.events.consumed) == 1
    assert runtime.events.cooldowns["paper:home"] == now + 21600
    assert entity not in json.dumps(runtime.events.dump())
    now += 5
    runtime._tick(dt_util.utcnow())
    if pet:
        assert scene.roles == {"companion": pet}
        now += 15
        runtime._tick(dt_util.utcnow())
    assert "lead" in scene.roles
    saved = runtime.events.dump()
    restored = WorldEvents.restore(saved, home, now + 1)
    assert restored.active[0].approaching is None
    assert restored.consumed == runtime.events.consumed
    now += 15
    runtime._tick(dt_util.utcnow())
    assert scene.phase == "returning"
    runtime._tick(dt_util.utcnow())
    saved = runtime.events.dump()
    saved["active"][0]["roles"] = {"lead": next(iter(scene.witnesses))}
    assert not WorldEvents.restore(saved, home, now).active[0].roles
    saved["active"][0]["ends"] += 30
    assert not WorldEvents.restore(saved, home, now).active
    now += 3
    runtime._tick(dt_util.utcnow())
    assert not runtime.events.active
    assert [
        row["event"] for row in runtime.journal if row.get("detail") == scene.id
    ] == ["resident_picked_paper"]


def test_failed_landing_and_blocked_note(hass, monkeypatch):
    runtime = RoomRuntime(hass)
    home = runtime.apartment
    desk = home.furniture["starter_desk"]
    home.furniture.clear()
    home.residents.clear()
    entity = "binary_sensor.window"
    home.bindings[f"opening:{WINDOW}"] = entity
    now = local(7)
    monkeypatch.setattr(dt_util, "utcnow", lambda: datetime.fromtimestamp(now, UTC))
    monkeypatch.setattr(room, "async_track_point_in_utc_time", lambda *args: None)
    runtime._window_opened(entity, now, "edge")
    home.furniture[desk.id] = desk
    runtime.events = WorldEvents.restore(runtime.events.dump(), home, now)
    runtime._window_opened(entity, now, "edge")
    runtime._window_opened(entity, now - 300, "stale")
    assert not runtime.events.active and len(runtime.events.consumed) == 1
    runtime._window_opened(entity, now, "next")
    (scene,) = runtime.events.active
    space = home.spaces["home"]
    x, y = scene.offset
    # The desk itself blocks a straight approach from the other side.
    assert scene.offset not in {
        note for note, _ in paper_sites(home, desk, None, (x, 0.03))
    }
    assert scene.offset in {note for note, _ in paper_sites(home, desk, None, (x, 2.5))}
    home.furniture["chair"] = Furniture(
        "chair", "home", "chair", x * 100 / space.width, y * 100 / space.height
    )
    runtime._advance_events(now + 5)
    assert not runtime.events.active and not runtime.journal
    del home.furniture["chair"]
    home.rotations[desk.id] = 90
    assert all(note != scene.offset for note, _ in paper_sites(home, desk, None))


async def test_open_cover_at_startup_and_restart(hass, freezer):
    freezer.move_to(datetime.fromtimestamp(local(7), UTC))
    entity = "cover.study_window"
    hass.states.async_set(entity, "open", {"device_class": "window"})
    runtime = RoomRuntime(hass)
    home = runtime.apartment
    home.furniture = {"starter_desk": home.furniture["starter_desk"]}
    home.residents.clear()
    home.bindings[f"opening:{WINDOW}"] = entity
    runtime.async_start()
    try:
        assert not runtime.events.consumed
        for kind in ("curtain", "window"):
            for value in ("closed", "opening", "open"):
                hass.states.async_set(entity, value, {"device_class": kind})
                await hass.async_block_till_done()
            assert len(runtime.events.consumed) == int(kind == "window")
        (scene,) = runtime.events.active
        assert scene.ends == scene.started + 600
        saved = runtime._storage_data()
    finally:
        await runtime.async_stop()
    again = RoomRuntime(hass)
    again._restore_world(saved, local(7))
    again.async_start()
    try:
        assert [item.id for item in again.events.active] == [scene.id]
        assert len(again.events.consumed) == 1
        again._advance_events(scene.ends)
        assert not again.events.active
        assert not any(row.get("detail") == scene.id for row in again.journal)
    finally:
        await again.async_stop()
