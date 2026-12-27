"""The memory book (MEM-01): one card for each kind of moment that has happened.

The journal and the memories keep only the latest records, so a card is written when a
moment is recorded and is never rebuilt from them afterwards (except once, when a world
that has no book yet is restored). A card keeps when it was first and last seen, how
often, who was there, and for the shared events one scene that can be played again. Every other card keeps the
latest moment instead: the room and who was there, to stage the card's usual action in.

Nothing of Home Assistant is kept: no entity, person link or area.
"""

from .stories import finite

VERSION = 1
SCENE_VERSION = 1
MAX_COUNT = 1_000_000
MAX_WHO = 6
MAX_ACTORS = 2
MAX_STEPS = 16
MAX_PIECES = 8
# A moment copies the whole room, not only what an event uses.
MAX_ROOM_PIECES = 32
MAX_REFS = 8
_TEXT = 64

# The wallpapers a number of cards opens.
REWARDS = {"blush": 5, "lavender": 12, "gold": 20}

# The events of the journal and of the memories that each card is made of.
_SHARED = (
    "kimjang",
    "birthday_soup",
    "birthday_cake",
    "dol",
    "seollal",
    "chuseok",
    "yutnori",
    "tree_trim",
    "gifts",
    "snowman",
    "pyeongsang",
    "ondol",
    "fireplace",
    "azalea",
    "hammock",
    "tent",
    "frame",
)
_ALONE = (
    "birthday_soup",
    "birthday_cake",
    "dol",
    "tree_trim",
    "gifts",
    "snowman",
    "fireplace",
    "azalea",
    "hammock",
    "tent",
    "frame",
)
CARDS: dict[str, tuple[str, ...]] = {
    name: (
        f"resident_{name}",
        *((f"resident_{name}_alone",) if name in _ALONE else ()),
        *(("resident_kimjang_homegrown",) if name == "kimjang" else ()),
    )
    for name in _SHARED
} | {
    "greeting": ("interaction", "memory_first_interaction"),
    "best_friends": ("friend_memory",),
    "habit": ("habit_memory",),
    "present": ("resident_gift", "memory_gift"),
    "lesson": ("resident_lesson",),
    "dream": (
        "resident_ambition",
        "memory_ambition_author",
        "memory_ambition_chef",
        "memory_ambition_exhibition",
        "memory_ambition_garden",
    ),
    "wish": ("memory_first_request",),
    "artwork": ("resident_work_finished",),
    "picture_book": ("resident_picture_book",),
    "recital": ("resident_recital",),
    "new_skill": ("resident_work_learned",),
    "harvest": ("resident_harvested",),
    "cooking": (
        "resident_dish_finished",
        "resident_dish_own_crop",
        "resident_dish_homegrown",
    ),
    "meal": ("resident_ate_dish", "resident_ate_homegrown"),
    "new_kimchi": ("resident_ate_kimchi",),
    "first_snow": ("memory_first_snow",),
    "rain_window": ("memory_rain_window",),
    "tropical_night": ("memory_tropical_night",),
    "music": ("memory_first_music",),
    "bird": ("resident_saw_bird",),
    "fledge": ("resident_saw_fledge", "memory_first_flight"),
    "rainbow": ("resident_saw_rainbow",),
    "stray": ("resident_saw_stray", "memory_stray_friend"),
    "parcel": ("resident_saw_parcel",),
    "note": ("resident_saw_paper", "resident_picked_paper"),
    "ball": ("resident_saw_ball", "memory_ball_help"),
    "library": ("resident_borrowed_book", "resident_returned_book"),
    "newcomer": ("resident_joined",),
}
# The cards that keep a scene: the shared events, planned step by step.
SCENE_CARDS = frozenset(_SHARED)
# Cards of something seen, which is written twice: when somebody sees it and when it is
# over. Both records name the same sighting in ``detail``.
SIGHTING_CARDS = frozenset({"fledge", "stray", "note", "ball"})
# How long a sighting may last after it was seen.
_SIGHTING_SPAN = 3600
CARD_OF = {event: card for card, events in CARDS.items() for event in events}


def _time(value) -> float | None:
    value = finite(value)
    return round(value, 1) if value is not None and 0 < value < 4e9 else None


def _text(value) -> str | None:
    return value[:_TEXT] if isinstance(value, str) and value else None


def _number(value, default=0):
    value = finite(value)
    return int(value) if value is not None and -1e6 < value < 1e6 else default


def _rows(value, limit: int) -> list[dict]:
    if not isinstance(value, list):
        return []
    return [row for row in value if isinstance(row, dict)][:limit]


def _who(rows) -> list[dict]:
    seen: dict[str, str] = {}
    for row in _rows(rows, MAX_WHO * 4):
        if (who := _text(row.get("id"))) and (name := _text(row.get("name"))):
            seen.setdefault(who, name)
    return [{"id": who, "name": name} for who, name in seen.items()][:MAX_WHO]


def _actors(value) -> list[dict]:
    return [
        {
            "id": who,
            "name": name,
            "kind": kind,
            "color": _text(row.get("color")) or "#6c92b8",
        }
        for row in _rows(value, MAX_ACTORS)
        if (who := _text(row.get("id")))
        and (name := _text(row.get("name")))
        and (kind := _text(row.get("kind")))
    ]


def _pieces(value, limit: int = MAX_PIECES) -> list[dict]:
    return [
        {
            "id": key,
            "kind": kind,
            "x": _number(row.get("x")),
            "y": _number(row.get("y")),
            "rotation": _number(row.get("rotation")),
            "color": _text(row.get("color")) or "default",
            "material": _text(row.get("material")) or "default",
        }
        for row in _rows(value, limit)
        if (key := _text(row.get("id"))) and (kind := _text(row.get("kind")))
    ]


def _room(room: dict) -> dict:
    return {
        "id": _text(room.get("id")),
        "kind": _text(room.get("kind")),
        "name": _text(room.get("name")) or "",
        "width": _number(room.get("width")),
        "height": _number(room.get("height")),
        "wallpaper": _text(room.get("wallpaper")) or "default",
        "floor": _text(room.get("floor")) or "default",
        "yard": room.get("yard") is True,
    }


def clean_scene(value) -> dict | None:
    """A scene that can be played, rebuilt from known fields only, or None."""
    if not isinstance(value, dict) or value.get("version") != SCENE_VERSION:
        return None
    at, event, room = (
        _time(value.get("at")),
        _text(value.get("event")),
        value.get("room"),
    )
    if at is None or event is None or not isinstance(room, dict):
        return None
    actors = _actors(value.get("actors"))
    pieces = _pieces(value.get("furniture"))
    people, items = {row["id"] for row in actors}, {row["id"] for row in pieces}
    steps = []
    for row in _rows(value.get("steps"), MAX_STEPS):
        cast = [
            {
                "actor": part["actor"],
                "step": step,
                "activity": _text(part.get("activity")) or "play",
                "furniture_id": part["furniture_id"],
                "seat_index": None
                if part.get("seat_index") is None
                else _number(part["seat_index"]),
                "x": _number(part.get("x")),
                "y": _number(part.get("y")),
                **(
                    {"present": present}
                    if (present := _text(part.get("present")))
                    else {}
                ),
            }
            for part in _rows(row.get("cast"), MAX_ACTORS)
            if isinstance(part.get("actor"), str)
            and part["actor"] in people
            and isinstance(part.get("furniture_id"), str)
            and part["furniture_id"] in items
            and (step := _text(part.get("step")))
        ]
        if cast:
            steps.append({"cast": cast})
    if not actors or not steps:
        return None
    extra = value.get("extra")
    extra = extra if isinstance(extra, dict) else {}
    return {
        "version": SCENE_VERSION,
        "at": at,
        "event": event,
        "date": _text(value.get("date")),
        "season": _text(value.get("season")),
        "step_seconds": _number(value.get("step_seconds"), 55),
        "room": _room(room),
        "actors": actors,
        "furniture": pieces,
        "steps": steps,
        "extra": {
            key: text
            for key in ("dol_pick", "recall", "crop", "winner", "snow")
            if (text := _text(extra.get(key)))
        },
    }


def clean_moment(value) -> dict | None:
    """Where the latest moment of a card without a scene was, or None."""
    if not isinstance(value, dict) or value.get("version") != SCENE_VERSION:
        return None
    at, event, room = (
        _time(value.get("at")),
        _text(value.get("event")),
        value.get("room"),
    )
    if at is None or event is None or not isinstance(room, dict):
        return None
    actors = _actors(value.get("actors"))
    if not actors:
        return None
    return {
        "version": SCENE_VERSION,
        "at": at,
        "event": event,
        "date": _text(value.get("date")),
        "season": _text(value.get("season")),
        "room": _room(room),
        "actors": actors,
        "furniture": _pieces(value.get("furniture"), MAX_ROOM_PIECES),
    }


def build_moment(home, entry: dict, names_of: list[str], **facts) -> dict | None:
    """The room of a record and who of it is still here, copied as they are now.

    ``names_of`` are the IDs of those the record is about, the first one first.
    """
    space = home.spaces.get(entry.get("room_id"))
    people = [home.residents[who] for who in names_of if who in home.residents]
    if space is None or not people:
        return None
    yard = home.yard
    return clean_moment(
        {
            "version": SCENE_VERSION,
            "event": entry.get("event"),
            "at": entry.get("at"),
            "date": facts.get("date"),
            "season": facts.get("season"),
            "room": _room_of(space, bool(yard and yard.id == space.id)),
            "actors": [_actor_of(member.id, member) for member in people],
            "furniture": [
                _piece_of(home, key, item)
                for key, item in sorted(home.furniture.items())
                if item.room_id == space.id
            ],
        }
    )


def _actor_of(who: str, member) -> dict:
    return {"id": who, "name": member.name, "kind": member.kind, "color": member.color}


def _piece_of(home, key: str, item) -> dict:
    return {
        "id": key,
        "kind": item.kind,
        "x": item.x,
        "y": item.y,
        "rotation": home.rotations.get(key, 0),
        "color": item.color,
        "material": item.material,
    }


def _room_of(space, yard: bool) -> dict:
    return {
        "id": getattr(space, "id", None),
        "kind": getattr(space, "kind", None),
        "name": getattr(space, "name", ""),
        "width": getattr(space, "width", 0),
        "height": getattr(space, "height", 0),
        "wallpaper": getattr(space, "wallpaper", "default"),
        "floor": getattr(space, "floor", "default"),
        "yard": yard,
    }


def build_scene(home, event: str, trail, room_id: str, at: float, **facts) -> dict:
    """One finished shared event as it was shown, readable after anything is removed.

    ``trail`` is what each tick showed: ``{"cast": [{"id", "step", ...}]}``.
    """
    ids, keys, steps = [], [], []
    for tick in trail:
        cast = []
        for part in tick["cast"]:
            who, key = part["id"], part["furniture_id"]
            if who not in home.residents or not (
                key in home.furniture or key in home.props
            ):
                continue
            if who not in ids:
                ids.append(who)
            if key not in keys:
                keys.append(key)
            cast.append({**part, "actor": who})
        steps.append({"cast": cast})
    actors = [_actor_of(who, home.residents[who]) for who in ids]
    pieces = [
        _piece_of(home, key, home.furniture.get(key) or home.props[key]) for key in keys
    ]
    space = home.spaces.get(room_id)
    yard = home.yard
    return {
        "version": SCENE_VERSION,
        "event": event,
        "at": at,
        "date": facts.get("date"),
        "season": facts.get("season"),
        "step_seconds": facts.get("step_seconds"),
        "room": {**_room_of(space, bool(yard and yard.id == room_id)), "id": room_id},
        "actors": actors,
        "furniture": pieces,
        "steps": steps,
        "extra": facts.get("extra") or {},
    }


class MemoryBook:
    """The cards of one world."""

    def __init__(self, cards: dict[str, dict] | None = None) -> None:
        self.cards: dict[str, dict] = cards or {}

    def add(self, entry: dict, names: dict[str, str] | None = None) -> bool:
        """Note one record of the journal or of the memories.

        ``names`` gives the names of those a memory only knows by ID. Records of one
        card with the same time are one moment: a milestone that is copied into the
        memories, or a gift that both friends remember.
        """
        event = entry.get("event")
        card_id = CARD_OF.get(event) if isinstance(event, str) else None
        at = _time(entry.get("at"))
        if card_id is None or at is None:
            return False
        people = [
            {"id": entry.get("resident_id"), "name": entry.get("resident_name")},
            {"id": entry.get("peer_id"), "name": entry.get("peer_name")},
        ]
        others = entry.get("resident_ids")
        if isinstance(others, list):
            people += [
                {"id": who, "name": (names or {}).get(who)}
                for who in others
                if isinstance(who, str)
            ]
        for person in people:
            if not person["name"] and isinstance(person["id"], str):
                person["name"] = (names or {}).get(person["id"])
        ref = _text(entry.get("detail")) if card_id in SIGHTING_CARDS else None
        card = self.cards.get(card_id)
        if card is None:
            self.cards[card_id] = {
                "count": 1,
                "first": at,
                "last": at,
                "who": _who(people),
                **({"refs": [ref]} if ref else {}),
            }
            return True
        known = ref is not None and ref in card.get("refs", ())
        if ref and not known:
            card["refs"] = [*card.get("refs", ()), ref][-MAX_REFS:]
        if not known and at not in (card["first"], card["last"]):
            card["count"] = min(card["count"] + 1, MAX_COUNT)
        # The latest moment's people first; a clock set back adds to the end.
        newest = _who(people)
        rows = newest + card["who"] if at >= card["last"] else card["who"] + newest
        card["who"] = _who(rows)
        card["first"], card["last"] = min(card["first"], at), max(card["last"], at)
        return True

    def set_scene(self, event: str, scene: dict) -> bool:
        """Keep this as the scene of the card of ``event``, in place of the last one."""
        card = self.cards.get(CARD_OF.get(event))
        if card is None or CARD_OF[event] not in SCENE_CARDS:
            return False
        if (cleaned := clean_scene(scene)) is None:
            return False
        card["scene"] = cleaned
        return True

    def set_moment(self, moment: dict | None) -> None:
        """Keep the latest moment of a card that has no scene of its own.

        A record that only copies a moment already kept (a memory of a milestone) does
        not replace it.
        """
        if moment is None or (card_id := CARD_OF.get(moment["event"])) is None:
            return
        card = self.cards.get(card_id)
        if card is None or card_id in SCENE_CARDS:
            return
        if card.get("moment", {}).get("at") != moment["at"]:
            card["moment"] = moment

    def backfill(self, journal, memories, names: dict[str, str]) -> None:
        """Fill a new book from what is still kept. No scene can be had from it."""
        rows = [
            row
            for row in (*journal, *memories)
            if _time(row.get("at")) is not None and isinstance(row.get("event"), str)
        ]
        moments: dict[str, set[float]] = {}
        repeats: dict[str, list[tuple[float, float, int]]] = {}
        for row in sorted(rows, key=lambda row: row["at"]):
            before = self.cards.get(CARD_OF.get(row["event"]), {}).get("count", 0)
            if not self.add(row, names):
                continue
            card_id, at = CARD_OF[row["event"]], _time(row["at"])
            if self.cards[card_id]["count"] > before:
                moments.setdefault(card_id, set()).add(at)
            again = _number(row.get("count"), 1)
            if row.get("kind") and again > 1:
                last = max(at, _time(row.get("last_at")) or at)
                repeats.setdefault(card_id, []).append((at, last, again))
        for card_id, spans in repeats.items():
            self._add_repeats(card_id, spans, moments.get(card_id, set()))

    def _add_repeats(self, card_id: str, spans, moments: set[float]) -> None:
        """Count what only a memory that came again still knows of.

        A memory keeps how often and between when. The moments of those times that were
        counted already are taken off, and memories of the same stretch of time (two
        friends who saw the same rain) are one story, not two.
        """
        card = self.cards[card_id]
        merged: list[list] = []
        for start, end, times in sorted(spans):
            if merged and start <= merged[-1][1]:
                merged[-1][1] = max(merged[-1][1], end)
                merged[-1][2] = max(merged[-1][2], times)
            else:
                merged.append([start, end, times])
        # A sighting is journalled when it is over, a while after it was remembered.
        slack = _SIGHTING_SPAN if card_id in SIGHTING_CARDS else 0
        for start, end, times in merged:
            counted = sum(start <= moment <= end + slack for moment in moments)
            card["count"] = min(card["count"] + max(0, times - counted), MAX_COUNT)
            card["last"] = max(card["last"], end)

    def rewards(self) -> set[str]:
        return {finish for finish, need in REWARDS.items() if len(self.cards) >= need}

    def scene(self, card_id: str) -> dict | None:
        """The scene of a card, or else the latest moment (which has no steps)."""
        card = self.cards.get(card_id, {})
        return card.get("scene") or card.get("moment")

    def view(self) -> dict:
        """What a screen shows: every card seen, without the scenes themselves."""
        return {
            "rewards": dict(REWARDS),
            "cards": {
                card_id: {
                    "count": card["count"],
                    "first": card["first"],
                    "last": card["last"],
                    "who": [dict(person) for person in card["who"]],
                    "scene": "scene" in card,
                }
                for card_id, card in self.cards.items()
            },
        }

    def dump(self) -> dict:
        return {
            "version": VERSION,
            "cards": {card_id: dict(card) for card_id, card in self.cards.items()},
        }

    @classmethod
    def restore(cls, saved: dict) -> MemoryBook:
        """Read a saved book, dropping whatever cannot be read."""
        cards = saved.get("cards")
        book = cls()
        if not isinstance(cards, dict):
            return book
        for card_id in CARDS:
            row = cards.get(card_id)
            if not isinstance(row, dict):
                continue
            first, last = _time(row.get("first")), _time(row.get("last"))
            first, last = first or last, last or first
            if first is None:
                continue
            card = {
                "count": max(1, min(int(finite(row.get("count")) or 1), MAX_COUNT)),
                "first": min(first, last),
                "last": max(first, last),
                "who": _who(row.get("who")),
            }
            if card_id in SIGHTING_CARDS and isinstance(row.get("refs"), list):
                card["refs"] = [ref for ref in row["refs"] if _text(ref) == ref][
                    -MAX_REFS:
                ]
            if card_id in SCENE_CARDS and (scene := clean_scene(row.get("scene"))):
                card["scene"] = scene
            if card_id not in SCENE_CARDS and (
                moment := clean_moment(row.get("moment"))
            ):
                card["moment"] = moment
            book.cards[card_id] = card
        return book
