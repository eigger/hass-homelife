"""A memo board that follows a to-do list (HA-11).

Only the state of a ``todo`` entity is read: how many items are still open. No item,
attribute or ``todo.get_items`` call is ever used, and only the number of notes (0-5)
leaves the server. Fewer open items than before has one person take a note off the
board with a smile. An item may have been deleted rather than done, so nothing says it
was finished. Everything here is in memory; nothing is saved.

A board with nothing linked is a pretend one: it holds a few notes that change by the
day, and nobody takes one, as nothing ever happens to it.
"""

from typing import Any
from zlib import crc32

from homeassistant.core import State, callback

MEMO_BOARD = "memo_board"
TAKE = "take_memo"
MAX_NOTES = 5
TAKE_SECONDS = 30.0
TAKE_WAIT = 120.0  # nobody free for this long: the moment has passed
# Further drops within this time of the last one are the same errand.
QUIET_SECONDS = 300.0


def open_items(state: State | None) -> int | None:
    """The open item count of a to-do list, or None when the state is not one."""
    if state is None or state.domain != "todo":
        return None
    value = state.state
    if not (value.isascii() and value.isdigit() and len(value) <= 9):
        return None
    return int(value)


def note_count(count: int | None) -> int:
    """How many notes hang on the board for this many open items."""
    return 0 if count is None else min(count, MAX_NOTES)


def pretend_notes(item_id: str, day: int) -> int:
    """The 1-4 notes of an unlinked board: the same all day, others another day."""
    return crc32(f"{item_id}:{day}".encode()) % 4 + 1


def _front(item, rotation: int) -> tuple[float, float]:
    """A spot just in front of a wall fixture, in room percentages."""
    dx, dy = {0: (0, 14), 90: (-14, 0), 180: (0, -14), 270: (14, 0)}[rotation]
    return max(8, min(92, item.x + dx)), max(8, min(92, item.y + dy))


class MemoMixin:
    """Follow the lists of linked boards and let one person take a note."""

    def _reset_memos(self) -> None:
        self._memo_boards: dict[str, str] = {}  # board ID -> to-do list
        self._memo_watch: dict[str, dict[str, Any]] = {}  # list -> what was watched
        self._memo_looks: dict[str, dict[str, Any]] = {}

    @callback
    def _index_memos(self) -> None:
        """Follow the list of each linked board. Called when links change."""
        boards = {}
        for item_id, item in sorted(self.apartment.furniture.items()):
            entity_id = self.apartment.bindings.get(f"furniture:{item_id}", "")
            if item.kind == MEMO_BOARD and entity_id.startswith("todo."):
                boards[item_id] = entity_id
        # A newly linked list starts with nothing to react to.
        self._memo_watch = {
            entity_id: self._memo_watch.get(entity_id) or {"quiet": 0.0, "due": None}
            for entity_id in boards.values()
        }
        self._memo_boards = boards

    @callback
    def _observe_memos(
        self, entity_id: str, old: State | None, new: State | None, now: float
    ) -> None:
        """Record a change of a watched list: the only place a drop is judged."""
        watched = self._memo_watch.get(entity_id)
        if watched is None:
            return
        before, after = open_items(old), open_items(new)
        due = watched["due"]
        if due and (after is None or after >= due["before"]):
            watched["due"] = None  # disconnected, or the items are back
        # The first value and one back from a disconnection have nothing to compare.
        if before is None or after is None or after >= before:
            return
        if now >= watched["quiet"]:
            watched["due"] = {"until": now + TAKE_WAIT, "before": before}
        watched["quiet"] = now + QUIET_SECONDS

    def _memo_notes(self, item_id: str, day: int) -> int:
        """What hangs on a board now: the list's count, or a pretend few."""
        entity_id = self.apartment.bindings.get(f"furniture:{item_id}")
        if not entity_id:
            return pretend_notes(item_id, day)
        return note_count(open_items(self.hass.states.get(entity_id)))

    @callback
    def _start_memo_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Send one person to each board whose list just got shorter."""
        self._memo_looks = {
            who: look
            for who, look in self._memo_looks.items()
            if now < look["until"] and look["furniture_id"] in self._memo_boards
        }
        for watched in self._memo_watch.values():
            if watched["due"] and now >= watched["due"]["until"]:
                watched["due"] = None
        if self._welcome.active(now):
            return
        taken = {
            who
            for looks in (self._plant_looks, self._air_looks)
            for who, look in looks.items()
            if now < look["until"]
        }
        for item_id, entity_id in self._memo_boards.items():
            watched = self._memo_watch[entity_id]
            if not watched["due"]:
                continue
            item = self.apartment.furniture[item_id]
            free = [
                plan
                for plan in plans
                if plan["id"] not in taken
                and plan["id"] not in self._memo_looks
                and self._free_for_look(plan, now)
            ]
            if not free:
                continue
            plan = min(
                free, key=lambda p: (p["current_room_id"] != item.room_id, p["id"])
            )
            watched["due"] = None  # once, however many boards show this list
            x, y = _front(item, self.apartment.rotations.get(item_id, 0))
            self._memo_looks[plan["id"]] = {
                "activity": TAKE,
                "until": now + TAKE_SECONDS,
                "current_room_id": item.room_id,
                "x": x,
                "y": y,
                "furniture_id": item.id,
                "furniture_kind": item.kind,
                "opening_id": None,
            }
            self._wake_by(now + TAKE_SECONDS)

    @callback
    def _show_memo_looks(self, plans: list[dict[str, Any]], now: float) -> None:
        """Replace, on screen only, what a resident at the board was shown doing."""
        for index, plan in enumerate(plans):
            look = self._memo_looks.get(plan["id"])
            if (
                not look
                or now >= look["until"]
                or look["furniture_id"] not in self.apartment.furniture
                or not self._free_for_look(plan, now)
            ):
                continue
            plans[index] = self._shown_look(
                plan, {k: v for k, v in look.items() if k != "until"}
            )

    def _memo_deadlines(self, now: float):
        yield from (look["until"] for look in self._memo_looks.values())
