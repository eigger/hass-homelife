"""What residents make, give, teach and hope for together.

Books built from two residents' works, hobbies combined into one work, presents,
lessons and long-term ambitions. Closeness is the saved ``affinity`` read by
``routine.connected``; nothing here keeps a second measure of friendship.
``creativity`` owns goals and works and calls into this module, not the reverse.
"""

from hashlib import sha256

from .routine import connected

# Books are desk works that need more than one skill. They are not unlocked by
# skill alone, so they are never announced as newly learned.
BOOKS = ("picture_book", "recipe_book", "plant_study")
BOOK_WEIGHT = {"picture_book": 1.0, "recipe_book": 0.6, "plant_study": 0.6}
# The other field a combined hobby draws on, and the level it needs there.
COMBINED = {"recipe_book": ("cooking", 10), "plant_study": ("gardening", 10)}
HOBBY = 10

# name: (field, completions needed)
AMBITIONS = {
    "exhibition": ("art", 20),
    "author": ("writing", 30),
    "garden": ("gardening", 14),
    "chef": ("cooking", 22),
}
AMBITION_PULL = 1.2
AMBITION_HISTORY = 8

GIFT_WAIT = 7  # local days between two presents from one resident
GIFT_CHANCE = 10  # percent, rolled once a day for each giver and friend
GIFT_PROTECTED = 3

TEACHING = 30
TEACHING_LEAD = 20
TEACHING_MARGIN = 10
LESSON_GAIN = 2
# Two committed activity ticks after the first: ordinary leisure changes every other
# tick, so a longer lesson would almost never be seen through.
LESSON_SECONDS = 110
LESSON_GAP = 120  # a longer silence interrupts the lesson


def _roll(key):
    return int.from_bytes(sha256(key.encode()).digest()[:6], "big")


def _time(value):
    return type(value) in (int, float) and 0 <= value < 1e12


def _text(value):
    return isinstance(value, str) and 0 < len(value) <= 256


def eligible(member):
    return member.kind == "mori" or member.kind.startswith("person_")


# Picture books


def reserved_sources(home):
    """Works that an unfinished book is being made from."""
    return {
        member.creative.goal.sources[key]
        for member in home.residents.values()
        if member.creative.goal and member.creative.goal.sources
        for key in ("text", "picture")
    }


def book_sources(home, member):
    """The newest unused story of the writer and picture of a friend at home."""
    taken = reserved_sources(home)

    def newest(author, result):
        rows = [
            work
            for work in home.works.values()
            if work["author"] == author
            and work.get("owner", author) == author
            and work["result"] == result
            and work["kind"] not in BOOKS
            and not work.get("booked")
            and work["id"] not in taken
        ]
        return max(
            rows, key=lambda work: (work["created_at"], work["id"]), default=None
        )

    text = newest(member.id, "text")
    if not text:
        return None
    pictures = [
        picture
        for friend in home.residents.values()
        if friend is not member
        and eligible(friend)
        and connected(member, friend)
        and (picture := newest(friend.id, "picture"))
    ]
    if not pictures:
        return None
    picture = max(pictures, key=lambda work: (work["created_at"], work["id"]))
    return {
        "text": text["id"],
        "picture": picture["id"],
        "coauthor": picture["author"],
        "coauthor_name": home.residents[picture["author"]].name,
        "topic": text["topic"],
        "topic2": picture["topic"],
    }


def clean_sources(raw):
    keys = ("text", "picture", "coauthor", "coauthor_name", "topic", "topic2")
    if isinstance(raw, dict) and all(_text(raw.get(key)) for key in keys):
        return {key: raw[key] for key in keys}
    return None


def combined_ready(member, kind):
    """Whether a recipe book or plant study has something real to be about."""
    state = member.creative
    area, level = COMBINED[kind]
    if state.skill[area] < level:
        return False
    if kind == "recipe_book":
        dishes = {"simple_meal", "new_menu", "baking"}
        return len(dishes & set(state.learned)) >= 2
    return bool({"sprouts", "herbs", "tomatoes"} & set(state.learned))


def book_fields(home, member, goal, row):
    """Credit and reward added to a finished book, in the same state change."""
    if goal.sources:
        source = goal.sources
        row.update(
            coauthor=source["coauthor"],
            coauthor_name=source["coauthor_name"],
            topic2=source["topic2"],
            sources=[source["text"], source["picture"]],
        )
        for key in row["sources"]:
            if key in home.works:
                home.works[key]["booked"] = True
        friend = home.residents.get(source["coauthor"])
        if friend and friend is not member:
            row["coauthor_skill_after"] = min(100, friend.creative.skill["art"] + 1)
    elif goal.kind in COMBINED:
        area = COMBINED[goal.kind][0]
        gain = 1 if goal.kind in member.creative.learned else 2
        row["extra_skill"] = {area: min(100, member.creative.skill[area] + gain)}


def credit_coauthor(home, work):
    """Raise the friend's art to the value recorded on the book; safe to repeat."""
    friend = home.residents.get(work.get("coauthor"))
    if friend and (after := work.get("coauthor_skill_after")):
        friend.creative.skill["art"] = max(friend.creative.skill["art"], after)


def clean_work(raw):
    """The optional credit and ownership fields of a saved work."""
    extra = {}
    if _text(raw.get("coauthor")) and _text(raw.get("coauthor_name")):
        extra.update(coauthor=raw["coauthor"], coauthor_name=raw["coauthor_name"])
        if _text(raw.get("topic2")):
            extra["topic2"] = raw["topic2"]
        after = raw.get("coauthor_skill_after")
        if type(after) is int and 0 < after <= 100:
            extra["coauthor_skill_after"] = after
    sources = raw.get("sources")
    if isinstance(sources, list) and len(sources) == 2 and all(map(_text, sources)):
        extra["sources"] = list(sources)
    if raw.get("booked") is True:
        extra["booked"] = True
    after = raw.get("extra_skill")
    if isinstance(after, dict):
        clean = {
            key: value
            for key, value in after.items()
            if key in ("cooking", "gardening") and type(value) is int
            if 0 < value <= 100
        }
        if clean:
            extra["extra_skill"] = clean
    given = raw.get("given")
    keys = ("from", "from_name", "to", "to_name")
    if (
        isinstance(given, dict)
        and all(_text(given.get(key)) for key in keys)
        and _time(given.get("at"))
    ):
        extra["given"] = {key: given[key] for key in (*keys, "at")}
        extra.update(owner=given["to"], owner_name=given["to_name"])
    return extra


# Presents


def protected_works(home):
    """Works that automatic archiving leaves alone beyond the usual ones."""
    kept = reserved_sources(home)
    gifts = {}
    for work in home.works.values():
        if work.get("given") and work.get("owner") in home.residents:
            gifts.setdefault(work["owner"], []).append(work)
    for rows in gifts.values():
        rows.sort(key=lambda work: (work["given"]["at"], work["id"]), reverse=True)
        kept.update(work["id"] for work in rows[:GIFT_PROTECTED])
    return kept


def give(home, pairs, now, day):
    """At most one present from a resident a week, and one received a day."""
    taken = reserved_sources(home)
    given = []
    for first, second in pairs:
        for giver, friend in ((first, second), (second, first)):
            state, other = giver.creative, friend.creative
            # A saved day in the future is damage, not a wait.
            if state.gave_day is not None and 0 <= day - state.gave_day < GIFT_WAIT:
                continue
            if other.got_day == day:
                continue
            if _roll(f"gift:{giver.id}:{friend.id}:{day}") % 100 >= GIFT_CHANCE:
                continue
            spare = [
                work
                for work in home.works.values()
                if work.get("owner", work["author"]) == giver.id
                and not work["first"]
                and not work.get("given")
                and work["id"] not in taken
            ]
            if not spare:
                continue
            work = max(spare, key=lambda row: (row["created_at"], row["id"]))
            work.update(
                owner=friend.id,
                owner_name=friend.name,
                given={
                    "from": giver.id,
                    "from_name": giver.name,
                    "to": friend.id,
                    "to_name": friend.name,
                    "at": now,
                },
            )
            state.gave_day = other.got_day = day
            given.append((giver, friend, work))
    return given


# Lessons


def _subject(teacher, learner, fields):
    """The field with the widest lead that a lesson can still close."""
    options = [
        (teacher.creative.skill[area] - learner.creative.skill[area], area)
        for area in fields
        if teacher.creative.skill[area] >= TEACHING
        and teacher.creative.skill[area] - learner.creative.skill[area] >= TEACHING_LEAD
    ]
    return max(options)[1] if options else None


def teach(lessons, pairs, now, day, fields):
    """Advance the running lessons and start new ones; return the finished ones.

    ``lessons`` lives only while Home Assistant runs, so an interrupted or
    restarted lesson gives nothing.
    """
    together = {}
    for first, second in pairs:
        together[first.id, second.id] = (first, second)
        together[second.id, first.id] = (second, first)
    finished = []
    for who, lesson in list(lessons.items()):
        found = together.get((lesson["teacher"], who))
        if (
            not found
            or not 0 <= now - lesson["seen"] <= LESSON_GAP
            or not _subject(*found, (lesson["field"],))
        ):
            del lessons[who]
            continue
        teacher, learner = found
        lesson["seen"] = now
        if now - lesson["since"] < LESSON_SECONDS:
            continue
        del lessons[who]
        area = lesson["field"]
        before = learner.creative.skill[area]
        ceiling = teacher.creative.skill[area] - TEACHING_MARGIN
        learner.creative.skill[area] = before + min(LESSON_GAIN, ceiling - before)
        learner.creative.lesson_day = day
        finished.append((teacher, learner, area, before))
    busy = set(lessons) | {lesson["teacher"] for lesson in lessons.values()}
    busy |= {learner.id for _, learner, _, _ in finished}
    busy |= {teacher.id for teacher, _, _, _ in finished}
    for (teacher_id, learner_id), (teacher, learner) in together.items():
        if teacher_id in busy or learner_id in busy:
            continue
        if learner.creative.lesson_day == day:
            continue
        if area := _subject(teacher, learner, fields):
            lessons[learner_id] = {
                "teacher": teacher_id,
                "field": area,
                "since": now,
                "seen": now,
            }
            busy |= {teacher_id, learner_id}
    return finished


def show_lessons(lessons, pairs, views):
    """Let a teacher and learner who are still together face each other."""
    present = {frozenset((first.id, second.id)) for first, second in pairs}
    by_id = {view["id"]: view for view in views}
    for learner, lesson in lessons.items():
        teacher = lesson["teacher"]
        if frozenset((learner, teacher)) not in present:
            continue
        for who, peer, role in (
            (teacher, learner, "teacher"),
            (learner, teacher, "learner"),
        ):
            view = by_id[who]
            other = by_id.get(view.get("social_peer_id"))
            if other and other["id"] != peer:
                other["social_peer_id"] = None
            view["social_peer_id"] = peer
            view["lesson"] = {
                "field": lesson["field"],
                "role": role,
                "peer": peer,
                "peer_name": by_id[peer]["name"],
            }


# Ambitions


def fulfil(member):
    """Close a reached ambition and return its name."""
    state = member.creative
    ambition = state.ambition
    if not ambition or progress(ambition) < ambition["target"]:
        return None
    state.ambition = None
    state.dreamed = (state.dreamed + [ambition["kind"]])[-AMBITION_HISTORY:]
    return ambition["kind"]


def hope(member):
    """Pick an ambition from the strongest interest that reached hobby level.

    A new one differs from the last, and prefers what was never fulfilled.
    """
    state = member.creative
    if state.ambition or not eligible(member):
        return False
    options = [
        name
        for name, (area, _) in AMBITIONS.items()
        if state.skill[area] >= HOBBY and name != (state.dreamed or [None])[-1]
    ]
    if not options:
        return False
    name = max(
        options,
        key=lambda name: (
            name not in state.dreamed,
            state.interest[AMBITIONS[name][0]],
            _roll(f"ambition:{member.id}:{name}"),
        ),
    )
    state.ambition = {"kind": name, "target": AMBITIONS[name][1], "made": {}}
    return True


def progress(ambition):
    """Completions that count: no single kind may fill more than two thirds."""
    share = max(1, ambition["target"] * 2 // 3)
    total = sum(min(count, share) for count in ambition["made"].values())
    return min(total, ambition["target"])


def count(state, kind, area):
    ambition = state.ambition
    if ambition and AMBITIONS[ambition["kind"]][0] == area:
        ambition["made"][kind] = ambition["made"].get(kind, 0) + 1


def pull(state, area):
    ambition = state.ambition
    if ambition and AMBITIONS[ambition["kind"]][0] == area:
        return AMBITION_PULL
    return 1


def clean_state(state, data, kinds):
    """Restore the saved parts of the creative state that belong to this module."""
    saved = data.get("ambition")
    if isinstance(saved, dict) and saved.get("kind") in AMBITIONS:
        area, default = AMBITIONS[saved["kind"]]
        target = saved.get("target")
        made = saved.get("made")
        state.ambition = {
            "kind": saved["kind"],
            "target": target if type(target) is int and 0 < target <= 1000 else default,
            "made": {
                kind: min(value, 1000)
                for kind, value in (made if isinstance(made, dict) else {}).items()
                if kinds.get(kind) == area and type(value) is int and value > 0
            },
        }
    dreamed = data.get("dreamed")
    if isinstance(dreamed, list):
        state.dreamed = [
            name for name in dreamed if isinstance(name, str) and name in AMBITIONS
        ][-AMBITION_HISTORY:]
    for key in ("gave_day", "got_day", "lesson_day"):
        value = data.get(key)
        if type(value) is int and 0 < value < 4_000_000:
            setattr(state, key, value)
