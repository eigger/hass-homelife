#!/usr/bin/env python3
"""Where the planner decides an activity, a room or a piece of furniture, and writes state.

``scripts/planner_map.py [--activity NAME] [--sites | --state]`` prints, with line
numbers, the sections of the decision function, every place that sets one of the three,
and every write to a resident or the runtime. The move table of
docs/RESIDENT-PLANNER-AGENT.md starts from this. Only the standard library is used.
"""

import argparse
import ast
import io
import tokenize
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKAGE = Path("custom_components/homelife")
# The function that decides; the rules that move out of it live under PLANNER.
DECIDER = (PACKAGE / "room_snapshot.py", "_evaluate_all")
PLANNER = PACKAGE / "planner"

# Name set -> what it decides.
SET_NAMES = {
    "activity": "activity",
    "current_room_id": "room",
    "room_id": "room",
    "target_item": "furniture",
    "furniture_id": "furniture",
    "target_id": "furniture",
}
# ``room_id`` is an ordinary local inside the decision function, so only the keys of a
# view or a proposal count for it.
LOCAL_NAMES = {"activity", "current_room_id", "target_item"}
MUTATORS = {
    "add", "append", "appendleft", "clear", "discard", "extend", "insert", "pop",
    "popitem", "remove", "setdefault", "update",
}  # fmt: skip
STATE_ROOTS = {"self", "home", "member"}
SHOWN = 76


@dataclass(frozen=True)
class Site:
    """One place that decides something or writes state."""

    path: str
    line: int
    kind: str  # activity, room, furniture or state
    function: str
    text: str
    condition: str
    # Every string in the value and the conditions around it, to filter by activity.
    words: frozenset


def _short(node, width=SHOWN):
    text = " ".join(ast.unparse(node).split())
    return text if len(text) <= width else f"{text[: width - 1]}…"


def _strings(node):
    return {
        n.value
        for n in ast.walk(node)
        if isinstance(n, ast.Constant) and isinstance(n.value, str)
    }


def _root(node):
    while isinstance(node, (ast.Attribute, ast.Subscript, ast.Call)):
        node = node.func if isinstance(node, ast.Call) else node.value
    return node.id if isinstance(node, ast.Name) else None


def _decides(target):
    """What setting ``target`` decides, or None."""
    if (
        isinstance(target, ast.Attribute)
        and isinstance(target.value, ast.Name)
        and target.value.id == "turn"
        and target.attr in LOCAL_NAMES
    ):
        return SET_NAMES[target.attr]
    if isinstance(target, ast.Name):
        return SET_NAMES[target.id] if target.id in LOCAL_NAMES else None
    if isinstance(target, ast.Subscript) and isinstance(target.slice, ast.Constant):
        return SET_NAMES.get(target.slice.value)
    return None


def _flat(target):
    if isinstance(target, (ast.Tuple, ast.List)):
        for item in target.elts:
            yield from _flat(item)
    else:
        yield target.value if isinstance(target, ast.Starred) else target


def _found(node):
    """(line, kind) of what one statement or call sets."""
    if isinstance(node, (ast.Assign, ast.AnnAssign, ast.AugAssign)):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        if isinstance(node, ast.AnnAssign) and node.value is None:
            return
        for target in (t for group in targets for t in _flat(group)):
            if kind := _decides(target):
                yield node.lineno, kind
            elif isinstance(target, (ast.Attribute, ast.Subscript)) and (
                _root(target) in STATE_ROOTS
            ):
                yield node.lineno, "state"
    elif isinstance(node, ast.Delete):
        if any(_root(t) in STATE_ROOTS for t in node.targets):
            yield node.lineno, "state"
    elif isinstance(node, ast.Call):
        # ``plan.update(activity=...)`` and ``Proposal(activity=...)``.
        for keyword in node.keywords:
            proposed = keyword.arg in ("room_id", "target_id")
            if keyword.arg in ("activity", "current_room_id", "room_id", "target_id"):
                if proposed and _short(node.func) != "Proposal":
                    continue
                yield keyword.value.lineno, SET_NAMES[keyword.arg]
        func = node.func
        if (
            isinstance(func, ast.Attribute)
            and func.attr in MUTATORS
            and isinstance(func.value, (ast.Attribute, ast.Subscript))
            and _root(func.value) in STATE_ROOTS
        ):
            yield node.lineno, "state"


def _walk(node, function, conditions, out, path):
    """Every site below ``node``, with the conditions it is under."""
    if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
        function = node.name
    for line, kind in _found(node):
        words = _strings(node)
        for condition in conditions:
            words |= _strings(condition)
        out.append(
            Site(
                path,
                line,
                kind,
                function,
                _short(node),
                _short(conditions[-1]) if conditions else "",
                frozenset(words),
            )
        )
    if isinstance(node, (ast.If, ast.While)):
        _walk(node.test, function, conditions, out, path)
        for child in node.body:
            _walk(child, function, (*conditions, node.test), out, path)
        negated = ast.UnaryOp(ast.Not(), node.test)
        for child in node.orelse:
            _walk(child, function, (*conditions, negated), out, path)
        return
    for child in ast.iter_child_nodes(node):
        _walk(child, function, conditions, out, path)


def _functions(tree):
    return {
        n.name: n
        for n in ast.walk(tree)
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))
    }


def deciding_files(root):
    """The files that decide: the big function's, and whatever has moved out of it."""
    files = [root / DECIDER[0]]
    files += sorted((root / PLANNER).rglob("*.py"))
    return [file for file in files if file.is_file()]


def sites(root=ROOT):
    """Every site of the decision code under ``root``, in file and line order."""
    out = []
    for file in deciding_files(root):
        tree = ast.parse(file.read_text(encoding="utf-8"))
        path = str(file.relative_to(root))
        if file == root / DECIDER[0]:
            # Only the decision function of this file, not what else it holds.
            tree = _functions(tree).get(DECIDER[1])
            if tree is None:
                continue
        _walk(tree, "", (), out, path)
    return sorted(set(out), key=lambda s: (s.path, s.line, s.kind))


def sections(root=ROOT):
    """(first line, last line, what it is) of the top level of the decision function.

    Its member loop is opened, since nearly all of it is there.
    """
    file = root / DECIDER[0]
    source = file.read_text(encoding="utf-8")
    function = _functions(ast.parse(source)).get(DECIDER[1])
    if function is None:
        return []
    comments = {
        token.start[0]: token.string.lstrip("# ")
        for token in tokenize.generate_tokens(io.StringIO(source).readline)
        if token.type == tokenize.COMMENT
    }

    def label(node):
        line = node.lineno - 1
        said = []
        while line in comments:
            said.insert(0, comments[line])
            line -= 1
        return said[0] if said else None

    out = []

    def add(body):
        for node in body:
            if isinstance(node, ast.For) and node.end_lineno - node.lineno > 300:
                out.append((node.lineno, node.end_lineno, f"for {_short(node.target)}"))
                add(node.body)
                continue
            said = label(node)
            long = node.end_lineno - node.lineno >= 20
            if said is None and not long and out:
                out[-1] = (out[-1][0], node.end_lineno, out[-1][2])
                continue
            out.append((node.lineno, node.end_lineno, said or _short(node, 60)))

    add(function.body)
    return out


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--activity", help="only sites that name this activity")
    parser.add_argument("--root", type=Path, default=ROOT)
    only = parser.add_mutually_exclusive_group()
    only.add_argument("--sites", action="store_true", help="leave out sections, state")
    only.add_argument("--state", action="store_true", help="only the state writes")
    args = parser.parse_args(argv)
    found = sites(args.root)
    if args.activity:
        found = [s for s in found if args.activity in s.words]
    elif not args.sites and not args.state:
        print(f"## sections of {DECIDER[1]}")
        for first, last, what in sections(args.root):
            print(f"{first}-{last}  {what[:SHOWN]}")
    wanted = {"state"} if args.state else {"activity", "room", "furniture"}
    if args.activity or not (args.sites or args.state):
        wanted.add("state")
    path = None
    for site in found:
        if site.kind not in wanted:
            continue
        if site.path != path:
            path = site.path
            print(f"## {path}")
        where = f" [{site.function}]" if site.function not in ("", DECIDER[1]) else ""
        print(f"{site.line} {site.kind}{where}: {site.text}")
        if site.condition and site.kind != "state":
            print(f"    if {site.condition}")
    counts = {
        kind: sum(s.kind == kind for s in found)
        for kind in ("activity", "room", "furniture", "state")
    }
    print(" ".join(f"{kind}={count}" for kind, count in counts.items()))


if __name__ == "__main__":
    main()
