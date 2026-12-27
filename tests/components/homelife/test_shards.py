"""How CI jobs share the tests."""

import re
from pathlib import Path

from .conftest import SHARD_WEIGHTS
from .shards import split


def test_every_test_runs_in_exactly_one_job_and_the_jobs_take_about_as_long():
    weights = {"a": 10, "b": 9, "c": 8, "d": 7, "e": 6, "f": 5}
    keys = [*weights, *(f"quick{n}" for n in range(30))]
    jobs = split(keys, weights, 3)
    assert len(jobs) == len(keys)
    assert set(jobs) == {0, 1, 2}
    loads = [0.0] * 3
    for key, job in zip(keys, jobs, strict=True):
        loads[job] += weights.get(key, 0.3)
    assert max(loads) - min(loads) <= 0.3 + 1e-9
    # The same list gives every job the same answer.
    assert jobs == split(keys, weights, 3)


def test_every_weight_names_a_test_that_exists():
    """A renamed test would otherwise count as a quick one without anyone noticing."""
    here = Path(__file__).parent
    for key in SHARD_WEIGHTS:
        file, name = key.split("::")
        function = name.split("[")[0]
        source = (here / file).read_text(encoding="utf-8")
        assert re.search(rf"\bdef {function}\(", source), key
