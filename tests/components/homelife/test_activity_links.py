"""Check server-side additions even when a label or a whole replay was forgotten."""

import ast
import json
import re
from itertools import groupby
from pathlib import Path

from custom_components.homelife import snowman
from custom_components.homelife.choice import LEISURE_ACTIVITIES
from custom_components.homelife.planner.round import EVENTS
from custom_components.homelife.planner.shared import SHARED_STEPS, SOLO_STEPS

PACKAGE = Path(__file__).resolve().parents[3] / "custom_components" / "homelife"
FRONTEND = PACKAGE / "frontend"


def _proposals():
    """Literal activities of Proposal(rule, activity, ...) and its keyword form."""
    for path in (PACKAGE / "planner" / "rules").glob("*.py"):
        for call in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Name):
                continue
            if call.func.id != "Proposal":
                continue
            args = call.args[1:2] + [
                k.value for k in call.keywords if k.arg == "activity"
            ]
            for arg in args:
                if isinstance(arg, ast.Constant) and isinstance(arg.value, str):
                    yield arg.value


def test_server_activities_reach_the_label_catalog():
    labels = set(
        re.findall(
            r"\bact_(\w+)\s*:", (FRONTEND / "strings.js").read_text(encoding="utf-8")
        )
    )
    steps = {step for pairs in SHARED_STEPS.values() for pair in pairs for step in pair}
    steps.update(step for solo in SOLO_STEPS.values() for step in solo)
    expected = set(LEISURE_ACTIVITIES.values()) | set(_proposals())
    expected.update(f"shared_{step}" for step in steps)
    assert not (missing := expected - labels), f"strings.js: {sorted(missing)}"


def _events():
    for event in EVENTS:
        name = (
            event.name if hasattr(event, "name") else event.__name__.rsplit(".", 1)[1]
        )
        yield name, event.MAT, event.STEPS, getattr(event, "ALONE", ())
    # The paired replay shows each run of identical building steps only once.
    pairs = [pair for pair, _ in groupby(snowman.PAIR_STEPS)]
    yield snowman.KIND, snowman.KIND, pairs, snowman.SOLO_STEPS


def test_every_scheduled_event_has_its_own_replay():
    # shared(piece, room, steps, alone, extra) uses JSON literals for the first four
    # arguments. Read only those, without executing JavaScript in the HA test suite.
    source = (FRONTEND / "memory-replay.js").read_text(encoding="utf-8")
    decoder = json.JSONDecoder()
    for name, piece, pairs, solo in _events():
        match = re.search(rf"\b{re.escape(name)}:\s*shared\(", source)
        label = f"memory-replay.js: SHARED_STAGES.{name}"
        assert match, label
        rest = source[match.end() :]
        args = []
        for _ in range(4):
            value, end = decoder.raw_decode(rest.lstrip())
            args.append(value)
            rest = rest.lstrip()[end:].lstrip(" \r\n,\t")
        assert args[0] == piece, label
        assert args[2] == [list(pair) for pair in pairs], label
        assert (args[3] or []) == list(solo), label
