"""Keep the planner small (docs/RESIDENT-PLANNER-DESIGN.md §5)."""

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
PACKAGE = ROOT / "custom_components" / "homelife"
SNAPSHOT_LINES = 1500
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


def test_snapshot_stays_out_of_planning():
    path = PACKAGE / "room_snapshot.py"
    assert "_evaluate_all" not in dict(_functions(path))
    assert len(path.read_text(encoding="utf-8").splitlines()) <= SNAPSHOT_LINES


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
