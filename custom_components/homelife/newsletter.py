"""The monthly household newsletter (LIFE-08).

The journal and the memories keep only the latest records, so a month is not gathered
at its end: every record is folded into the issue of its local month as it is written.
An issue keeps a few representative moments per section and no totals, so folding the
same record again changes nothing and lost records can never be over-counted.

``from`` and ``until`` say which part of the month was actually collected.
"""

from datetime import UTC, date, datetime, timedelta

from homeassistant.util import dt as dt_util

from .stories import finite

MAX_ISSUES = 12
PER_SECTION = 3
SECTIONS = ("works", "together", "season")
# A change of time zone moves month boundaries by at most 26 hours.
_ZONE_SLACK = 2 * 86400

# Only these events reach an issue; the lower the rank, the more it represents a month.
_RANKS = {
    "works": {
        "resident_ambition": 1,
        "resident_picture_book": 1,
        "resident_work_finished": 2,
        "resident_dish_homegrown": 3,
        "resident_dish_own_crop": 3,
        "resident_dish_finished": 4,
        "resident_harvested": 4,
    },
    "together": {
        "friend_memory": 0,
        "resident_gift": 1,
        "resident_lesson": 1,
        "memory_ball_help": 1,
        "memory_stray_friend": 1,
        "memory_first_flight": 1,
        "memory_first_music": 1,
        "resident_yutnori": 2,
        "resident_frame": 2,
    },
    "season": {
        **dict.fromkeys(
            (
                "resident_seollal",
                "resident_chuseok",
                "resident_kimjang",
                "resident_kimjang_homegrown",
                "resident_dol",
                "resident_dol_alone",
                "resident_birthday_soup",
                "resident_birthday_soup_alone",
                "resident_birthday_cake",
                "resident_birthday_cake_alone",
                "resident_tree_trim",
                "resident_tree_trim_alone",
                "resident_snowman",
                "resident_snowman_alone",
                "resident_gifts",
            ),
            0,
        ),
        **dict.fromkeys(
            (
                "memory_first_snow",
                "season_spring",
                "season_summer",
                "season_autumn",
                "season_winter",
            ),
            1,
        ),
        **dict.fromkeys(
            (
                "memory_rain_window",
                "memory_tropical_night",
                "resident_saw_rainbow",
                "resident_ate_kimchi",
                "resident_pyeongsang",
                "resident_ondol",
                "resident_fireplace",
                "resident_fireplace_alone",
                "resident_azalea",
                "resident_azalea_alone",
                "resident_hammock",
                "resident_hammock_alone",
                "resident_tent",
                "resident_tent_alone",
            ),
            2,
        ),
    },
}
_SECTION_OF = {event: name for name, events in _RANKS.items() for event in events}
# The only values an issue copies from a record; rooms and entities never do.
_FIELDS = (
    "resident_id",
    "resident_name",
    "peer_id",
    "peer_name",
    "detail",
    "work_id",
    "crop",
    "grower",
    "grower_name",
    "cook",
    "cook_name",
)


def _time(value) -> float | None:
    value = finite(value)
    return value if value is not None and 0 < value < 4e9 else None


def _local_date(at: float) -> date:
    return dt_util.as_local(datetime.fromtimestamp(at, UTC)).date()


def _month(at: float) -> str:
    return _local_date(at).strftime("%Y-%m")


def _next_month(day: date) -> date:
    return (day.replace(day=1) + timedelta(days=32)).replace(day=1)


def _bounds(month: str) -> tuple[float, float]:
    """The first and last second of a local month."""
    first = date.fromisoformat(f"{month}-01")
    return (
        dt_util.start_of_local_day(first).timestamp(),
        dt_util.start_of_local_day(_next_month(first)).timestamp() - 1,
    )


def _covered(month: str, raw_from, raw_until) -> tuple[float, float] | None:
    """A saved range cut to its month, or nothing when it is not of that month."""
    since, until = _time(raw_from), _time(raw_until)
    if len(month) != 7 or since is None or until is None or since > until:
        return None
    try:
        start, end = _bounds(month)
    except ValueError, OverflowError:
        return None
    if until < start - _ZONE_SLACK or since > end + _ZONE_SLACK:
        return None
    return min(max(since, start), end), min(max(until, start), end)


def _key(section: str, item: dict) -> str:
    """Records of one cause or one kind of moment share a line."""
    event = item["event"]
    if section == "works":
        return item.get("work_id") or (
            f"{event}:{item.get('resident_id')}:{item.get('detail')}"
        )
    if section == "season":
        # One line per experience, however many residents had it.
        return event
    pair = sorted(str(item.get(name) or "") for name in ("resident_id", "peer_id"))
    return f"{event}:{':'.join(pair)}"


def _order(item: dict) -> tuple:
    """Best first; a full order, so the pick never depends on when a record came."""
    who = str(item.get("resident_id") or "")
    return item["rank"], -item["at"], item["key"], who


def _clean_item(section: str, raw, *, rank=None) -> dict | None:
    if not isinstance(raw, dict):
        return None
    event = raw.get("event")
    at = _time(raw.get("at"))
    if not isinstance(event, str) or _SECTION_OF.get(event) != section or at is None:
        return None
    item = {"event": event, "at": at}
    for name in _FIELDS:
        value = raw.get(name)
        if isinstance(value, str):
            item[name] = value[:128]
    if rank is None:
        saved = raw.get("rank")
        rank = saved if type(saved) is int else _RANKS[section][event]
    item["rank"] = rank
    item["key"] = _key(section, item)
    return item


def _merge(items: list[dict], item: dict) -> list[dict]:
    """The best few lines of a section; merging a record again changes nothing."""
    same = [row for row in items if row["key"] == item["key"]]
    best = min([item, *same], key=_order)
    others = [row for row in items if row["key"] != item["key"]]
    return sorted([*others, best], key=_order)[:PER_SECTION]


class Newsletters:
    """Issues by local month, the latest ``MAX_ISSUES`` of them."""

    def __init__(self) -> None:
        self.issues: dict[str, dict] = {}

    def _cover(self, month: str, at: float) -> tuple[dict | None, bool]:
        """Widen the collected part of a month to ``at``; tell whether it is new."""
        start, end = _bounds(month)
        at = min(max(at, start), end)
        issue = self.issues.get(month)
        if issue is not None:
            issue["from"] = min(issue["from"], at)
            issue["until"] = max(issue["until"], at)
            return issue, False
        if len(self.issues) >= MAX_ISSUES and month < min(self.issues):
            return None, False
        issue = self.issues[month] = {
            "from": at,
            "until": at,
            **{name: [] for name in SECTIONS},
        }
        for old in sorted(self.issues)[:-MAX_ISSUES]:
            del self.issues[old]
        return issue, True

    def observe(self, now: float) -> bool:
        """Note that the house was running; true when a new month's issue began."""
        return self._cover(_month(now), now)[1]

    def add(self, record: dict, *, first_work: bool = False) -> None:
        event = record.get("event")
        section = _SECTION_OF.get(event) if isinstance(event, str) else None
        if section is None:
            return
        item = _clean_item(section, record, rank=0 if first_work else None)
        if item is None:
            return
        issue, _new = self._cover(_month(item["at"]), item["at"])
        if issue is not None:
            issue[section] = _merge(issue[section], item)

    def backfill(self, journal, memories, saved_at, works) -> None:
        """Start from the records of a save that had no newsletter yet.

        The journal drops its oldest entries first, so it is complete only from its
        oldest retained one; nothing before that is claimed or taken from memories.
        """
        times = [at for row in journal if (at := _time(row.get("at"))) is not None]
        if not times:
            return
        floor = min(times)
        end = max(floor, _time(saved_at) or max(times))
        day = _local_date(floor).replace(day=1)
        while day <= _local_date(end):
            month = day.strftime("%Y-%m")
            start, last = _bounds(month)
            self._cover(month, max(start, floor))
            self._cover(month, min(last, end))
            day = _next_month(day)
        episodes = [row for row in memories if row.get("kind")]
        for row in [*journal, *episodes]:
            at = _time(row.get("at"))
            if at is None or not floor <= at <= end:
                continue
            work_id = row.get("work_id")
            work = works.get(work_id) if isinstance(work_id, str) else None
            self.add(
                row,
                first_work=bool(
                    work
                    and work.get("first")
                    and row.get("event") == "resident_work_finished"
                ),
            )

    def view(self, now: float) -> list[dict]:
        """Published issues, newest first; a month comes out on its last day."""
        today = _local_date(now)
        current = today.strftime("%Y-%m")
        last_day = (today + timedelta(days=1)).month != today.month
        rows = []
        for month in sorted(self.issues, reverse=True):
            if month > current or (month == current and not last_day):
                continue
            issue = self.issues[month]
            start, end = _bounds(month)
            final = month < current
            rows.append(
                {
                    "month": month,
                    "from": issue["from"],
                    "until": issue["until"],
                    "final": final,
                    "partial": _local_date(issue["from"]) > _local_date(start)
                    or (final and _local_date(issue["until"]) < _local_date(end)),
                    **{name: [dict(row) for row in issue[name]] for name in SECTIONS},
                }
            )
        return rows

    def dump(self) -> dict:
        return {
            month: {
                "from": issue["from"],
                "until": issue["until"],
                **{name: [dict(row) for row in issue[name]] for name in SECTIONS},
            }
            for month, issue in self.issues.items()
        }

    @classmethod
    def restore(cls, raw: dict) -> Newsletters:
        """Keep what is readable; a damaged issue or line is dropped, not guessed."""
        restored = cls()
        for month in sorted(key for key in raw if isinstance(key, str)):
            issue = raw[month]
            if not isinstance(issue, dict):
                continue
            covered = _covered(month, issue.get("from"), issue.get("until"))
            if covered is None:
                continue
            row = {"from": covered[0], "until": covered[1]}
            for name in SECTIONS:
                row[name] = []
                saved = issue.get(name)
                for value in saved if isinstance(saved, list) else []:
                    if item := _clean_item(name, value):
                        row[name] = _merge(row[name], item)
            restored.issues[month] = row
        for old in sorted(restored.issues)[:-MAX_ISSUES]:
            del restored.issues[old]
        return restored
