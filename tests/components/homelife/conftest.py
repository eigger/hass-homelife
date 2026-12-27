"""Fixtures for HomeLife."""

# <!-- hass-standards:domain-fixtures:start -->
# Use pytest_homeassistant_custom_component.common.MockConfigEntry for
# mock_config_entry when the integration uses config entries.
# Define mock_client only when an external communication client is present.
# Mock external communication boundaries, never Home Assistant core modules.
# Keep integration-specific fixtures below this managed block.
# <!-- hass-standards:domain-fixtures:end -->

import importlib
import json
import pkgutil
import random
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from homeassistant.const import STATE_OFF
from pytest_homeassistant_custom_component.common import MockConfigEntry

import custom_components.homelife
from custom_components.homelife.const import DOMAIN

from .helpers import _set_state
from .shards import split

# Every run reads the same ids and starts at the same moment: what a resident does follows
# from both, so a test that drew them afresh failed now and then (#308, #312, #320).
# ``--seed N`` draws others, the same ones for the same N; a scheduled job runs a few.
# The moment is a Friday noon in the test time zone. It is late in the year on purpose:
# most tests with a date of their own move back to it, which leaves the timers set up
# before the move out of reach; a move forward would fire them in the middle of a test.
START = datetime(2026, 12, 4, 20, tzinfo=UTC)
START_SPREAD = timedelta(days=3)

SHARD_WEIGHTS = json.loads(
    Path(__file__).with_name("shard_weights.json").read_text(encoding="utf-8")
)

# Found rather than listed, so that a module that starts to draw ids is covered too.
ID_MODULES = [
    module
    for info in pkgutil.walk_packages(
        custom_components.homelife.__path__, "custom_components.homelife."
    )
    if hasattr(module := importlib.import_module(info.name), "uuid4")
]


@pytest.fixture(autouse=True)
def fixed_ids_and_clock(request, monkeypatch, freezer):
    """Deal out ids in a set order and stop the clock, before anything is set up.

    A test that names its own moment with ``pytest.mark.freeze_time`` keeps that one.
    """
    seed = request.config.getoption("--seed", 0)
    ids = random.Random(f"homelife-ids:{seed}")
    for module in ID_MODULES:
        monkeypatch.setattr(
            module, "uuid4", lambda: UUID(int=ids.getrandbits(128), version=4)
        )
    if not request.node.get_closest_marker("freeze_time"):
        start = START
        if seed:
            moment = random.Random(f"homelife-start:{seed}").random()
            start += START_SPREAD * moment
        freezer.move_to(start)


@pytest.fixture
async def entry(hass):
    """Load the config entry with a mocked physical light boundary."""
    config_entry = MockConfigEntry(domain=DOMAIN, title="HomeLife", data={})
    config_entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(config_entry.entry_id)
    await hass.async_block_till_done()
    await _set_state(hass, STATE_OFF)
    return config_entry


def _shard(value):
    """``N/COUNT`` as two numbers; one that would run no test at all is refused."""
    n, count = (int(part) for part in value.split("/"))
    if not 1 <= n <= count:
        raise ValueError(value)
    return n, count


def pytest_addoption(parser):
    parser.addoption(
        "--seed",
        type=int,
        default=0,
        help="draw other ids and another start time (0 is what every PR runs)",
    )
    parser.addoption(
        "--shard",
        type=_shard,
        metavar="N/COUNT",
        help="run the Nth of COUNT parts that take about as long (see shards.py)",
    )


def pytest_collection_modifyitems(config, items):
    """Start the longest simulations first, so parallel workers do not wait for one at the end.

    CI jobs share the tests by the time each takes.
    """
    keys = [f"{item.path.name}::{item.nodeid.split('::', 1)[1]}" for item in items]
    weight = {
        item: SHARD_WEIGHTS.get(key, 0) for item, key in zip(items, keys, strict=True)
    }
    if shard := config.getoption("--shard", None):
        n, count = shard
        jobs = split(keys, SHARD_WEIGHTS, count)
        config.hook.pytest_deselected(
            items=[item for item, job in zip(items, jobs, strict=True) if job != n - 1]
        )
        items[:] = [item for item, job in zip(items, jobs, strict=True) if job == n - 1]
    items.sort(
        key=lambda item: (-weight[item], item.get_closest_marker("timeout") is None)
    )


def pytest_terminal_summary(terminalreporter, exitstatus, config):
    """Say how to run a failed seed again."""
    if exitstatus and (seed := config.getoption("--seed", 0)):
        terminalreporter.write_line(f"Reproduce with: pytest --seed {seed}")
