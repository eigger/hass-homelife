"""Residents, player interaction, memories and seasons."""

from collections import Counter
from datetime import UTC, date, datetime
from typing import Any

from homeassistant.core import (
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from . import (
    birthday,
    christmas,
    comforts,
    creativity,
    direct_play,
    event_props,
    holidays,
    kimjang,
    outings,
    pyeongsang,
    snowman,
    together,
    yutnori,
)
from .apartment import Furniture
from .const import MOVEMENT_SECONDS, PET_KINDS, RESIDENT_ID, ROOM_ID
from .conversations import free_to_talk
from .family import refresh_returning
from .memory_book import CARD_OF, SCENE_CARDS, build_moment, build_scene
from .room_kinds import ROOM_KINDS
from .room_relationship import add_familiarity, local_date
from .routine import advance_needs, advance_social, connected

MAX_JOURNAL_ENTRIES = 100
MAX_MEMORIES = 100
INTERACTION_COOLDOWN = 60
REACTION_SECONDS = 15


def _at_leisure(view, urgent):
    """Free to talk, or reading quietly: a lesson or a present can interrupt that."""
    if view["activity"] != "read" or view.get("event_id"):
        return free_to_talk(view, urgent)
    return view["id"] not in urgent and not view.get("player", {}).get("reaction")


class ResidentsMixin:
    """Residents, player interaction, memories and seasons."""

    @staticmethod
    def _player_snapshot(
        last_at: float | None,
        reaction: str | None,
        until: float | None,
        now: float,
    ) -> dict[str, Any]:
        return {
            "can_interact": last_at is None or now >= last_at + INTERACTION_COOLDOWN,
            "reaction": reaction if until is not None and now < until else None,
        }

    @callback
    def async_throw_ball(
        self, room_id: str, x: int, y: int, *, expected: tuple[str, str] | None = None
    ) -> None:
        """Acquire only on release, synchronously across all subscribers."""
        now = dt_util.utcnow().timestamp()
        if expected is None:
            plans = self._resident_members_snapshot(now, self._lit_rooms())
        else:
            # A rejected approval must not advance routines or expire another throw.
            if (
                self._throw
                or expected[0] not in self.apartment.residents
                or expected[1] not in self.apartment.furniture
                # A rejected approval must not make a first plan either.
                or self._plan is None
                or any(
                    member.planned_activity is None
                    for member in self.apartment.residents.values()
                )
            ):
                raise HomeAssistantError("ball_unavailable")
            plans = self._read_plan(now)
        if self._throw:
            raise HomeAssistantError("ball_unavailable")
        site = direct_play.throw_site(
            self.apartment,
            self._placed_lamp(),
            self.events.active,
            plans,
            room_id,
            x,
            y,
            now,
        )
        if not site or (expected and (site["pet"], site["target"]) != expected):
            raise HomeAssistantError("ball_unavailable")
        self._throw = site
        self.observation = None
        self._schedule_and_publish(now)

    @callback
    def async_interact_resident(self, resident_id: str, action: str) -> dict[str, Any]:
        """Interact locally; never control a device or the resident's routine."""
        now = dt_util.utcnow().timestamp()
        if action not in ("greet", "play", "pet"):
            raise HomeAssistantError("invalid_interaction")
        member = self.apartment.residents.get(resident_id)
        if member is None:
            raise HomeAssistantError("invalid_resident")
        if action == "pet" and member.kind not in PET_KINDS:
            raise HomeAssistantError("invalid_interaction")
        if not outings.at_home(member, now):
            # Nobody is there to answer: nothing is recorded and nothing fails.
            return self._player_snapshot(member.player_last_at, None, None, now)
        last_at = member.player_last_at
        if last_at is not None and now < last_at + INTERACTION_COOLDOWN:
            raise HomeAssistantError("interaction_cooldown")
        snapshot = self.snapshot(now)
        view = next(
            item
            for item in snapshot["apartment"]["residents"]
            if item["id"] == resident_id
        )
        activity = view["activity"]
        # Where they are now, which is not always the room they were assigned to.
        room_id = view["current_room_id"]
        if activity in ("sleep", "nap", "charge"):
            reaction = "sleepy"
        elif activity in ("desk", "chair", "read") and action == "greet":
            reaction = "reading"
        elif action == "pet":
            if member.kind == "cat":
                reaction = "pet_cat"
            elif member.kind == "fox":
                reaction = "pet_fox"
            else:
                reaction = "pet_dog"
        elif action == "play":
            reaction = "pet_play" if member.kind in PET_KINDS else "play"
        else:
            reaction = "greet"
        add_familiarity(member, now, 0.25)
        date = local_date(now)
        if member.relationship["interaction_date"] != date and reaction != "sleepy":
            member.relationship["interaction_date"] = date
            self._log_journal(
                now,
                resident_id=member.id,
                resident_name=member.name,
                room_id=room_id,
                event="interaction",
                detail=action,
            )
            self._remember(
                member,
                "first_interaction",
                now,
                room_id,
                activity=activity,
                detail=action,
            )
        member.player_last_at = now
        member.player_reaction = reaction
        member.player_reaction_until = now + REACTION_SECONDS
        if action in ("play", "pet") and reaction != "sleepy":
            member.fun = min(100, member.fun + (8 if action == "play" else 5))
        state = self._player_snapshot(now, reaction, member.player_reaction_until, now)
        self._changed(now)
        return state

    @callback
    def async_add_resident(
        self, name: str, kind: str, room_id: str, color: str = "#6c92b8"
    ) -> str:
        """Add a new person, pet or companion character and log to the journal."""
        member = self.apartment.add_resident(name, kind, room_id, color)
        now = dt_util.utcnow().timestamp()
        member.needs_updated_at = now
        member.joined_at = now
        member.social_updated_at = now
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=member.room_id,
            event="resident_joined",
            detail=member.kind,
        )
        self._changed(now)
        return member.id

    @callback
    def async_update_resident(
        self,
        resident_id: str,
        *,
        name: str | None = None,
        kind: str | None = None,
        room_id: str | None = None,
        color: str | None = None,
    ) -> None:
        """Update an additional resident's profile."""
        if resident_id in self._yard_visits:
            self._stop_yard_garden(resident_id, dt_util.utcnow().timestamp())
        self.apartment.update_resident(
            resident_id, name=name, kind=kind, room_id=room_id, color=color
        )
        # A pet or a robot cannot stay linked to a person.
        self._sync_family()
        self._settle_snow(resident_id)
        self._yard_visits.pop(resident_id, None)
        self._yard_idle_starts.pop(resident_id, None)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_resident(self, resident_id: str) -> None:
        """Remove an additional resident and log to the journal."""
        now = dt_util.utcnow().timestamp()
        self._collect_memories(now, schedule_save=False)
        member = self.apartment.remove_resident(resident_id)
        self._treats.pop(resident_id, None)
        self._sync_family()
        self._prune_traces(now)
        self._memory_observations = {
            key: state
            for key, state in self._memory_observations.items()
            if not key.startswith(f"{resident_id}:")
        }
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=member.room_id,
            event="resident_left",
            detail=member.kind,
        )
        self._update_requests(now, create=False)
        self._changed(now)

    @callback
    def _record_work(self, work, room_id, old_skill, now):
        author = dict(
            resident_id=work["author"], resident_name=work["name"], room_id=room_id
        )
        friend = work.get("coauthor")
        self._log_journal(
            work["created_at"],
            **author,
            event="resident_picture_book" if friend else "resident_work_finished",
            detail=work["kind"],
            work_id=work["id"],
            peer_id=friend,
            peer_name=work.get("coauthor_name"),
        )
        if work["first"]:
            self._retain_milestone(self.journal[-1], "first_work", now)
        self._record_learned(work, author, old_skill, now)
        self._tidy_works(now)

    @callback
    def _record_produce(self, row, room_id, old_skill, now):
        """Journal a harvest or a dish; neither is a gallery work."""
        author = dict(
            resident_id=row["author"], resident_name=row["name"], room_id=room_id
        )
        if row["result"] == "harvest":
            event, extra = "resident_harvested", {}
        elif row["crop"]:
            event = (
                "resident_dish_own_crop"
                if row["grower"] == row["author"]
                else "resident_dish_homegrown"
            )
            extra = {
                "crop": row["crop"],
                "grower": row["grower"],
                "grower_name": row["grower_name"],
            }
        else:
            event, extra = "resident_dish_finished", {}
        self._log_journal(
            row["created_at"], **author, event=event, detail=row["kind"], extra=extra
        )
        self._record_learned(row, author, old_skill, now)

    @callback
    def _record_eaten(self, dish, member, room_id, now):
        other = dish["cook"] != member.id
        extra = {"cook": dish["cook"], "cook_name": dish["cook_name"]}
        if dish["crop"]:
            extra |= {k: dish[k] for k in ("crop", "grower", "grower_name")}
        self._log_journal(
            now,
            resident_id=member.id,
            resident_name=member.name,
            room_id=room_id,
            event="resident_ate_homegrown" if dish["crop"] else "resident_ate_dish",
            detail=dish["kind"],
            peer_id=dish["cook"] if other else None,
            peer_name=dish["cook_name"] if other else None,
            extra=extra,
        )

    def _prop_key(self, kind: str, now: float) -> str | None:
        """The day a prop of this kind is wanted on, or None when none is."""
        if not self.request_settings.get("event_props", True) or any(
            item.kind == kind for item in self.apartment.furniture.values()
        ):
            return None
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().isoformat()
        # A step being shown keeps its prop, though it is the last one.
        run = getattr(self, "_event_run", None)
        if (
            run
            and run["mat"] == event_props.prop_id(kind)
            and run["slot"] == int(now // MOVEMENT_SECONDS)
        ):
            return day
        people = [
            member
            for member in self.apartment.residents.values()
            if member.kind.startswith("person_")
            and not self._onboarding_pinned(member)
            and outings.at_home(member, now)
        ]
        pair = any(
            connected(a, b) for n, a in enumerate(people) for b in people[n + 1 :]
        )
        for event in event_props.EVENTS:
            if kind != event.MAT:
                continue
            key = self._event_key(event, now)
            if key is None or self._event_done(event, key):
                continue
            if event in birthday.PARTIES:
                # A party may be held alone, by whose day it is.
                due = self._birthdays_due(event, key)
                if any(member in people for member in due):
                    return day
            elif pair:
                return day
        return None

    @callback
    def _prune_event_props(self, now: float) -> None:
        """Put away each prop that is no longer wanted or no longer has its spot."""
        home = self.apartment
        lamp = self._placed_lamp()
        for key, item in list(home.props.items()):
            # The snowman is laid out and cleared away by its own rules (snowman.py).
            if key == snowman.PROP:
                continue
            space = home.spaces.get(item.room_id)
            if (
                space
                and self._prop_key(item.kind, now) == self._prop_days.get(key)
                and event_props.is_clear(home, lamp, space, item.kind, item.x, item.y)
            ):
                continue
            del home.props[key]
            self._prop_days.pop(key, None)
            run = getattr(self, "_event_run", None)
            if run and run["mat"] == key:
                # What was under way there begins anew wherever it is held next.
                self._event_run = None
            self._world_dirty = True

    @callback
    def _add_event_props(self, now: float, plans: list[dict]) -> None:
        """Lay out each prop that is due, where there is free floor for it."""
        home = self.apartment
        due = [
            (kind, day)
            for kind in event_props.KINDS
            if event_props.prop_id(kind) not in home.props
            and (day := self._prop_key(kind, now))
        ]
        if not due:
            return
        points: dict[str, list] = {}
        bodies: dict[str, list] = {}
        for scene in self.events.active:
            if scene.kind in ("parcel", "paper", "ball"):
                points.setdefault(scene.room, []).append(tuple(scene.offset))
        for plan in plans:
            if (space := home.spaces.get(plan["current_room_id"])) is not None:
                bodies.setdefault(space.id, []).append(
                    (plan["x"] * space.width / 100, plan["y"] * space.height / 100)
                )
        for kind, day in due:
            spot = event_props.find_spot(
                home,
                self._placed_lamp(),
                kind,
                self._prop_rooms(kind, now, plans),
                points=points,
                bodies=bodies,
            )
            if spot is None:
                continue
            key = event_props.prop_id(kind)
            home.props[key] = Furniture(key, spot[0], kind, *spot[1:])
            self._prop_days[key] = day
            self._world_dirty = True

    def _prop_rooms(self, kind: str, now: float, plans: list[dict]) -> list[str]:
        """The rooms to look for free floor in, best first."""
        home = self.apartment
        near = {
            kimjang.MAT: kimjang.KIMCHI_FRIDGE,
            christmas.GIFTS.MAT: christmas.TRIM.MAT,
        }.get(kind)
        beside = {i.room_id for i in home.furniture.values() if i.kind == near}
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).date()
        hosts = (
            {who.id for who in birthday.celebrants(home, birthday.SOUP, day)}
            if kind == birthday.MAT
            else set()
        )
        # Where the people are now: those who do it must meet there, or come there.
        there = Counter(
            plan["current_room_id"]
            for plan in plans
            if plan["kind"].startswith("person_")
        )
        theirs = {p["current_room_id"] for p in plans if p["id"] in hosts}
        return sorted(
            home.spaces,
            key=lambda room: (
                room not in beside,
                room not in theirs,
                -min(there[room], 2),
                not ((row := ROOM_KINDS.get(home.spaces[room].kind)) and row.gathers),
                room,
            ),
        )

    def _event_key(self, event, now: float) -> int | str | None:
        """What a seasonal event at this time counts for (a year, a day), or None."""
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        if local.hour not in event.HOURS:
            return None
        if event is kimjang:
            return self._kimjang_year(now)
        if event in holidays.HOLIDAYS:
            return local.date().isoformat() if self._holiday(now) is event else None
        if event is yutnori:
            return local.date().isoformat() if self._holiday(now) else None
        if event in birthday.PARTIES:
            day = local.date()
            theirs = birthday.celebrants(self.apartment, event, day)
            return day.isoformat() if theirs else None
        if event in christmas.CHRISTMAS:
            day = local.date()
            return day.isoformat() if event.on(day) else None
        if event in comforts.COMFORTS:
            held = comforts.holds(event, self._season(now)[0], self._holiday(now))
            if event is comforts.FRAME and not self._pictured(now):
                return None
            return local.date().isoformat() if held else None
        if self._season(now)[0] == "summer":
            return local.date().isoformat()
        return None

    def _event_done(self, event, key) -> bool:
        """Whether the event of this year or day has been held to its end."""
        if event is kimjang:
            return kimjang.made(self.apartment, key)
        if event in holidays.HOLIDAYS:
            return getattr(self, "_holiday_day", None) == key
        if event is yutnori:
            return getattr(self, "_yutnori_day", None) == key
        if event in birthday.PARTIES:
            return not self._birthdays_due(event, key)
        if event in christmas.CHRISTMAS:
            return getattr(self, "_christmas_held", None) == (event.name, key)
        if event in comforts.COMFORTS:
            return (getattr(self, "_comforts_held", None) or {}).get(event.name) == key
        return getattr(self, "_pyeongsang_day", None) == key

    def _pictured(self, now: float) -> dict:
        """The people with a memory to look at on this day and its kind, by ID."""
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).toordinal()
        return {
            who: kind
            for who, member in self.apartment.residents.items()
            if member.kind.startswith("person_")
            and (kind := comforts.pictured(self.memories, who, day))
        }

    def _birthdays_due(self, party, key: str) -> list:
        """Whose birthday it is on the day of this key and who has not had the party."""
        day, held = getattr(self, "_birthdays_held", None) or (None, ())
        return [
            member
            for member in birthday.celebrants(
                self.apartment, party, date.fromisoformat(key)
            )
            if day != key or (party.name, member.id) not in held
        ]

    @callback
    def _finish_event(self, event, key, pair, room_id, now, trail=()):
        """Record an event whose last step has just been planned, and keep its scene."""
        previous = self.journal[-1] if self.journal else None
        self._record_event(event, key, pair, room_id, now)
        # A second look at the same party writes nothing, and keeps the scene too.
        if self.journal and (entry := self.journal[-1]) is not previous:
            self._keep_scene(event, entry, pair, room_id, now, trail)

    def _keep_scene(self, event, entry, pair, room_id, now, trail):
        extra = {}
        if event is birthday.DOL:
            extra["dol_pick"] = birthday.pick_of(pair[0].id)
        if event is yutnori:
            extra["winner"] = pair[0].id
        if event is comforts.FRAME:
            run = getattr(self, "_event_run", None) or {}
            extra["recall"] = run.get("recall")
        if crop := entry.get("crop"):
            extra["crop"] = crop
        scene = build_scene(
            self.apartment,
            entry["event"],
            trail,
            room_id,
            entry["at"],
            date=dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().isoformat(),
            season=self._season(now)[0],
            step_seconds=MOVEMENT_SECONDS,
            extra=extra,
        )
        self.memory_book.set_scene(entry["event"], scene)

    @callback
    def _record_event(self, event, key, pair, room_id, now):
        if event in birthday.PARTIES:
            self._finish_birthday(event, key, pair, room_id, now)
            return
        if event in christmas.CHRISTMAS:
            self._finish_christmas(event, key, pair, room_id, now)
            return
        if event in comforts.COMFORTS:
            self._finish_comfort(event, key, pair, room_id, now)
            return
        if event is not kimjang:
            if event is pyeongsang:
                name, self._pyeongsang_day = "pyeongsang", key
            elif event is yutnori:
                name, self._yutnori_day = "yutnori", key
            else:
                name, self._holiday_day = event.name, key
            first, second = pair
            self._log_journal(
                now,
                resident_id=first.id,
                resident_name=first.name,
                room_id=room_id,
                event=f"resident_{name}",
                peer_id=second.id,
                peer_name=second.name,
            )
            return
        row = kimjang.store(
            self.apartment, key, pair, now, creativity.seasoning(self.apartment)
        )
        self._record_kimjang(row, room_id)
        self._world_dirty = True

    @callback
    def _finish_birthday(self, party, key, people, room_id, now):
        """Record a birthday once, though the last step may be planned several times."""
        host, friend = (*people, None)[:2]
        day, held = getattr(self, "_birthdays_held", None) or (None, frozenset())
        held = held if day == key else frozenset()
        if (party.name, host.id) in held:
            return
        self._birthdays_held = (key, held | {(party.name, host.id)})
        self._log_journal(
            now,
            resident_id=host.id,
            resident_name=host.name,
            room_id=room_id,
            event=f"resident_{party.name}" + ("" if friend else "_alone"),
            detail=birthday.pick_of(host.id) if party is birthday.DOL else None,
            peer_id=friend.id if friend else None,
            peer_name=friend.name if friend else None,
        )
        self._world_dirty = True

    @callback
    def _finish_christmas(self, event, key, people, room_id, now):
        first, friend = (*people, None)[:2]
        gifts = event is christmas.GIFTS
        self._christmas_held = (event.name, key)
        self._log_journal(
            now,
            resident_id=first.id,
            resident_name=first.name,
            room_id=room_id,
            event=f"resident_{event.name}" + ("" if friend else "_alone"),
            detail=christmas.present_for(first.id) if gifts else None,
            peer_id=friend.id if friend else None,
            peer_name=friend.name if friend else None,
        )
        self._world_dirty = True

    @callback
    def _finish_comfort(self, event, key, people, room_id, now):
        first, friend = (*people, None)[:2]
        held = getattr(self, "_comforts_held", None) or {}
        self._comforts_held = {**held, event.name: key}
        self._log_journal(
            now,
            resident_id=first.id,
            resident_name=first.name,
            room_id=room_id,
            event=f"resident_{event.name}" + ("" if friend else "_alone"),
            peer_id=friend.id if friend else None,
            peer_name=friend.name if friend else None,
        )
        self._world_dirty = True

    def _tree_trimmed(self, local: datetime) -> bool:
        """Whether the ornaments are up: always, but on the 24th only once they are hung.

        They are up again when it is too late to do it (after a restart, say), and stay
        up that day where nobody lives who could.
        """
        day = local.date()
        return (
            not christmas.TRIM.on(day)
            or local.hour > christmas.TRIM.HOURS[-1]
            or self._event_done(christmas.TRIM, day.isoformat())
            or not any(
                who.kind.startswith("person_")
                for who in self.apartment.residents.values()
            )
        )

    @callback
    def _record_kimjang(self, row, room_id):
        first, second = row["makers"]
        self._log_journal(
            row["created_at"],
            resident_id=first["id"],
            resident_name=first["name"],
            room_id=room_id,
            event="resident_kimjang_homegrown" if row["crop"] else "resident_kimjang",
            peer_id=second["id"],
            peer_name=second["name"],
            extra={k: row[k] for k in ("crop", "grower", "grower_name")}
            if row["crop"]
            else None,
        )

    @callback
    def _record_learned(self, work, author, old_skill, now):
        field = creativity.TASKS[work["kind"]].field
        for kind, task in creativity.TASKS.items():
            if (
                task.field == field
                and not task.book
                and old_skill < task.minimum <= work["skill_after"]
            ):
                self._log_journal(
                    now,
                    **author,
                    event="resident_work_learned",
                    detail=kind,
                    work_id=work["id"] if field in creativity.GALLERY else None,
                )

    def _share_growth(
        self,
        awake,
        urgent,
        views,
        now,
    ):
        """Lessons, presents and ambitions, decided after everyone's plan is known.

        Only a committed plan changes anything; a view replays running lessons.
        """
        home = self.apartment
        day = dt_util.as_local(datetime.fromtimestamp(now, UTC)).date().toordinal()
        free = [
            (member, view)
            for member, view in awake
            if together.eligible(member) and _at_leisure(view, urgent)
        ]
        pairs = [
            (member, peer)
            for index, (member, view) in enumerate(free)
            for peer, other in free[index + 1 :]
            if view["current_room_id"] == other["current_room_id"]
            and connected(member, peer)
        ]
        lessons = getattr(self, "_lessons", None)
        if lessons is None:
            lessons = self._lessons = {}
        talk = self.conversations.active
        if talk:
            talkers = {talk.fact.who, talk.listener}
            pairs = [p for p in pairs if not talkers & {p[0].id, p[1].id}]
        rooms = {view["id"]: view["current_room_id"] for view in views}
        for teacher, learner, area, before in together.teach(
            lessons, pairs, now, day, creativity.FIELDS
        ):
            author = dict(
                resident_id=learner.id,
                resident_name=learner.name,
                room_id=rooms[learner.id],
            )
            self._log_journal(
                now,
                **author,
                event="resident_lesson",
                detail=area,
                peer_id=teacher.id,
                peer_name=teacher.name,
            )
            skill = learner.creative.skill[area]
            for kind, task in creativity.TASKS.items():
                if (
                    task.field == area
                    and not task.book
                    and before < task.minimum <= skill
                ):
                    self._log_journal(
                        now, **author, event="resident_work_learned", detail=kind
                    )
            self._world_dirty = True
        together.show_lessons(lessons, pairs, views)
        for giver, friend, work in together.give(home, pairs, now, day):
            self._log_journal(
                now,
                resident_id=giver.id,
                resident_name=giver.name,
                room_id=rooms[giver.id],
                event="resident_gift",
                detail=work["kind"],
                work_id=work["id"],
                peer_id=friend.id,
                peer_name=friend.name,
            )
            self._remember(friend, "gift", now, rooms[friend.id], partner=giver.id)
            self._world_dirty = True
        for member in home.residents.values():
            if self._onboarding_pinned(member) or not outings.at_home(member, now):
                continue
            room_id = rooms.get(member.id, member.room_id)
            if name := together.fulfil(member):
                self._log_journal(
                    now,
                    resident_id=member.id,
                    resident_name=member.name,
                    room_id=room_id,
                    event="resident_ambition",
                    detail=name,
                )
                self._remember(member, f"ambition_{name}", now, room_id)
                self._world_dirty = True
            if together.hope(member):
                self._world_dirty = True

    def _tidy_works(self, now):
        for work in creativity.tidy_works(self.apartment):
            self._log_journal(
                now,
                resident_id=work["author"],
                resident_name=work["name"],
                room_id=ROOM_ID,
                event="resident_work_archived",
                detail=work["kind"],
            )

    @callback
    def _log_journal(
        self,
        now: float,
        *,
        resident_id: str,
        resident_name: str,
        room_id: str,
        event: str,
        detail: str | None = None,
        peer_id: str | None = None,
        peer_name: str | None = None,
        work_id: str | None = None,
        extra: dict | None = None,
    ) -> None:
        self.journal.append(
            {
                "at": round(now, 1),
                "resident_id": resident_id,
                "resident_name": resident_name,
                "room_id": room_id,
                "event": event,
                "detail": detail,
                **(extra or {}),
                **({"work_id": work_id} if work_id else {}),
                **({"peer_id": peer_id, "peer_name": peer_name} if peer_id else {}),
            }
        )
        entry = self.journal[-1]
        self._note_in_book(entry)
        work = self.apartment.works.get(work_id)
        self.newsletters.add(
            entry,
            first_work=bool(
                work and work["first"] and event == "resident_work_finished"
            ),
        )
        if len(self.journal) > MAX_JOURNAL_ENTRIES:
            self.journal = self.journal[-MAX_JOURNAL_ENTRIES:]

    def _note_in_book(self, entry: dict) -> None:
        """Put a record on its card; enough cards open a wallpaper."""
        names = {who: one.name for who, one in self.apartment.residents.items()}
        if self.memory_book.add(entry, names):
            self.unlocks |= self.memory_book.rewards()
            self._keep_moment(entry)

    def _keep_moment(self, entry: dict) -> None:
        """Copy where a card without a scene happened, so that it can be staged."""
        if CARD_OF[entry["event"]] in SCENE_CARDS:
            return
        others = entry.get("resident_ids")
        people = [entry.get("resident_id"), entry.get("peer_id")]
        people += others if isinstance(others, list) else []
        at = entry["at"]
        self.memory_book.set_moment(
            build_moment(
                self.apartment,
                entry,
                list(dict.fromkeys(who for who in people if isinstance(who, str))),
                date=dt_util.as_local(datetime.fromtimestamp(at, UTC))
                .date()
                .isoformat(),
                season=self._season(at)[0],
            )
        )

    def _advance_world(
        self,
        now: float,
        *,
        schedule_save: bool = True,
        conversation_turn=None,
        event_tick: bool = False,
        decisions=None,
        lit_rooms: set[str] | None = None,
    ) -> list[dict]:
        """Advance social ties, needs, activity plans, seasons and memories to now."""
        if self.newsletters.observe(now) and schedule_save:
            self.store.async_delay_save(self._storage_data, 1)
        self._record_season(now, schedule_save=schedule_save)
        if not self.apartment.residents:
            self._plan = ([], set(), None)
            self._prune_event_props(now)
            return []
        living = {
            member_id: member
            for member_id, member in self.apartment.residents.items()
            if not self._onboarding_pinned(member) and outings.at_home(member, now)
        }
        advance_social(living, self._visit_rooms(), now)
        for member in self.apartment.residents.values():
            if self._onboarding_pinned(member):
                # Pinned during onboarding: the clock stands still.
                member.needs_updated_at = now
                member.social_updated_at = None
                continue
            if not outings.at_home(member, now):
                # No time is spent together with somebody who is out.
                member.social_updated_at = None
            advance_needs(
                member,
                now,
                lambda timestamp: (
                    dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour
                ),
                local_day=lambda timestamp: (
                    dt_util.as_local(datetime.fromtimestamp(timestamp, UTC))
                    .date()
                    .toordinal()
                ),
            )
        self._world_dirty = False
        self._advance_outings(now)
        refresh_returning(self.apartment.residents.values(), now)
        self._forget_departed()
        self._prune_event_props(now)
        if conversation_turn is None and not event_tick:
            plans = self._plan_residents(now, lit_rooms)
        else:
            plans = self._evaluate_residents(
                now,
                self._lit_rooms() if lit_rooms is None else lit_rooms,
                conversation_turn=conversation_turn,
                event_tick=event_tick,
                decisions=decisions,
            )
        self._commit_unloading(plans, now)
        if self._advance_snacks(now, plans):
            self._world_dirty = True
        self._add_event_props(now, plans)
        self._observe_memories(now, plans)
        self._collect_memories(now, schedule_save=schedule_save)
        # Last, so that what happened in this tick can be dreamed of.
        self._observe_sleep_dreams(now, plans)
        if self._world_dirty and schedule_save:
            self.store.async_delay_save(self._storage_data, 1)
        return plans

    def _collect_memories(self, now: float, *, schedule_save: bool = True) -> None:
        """Record each habit and friendship milestone once per resident or pair."""
        created = False
        members = self.apartment.residents
        for member in members.values():
            for activity in ("sleep", "cook", "play"):
                marker = f"habit:{activity}"
                if (
                    member.habits.get(activity, 0) >= 4
                    and marker not in member.memory_marks
                ):
                    member.memory_marks.append(marker)
                    self._log_journal(
                        now,
                        resident_id=member.id,
                        resident_name=member.name,
                        room_id=member.room_id,
                        event="habit_memory",
                        detail=activity,
                    )
                    self._retain_milestone(self.journal[-1], marker, now)
                    created = True
            for other_id, seconds in member.affinity.items():
                other = members.get(other_id)
                marker = f"friend:{other_id}"
                if other and seconds >= 3600 and marker not in member.memory_marks:
                    member.memory_marks.append(marker)
                    other_marker = f"friend:{member.id}"
                    if other_marker not in other.memory_marks:
                        other.memory_marks.append(other_marker)
                    self._log_journal(
                        now,
                        resident_id=member.id,
                        resident_name=member.name,
                        room_id=member.room_id,
                        event="friend_memory",
                        detail=other.name,
                        peer_id=other.id,
                        peer_name=other.name,
                    )
                    self._retain_milestone(self.journal[-1], marker, now)
                    created = True
        if created and schedule_save:
            self.store.async_delay_save(self._storage_data, 1)

    def _season(self, now: float) -> tuple[str, str]:
        """Use Home Assistant local time and latitude for meteorological seasons."""
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        names = ("winter", "spring", "summer", "autumn")
        index = (local.month % 12) // 3
        if (self.hass.config.latitude or 0) < 0:
            index = (index + 2) % 4
        season = names[index]
        # December and the following January/February form one season.
        year = local.year + (1 if local.month == 12 else 0)
        return season, f"{year}:{season}"

    def _holiday(self, now: float) -> holidays.Holiday | None:
        """The holiday of this local day, or None."""
        return holidays.on(dt_util.as_local(datetime.fromtimestamp(now, UTC)).date())

    def _kimjang_year(self, now: float) -> int | None:
        """The year of the kimjang that may be held now, or None."""
        local = dt_util.as_local(datetime.fromtimestamp(now, UTC))
        return kimjang.year_of(local, (self.hass.config.latitude or 0) < 0)

    def _record_season(self, now: float, *, schedule_save: bool = True) -> str:
        season, marker = self._season(now)
        if marker != self.season_marker:
            self.season_marker = marker
            self._log_journal(
                now,
                resident_id=RESIDENT_ID,
                resident_name="Mori",
                room_id=ROOM_ID,
                event=f"season_{season}",
            )
            if schedule_save:
                self.store.async_delay_save(self._storage_data, 1)
        return season
