"""Server-owned creative projects. Only a committed assignment earns work time."""

from dataclasses import dataclass, field
from hashlib import sha256
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .apartment import Apartment, ResidentMember

SECOND = 1_000_000
HISTORY = 6
STORAGE_LIMIT = 48
FIELDS = ("writing", "art")
TOPICS = ("home", "morning", "evening")


@dataclass(frozen=True)
class Task:
    field: str
    minimum: int
    minutes: int
    result: str
    stages: tuple[str, str, str]
    furniture: str = "desk"


WRITING = ("notes", "draft", "proofread")
DRAWING = ("outline", "shade", "detail")
TASKS = {
    "memo": Task("writing", 0, 30, "text", WRITING),
    "diary": Task("writing", 10, 120, "text", WRITING),
    "story": Task("writing", 30, 360, "text", WRITING),
    "sketch": Task("art", 0, 30, "picture", DRAWING),
    "colored_pencil": Task("art", 10, 120, "picture", DRAWING),
    "watercolor": Task("art", 30, 360, "picture", DRAWING),
}


@dataclass
class Goal:
    id: str
    field: str
    kind: str
    topic: str
    cause: str
    started_at: float
    required_us: int
    progress_us: int = 0
    stage: str = "ready"
    desk: str | None = None
    reason: str | None = None
    # A non-null clock represents an assignment to this exact goal and desk.
    since_us: int | None = None
    settled_us: int = 0


@dataclass
class Creative:
    interest: dict[str, int]
    skill: dict[str, int]
    sequence: int = 0
    completed: int = 0
    recent: list[dict] = field(default_factory=list)
    learned: list[str] = field(default_factory=list)
    goal: Goal | None = None


def _eligible(member):
    return member.kind == "mori" or member.kind.startswith("person_")


def _affinity(member, area):
    return (
        1 if member.personality == {"writing": "calm", "art": "playful"}[area] else 0.5
    )


def _seed(key):
    return int.from_bytes(sha256(key.encode()).digest()[:6], "big")


def _number(value, default=0, limit=100):
    return min(limit, max(0, value)) if type(value) is int else default


def _time(value):
    return type(value) in (int, float) and 0 <= value < 1e12


def _mapping(value):
    return value if isinstance(value, dict) else {}


def _items(value):
    return value if isinstance(value, list) else []


def _stage(goal):
    index = min(2, goal.progress_us * 3 // goal.required_us)
    return TASKS[goal.kind].stages[index]


def restore(member: ResidentMember, raw) -> Creative:
    """Seed exactly once from personality and a small, capped habit contribution."""
    data = _mapping(raw)
    interest = {}
    skill = {}
    for area, habit in zip(FIELDS, ("read", "play"), strict=True):
        base = int(30 + 20 * _affinity(member, area))
        bonus = _number(member.habits.get(habit), limit=10)
        interest[area] = _number(_mapping(data.get("interest")).get(area), base + bonus)
        skill[area] = _number(_mapping(data.get("skill")).get(area))
    state = Creative(interest, skill)
    state.completed = _number(data.get("completed"), limit=10**15)
    state.sequence = max(state.completed, _number(data.get("sequence"), limit=10**15))
    for kind in _items(data.get("learned")):
        if isinstance(kind, str) and kind in TASKS and kind not in state.learned:
            state.learned.append(kind)
    for row in _items(data.get("recent"))[-HISTORY:]:
        kind = _mapping(row).get("kind")
        if (
            isinstance(kind, str)
            and kind in TASKS
            and row.get("topic") in TOPICS + ("bird",)
        ):
            sequence = _number(row.get("sequence"), limit=state.sequence)
            if sequence and not any(
                entry["sequence"] == sequence for entry in state.recent
            ):
                state.recent.append(
                    {"sequence": sequence, "kind": kind, "topic": row["topic"]}
                )

    saved = _mapping(data.get("goal"))
    kind = saved.get("kind")
    if not isinstance(kind, str) or kind not in TASKS:
        return state
    task = TASKS[kind]
    key = f"{member.id}:{state.sequence}"
    if (
        state.sequence <= state.completed
        or saved.get("id") != key
        or saved.get("topic") not in TOPICS + ("bird",)
        or not _time(saved.get("started_at"))
        or not isinstance(saved.get("cause"), str)
    ):
        return state
    required = (
        _number(saved.get("required_us"), limit=30 * 86400 * SECOND)
        or task.minutes * 60 * SECOND
    )
    goal = Goal(
        key,
        task.field,
        kind,
        saved["topic"],
        saved["cause"][:128],
        saved["started_at"],
        required,
    )
    goal.progress_us = _number(saved.get("progress_us"), limit=required)
    if goal.progress_us or saved.get("stage") != "ready":
        goal.stage = _stage(goal)
    if isinstance(saved.get("desk"), str):
        goal.desk = saved["desk"]
    if isinstance(saved.get("reason"), str):
        goal.reason = saved["reason"][:64]
    # Never restore a running clock. Only a new plan may restart it.
    goal.settled_us = _number(saved.get("settled_us"), limit=10**18)
    state.goal = goal
    return state


def _available(home, desk, task):
    item = home.furniture.get(desk)
    return item is not None and item.kind == task.furniture


def candidates(home: Apartment, member: ResidentMember, now: float, sightings=()):
    """Return (kind, topic, cause, weight) in stable order, without drawing."""
    if not _eligible(member):
        return []
    state = member.creative
    # Only the most recent confirmed observation counts, even on redelivery.
    bird = max(
        (
            (at, event)
            for event, resident, topic, at in sightings
            if resident == member.id
            and topic == "bird"
            and _time(at)
            and 0 <= now - at < 86400
        ),
        default=None,
    )
    recent = [TASKS[row["kind"]].field for row in state.recent]
    topics = {row["topic"] for row in state.recent[-2:]}
    busy = {
        r.creative.goal.desk
        for r in home.residents.values()
        if r.creative.goal and r.creative.goal.since_us is not None
    }
    result = []
    for kind, task in TASKS.items():
        area = task.field
        skill = state.skill[area]
        desks = {
            item.id for item in home.furniture.values() if item.kind == task.furniture
        }
        if skill < task.minimum or not desks:
            continue
        explore = 1 - recent.count(area) / HISTORY
        fit = 1 if desks - busy else 0.5
        score = (
            30 * state.interest[area] / 100
            + 15 * _affinity(member, area)
            + 15 * fit
            + 10 * skill / 100
            + 10 * explore
        )
        options = [(topic, "daily", 0.0) for topic in TOPICS]
        if bird and kind == "sketch":
            at, event = bird
            options.append(("bird", event, 1 - (now - at) / 86400))
        for topic, cause, experience in options:
            weight = score + 20 * experience
            if recent[-1:] == [area]:
                weight *= 0.6
            if topic in topics:
                weight *= 0.3
            result.append((kind, topic, cause, weight))
    return result


def choose(
    home: Apartment, member: ResidentMember, now: float, sightings=()
) -> Goal | None:
    """Commit a single draw. Seat availability is checked separately by the planner."""
    state = member.creative
    if not _eligible(member):
        return None
    if state.goal or not _time(now):
        return state.goal
    options = candidates(home, member, now, sightings)
    if not options:
        return None
    state.sequence += 1
    key = f"{member.id}:{state.sequence}"
    pick = _seed(key) / 2**48 * sum(option[-1] for option in options)
    for option in options:
        pick -= option[-1]
        if pick < 0:
            break
    kind, topic, cause, _ = option
    task = TASKS[kind]
    state.goal = Goal(
        key, task.field, kind, topic, cause, now, task.minutes * 60 * SECOND
    )
    return state.goal


def project_view(member):
    """Expose only card and scene data, keeping clocks and history private."""
    if not _eligible(member):
        return None
    state = member.creative
    goal = state.goal
    return {
        "interest": dict(state.interest),
        "unlocked": [
            kind
            for kind, task in TASKS.items()
            if task.minimum and state.skill[task.field] >= task.minimum
        ],
        "last": state.recent[-1]["kind"] if state.recent else None,
        "goal": {
            "kind": goal.kind,
            "topic": goal.topic,
            "stage": goal.stage,
            "desk": goal.desk,
            "reason": goal.reason,
        }
        if goal
        else None,
    }


def work_turn(home, member, now, turn, turn_start):
    """One deterministic offer per leisure turn, including after completion."""
    if not _eligible(member) or _seed(f"leisure:{member.id}:{turn}") % 100 >= 45:
        return False
    state = member.creative
    goal = state.goal
    if goal and goal.since_us is not None:
        return goal.progress_us + round(now * SECOND) - goal.since_us < goal.required_us
    last = home.works.get(f"{member.id}:{state.completed}")
    return not last or last["created_at"] < turn_start


def _record(state, work):
    """Replay the absolute post-completion value, never an additive reward."""
    if work["sequence"] <= state.completed:
        return
    kind = work["kind"]
    area = TASKS[kind].field
    state.skill[area] = max(state.skill[area], work["skill_after"])
    if kind not in state.learned:
        state.learned.append(kind)
    if not any(row["sequence"] == work["sequence"] for row in state.recent):
        entry = {"sequence": work["sequence"], "kind": kind, "topic": work["topic"]}
        state.recent = (state.recent + [entry])[-HISTORY:]
    state.completed = work["sequence"]
    state.sequence = max(state.sequence, state.completed)


def display_slots(home):
    occupied = {work["display"] for work in home.works.values()}
    return [
        item.id
        for item in home.furniture.values()
        if item.kind == "desk" and item.id not in occupied
    ]


def tidy_works(home):
    """Release lost displays and return evicted works for the household journal."""
    ordinary = []
    for work in home.works.values():
        if not _available(home, work["display"], TASKS[work["kind"]]):
            work["display"] = None
        if not work["display"] and not (
            work["first"] and work["author"] in home.residents
        ):
            ordinary.append(work)
    ordinary.sort(key=lambda work: (work["created_at"], work["id"]))
    return [home.works.pop(work["id"]) for work in ordinary[:-STORAGE_LIMIT]]


def _finish(home, member, goal, at):
    state = member.creative
    reward = 2 if goal.kind in state.learned else 4
    work = home.works.setdefault(
        goal.id,
        {
            "id": goal.id,
            "sequence": state.sequence,
            "author": member.id,
            "name": member.name,
            "created_at": at,
            "kind": goal.kind,
            "result": TASKS[goal.kind].result,
            "topic": goal.topic,
            "cause": goal.cause,
            "version": 1,
            "seed": _seed("work:" + goal.id),
            "first": state.completed == 0,
            "display": next(iter(display_slots(home)), None)
            if home.auto_display
            else None,
            "skill_after": min(100, state.skill[goal.field] + reward),
        },
    )
    _record(state, work)
    state.goal = None


def commit(
    home: Apartment,
    member: ResidentMember,
    now: float,
    goal_id: str | None = None,
    desk: str | None = None,
    reason="idle",
) -> None:
    """Settle the previous assignment before accepting the next confirmed plan."""
    goal = member.creative.goal
    if not goal or not _time(now):
        return
    stamp = max(round(now * SECOND), goal.settled_us, round(goal.started_at * SECOND))
    goal.settled_us = stamp
    if goal.since_us is not None:
        remaining = goal.required_us - goal.progress_us
        if stamp - goal.since_us >= remaining:
            _finish(home, member, goal, (goal.since_us + remaining) / SECOND)
            return
        goal.progress_us += stamp - goal.since_us
    goal.since_us = None
    if (
        goal_id == goal.id
        and _eligible(member)
        and _available(home, desk, TASKS[goal.kind])
    ):
        goal.since_us = stamp
        goal.desk = desk
        goal.reason = None
        goal.stage = _stage(goal)
    else:
        goal.reason = reason
        if goal.progress_us:
            goal.stage = _stage(goal)
        if not any(
            item.kind == TASKS[goal.kind].furniture for item in home.furniture.values()
        ):
            goal.reason = "missing_desk"
        if goal.desk and not _available(home, goal.desk, TASKS[goal.kind]):
            goal.desk = None
            goal.reason = "missing_desk"


def restore_works(home: Apartment, raw) -> None:
    """Repair interrupted completions and dangling references without changing the house."""
    occupied = set()
    for key, value in _mapping(raw).items():
        work = _mapping(value)
        kind = work.get("kind")
        author = work.get("author")
        sequence = _number(work.get("sequence"), limit=10**15)
        if (
            not isinstance(kind, str)
            or kind not in TASKS
            or not sequence
            or not isinstance(author, str)
            or key != f"{author}:{sequence}"
            or not _time(work.get("created_at"))
            or not isinstance(work.get("name"), str)
            or work.get("topic") not in TOPICS + ("bird",)
            or not isinstance(work.get("cause"), str)
        ):
            continue
        desk = work.get("display")
        if (
            not isinstance(desk, str)
            or desk in occupied
            or not _available(home, desk, TASKS[kind])
        ):
            desk = None
        else:
            occupied.add(desk)
        home.works[key] = {
            "id": key,
            "author": author,
            "sequence": sequence,
            "kind": kind,
            "name": work["name"],
            "created_at": work["created_at"],
            "topic": work["topic"],
            "cause": work["cause"][:128],
            "display": desk,
            "result": TASKS[kind].result,
            "version": _number(work.get("version"), 0, 2**31 - 1),
            "seed": _number(work.get("seed"), _seed("work:" + key), 2**48 - 1),
            "skill_after": _number(work.get("skill_after")),
        }
    protected = set()
    for work in sorted(home.works.values(), key=lambda row: row["sequence"]):
        author = work["author"]
        work["first"] = author not in protected and (
            work["sequence"] == 1 or raw[work["id"]].get("first") is True
        )
        protected.add(author)
        if member := home.residents.get(work["author"]):
            _record(member.creative, work)
    for member in home.residents.values():
        state = member.creative
        goal = state.goal
        if not goal:
            continue
        if state.sequence <= state.completed:
            state.goal = None
        elif goal.desk and not _available(home, goal.desk, TASKS[goal.kind]):
            goal.desk = None
            goal.reason = "missing_desk"
