"""Server-owned resident projects. Only a committed assignment earns work time.

Writing and art leave gallery works in ``home.works``. Gardening and cooking leave
consumables in ``home.pantry``: a harvest can be reserved by one cooking goal, and
a dish keeps who grew and who cooked it until somebody eats it at an ordinary meal.
Music leaves a sheet of the finished song in ``home.works``, which its composer
then plays once for whoever is at home.
"""

from dataclasses import dataclass, field
from hashlib import sha256
from typing import TYPE_CHECKING

from . import kimjang, together

if TYPE_CHECKING:
    from .apartment import Apartment, ResidentMember

SECOND = 1_000_000
HISTORY = 6
STORAGE_LIMIT = 48
# Harvests and dishes are each capped on their own; the oldest unreserved one goes.
PANTRY_LIMIT = 8
PRODUCE_WEIGHT = 2
# A garden or kitchen project whose workplace left the home, or stayed dark, is
# given up after this.
LOST_AFTER = 86400
# Song sheets are kept apart from the 48 ordinary writings and pictures.
SONG_LIMIT = 12
# A finished song is played within a day, or not at all.
RECITAL_WITHIN = 86400
# What was heard on the turntable can colour a song for this long.
HEARD_MEMORY = 3 * 86400
# A first work still unfinished this long after it was begun takes every turn.
STALLED_AFTER = 43200
# Listening raises the interest in music, once a day, up to this level.
HEARD_INTEREST = 80
HARVEST_MEMORY = 3 * 86400
FIELDS = ("writing", "art", "gardening", "cooking", "music", "coding")
# Fields whose results are works in ``home.works``.
GALLERY = ("writing", "art", "music", "coding")
# Fields worked at the desk. The others need their own furniture, and are given up
# when it is gone or stays dark for a day.
DESK = ("writing", "art")
INSTRUMENTS = ("piano", "guitar")
TOPICS = ("home", "morning", "evening")
SEASONS = ("spring", "summer", "autumn", "winter")
WEATHERS = {
    "rainy": "rain",
    "pouring": "rain",
    "lightning-rainy": "rain",
    "snowy": "snow",
    "snowy-rainy": "snow",
    "sunny": "sunny",
}
SUBJECTS = (*TOPICS, "bird", *SEASONS, "rain", "snow", "sunny", "harvest", "record")
# Gardening and cooking have no subject to choose.
NO_SUBJECT = "daily"
STOVES = ("induction", "oven", "rice_cooker", "microwave", "toaster")


@dataclass(frozen=True)
class Task:
    field: str
    minimum: int
    minutes: int
    result: str
    stages: tuple[str, str, str]
    furniture: tuple[str, ...] = ("desk",)
    # A book needs more than skill; see together.py.
    book: bool = False


CODING = ("design", "coding", "debug")
WRITING = ("notes", "draft", "proofread")
DRAWING = ("outline", "shade", "detail")
GROWING = ("sowing", "watering", "harvesting")
COOKING = ("prep", "simmer", "plate")
PLANTER = ("planter_box",)
PRACTICING = ("sightread", "practice", "polish")
TASKS = {
    "memo": Task("writing", 0, 30, "text", WRITING),
    "diary": Task("writing", 10, 120, "text", WRITING),
    "story": Task("writing", 30, 360, "text", WRITING),
    "sketch": Task("art", 0, 30, "picture", DRAWING),
    "colored_pencil": Task("art", 10, 120, "picture", DRAWING),
    "watercolor": Task("art", 30, 360, "picture", DRAWING),
    "sprouts": Task("gardening", 0, 30, "harvest", GROWING, PLANTER),
    "herbs": Task("gardening", 10, 120, "harvest", GROWING, PLANTER),
    "tomatoes": Task("gardening", 30, 360, "harvest", GROWING, PLANTER),
    "simple_meal": Task("cooking", 0, 30, "dish", COOKING, STOVES),
    "new_menu": Task("cooking", 10, 60, "dish", COOKING, STOVES[:4]),
    "baking": Task("cooking", 30, 120, "dish", COOKING, ("oven",)),
    "picture_book": Task("writing", 30, 360, "text", WRITING, book=True),
    "recipe_book": Task("writing", 10, 120, "text", WRITING, book=True),
    "plant_study": Task("art", 10, 120, "picture", DRAWING, book=True),
    "utility": Task("coding", 0, 30, "software", CODING, ("computer",)),
    "mini_game": Task("coding", 10, 120, "software", CODING, ("computer",)),
    "app": Task("coding", 30, 360, "software", CODING, ("computer",)),
    "little_tune": Task("music", 0, 30, "score", PRACTICING, INSTRUMENTS),
    "waltz": Task("music", 10, 120, "score", PRACTICING, INSTRUMENTS),
    "nocturne": Task("music", 30, 360, "score", PRACTICING, INSTRUMENTS),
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
    # The reserved harvest of a cooking goal: {"id", "crop", "grower", "grower_name"}.
    ingredient: dict | None = None
    # When the last suitable workplace left the home (garden and kitchen only).
    lost_at: float | None = None
    # When darkness, or a yard nobody could go to, first held the project back (garden and kitchen only).
    dark_at: float | None = None
    # The two works and the friend a picture book is made from.
    sources: dict | None = None


@dataclass
class Creative:
    interest: dict[str, int]
    skill: dict[str, int]
    sequence: int = 0
    completed: int = 0
    recent: list[dict] = field(default_factory=list)
    learned: list[str] = field(default_factory=list)
    goal: Goal | None = None
    # Whether a gallery work was ever finished (its first one is protected).
    authored: bool = False
    finished_at: float = 0
    # The resident's latest own harvest: {"id", "crop", "at"}.
    harvest: dict | None = None
    # {"kind", "target", "made": completions since it was chosen}
    ambition: dict | None = None
    dreamed: list[str] = field(default_factory=list)
    # Local day ordinals of the last present given and received and the last lesson.
    gave_day: int | None = None
    got_day: int | None = None
    lesson_day: int | None = None
    # A finished song waiting to be played, or being played in one leisure turn:
    # {"work", "kind", "topic", "seed", "at", "turn", "spot"}
    recital: dict | None = None
    # The last record listened to: {"at", "day"}.
    heard: dict | None = None
    # A longer game can wait while the resident works away from the computer.
    draft: dict | None = None


def _eligible(member):
    return member.kind == "mori" or member.kind.startswith("person_")


def _affinity(member, area):
    favoured = {
        "writing": "calm",
        "art": "playful",
        "gardening": "calm",
        "cooking": "social",
        "music": "social",
        "coding": "playful",
    }
    return 1 if member.personality == favoured[area] else 0.5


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
    for area, habit in zip(
        FIELDS, ("read", "play", None, "cook", None, "computer"), strict=True
    ):
        base = int(30 + 20 * _affinity(member, area))
        bonus = _number(member.habits.get(habit), limit=10) if habit else 0
        interest[area] = _number(_mapping(data.get("interest")).get(area), base + bonus)
        skill[area] = _number(_mapping(data.get("skill")).get(area))
    state = Creative(interest, skill)
    state.completed = _number(data.get("completed"), limit=10**15)
    state.sequence = max(state.completed, _number(data.get("sequence"), limit=10**15))
    # Saves from before the garden and kitchen only ever completed gallery works.
    authored = data.get("authored")
    state.authored = (
        authored if isinstance(authored, bool) else bool(state.completed > 0)
    )
    if _time(data.get("finished_at")):
        state.finished_at = data["finished_at"]
    harvest = _mapping(data.get("harvest"))
    if (
        _is_crop(harvest.get("crop"))
        and _time(harvest.get("at"))
        and isinstance(harvest.get("id"), str)
    ):
        state.harvest = {key: harvest[key] for key in ("id", "crop", "at")}
    together.clean_state(
        state, data, {kind: task.field for kind, task in TASKS.items()}
    )
    state.recital = _clean_recital(data.get("recital"))
    heard = _mapping(data.get("heard"))
    if _time(heard.get("at")) and type(heard.get("day")) is int:
        state.heard = {"at": heard["at"], "day": heard["day"]}
    for kind in _items(data.get("learned")):
        if isinstance(kind, str) and kind in TASKS and kind not in state.learned:
            state.learned.append(kind)
    for row in _items(data.get("recent"))[-HISTORY:]:
        kind = _mapping(row).get("kind")
        if (
            isinstance(kind, str)
            and kind in TASKS
            and row.get("topic") in (*SUBJECTS, NO_SUBJECT)
        ):
            sequence = _number(row.get("sequence"), limit=state.sequence)
            if sequence and not any(
                entry["sequence"] == sequence for entry in state.recent
            ):
                state.recent.append(
                    {"sequence": sequence, "kind": kind, "topic": row["topic"]}
                )

    draft = _mapping(data.get("draft"))
    kind = draft.get("kind")
    if (
        isinstance(kind, str)
        and kind in TASKS
        and TASKS[kind].field == "coding"
        and draft.get("topic") in SUBJECTS
        and isinstance(draft.get("cause"), str)
        and _time(draft.get("started_at"))
    ):
        state.draft = dict(
            kind=kind,
            topic=draft["topic"],
            cause=draft["cause"][:128],
            started_at=draft["started_at"],
            progress_us=_number(
                draft.get("progress_us"), limit=TASKS[kind].minutes * 60 * SECOND - 1
            ),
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
        or saved.get("topic") not in (*SUBJECTS, NO_SUBJECT)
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
    ingredient = _mapping(saved.get("ingredient"))
    if task.field == "cooking" and isinstance(ingredient.get("id"), str):
        # Provenance is checked against the pantry once the whole home is read.
        goal.ingredient = {"id": ingredient["id"]}
    if _time(saved.get("lost_at")):
        goal.lost_at = saved["lost_at"]
    if _time(saved.get("dark_at")) and task.field not in DESK:
        goal.dark_at = saved["dark_at"]
    if kind == "picture_book":
        goal.sources = together.clean_sources(saved.get("sources"))
        if not goal.sources:
            return state
    state.goal = goal
    if goal.field == "coding":
        state.draft = None
    return state


def _clean_recital(raw):
    """A saved song to play; anything unreadable is simply no recital."""
    row = _mapping(raw)
    kind = row.get("kind")
    if (
        not isinstance(kind, str)
        or kind not in TASKS
        or TASKS[kind].field != "music"
        or not isinstance(row.get("work"), str)
        or row.get("topic") not in SUBJECTS
        or type(row.get("seed")) is not int
        or not _time(row.get("at"))
    ):
        return None
    turn = row.get("turn")
    spot = row.get("spot")
    return {
        **{key: row[key] for key in ("work", "kind", "topic", "seed", "at")},
        "turn": turn if type(turn) is int and turn >= 0 else None,
        "spot": spot if isinstance(spot, str) else None,
    }


def _is_crop(kind):
    return isinstance(kind, str) and kind in TASKS and TASKS[kind].result == "harvest"


def _real_garden(home, item):
    """A yard piece with a device linked to it is real: nobody pretends to grow there."""
    return bool(
        home.yard
        and item.room_id == home.yard.id
        and home.bindings.get(f"furniture:{item.id}")
    )


def _workplaces(home, task):
    return [
        item
        for item in home.furniture.values()
        if item.kind in task.furniture and not _real_garden(home, item)
    ]


def _available(home, desk, task):
    return any(item.id == desk for item in _workplaces(home, task))


def _equipped(home, task):
    return bool(_workplaces(home, task))


def outdoors(home, kind):
    """Whether a goal of this kind can be worked on in the yard and nowhere else."""
    places = _workplaces(home, TASKS[kind])
    return bool(places and home.yard and all(i.room_id == home.yard.id for i in places))


def _missing(task):
    if task.furniture == ("desk",):
        return "missing_desk"
    if task.field == "coding":
        return "missing_computer"
    if task.furniture == PLANTER:
        return "missing_planter"
    if task.furniture == INSTRUMENTS:
        return "missing_instrument"
    return "missing_oven" if task.furniture == ("oven",) else "missing_stove"


def missing_reason(kind):
    """Why a goal of this kind has nowhere to go."""
    return _missing(TASKS[kind])


def _reserved(home):
    return {
        member.creative.goal.ingredient["id"]
        for member in home.residents.values()
        if member.creative.goal and member.creative.goal.ingredient
    }


def _shelf(home, result):
    """Pantry rows of one type, oldest first."""
    return sorted(
        (row for row in home.pantry.values() if row["result"] == result),
        key=lambda row: (row["created_at"], row["id"]),
    )


def _free_harvest(home):
    taken = _reserved(home)
    return next((r for r in _shelf(home, "harvest") if r["id"] not in taken), None)


def seasoning(home):
    """The oldest unreserved harvest that kimjang can use, or None."""
    taken = _reserved(home)
    return next(
        (
            row
            for row in _shelf(home, "harvest")
            if row["crop"] in kimjang.SEASONING and row["id"] not in taken
        ),
        None,
    )


def _trim_pantry(home):
    """A full shelf quietly lets its oldest unreserved item go. Nothing is owed."""
    taken = _reserved(home)
    for result in ("harvest", "dish"):
        rows = _shelf(home, result)
        spare = [row for row in rows if row["id"] not in taken]
        for row in spare[: max(0, len(rows) - PANTRY_LIMIT)]:
            del home.pantry[row["id"]]


def candidates(
    home: Apartment, member: ResidentMember, now: float, sightings=(), places=None
):
    """Return (kind, topic, cause, weight) in stable order, without drawing.

    ``places`` limits the kinds of furniture that have a free spot right now.
    """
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
        if area == "coding":
            continue  # Only an already chosen computer turn can start these.
        skill = state.skill[area]
        desks = {item.id for item in _workplaces(home, task)}
        if skill < task.minimum or not desks:
            continue
        if places is not None and not set(places) & set(task.furniture):
            continue
        sources = None
        if task.book:
            # Not two of the same book close together.
            if any(row["kind"] == kind for row in state.recent):
                continue
            if kind == "picture_book":
                if not (sources := together.book_sources(home, member)):
                    continue
            elif not together.combined_ready(member, kind):
                continue
        explore = 1 - recent.count(area) / HISTORY
        fit = 1 if desks - busy else 0.5
        score = (
            30 * state.interest[area] / 100
            + 15 * _affinity(member, area)
            + 15 * fit
            + 10 * skill / 100
            + 10 * explore
        ) * together.pull(state, area)
        if task.book:
            topic = (
                sources["topic"]
                if sources
                else TOPICS[_seed(f"{member.id}:{state.sequence}:{kind}") % 3]
            )
            cause = "friend" if sources else "combined"
            result.append((kind, topic, cause, score * together.BOOK_WEIGHT[kind]))
            continue
        if area == "music":
            # One entry per song, weighted like the garden and without the extra
            # curiosity for a field never tried.
            weight = score * PRODUCE_WEIGHT
            if recent[-1:] == [area]:
                weight *= 0.6
            topic = TOPICS[_seed(f"{member.id}:{state.sequence}:{kind}") % 3]
            result.append((kind, topic, "daily", weight))
            continue
        if area not in DESK:
            # One entry, lighter than the three subjects of a gallery task, so
            # that a planter and a stove do not crowd out writing and art.
            weight = score * PRODUCE_WEIGHT
            if recent[-1:] == [area]:
                weight *= 0.6
            if area == "cooking" and _free_harvest(home):
                weight *= 1.5
            # Someone who never tried the garden or kitchen is curious about it.
            if not skill:
                weight *= 2
            result.append((kind, NO_SUBJECT, "daily", weight))
            continue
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


def put_aside(member):
    """Keep one paused draft. Only a committed work receives its final sequence."""
    state = member.creative
    goal = state.goal
    if not goal or goal.field != "coding" or goal.since_us is not None:
        return False
    state.draft = dict(
        kind=goal.kind,
        topic=goal.topic,
        cause=goal.cause,
        started_at=goal.started_at,
        progress_us=goal.progress_us,
    )
    state.goal = None
    return True


def computer_goal(member, now, turn, sightings, weather):
    """Independent 40% draw, stable throughout a computer leisure turn."""
    state = member.creative
    if not _eligible(member) or _seed(f"coding:{member.id}:{turn}") % 100 >= 40:
        return None
    if goal := state.goal:
        if goal.field != "coding":
            return None
        if (
            goal.since_us is not None
            and goal.progress_us + round(now * SECOND) - goal.since_us
            >= goal.required_us
        ):
            return None
        return goal
    key = f"{member.id}:{state.sequence + 1}"
    if draft := state.draft:
        return Goal(
            key,
            "coding",
            required_us=TASKS[draft["kind"]].minutes * 60 * SECOND,
            **draft,
        )
    kind = max(
        (
            k
            for k, t in TASKS.items()
            if t.field == "coding" and t.minimum <= state.skill["coding"]
        ),
        key=lambda k: TASKS[k].minimum,
    )
    bird = max(
        (
            (at, event)
            for event, who, topic, at in sightings
            if who == member.id
            and topic == "bird"
            and _time(at)
            and 0 <= now - at < 86400
        ),
        default=None,
    )
    topic, cause = TOPICS[_seed(key) % 3], "daily"
    if bird:
        topic, cause = "bird", bird[1]
    elif WEATHERS.get(weather) == "snow":
        topic, cause = "snow", "weather"
    return Goal(
        key, "coding", kind, topic, cause, now, TASKS[kind].minutes * 60 * SECOND
    )


def _subject(state, key, now, season, weather):
    """Sometimes an everyday subject gives way to something really experienced.

    This has its own roll, so the kinds and weights of the draw are untouched.
    """
    roll = _seed("subject:" + key) % 100
    own = state.harvest
    if own and 0 <= now - own["at"] < HARVEST_MEMORY and roll < 40:
        return "harvest", own["id"]
    if weather in WEATHERS and 40 <= roll < 65:
        return WEATHERS[weather], "weather"
    if season in SEASONS and roll >= 75:
        return season, "season"
    return None


def _heard_subject(state, key, now):
    """Sometimes a song starts from the last record listened to."""
    heard = state.heard
    recent = heard is not None and 0 <= now - heard["at"] < HEARD_MEMORY
    if recent and _seed("record:" + key) % 100 < 60:
        return "record", "record"
    return None


def listen(member: ResidentMember, now: float, day: int) -> bool:
    """Remember a record listened to; once a day it adds to the interest in music.

    Nothing about the media itself is kept. Returns whether anything changed.
    """
    state = member.creative
    if (
        not _eligible(member)
        or not _time(now)
        or (state.heard and state.heard["day"] == day)
    ):
        return False
    state.heard = {"at": now, "day": day}
    if state.interest["music"] < HEARD_INTEREST:
        state.interest["music"] += 1
    return True


def recital_due(member: ResidentMember, now: float, turn: int, turn_start: float):
    """The song to play in this leisure turn, without changing anything."""
    song = member.creative.recital
    if not song or not _time(now):
        return None
    if song["turn"] is None:
        waiting = 0 <= now - song["at"] <= RECITAL_WITHIN and song["at"] < turn_start
        return song if waiting else None
    return song if song["turn"] == turn else None


def drop_recital(member: ResidentMember, now: float, turn: int) -> bool:
    """Forget a song that was played, or that waited longer than a day."""
    song = member.creative.recital
    if not song or not _time(now):
        return False
    if song["turn"] is None:
        if 0 <= now - song["at"] <= RECITAL_WITHIN:
            return False
    elif song["turn"] == turn:
        return False
    member.creative.recital = None
    return True


def level(member: ResidentMember) -> int:
    """How practised the hands look: beginner, hobby or skilled."""
    skill = member.creative.skill["music"]
    return 2 if skill >= 30 else 1 if skill >= 10 else 0


def shade(member: ResidentMember, now: float, dark: bool) -> bool:
    """Count how long darkness, or a closed yard, has held a goal, and give up.

    The planner calls this when it offers work, so the goal is only dropped while
    its workplace is still dark. Returns whether anything changed.
    """
    goal = member.creative.goal
    if not goal or goal.field in DESK or not _time(now):
        return False
    if not dark:
        changed = goal.dark_at is not None
        goal.dark_at = None
        return changed
    if goal.dark_at is None:
        goal.dark_at = now
        return True
    if goal.since_us is None and now - goal.dark_at >= LOST_AFTER:
        member.creative.goal = None
        return True
    return False


def draw(
    home: Apartment,
    member: ResidentMember,
    now: float,
    sightings=(),
    *,
    places=None,
    season=None,
    weather=None,
) -> Goal | None:
    """Preview the next goal without changing anything; ``start`` commits it.

    ``season`` is given by the live planner; without it subjects stay everyday ones.
    ``weather`` is given only when the resident can see it.
    """
    state = member.creative
    if not _eligible(member):
        return None
    if state.goal or not _time(now):
        return state.goal
    options = candidates(home, member, now, sightings, places)
    if not options:
        return None
    key = f"{member.id}:{state.sequence + 1}"
    pick = _seed(key) / 2**48 * sum(option[-1] for option in options)
    for option in options:
        pick -= option[-1]
        if pick < 0:
            break
    kind, topic, cause, _ = option
    task = TASKS[kind]
    if (
        task.field in GALLERY
        and cause == "daily"
        and season
        and (found := _subject(state, key, now, season, weather))
    ):
        topic, cause = found
    if task.field == "music" and (found := _heard_subject(state, key, now)):
        topic, cause = found
    goal = Goal(key, task.field, kind, topic, cause, now, task.minutes * 60 * SECOND)
    if kind == "picture_book":
        goal.sources = together.book_sources(home, member)
    if task.field == "cooking" and (row := _free_harvest(home)):
        goal.ingredient = {k: row[k] for k in ("id", "crop", "grower", "grower_name")}
    return goal


def start(member: ResidentMember, goal: Goal) -> Goal:
    """Commit a drawn goal, and with it the reservation of its ingredient."""
    state = member.creative
    if not state.goal:
        if goal.field == "coding":
            state.draft = None
        state.sequence += 1
        state.goal = goal
    return state.goal


def choose(
    home: Apartment, member: ResidentMember, now: float, sightings=(), **context
) -> Goal | None:
    """Commit a single draw. Seat availability is checked separately by the planner."""
    goal = draw(home, member, now, sightings, **context)
    return start(member, goal) if goal else None


def expire(home: Apartment, member: ResidentMember, now: float) -> bool:
    """Give up a garden or kitchen goal whose workplace stayed gone for a day.

    Without this, one removed appliance would keep the resident from every other
    project. Returns whether anything changed.
    """
    goal = member.creative.goal
    if not goal or goal.field in DESK or not _time(now):
        return False
    if _equipped(home, TASKS[goal.kind]):
        changed = goal.lost_at is not None
        goal.lost_at = None
        return changed
    if goal.lost_at is None:
        goal.lost_at = now
        return True
    if goal.since_us is None and now - goal.lost_at >= LOST_AFTER:
        member.creative.goal = None
        return True
    return False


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
            if task.minimum
            and not task.book
            and state.skill[task.field] >= task.minimum
        ],
        "last": state.recent[-1]["kind"] if state.recent else None,
        "goal": {
            "kind": goal.kind,
            "topic": goal.topic,
            "stage": goal.stage,
            "desk": goal.desk,
            "reason": goal.reason,
            **(
                {
                    "coauthor": {
                        "id": goal.sources["coauthor"],
                        "name": goal.sources["coauthor_name"],
                    }
                }
                if goal.sources
                else {}
            ),
            **(
                {
                    "ingredient": {
                        key: goal.ingredient[key]
                        for key in ("crop", "grower", "grower_name")
                    }
                }
                if goal.ingredient and "crop" in goal.ingredient
                else {}
            ),
        }
        if goal
        else None,
        **(
            {
                "ambition": {
                    "kind": state.ambition["kind"],
                    "progress": together.progress(state.ambition),
                    "target": state.ambition["target"],
                }
            }
            if state.ambition
            else {}
        ),
    }


def scene_view(home: Apartment, view: dict) -> None:
    """Show a garden or kitchen project with activities the scene already draws.

    Only the outgoing view changes: the plan stays ``create``, so a project is never
    settled as a meal or counted as the cooking habit.
    """
    project = view.get("project")
    music = view.pop("music", None)
    if not project:
        return
    for area in FIELDS:
        if area not in DESK and not any(
            _equipped(home, task) for task in TASKS.values() if task.field == area
        ):
            project["interest"].pop(area, None)
    goal = project["goal"]
    if view["activity"] == "create" and music:
        # An instrument is played with the motions the scene already has.
        view["activity"] = "play"
        view["household_step"] = view["furniture_kind"]
        view["music"] = music
        return
    if view["activity"] != "create" or not goal:
        return
    task = TASKS[goal["kind"]]
    if view["furniture_kind"] not in task.furniture:
        return
    if task.field == "gardening":
        view["household_step"] = {"watering": "water", "harvesting": "harvest"}.get(
            goal["stage"], "sow"
        )
    elif task.field == "cooking":
        view["activity"] = "cook"
        view["meal_kind"] = view["furniture_kind"]


def serve(home: Apartment) -> dict | None:
    """Take the oldest dish off the shelf and return where it came from."""
    rows = _shelf(home, "dish")
    if not rows:
        return None
    row = home.pantry.pop(rows[0]["id"])
    return {
        "kind": row["kind"],
        "cook": row["author"],
        "cook_name": row["name"],
        "crop": row["crop"],
        "grower": row["grower"],
        "grower_name": row["grower_name"],
    }


# Leisure turns (of 110 seconds) that somebody sits down to work for, or does not.
SITTING = 8
OFFERED = 35


def work_turn(home, member, now, turn, turn_start, *, catch_up=True):
    """One deterministic offer per leisure turn, including after completion.

    Offered for a quarter of an hour on end, 35 of them in 100, and on every turn for
    a first work that has been waiting. Without ``catch_up`` only the 35 count.
    """
    if not _eligible(member):
        return False
    state = member.creative
    stalled = (
        catch_up
        and state.goal is not None
        and not state.completed
        and now - state.goal.started_at >= STALLED_AFTER
    )
    if not stalled and _seed(f"leisure:{member.id}:{turn // SITTING}") % 100 >= OFFERED:
        return False
    goal = state.goal
    if goal and goal.since_us is not None:
        return goal.progress_us + round(now * SECOND) - goal.since_us < goal.required_us
    if state.finished_at >= turn_start:
        return False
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
    for name, after in work.get("extra_skill", {}).items():
        state.skill[name] = max(state.skill[name], after)
    together.count(state, kind, area)
    state.completed = work["sequence"]
    state.sequence = max(state.sequence, state.completed)
    state.finished_at = work["created_at"]
    if TASKS[kind].field in GALLERY:
        state.authored = True
    elif TASKS[kind].result == "harvest":
        state.harvest = {"id": work["id"], "crop": kind, "at": work["created_at"]}


def _displayable(home, desk):
    """Every work is shown on a desk, whatever it was made at."""
    item = home.furniture.get(desk)
    return item is not None and item.kind == "desk"


def display_slots(home):
    occupied = {work["display"] for work in home.works.values()}
    return [
        item.id
        for item in home.furniture.values()
        if item.kind == "desk" and item.id not in occupied
    ]


def tidy_works(home):
    """Release lost displays and return evicted works for the household journal."""
    ordinary, songs = [], []
    kept = together.protected_works(home)
    for work in home.works.values():
        if not _displayable(home, work["display"]):
            work["display"] = None
        if (
            not work["display"]
            and work["id"] not in kept
            and not (work["first"] and work["author"] in home.residents)
        ):
            (songs if work["result"] == "score" else ordinary).append(work)
    dropped = []
    for rows, limit in ((ordinary, STORAGE_LIMIT), (songs, SONG_LIMIT)):
        rows.sort(key=lambda work: (work["created_at"], work["id"]))
        dropped += [home.works.pop(work["id"]) for work in rows[:-limit]]
    return dropped


def _finish(home, member, goal, at):
    """Store the result, the reward and the cleared goal in one state change."""
    state = member.creative
    task = TASKS[goal.kind]
    reward = 2 if goal.kind in state.learned else 4
    common = {
        "id": goal.id,
        "sequence": state.sequence,
        "author": member.id,
        "name": member.name,
        "created_at": at,
        "kind": goal.kind,
        "result": task.result,
        "skill_after": min(100, state.skill[goal.field] + reward),
    }
    if goal.field in GALLERY:
        fresh = {
            **common,
            "topic": goal.topic,
            "cause": goal.cause,
            "version": 1,
            "seed": _seed("work:" + goal.id),
            "first": not state.authored,
            # A song sheet goes to the song list; showing it is the user's choice.
            "display": next(iter(display_slots(home)), None)
            if home.auto_display and goal.field not in ("music", "coding")
            else None,
        }
        if goal.id not in home.works:
            together.book_fields(home, member, goal, fresh)
        row = home.works.setdefault(goal.id, fresh)
        together.credit_coauthor(home, row)
        if goal.field == "music":
            state.recital = {
                "work": row["id"],
                "kind": row["kind"],
                "topic": row["topic"],
                "seed": row["seed"],
                "at": at,
                "turn": None,
                "spot": None,
            }
    else:
        grown = task.result == "harvest"
        source = goal.ingredient or {}
        if source:
            home.pantry.pop(source["id"], None)
        row = home.pantry.setdefault(
            goal.id,
            {
                **common,
                "topic": NO_SUBJECT,
                "crop": goal.kind if grown else source.get("crop"),
                "grower": member.id if grown else source.get("grower"),
                "grower_name": member.name if grown else source.get("grower_name"),
                "ingredient": source.get("id"),
            },
        )
    _record(state, row)
    state.goal = None
    _trim_pantry(home)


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
        if not _equipped(home, TASKS[goal.kind]):
            goal.reason = _missing(TASKS[goal.kind])
        if goal.desk and not _available(home, goal.desk, TASKS[goal.kind]):
            goal.desk = None
            goal.reason = _missing(TASKS[goal.kind])


def _restore_pantry(home, raw):
    for key, value in _mapping(raw).items():
        row = _mapping(value)
        kind = row.get("kind")
        author = row.get("author")
        sequence = _number(row.get("sequence"), limit=10**15)
        if (
            not isinstance(kind, str)
            or kind not in TASKS
            or TASKS[kind].field in GALLERY
            or not sequence
            or not isinstance(author, str)
            or key != f"{author}:{sequence}"
            or not _time(row.get("created_at"))
            or not isinstance(row.get("name"), str)
        ):
            continue
        task = TASKS[kind]
        grown = task.result == "harvest"
        crop = kind if grown else row.get("crop")
        grower = author if grown else row.get("grower")
        grower_name = row["name"] if grown else row.get("grower_name")
        if not (
            _is_crop(crop) and isinstance(grower, str) and isinstance(grower_name, str)
        ):
            crop = grower = grower_name = None
        source = row.get("ingredient")
        home.pantry[key] = {
            "id": key,
            "author": author,
            "name": row["name"],
            "sequence": sequence,
            "kind": kind,
            "result": task.result,
            "created_at": row["created_at"],
            "topic": NO_SUBJECT,
            "skill_after": _number(row.get("skill_after")),
            "crop": crop,
            "grower": grower,
            "grower_name": grower_name,
            "ingredient": source if isinstance(source, str) else None,
        }
    # A dish has already used up its harvest.
    for row in list(home.pantry.values()):
        if row["result"] == "dish" and row["ingredient"]:
            home.pantry.pop(row["ingredient"], None)


def restore_works(home: Apartment, raw, pantry=None) -> None:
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
            or TASKS[kind].field not in GALLERY
            or not sequence
            or not isinstance(author, str)
            or key != f"{author}:{sequence}"
            or not _time(work.get("created_at"))
            or not isinstance(work.get("name"), str)
            or work.get("topic") not in SUBJECTS
            or not isinstance(work.get("cause"), str)
        ):
            continue
        desk = work.get("display")
        if (
            not isinstance(desk, str)
            or desk in occupied
            or not _displayable(home, desk)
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
            **(
                {"tested": True}
                if kind == "mini_game" and work.get("tested") is True
                else {}
            ),
            **together.clean_work(work),
        }
    for work in home.works.values():
        for key in work.get("sources", ()):
            if key in home.works:
                home.works[key]["booked"] = True
        together.credit_coauthor(home, work)
    protected = set()
    for work in sorted(home.works.values(), key=lambda row: row["sequence"]):
        author = work["author"]
        work["first"] = author not in protected and (
            work["sequence"] == 1 or raw[work["id"]].get("first") is True
        )
        protected.add(author)
    _restore_pantry(home, pantry)
    finished = [*home.works.values(), *home.pantry.values()]
    # Kimchi is nobody's own project and teaches nothing.
    kimjang.restore(home, _mapping(pantry))
    for row in sorted(finished, key=lambda row: row["sequence"]):
        if member := home.residents.get(row["author"]):
            _record(member.creative, row)
    taken = set()
    for member in home.residents.values():
        state = member.creative
        goal = state.goal
        if not goal:
            continue
        if state.sequence <= state.completed:
            state.goal = None
            continue
        if goal.desk and not _available(home, goal.desk, TASKS[goal.kind]):
            goal.desk = None
            goal.reason = _missing(TASKS[goal.kind])
        if goal.ingredient:
            row = home.pantry.get(goal.ingredient["id"])
            if row and row["result"] == "harvest" and row["id"] not in taken:
                taken.add(row["id"])
                goal.ingredient = {
                    k: row[k] for k in ("id", "crop", "grower", "grower_name")
                }
            else:
                goal.ingredient = None
    _trim_pantry(home)
