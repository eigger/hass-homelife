"""Between the planner and the selector (``choice``): what it is shown and what is kept.

What a resident is as a tick begins (needs, the room they are in, whether the tick is
theirs to spend) is settled by the first plan of the tick and held for its later plans
and reads. The places left are gathered for every resident in turn, so that what an
earlier one took is left out. No read changes anything.

What is lately done and the choice being carried out are saved, so that a restart does
not begin everybody's day anew. They are kept with the time they happened: whatever the
home was off for has passed, and nothing is made up for it.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass, field, replace
from datetime import UTC, datetime

from homeassistant.util import dt as dt_util

from . import choice, feelings
from .chores import past_time
from .const import MOVEMENT_SECONDS

# Furniture the selector looks at.
CHOICE_KINDS = frozenset(
    (
        *choice.LEISURE_ACTIVITIES,
        *choice.SLEEP_FURNITURE,
        "pet_bed",
        "electric_blanket",
        "charging_station",
    )
)


# What a rest on the bare floor has none of. Talking to a friend does not end it.
NOT_IDLE = (
    "furniture_id",
    "opening_id",
    "coping",
    "event_id",
    "shared_step",
    "pet_step",
    "ball_step",
    "household_step",
    "exercise_step",
    "listening_to",
)


@dataclass(slots=True)
class Start:
    """A resident as the tick began."""

    tick: int
    # Their own room: somebody who is moved to another starts the tick over.
    own: str
    energy: float
    fun: float
    room_id: str
    # What they had lately done.
    done: dict[str, float] = field(default_factory=dict)
    # What they had done most, and the rooms where a friend was resting.
    habits: dict[str, int] = field(default_factory=dict)
    company: frozenset[str] = frozenset()
    # In a nap of their own choosing, which nothing new interrupts.
    napping: bool = False
    # Asleep on the tick before: whoever gets up does so in the room they slept in.
    slept: bool = False
    # Since when they were lying asleep, if they were, and what the room was like then.
    lain: tuple[float, dict[str, float]] | None = None
    # Settled by the first plan: whether the room has become clearly worse since.
    worse: bool | None = None
    # Settled by the first plan: whether no room bothers them, whether the tick is
    # free, the rooms stayed out of and the room an existing schedule wants them in
    # ("" for none).
    at_ease: bool | None = None
    free: bool | None = None
    avoid: frozenset[str] = frozenset()
    # When they got away to where they shelter, if they do.
    flight: float | None = None
    # The room a sleeper got up for on this tick, to lie down there (False for none).
    rose: str | bool | None = None
    errand: str | None = None


# How much a room changes before somebody who sleeps through it minds it anew.
WORSE = {"temperature": 3.0, "humidity": 15.0}


def _climate(readings, room_id) -> dict[str, float]:
    """The temperature and humidity of a room, as far as they are known."""
    return {
        axis: values[room_id].value
        for axis, values in zip(WORSE, readings, strict=True)
        if room_id in values and feelings.reading_weight(values[room_id])
    }


def _bands(member) -> tuple:
    """The temperatures and the humidity a resident is at ease with."""
    preferences = member.preferences
    return feelings.comfort_band(preferences), feelings.humidity_band(preferences)


def local_midnight(now: float) -> tuple[int, float]:
    """The local day of ``now`` and when it began."""
    local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
    return local.date().toordinal(), dt_util.start_of_local_day(local).timestamp()


class ChoiceMixin:
    """The selector's state for a room runtime."""

    def _reset_choices(self) -> None:
        self._choices: dict[str, choice.Choice] = {}
        self._done: dict[str, dict[str, float]] = {}
        self._starts: dict[str, Start] = {}
        # Since when somebody has been lying asleep, and what their room was like.
        self._lain: dict[str, tuple[float, dict[str, float]]] = {}

    def _forget_dated(self, who: str) -> None:
        """Drop everything kept here that says when ``who`` did something.

        For when a link to a real person is made or ends: what was noted while it held
        must not be saved once it is gone.
        """
        for kept in (self._choices, self._done, self._starts, self._lain):
            kept.pop(who, None)
        now = dt_util.utcnow().timestamp()
        self._chore_log.forget(who, now, *local_midnight(now))

    def _choices_data(self) -> dict[str, dict]:
        """What to save of every resident who may be dated.

        Of somebody linked to a real person nothing is: the last thing done before a
        gap, or the first after it, says when that person went out or came home (see
        family.py). They start over, as a new resident does.
        """
        saved = {}
        for who in self.apartment.residents:
            if who in self.family_links:
                continue
            row = {}
            # Only what is chosen here is looked up again; the rest is nobody's concern.
            if done := {
                activity: at
                for activity, at in self._done.get(who, {}).items()
                if activity in choice.HALF_LIFE
            }:
                row["done"] = done
            if held := self._choices.get(who):
                row["choice"] = asdict(held)
            if row:
                saved[who] = row
        return saved

    def _restore_choices(self, raw, now: float) -> None:
        """Take up what was saved, leaving out whatever of it cannot be read."""
        self._reset_choices()
        for who, row in raw.items() if isinstance(raw, dict) else ():
            if who not in self.apartment.residents or not isinstance(row, dict):
                continue
            done = row.get("done")
            if done := {
                activity: at
                for activity, value in (done.items() if isinstance(done, dict) else ())
                if activity in choice.HALF_LIFE
                and (at := past_time(value, now)) is not None
            }:
                self._done[who] = done
            if held := self._saved_choice(row.get("choice"), now):
                self._choices[who] = held

    def _saved_choice(self, row, now: float) -> choice.Choice | None:
        """A saved choice, if it is one that could have been made in this home."""
        if not isinstance(row, dict):
            return None
        activity, room, item_id = (
            row.get(key) for key in ("activity", "room_id", "furniture_id")
        )
        if (
            not isinstance(activity, str)
            or activity not in choice.MINUTES
            or not isinstance(room, str)
            or room not in self.apartment.indoor_spaces()
        ):
            return None
        kind = None
        if item_id is not None:
            item = (
                self.apartment.furniture.get(item_id)
                if isinstance(item_id, str)
                else None
            )
            if item is None or item.room_id != room:
                return None
            kind = item.kind
        started, seen, decided = (
            past_time(row.get(key), now) for key in ("started", "seen", "decided")
        )
        longest = 60 * choice.MINUTES[activity][1]
        if started is None or seen is None or decided is None or seen < started:
            return None
        ends = past_time(row.get("ends"), started + longest)
        if ends is None or ends <= started:
            return None
        return choice.Choice(
            activity,
            room,
            item_id,
            kind,
            started,
            ends,
            seen,
            decided,
            row.get("fallback") is True,
        )

    def _choice_start(
        self,
        member,
        tick,
        prior,
        asleep_before,
        company,
    ) -> Start:
        """``prior`` is where the last plan before this tick had them, if anywhere.

        ``company`` gives the rooms where a friend was resting then.
        """
        start = self._starts.get(member.id)
        if (
            start
            and start.tick == tick
            and start.own == member.room_id
            # A room can be taken out of the home during the tick.
            and all(
                room in self.apartment.spaces
                for room in (start.room_id, start.rose, start.errand)
                if room
            )
        ):
            return start
        room = prior.key[1] if prior else member.room_id
        if room not in self.apartment.spaces:
            room = member.room_id
        held = self._choices.get(member.id)
        start = Start(
            tick,
            member.room_id,
            member.energy,
            member.fun,
            room,
            self._done.get(member.id, {}),
            # Counted on in place as the tick goes by.
            dict(member.habits),
            company(),
            napping=bool(
                asleep_before
                and held
                and held.activity == "nap"
                and 0 <= tick * MOVEMENT_SECONDS - held.seen < 2 * MOVEMENT_SECONDS
                and member.energy < choice.NAP_UNTIL
                # Nobody naps on beside a safety alert.
                and held.room_id not in self._alarmed()
            ),
            slept=bool(asleep_before and prior),
            lain=self._lain.get(member.id),
        )
        self._starts[member.id] = start
        return start

    def _alarmed(self) -> frozenset[str]:
        """The rooms where a safety sensor is raising an alert."""
        return frozenset(
            room
            for record in self.notice_state["hazards"].values()
            if (room := record.get("room_id"))
        )

    def _worse(self, member, start, readings) -> bool:
        """Whether a sleeper's room is clearly worse than when they lay down."""
        if start.lain is None:
            return False
        now = _climate(readings, start.room_id)
        bands = dict(zip(WORSE, _bands(member), strict=True))

        def beyond(axis, value):
            low, high = bands[axis]
            return max(low - value, value - high, 0)

        return any(
            axis in now and beyond(axis, now[axis]) - beyond(axis, then) >= WORSE[axis]
            for axis, then in start.lain[1].items()
        )

    def _avoided(self, member, readings, left) -> frozenset[str]:
        """The rooms somebody who got away from a bad one stays out of.

        ``left`` is the room they got away from. While they are away, others just as
        bad are no better. Whoever has not fled goes where they like, as ever: what a
        room does to them is felt there and coped with.
        """
        if left is None:
            return frozenset()
        found = {left}
        for values, (low, high) in zip(readings, _bands(member), strict=True):
            found |= {
                room
                for room, reading in values.items()
                if feelings.reading_weight(reading) and not low <= reading.value <= high
            }
        return frozenset(found)

    def _held_seats(self, seats, present, now):
        """The seats of the last plan, and those of whoever goes on at a single place.

        The planner keeps only numbered seats; a desk or a rug has none, and somebody
        with a lower ID choosing anew would take it from under them.
        """
        at = now // MOVEMENT_SECONDS * MOVEMENT_SECONDS
        kept = dict(seats or {})
        for who, held in self._choices.items():
            if (
                who in present
                and who not in kept
                and held.furniture_id
                and held.started <= at < held.ends
                and at - held.seen < 2 * MOVEMENT_SECONDS
            ):
                kept[who] = (held.furniture_id, 0)
        # At the end of a computer session, a housemate left without a
        # pastime gets first choice. Otherwise the same lower ID can renew
        # the only computer forever. This hold lasts just this planning pass.
        for owner, old in self._choices.items():
            if (
                old.activity != "computer"
                or not old.furniture_id
                or owner not in present
                or not old.ends <= at < old.ends + MOVEMENT_SECONDS
                or at - old.seen > MOVEMENT_SECONDS
                or any(fid == old.furniture_id for fid, _ in kept.values())
            ):
                continue
            waiting = [
                who
                for who, pick in self._choices.items()
                if who in present
                and who not in kept
                and pick.fallback
                and pick.room_id == old.room_id
                and pick.activity == "play"
                and present[who].planned_activity == "play"
                and (
                    present[who].kind == "mori"
                    or present[who].kind.startswith("person_")
                )
            ]
            if waiting:
                first = min(
                    waiting,
                    key=lambda who: (self._done.get(who, {}).get("computer", 0), who),
                )
                kept[first] = (old.furniture_id, 0)
        return kept

    def _home_seen(self, member, start, rooms, seats, *, lit_rooms, lux, picks, **more):
        """What one resident finds, with every place already taken left out.

        ``picks`` holds the choices of those planned before them on this tick: a rug
        played on has no seat in ``seats``, but nobody may lie down there.
        """
        chosen = {pick.choice.furniture_id for pick in picks.values()}
        spots, full, in_use = [], set(), set()
        held = self._choices.get(member.id)
        # A lamp that goes out on a reader does not take the book away here: wanting
        # light has its own rules, and they act on a reading that is under way.
        reading = (
            held.room_id
            if held
            and held.activity == "read"
            and held.started < start.tick * MOVEMENT_SECONDS
            and start.tick * MOVEMENT_SECONDS - held.seen < 2 * MOVEMENT_SECONDS
            else None
        )
        decision, seats.decision = seats.decision, None
        for item in self.apartment.indoor_furniture():
            if item.kind not in CHOICE_KINDS or item.room_id not in rooms:
                continue
            spots.append(choice.Spot(item.id, item.kind, item.room_id))
            if seats.full(item, member.id):
                full.add(item.id)
            if item.id in chosen or not seats.empty(item, member.id):
                in_use.add(item.id)
        seats.decision = decision
        return choice.Home(
            rooms=frozenset(rooms),
            spots=tuple(spots),
            windows=frozenset(
                op.room_id
                for op in self._viewable_windows(
                    self.apartment.openings.values(), start.tick * MOVEMENT_SECONDS
                )
                if op.room_id in rooms and op.kind in ("window", "patio_door")
            ),
            # Where wanting light would not become a discomfort.
            readable=frozenset(
                room
                for room in rooms
                if room == reading
                or feelings.dark_pressure(
                    room in lit_rooms,
                    True,
                    member.preferences,
                    member.traits,
                    lux.get(room),
                )
                < feelings.ACTIVE_ON
            ),
            avoid=start.avoid,
            alarmed=self._alarmed(),
            full=frozenset(full),
            in_use=frozenset(in_use),
            **more,
        )

    @staticmethod
    def _show_idle(picks, plans) -> None:
        """Name what is done without furniture, where nothing else took its place.

        Only for a view that is still the plain rest its choice was planned as: an
        event, a friend's game or a reaction shows its own.
        """
        for view in plans:
            pick = picks.get(view["id"])
            view["idle_step"] = (
                pick.choice.activity
                if pick
                and pick.choice.activity in choice.IDLE
                and not view.get("game_screen")
                and view["activity"] == "rest"
                and view["current_room_id"] == pick.choice.room_id
                and not any(view.get(key) for key in NOT_IDLE)
                else None
            )

    def _keep_choices(self, picks, plans, now, readings) -> None:
        """Note what everybody was really shown doing, and the choices they hold.

        A choice that something else kept its resident from stays as it was last
        carried out, and is taken up again if enough of it is left.
        """
        at = now // MOVEMENT_SECONDS * MOVEMENT_SECONDS
        residents = self.apartment.residents
        for view in plans:
            who, activity = view["id"], view.get("idle_step") or view["activity"]
            pick = picks.get(who)
            if pick is not None:
                taken = pick.choice
                old = self._choices.get(who)
                same = choice.SAME_AS.get(activity, activity) == choice.SAME_AS.get(
                    taken.activity, taken.activity
                )
                if (
                    taken.activity == activity == "read"
                    and (view["coping"] or {}).get("kind") == "move_lit"
                    and view["furniture_id"]
                ):
                    # They took the book along to the light and read on there.
                    taken = replace(
                        taken,
                        room_id=view["current_room_id"],
                        furniture_id=view["furniture_id"],
                        furniture_kind=view["furniture_kind"],
                    )
                # Waiting for a light to read by is still reading.
                waiting = (
                    taken.activity == "read"
                    and (view["coping"] or {}).get("axis") == "dark"
                )
                if not waiting and not (
                    same and view["current_room_id"] == taken.room_id
                ):
                    again = old and old.started == taken.started
                    taken = replace(taken, seen=old.seen if again else taken.started)
                self._choices[who] = taken
            self._done[who] = choice.note(self._done.get(who, {}), activity, at)
            if activity in ("sleep", "nap", "charge"):
                if who not in self._lain or self._lain[who][0] > at:
                    self._lain[who] = at, _climate(readings, view["current_room_id"])
            else:
                self._lain.pop(who, None)
        for kept in (self._choices, self._done, self._starts, self._lain):
            for who in [key for key in kept if key not in residents]:
                del kept[who]
