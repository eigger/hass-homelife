#!/usr/bin/env python3
"""Play the same homes on two commits and show where they first differ.

``scripts/compare_plans.py <base commit>`` compares ``custom_components`` of that commit
with the working tree's, both driven by the working tree's tests (the scenes of
``tests/components/homelife/plan_scenes.py``): what every panel would read and what
would be saved, resident by resident and tick by tick. ``--quick`` plays a sample in
under a minute. ``--shard N/COUNT`` plays a part; ``--report DIR`` then joins the
``--coverage`` files of the parts and checks that every deciding line was run.
"""

import argparse
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
from itertools import zip_longest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import planner_map  # noqa: E402

ROOT = planner_map.ROOT
TRACE = "tests/components/homelife/plan_trace.py"
DECIDING = ("activity", "room", "furniture")

# Deciding lines no scene gets to, by the text of the line and its condition, with why.
# Each is a fallback for a seat or a station somebody else has by then. None is proved
# dead: whoever moves one compares it by a test of its own.
UNREACHED: dict[tuple[str, str], str] = {
    (
        "target_item = next((item for item in room_items if item.kind in ('bed', 'so…",
        "activity == 'nap' and (seats.full(target_item, member.id) or (target_item.k…",
    ): "a pet or robot napping at a taken seat: theirs is chosen free before this",
    (
        "target_item = None",
        "coffee_stage == 'sip' and (beside_machine := next((i for i in room_items if…",
    ): "a cup with no seat while somebody else has the machine",
    (
        "activity, target_item, coffee_stage = (feelings.DRINK_ACTIVITY, None, None)",
        "not (coffee_stage == 'sip' and (beside_machine := next((i for i in room_ite…",
    ): "marked defensive in the code: brewing with no free machine",
    (
        "activity, target_item = ('rest', None)",
        "seats.full(target_item, member.id)",
    ): "a bowl or tank taken after its job was drawn from the free ones",
    (
        "activity = 'snack'",
        "activity == 'cook' and target_item.kind == 'dining_table' and (not reaction…",
    ): "a meal's cooking is already a snack at the table before it gets here",
}


def export(tree, *, commit=None, source=ROOT):
    """A tree to run: that code with this tree's tests."""
    tree.mkdir(parents=True)
    if commit:
        archive = subprocess.run(
            ["git", "-C", str(ROOT), "archive", commit, "custom_components"],
            check=True,
            capture_output=True,
        ).stdout
        with tarfile.open(fileobj=io.BytesIO(archive)) as packed:
            packed.extractall(tree, filter="data")
    else:
        shutil.copytree(
            source / "custom_components",
            tree / "custom_components",
            ignore=shutil.ignore_patterns("__pycache__"),
        )
    shutil.copytree(
        ROOT / "tests", tree / "tests", ignore=shutil.ignore_patterns("__pycache__")
    )
    for name in ("pyproject.toml", "pytest.ini"):
        if (ROOT / name).is_file():
            shutil.copy(ROOT / name, tree / name)


def deciding_lines(tree):
    """File -> the lines of ``tree`` that set an activity, a room or furniture."""
    lines = {}
    for site in planner_map.sites(tree):
        if site.kind in DECIDING:
            lines.setdefault(site.path, set()).add(site.line)
    return {path: sorted(found) for path, found in lines.items()}


def command(workers):
    args = [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider"]
    args += ["--timeout=0", TRACE]
    return [*args, "-n", str(workers), "--dist", "worksteal"] if workers > 1 else args


def start(tree, out, *, workers, env):
    out.mkdir(parents=True, exist_ok=True)
    log = (out / "pytest.log").open("w")
    process = subprocess.Popen(
        command(workers),
        cwd=tree,
        env={**os.environ, "PLAN_OUT": str(out), "PYTHONHASHSEED": "0", **env},
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    return process, log


def play(sides, *, workers, env, covered=None):
    """Run both trees at once; ``covered`` is the file of lines to watch on the base."""
    running = {}
    for name, (tree, out) in sides.items():
        extra = {"PLAN_COVER": str(covered)} if covered and name == "base" else {}
        running[name] = start(tree, out, workers=workers, env={**env, **extra})
    failed = []
    for name, (process, log) in running.items():
        process.wait()
        log.close()
        if process.returncode:
            tail = Path(log.name).read_text().splitlines()[-40:]
            failed.append(f"{name} did not run:\n" + "\n".join(tail))
    if failed:
        raise SystemExit("\n".join(failed))


def first_difference(base, head):
    """(scene, tick, part) of the first tick that differs, scene by scene, or None."""
    names = sorted(
        {p.name for p in base.glob("*.jsonl")} | {p.name for p in head.glob("*.jsonl")}
    )
    if not names:
        raise SystemExit("no scene was played")
    for name in names:
        files = [side / name for side in (base, head)]
        if not all(f.is_file() for f in files):
            return name, 0, "the scene is missing on one side"
        with files[0].open() as old, files[1].open() as new:
            for tick, (a, b) in enumerate(zip_longest(old, new)):
                if a == b:
                    continue
                if a is None or b is None:
                    return name, tick, "one side played fewer ticks"
                a, b = json.loads(a), json.loads(b)
                # The same parts in another order are not a difference.
                if a != b:
                    keys = sorted(a.keys() | b.keys())
                    part = next(k for k in keys if a.get(k) != b.get(k))
                    return name, tick, part
    return None


def first_value(a, b, path=""):
    """(path, one value, the other) of the first place two parts differ."""
    if isinstance(a, dict) and isinstance(b, dict):
        for key in sorted(a.keys() | b.keys()):
            if a.get(key, "<absent>") != b.get(key, "<absent>"):
                return first_value(
                    a.get(key, "<absent>"), b.get(key, "<absent>"), f"{path}.{key}"
                )
    if isinstance(a, list) and isinstance(b, list):
        for index, (x, y) in enumerate(zip(a, b, strict=False)):
            if x != y:
                return first_value(x, y, f"{path}[{index}]")
        if len(a) != len(b):
            return f"{path} length", len(a), len(b)
    return path, a, b


def explain(sides, found, work, env):
    """Play the one scene again, both sides, and show the two values."""
    env = {k: v for k, v in env.items() if k != "PLAN_SHARD"}
    name, tick, part = found
    scene = name.removesuffix(".jsonl")
    lines = [f"first difference: scene {scene}, tick {tick}, {part}"]
    if part.startswith(("screen ", "saved ")):
        # File names keep the scene name with "/" as "_"; no scene name holds "_".
        again = {
            side: (tree, work / f"again-{side}") for side, (tree, _) in sides.items()
        }
        play(
            again,
            workers=1,
            env={**env, "PLAN_ONLY": scene.replace("_", "/"), "PLAN_DUMP": str(tick)},
        )
        dumps = {
            s: json.loads((o / "dump.json").read_text()) for s, (_, o) in again.items()
        }
        where, old, new = first_value(
            dumps["base"].get(part, "<absent>"), dumps["head"].get(part, "<absent>")
        )
        if old == new:
            lines.append("  playing it again alone did not differ: not deterministic?")
        else:
            lines += [f"  at {where or '.'}", f"  base: {old!r}", f"  head: {new!r}"]
    return "\n".join(line[:400] for line in lines)


# What the scenes must go on showing. Running every deciding line does not mean a
# scene gets as far as what it decides: a home nobody watches starts no machine.
SHOWN = frozenset(
    re.findall(
        r"\w+",
        """
    admire airflow answer_door bathe charge chase_vacuum check_batteries check_mail
    check_meter check_panel coffee cold_rest computer cook create
    dance_together device_start drink eat_bowl enjoy_mist family_away
    family_leave family_return empty_tank flee_vacuum fold_laundry fresh_air greet
    groom hot_rest laundry load_dishwasher look_calendar mirror music nap
    outing_away outing_prepare outing_return peek_fridge pet_alert pet_bask
    pet_breeze pet_groove pet_watch_tv pet_welcome play read refill_bowl refill_water
    rest safety_look shower sit sleep snack stuffy sweep take_umbrella
    tired_rest toilet tv unload_dishes unload_laundry vacuum vacuum_help
    wake_alarm warm_hands wash wash_dishes watch_machine water_plant
    welcome_home window
    """,
    )
)


def report_coverage(tree, hit, seen):
    """Every deciding line was run, or is in ``UNREACHED``; no entry there is stale.

    Every activity in ``SHOWN`` was on a screen.
    """
    sites = [s for s in planner_map.sites(tree) if s.kind in DECIDING]
    missed = [s for s in sites if f"{s.path}:{s.line}" not in hit]
    unknown = [s for s in missed if (s.text, s.condition) not in UNREACHED]
    stale = UNREACHED.keys() - {(s.text, s.condition) for s in missed}
    total = {(s.path, s.line) for s in sites}
    run = total - {(s.path, s.line) for s in missed}
    print(f"deciding lines run: {len(run)} of {len(total)}")
    for site in missed:
        why = UNREACHED.get((site.text, site.condition), "NOT EXPLAINED")
        print(f"  not run: {site.path}:{site.line} {site.kind}: {why}")
    for text, condition in stale:
        print(f"  listed in UNREACHED but not found unrun: {text}  if {condition}")
    for site in unknown:
        print(f"  add a scene or a reason: {site.text}  if {site.condition}")
    gone = sorted(SHOWN - seen)
    if gone:
        print(f"  no scene shows any more: {', '.join(gone)}")
    return not unknown and not stale and not gone


def hits(folder, kind="hit"):
    return {
        line
        for file in folder.rglob(f"{kind}-*.json")
        for line in json.loads(file.read_text())
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("base", nargs="?", help="the commit to compare with")
    parser.add_argument("--base-dir", type=Path, help="a tree instead of a commit")
    parser.add_argument("--head-dir", type=Path, default=ROOT)
    parser.add_argument("--quick", action="store_true")
    parser.add_argument("--shard", metavar="N/COUNT")
    parser.add_argument("--only", help="scene names, comma separated")
    parser.add_argument("--coverage", type=Path, help="write the lines run here")
    parser.add_argument("--report", type=Path, help="check the joined coverage files")
    parser.add_argument(
        "--workers", type=int, default=max(1, (os.cpu_count() or 2) // 2)
    )
    args = parser.parse_args(argv)
    if not args.base and not args.base_dir:
        parser.error("name a base commit or --base-dir")
    with tempfile.TemporaryDirectory(prefix="plan-") as folder:
        work = Path(folder)
        export(
            work / "base",
            commit=None if args.base_dir else args.base,
            source=args.base_dir,
        )
        if args.report:
            hit, seen = hits(args.report), hits(args.report, "seen")
            return 0 if report_coverage(work / "base", hit, seen) else 1
        export(work / "head", source=args.head_dir)
        covered = work / "lines.json"
        covered.write_text(json.dumps(deciding_lines(work / "base")))
        env = {}
        if args.quick:
            env["PLAN_QUICK"] = "1"
        if args.shard:
            env["PLAN_SHARD"] = args.shard
        if args.only:
            env["PLAN_ONLY"] = args.only
        sides = {name: (work / name, work / f"out-{name}") for name in ("base", "head")}
        play(sides, workers=args.workers, env=env, covered=covered)
        outs = [sides["base"][1], sides["head"][1]]
        hit, seen = hits(outs[0]), hits(outs[0], "seen")
        if args.coverage:
            args.coverage.mkdir(parents=True, exist_ok=True)
            part = (args.shard or "all").replace("/", "-of-")
            for kind, found in (("hit", hit), ("seen", seen)):
                path = args.coverage / f"{kind}-{part}.json"
                path.write_text(json.dumps(sorted(found)))
        played = len(list(outs[0].glob("*.jsonl")))
        ticks = sum(len(f.read_text().splitlines()) for f in outs[0].glob("*.jsonl"))
        print(f"{played} scenes, {ticks} ticks")
        spent = [
            sum(float(f.read_text()) for f in out.glob("*.seconds")) for out in outs
        ]
        each = [1000 * seconds / max(ticks, 1) for seconds in spent]
        print(f"CPU per tick: base {each[0]:.2f} ms, head {each[1]:.2f} ms")
        found = first_difference(*outs)
        if found:
            print(explain(sides, found, work, env))
            return 1
        print("no difference")
        if not (args.quick or args.shard or args.only):
            return 0 if report_coverage(work / "base", hit, seen) else 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
