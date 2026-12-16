from datetime import UTC, datetime

import pytest
from homeassistant.util import dt as dt_util

from custom_components.homelife.room import async_add_subscriber
from custom_components.homelife.room_relationship import add_familiarity


async def test_observation_union_and_reload(hass, entry, freezer):
    # Keep the observation interval on one local day so its totals are not decayed.
    local = dt_util.as_local(datetime.now(UTC))
    freezer.move_to(local.replace(hour=12, minute=0, second=0, microsecond=0))
    runtime = entry.runtime_data
    first = async_add_subscriber(hass)
    freezer.tick(600)
    second = async_add_subscriber(hass)
    freezer.tick(600)
    first()
    freezer.tick(600)
    second()
    assert sum(runtime.user_rhythm) == pytest.approx(1800)
    assert runtime.apartment.residents["mori"].relationship[
        "familiarity"
    ] == pytest.approx(0.5)
    saved = runtime._storage_data()
    runtime._restore_world(saved, datetime.now(UTC).timestamp())
    assert sum(runtime.user_rhythm) == pytest.approx(1800)


async def test_capped_familiarity_and_learned_talk(hass, entry, freezer):
    runtime = entry.runtime_data
    member = runtime.apartment.residents["mori"]
    now = datetime.now(UTC).timestamp()
    for _ in range(100):
        add_familiarity(member, now, 0.25)
    assert member.relationship["familiarity"] == 2
    assert runtime._relationship_talk(member, now) is None
    local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
    runtime.user_rhythm[local.hour] = 1800
    assert runtime._relationship_talk(member, now) == "new"
    assert runtime._relationship_talk(member, now + 120) is None
    assert runtime._relationship_talk(member, now + 3600) is None
    freezer.tick(86400 * 10)
    runtime._decay_rhythm(dt_util.as_local(datetime.now(UTC)).date().isoformat())
    assert runtime.user_rhythm[local.hour] < 1800


async def test_legacy_bond_discarded_and_other_data_kept(hass, entry):
    runtime = entry.runtime_data
    saved = runtime._storage_data()
    resident = saved["apartment"]["residents"][0]
    resident.pop("relationship", None)
    resident["player_bond"] = 99
    resident["fun"] = 41
    runtime._restore_world(saved, datetime.now(UTC).timestamp())
    restored = runtime.apartment.residents[resident["id"]]
    assert restored.relationship["familiarity"] == 0
    assert restored.fun == 41
    assert "player_bond" not in runtime._storage_data()["apartment"]["residents"][0]


async def test_talk_window_survives_reload(hass, entry, freezer):
    # A fixed mid-hour moment, so now + 10 never crosses into the next hour.
    freezer.move_to("2026-03-04 09:30:00+00:00")
    runtime = entry.runtime_data
    member = runtime.apartment.residents["mori"]
    now = datetime.now(UTC).timestamp()
    local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
    runtime.user_rhythm[local.hour] = 1800
    assert runtime._relationship_talk(member, now) == "new"
    saved = runtime._storage_data()
    runtime._restore_world(saved, now + 10)
    restored = runtime.apartment.residents["mori"]
    assert restored.relationship["talk_hour"] == local.hour
    assert runtime._relationship_talk(restored, now + 10) == "new"
    assert runtime._relationship_talk(restored, now + 90) is None


async def test_save_without_talk_fields_restores_with_defaults(hass, entry, freezer):
    freezer.move_to("2026-03-04 09:30:00+00:00")
    runtime = entry.runtime_data
    now = datetime.now(UTC).timestamp()
    saved = runtime._storage_data()
    for resident in saved["apartment"]["residents"]:
        resident["relationship"].pop("talk_until", None)
        resident["relationship"].pop("talk_hour", None)
    runtime._restore_world(saved, now)
    restored = runtime.apartment.residents["mori"]
    assert restored.relationship["talk_until"] == 0.0
    assert restored.relationship["talk_hour"] == 0
    assert runtime._relationship_talk(restored, now) is None


def test_clean_relationship_talk_fields_are_validated():
    from custom_components.homelife.room_relationship import clean_relationship

    bad = clean_relationship(
        {"talk_until": float("nan"), "talk_hour": 99, "talk_date": "2026-01-01"}
    )
    assert bad["talk_until"] == 0.0 and bad["talk_hour"] == 0
    assert clean_relationship({"talk_hour": True})["talk_hour"] == 0
    ok = clean_relationship({"talk_until": 1.7e9, "talk_hour": 7})
    assert ok["talk_until"] == 1.7e9 and ok["talk_hour"] == 7


def test_relationship_factor_from_trust():
    from custom_components.homelife import requests_rules as rules

    assert rules.relationship_factor(0) == 1.0
    assert rules.relationship_factor(100) == pytest.approx(1.2)
    assert rules.relationship_factor(500) == pytest.approx(1.2)
    assert rules.relationship_factor(-5) == 1.0
