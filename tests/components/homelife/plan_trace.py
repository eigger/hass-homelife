"""One side of ``scripts/compare_plans.py``: play homes and note what every tick showed.

Not collected by a normal run (the name does not start with ``test_``). The script runs
it once for each of two commits' ``custom_components``, with this tree's tests, and
compares what the two wrote. The environment says what to play:

``PLAN_OUT`` the directory to write to, ``PLAN_QUICK``, ``PLAN_SHARD`` (``N/COUNT``),
``PLAN_ONLY`` (scene names), ``PLAN_DUMP`` (a tick to write out in full) and
``PLAN_COVER`` (the deciding lines to watch).
"""

import json
import os
import sys
from datetime import UTC, datetime
from hashlib import blake2b
from pathlib import Path

import pytest

from .plan_scenes import scenes
from .shards import split

OUT = Path(os.environ.get("PLAN_OUT", "."))
DUMP = int(os.environ["PLAN_DUMP"]) if os.environ.get("PLAN_DUMP") else None


def _chosen():
    found = scenes(quick=bool(os.environ.get("PLAN_QUICK")))
    if only := os.environ.get("PLAN_ONLY"):
        found = [scene for scene in found if scene.name in only.split(",")]
    if shard := os.environ.get("PLAN_SHARD"):
        n, count = (int(part) for part in shard.split("/"))
        jobs = split(
            [scene.name for scene in found],
            {scene.name: scene.weight for scene in found},
            count,
        )
        found = [s for s, job in zip(found, jobs, strict=True) if job == n - 1]
    return found


def _watch():
    """Note which of the deciding lines run; each is told once and then let be."""
    hit = set()
    wanted = {}
    if path := os.environ.get("PLAN_COVER"):
        for file, lines in json.loads(Path(path).read_text()).items():
            wanted[str(Path(file))] = set(lines)
    if not wanted:
        return hit
    monitoring = sys.monitoring

    def line(code, number):
        for file, lines in wanted.items():
            if number in lines and code.co_filename.endswith(file):
                hit.add(f"{file}:{number}")
        return monitoring.DISABLE

    monitoring.use_tool_id(4, "plan_trace")
    monitoring.register_callback(4, monitoring.events.LINE, line)
    monitoring.set_events(4, monitoring.events.LINE)
    return hit


HIT = _watch()
# Every activity a screen showed: the coverage report holds it against a list.
SEEN = set()


def _plain(value):
    if isinstance(value, set | frozenset):
        return sorted(value)
    raise TypeError(f"not comparable: {type(value).__name__}")


def _text(value):
    return json.dumps(value, sort_keys=True, default=_plain, ensure_ascii=False)


def _parts(screen, saved):
    """Name -> part of what a tick showed, residents apart from the rest."""
    parts = {}
    for side, data in (("screen", screen), ("saved", saved)):
        apartment = dict(data["apartment"])
        for resident in apartment.pop("residents"):
            parts[f"{side} resident {resident['id']}"] = resident
        for key, value in apartment.items():
            parts[f"{side} apartment.{key}"] = value
        for key, value in data.items():
            if key != "apartment":
                parts[f"{side} {key}"] = value
    return parts


class Recorder:
    """Writes one line per tick of one scene: the digest of every part."""

    def __init__(self, name):
        self.ticks = 0
        self.seconds = 0.0
        self.name = name
        self.file = (OUT / f"{name.replace('/', '_')}.jsonl").open("w")

    def __call__(self, screen, saved):
        SEEN.update(r["activity"] for r in screen["apartment"]["residents"])
        parts = _parts(screen, saved)
        digests = {
            name: blake2b(_text(part).encode(), digest_size=8).hexdigest()
            for name, part in parts.items()
        }
        self.file.write(json.dumps(digests) + "\n")
        if self.ticks == DUMP:
            (OUT / "dump.json").write_text(_text(parts))
        self.ticks += 1

    def close(self):
        self.file.close()
        (OUT / f"{self.name.replace('/', '_')}.seconds").write_text(str(self.seconds))


@pytest.mark.parametrize("scene", _chosen(), ids=lambda scene: scene.name)
async def test_play(hass, monkeypatch, freezer, scene):
    record = Recorder(scene.name)

    def move(now):
        freezer.move_to(datetime.fromtimestamp(now, UTC))

    try:
        scene.play(hass, monkeypatch, move, record)
    finally:
        record.close()
        worker = os.environ.get("PYTEST_XDIST_WORKER", "main")
        (OUT / f"hit-{worker}.json").write_text(json.dumps(sorted(HIT)))
        (OUT / f"seen-{worker}.json").write_text(_text(SEEN))
