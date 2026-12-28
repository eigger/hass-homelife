"""The two tools of the planner work: ``scripts/planner_map.py`` and ``compare_plans.py``."""

import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))

import compare_plans  # noqa: E402
import planner_map  # noqa: E402

SOURCE = """
class Mixin:
    def _evaluate_all(self, members):
        for member in members:
            activity = "rest"
            if member.tired:
                activity, target_item = "nap", member.bed
                self._naps[member.id] = True
            plan.update(activity=activity)
            member.mood = 1
            self._seen.add(member.id)
"""


def _tree(tmp_path, source):
    package = tmp_path / "custom_components" / "homelife"
    package.mkdir(parents=True)
    (package / "room_snapshot.py").write_text(source)
    return tmp_path


def test_the_map_finds_what_decides_and_what_writes(tmp_path):
    found = planner_map.sites(_tree(tmp_path, SOURCE))
    lines = {(site.line, site.kind) for site in found}
    assert lines == {
        (5, "activity"),
        (7, "activity"),
        (7, "furniture"),
        (8, "state"),
        (9, "activity"),
        (10, "state"),
        (11, "state"),
    }
    assert [s.line for s in found if "nap" in s.words] == [7, 7]


def test_the_map_follows_a_resident_turn(tmp_path):
    source = (
        SOURCE
        + "        turn.current_room_id = room\n        turn.activity, turn.target_item = choice\n"
    )
    found = planner_map.sites(_tree(tmp_path, source))
    assert {(s.line, s.kind) for s in found if s.line > 11} == {
        (12, "room"),
        (13, "activity"),
        (13, "furniture"),
    }


def test_map_cli_reads_older_trees(tmp_path, capsys):
    root = _tree(tmp_path, SOURCE)
    planner_map.main(["--root", str(root)])
    assert "## sections of _evaluate_all" in capsys.readouterr().out
    # During migration decide.py held only the rule dispatcher.
    folder = root / planner_map.PLANNER
    folder.mkdir()
    (folder / "decide.py").write_text("def first(): pass")
    planner_map.main(["--root", str(root)])
    output = capsys.readouterr().out
    assert "## sections of _evaluate_all" in output
    assert "for member" in output


def test_the_map_reads_the_real_decision_function():
    kinds = [site.kind for site in planner_map.sites()]
    assert kinds.count("activity") > 40
    assert planner_map.sections()


def test_the_first_difference_is_named(tmp_path):
    for side, value in (("base", "1"), ("head", "2")):
        (tmp_path / side).mkdir()
        (tmp_path / side / "a_b.jsonl").write_text(
            json.dumps({"saved x": "0"}) + "\n" + json.dumps({"saved x": value}) + "\n"
        )
    sides = (tmp_path / "base", tmp_path / "head")
    assert compare_plans.first_difference(*sides) == ("a_b.jsonl", 1, "saved x")
    assert compare_plans.first_difference(sides[0], sides[0]) is None
    assert compare_plans.first_value(
        {"a": [{"activity": "nap"}]}, {"a": [{"activity": "sleep"}]}
    ) == (".a[0].activity", "nap", "sleep")


def test_a_changed_rule_is_found_in_the_scenes(tmp_path):
    shutil.copytree(
        ROOT / "custom_components",
        tmp_path / "custom_components",
        ignore=shutil.ignore_patterns("__pycache__", "frontend"),
    )
    with (tmp_path / "custom_components/homelife/routine.py").open("a") as routine:
        # Everybody is starving: the plans cannot be the same.
        routine.write(
            "\n\n_advance = advance_needs\n\n\n"
            "def advance_needs(member, *args, **kwargs):\n"
            "    _advance(member, *args, **kwargs)\n"
            "    member.hunger = 5\n"
        )
    run = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts/compare_plans.py"),
            "--base-dir",
            str(ROOT),
            "--head-dir",
            str(tmp_path),
            "--quick",
            "--only",
            "lived/0",
        ],
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert run.returncode == 1, run.stdout + run.stderr
    assert "first difference: scene lived_0, tick" in run.stdout
    assert "  base: " in run.stdout
