"""Share the tests between CI jobs by the time they take.

``shard_weights.json`` holds the seconds of the tests that take three or more, keyed by
``file.py::name``. CI prints the thirty slowest (``--durations=30``); copy them here when the
jobs drift apart. A test that is not listed counts as ``DEFAULT``.
"""

DEFAULT = 0.3


def split(keys, weights, count):
    """The job (0 to ``count`` - 1) of each key: the longest first, to the lightest job.

    Every job works this out from the same list, so each test runs in exactly one of them.
    """
    loads = [0.0] * count
    jobs = [0] * len(keys)
    for i in sorted(
        range(len(keys)), key=lambda i: (-weights.get(keys[i], DEFAULT), i)
    ):
        jobs[i] = loads.index(min(loads))
        loads[jobs[i]] += weights.get(keys[i], DEFAULT)
    return jobs
