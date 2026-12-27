"""The decision code may only get smaller (docs/RESIDENT-PLANNER-DESIGN.md §4).

``DECIDER_LINES`` is the length of ``_evaluate_all`` today. A change that shortens the
function lowers it with it; one that needs it raised belongs in a rule instead.
"""

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PACKAGE = ROOT / "custom_components" / "homelife"
DECIDER_LINES = 4058
# How much shorter it may get before the limit has to come down with it.
SLACK = 30
FUNCTION_LINES = 150
FILE_LINES = 600


def _functions(path):
    return [
        (node.name, node.end_lineno - node.lineno + 1)
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef)
    ]


def too_long(folder):
    """What under ``folder`` is over a limit, as ``file[:function] lines`` strings."""
    found = []
    for path in sorted(folder.rglob("*.py")):
        lines = len(path.read_text(encoding="utf-8").splitlines())
        if lines > FILE_LINES:
            found.append(f"{path.name} {lines}")
        found += [
            f"{path.name}:{name} {length}"
            for name, length in _functions(path)
            if length > FUNCTION_LINES
        ]
    return found


def test_the_decision_function_only_gets_shorter():
    lengths = dict(_functions(PACKAGE / "room_snapshot.py"))
    # Once PLAN-10 deletes it, this test goes with it.
    length = lengths["_evaluate_all"]
    assert length <= DECIDER_LINES, "move the new code into a rule"
    assert length > DECIDER_LINES - SLACK, f"lower DECIDER_LINES to {length}"


def test_the_planner_stays_in_small_pieces():
    assert too_long(PACKAGE / "planner") == []


def test_long_functions_and_files_are_seen(tmp_path):
    (tmp_path / "long.py").write_text(
        "def rule():\n" + "    pass\n" * FUNCTION_LINES + "\n" * FILE_LINES
    )
    assert too_long(tmp_path) == [
        f"long.py {FUNCTION_LINES + FILE_LINES + 1}",
        f"long.py:rule {FUNCTION_LINES + 1}",
    ]
