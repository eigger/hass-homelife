"""PLAY-02: a room too dry to stay in does not cost the home its Christmas."""

import pytest
from homeassistant.util import dt as dt_util

from .day_sim import LIVING, run_day

TREE = (("tree", "christmas_tree", LIVING, 78, 40),)
# One bedroom is as dry as a heated room gets in winter; the rest of the home is fine.
DRY_BEDROOM = {"bed_plain": 21}


@pytest.mark.parametrize("seed", range(1, 9))
async def test_both_days_with_a_dry_bedroom(hass, monkeypatch, seed):
    await hass.config.async_set_time_zone("Asia/Seoul")
    journal = []
    # From local midnight on the 24th to the end of the 25th.
    await run_day(
        monkeypatch,
        seed=seed,
        start="2026-12-23",
        start_hour=15,
        days=2,
        props=True,
        journal=journal,
        humidity=DRY_BEDROOM,
        extra=TREE,
        friends=("anna", "ben"),
    )
    held = {
        (
            entry["event"],
            dt_util.utc_from_timestamp(entry["at"])
            .astimezone(dt_util.get_default_time_zone())
            .day,
        )
        for entry in journal
        if entry["event"] in ("resident_tree_trim", "resident_gifts")
    }
    assert held == {("resident_tree_trim", 24), ("resident_gifts", 25)}
