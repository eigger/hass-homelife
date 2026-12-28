"""Prepare shared state, order residents and finish their joint plan."""

from datetime import UTC, datetime
from functools import partial
from typing import Any

from homeassistant.util import dt as dt_util

from .. import (
    birthday,
    christmas,
    comforts,
    feelings,
    holidays,
    kimjang,
    pyeongsang,
    yutnori,
)
from ..const import MOVEMENT_SECONDS, PET_KINDS, ROOM_ID
from ..diagnostic_behavior import checkpoint
from ..routine import (
    resident_room,
)
from . import commit, joint
from .commit import (
    kept,
    washes,
)
from .rules import chores as chore_rule
from .rules import comfort as comfort_rule
from .rules import devices as device_rule
from .rules import hobbies, hygiene, leisure
from .rules import meals as meal_rule
from .rules import pets as pet_rule
from .seats import _Look, _Seats
from .sleep_places import Places
from .tick import Tick

# What two friends do together step by step at one piece of furniture, each in its season.
EVENTS = (
    kimjang,
    pyeongsang,
    *holidays.HOLIDAYS,
    yutnori,
    *birthday.PARTIES,
    *christmas.CHRISTMAS,
    *comforts.COMFORTS,
)


class Round:
    """Shared reservations, slot records and participants for one planning pass."""

    def __init__(self, home, tick: Tick):
        self.home = home
        self.tick = tick
        self.result: list[dict[str, Any]] = []
        # Each one's choice for this tick, for those whose time is their own.
        self.picks = {}
        self.runs = {}
        self.cooking = {}
        self.meal_turns = kept(self.home, "_meal_turns")
        self.shades = dict(getattr(self.home, "_shades", {}))
        self.lids = dict(getattr(self.home, "_lids", {}))
        self.occupied: dict[str, set[tuple[int, int]]] = {}
        self.seats = _Seats(tick.seat_input)
        if tick.seat_input:
            for departed in tick.seat_input.keys() - tick.present.keys():
                self.seats.done(departed)

        self._pet_places()
        self._errands()
        self._bathroom()
        self._balls()
        self._season()
        self.error_helpers: dict[str, str | None] = {}
        self.utility, self.errand_rooms = chore_rule.rooms(tick)
        self.taken: set[str] = set()  # chores picked on this tick
        self.chored: set[str] = set()  # who picked one
        self.participants = joint.Participants()
        self.greeted = False

        self.closed_now = partial(
            leisure.closed_now,
            tick=tick,
            airing=tick.airing,
            reachable=self.home._dustbin_in_reach,
            busy=self.home._busy_litter_boxes,
        )

    def _pet_places(self):
        tick = self.tick
        # Pet bowls. ``levels`` is this evaluation's view of the food left: it takes in
        # what the residents evaluated so far eat or pour, for reads as well as plan
        # ticks, but only a plan tick stores it. ``bowl_log`` remembers (not saved) who
        # ate or poured in the current slot, so a plan evaluated again within the same
        # slot - a snapshot, a command - neither eats twice nor changes its mind.
        self.levels = {
            key: self.home.apartment.bowl_level(key) for key in tick.bowl_items
        }
        self.bowl_log = kept(self.home, "_bowl_log")
        self.bowl_meals: dict[str, set[str]] = {}
        self.pours: dict[str, str] = {}
        self.bowls = meal_rule.Bowls(
            self.levels, self.pours, self.bowl_log, tick.slot_base
        )

        # Pet beds. ``bed_log`` (not saved) remembers each pet's last sleep at a pet
        # bed: {pet ID: {"bed", "state" ("sleep" or "stretch"), "since", "last",
        # "prev"}}, with plan slots as the clock. Every decision of a slot is taken
        # from the record as it stood before the slot (``prev`` once the slot has
        # written its own), and the first plan tick of a slot that has something to
        # record writes it and freezes it: later re-plans of the slot (each read of
        # the world advances needs and plans again, which can flip a pet between
        # asleep and awake within one slot) never rewrite it, so a pet cannot
        # circle or stretch twice in a row. What a re-plan of the same slot shows
        # can still differ from the first (it may wake, or not), as for any
        # activity; the step it shows is always the one the record gives.
        self.bed_log = kept(self.home, "_bed_log")
        self.bed_updates: dict[str, dict | None] = {}
        # The last slot each pet was shown asleep in a pet bed, by the slot's latest
        # plan: a stretch follows only a sleep that was seen.
        self.bed_seen = kept(self.home, "_bed_seen")

        # Sleeping places. ``sleep_log`` (not saved) keeps the furniture a person or
        # Mori sleeps or naps on, so they stay there instead of picking again:
        # {ID: {"slot", "item", "prev"}}. ``prev`` is the place as it stood before the
        # slot; it settles who chooses first, so a later look at the slot agrees.
        self.sleep_log = kept(self.home, "_sleep_log")

        self.sleep_places = Places(
            tick, self.home.apartment, self.bed_log, self.sleep_log
        )

        for one in tick.present.values():
            # Nobody sits down where Mori sleeps; a person who has to sleep still may.
            if one.kind == "mori" and (spot := self.sleep_places.place_before(one)):
                self.seats.lend(spot.id, one.id)
            elif spot := self.sleep_places.place_before(one):
                self.seats.hold(spot.id, one.id)

        # Cat trees. ``tree_log`` (not saved) remembers each cat's last step on a tree:
        # {cat ID: {"tree", "step", "slot", "prev"}}. A perch or a descent is only ever
        # shown for a cat whose record from the slot just before says it took the step
        # before, so a step is never orphaned however the cat was interrupted. The first
        # plan tick of a slot that records a step freezes it; later re-plans of the slot
        # read the record from before it (``prev``), so every plan and read of a slot
        # agrees with it.
        self.tree_log = kept(self.home, "_tree_log")

    def _errands(self):
        tick = self.tick
        # Cloths and dustbins that are out. ``errand_log`` (not saved) keeps each person's
        # last step at an object that lends something: {person ID: {"source", "step",
        # "slot", "prev"}}, read and frozen like ``tree_log``.
        self.errand_log = kept(self.home, "_errand_log")
        self.errands = {}
        for who, entry in self.errand_log.items():
            if entry["slot"] == tick.slot_base:
                entry = entry["prev"]
            if entry and entry["slot"] == tick.slot_base - 1:
                self.errands[who] = entry
                source = self.home.apartment.furniture.get(entry["source"])
                if (
                    source
                    and who in self.home.apartment.residents
                    and entry["step"]
                    != [*hobbies.HUMAN_LEISURE_SCHEDULE[source.kind].values()][-1]
                ):
                    self.seats.lend(source.id, who)

    def _bathroom(self):
        tick = self.tick

        # Washbasins. ``wash_state`` (not saved) keeps each person's last wash step:
        # {person ID: {"window": (local day, name), "step", "basin", "slot", "done"}}. The
        # slot's first plan tick decides every turn from it and writes it, then marks the
        # slot (``_wash_slot``): later plans and reads of that slot show exactly the step
        # recorded (a slot whose first plan recorded nothing never starts a turn in a
        # re-plan). A later step is only ever taken after the step before it was planned
        # on the tick before, so a step is never orphaned however the turn was cut short.
        self.wash_state = washes(self.home, tick.washbasins)
        self.wash_frozen = (
            bool(tick.washbasins)
            and getattr(self.home, "_wash_slot", None) == tick.slot_base
        )

        self.toilet_log = kept(self.home, "_toilet_log")
        self.toilet_frozen = getattr(self.home, "_toilet_slot", None) == tick.slot_base

        self.shower_log = kept(self.home, "_shower_log")
        self.shower_frozen = getattr(self.home, "_shower_slot", None) == tick.slot_base

        self.bathroom = hygiene.Turns(
            tick,
            self.toilet_log,
            self.toilet_frozen,
            self.wash_state,
            self.wash_frozen,
            self.shower_log,
            self.shower_frozen,
            self.home._baths,
        )

    def _balls(self):
        tick = self.tick
        # Toy balls. ``ball_log`` (not saved) is the record of the slot's first plan tick:
        # {"slot", "pairs": {pet ID: {"step", "person", "ball"}}}. A slot with a record
        # shows exactly it (a later re-plan never starts a round or changes a partner, and
        # a step is only shown while its partner shows the matching one); a slot without
        # one decides afresh, and a fetch or a wait needs the chase before it, in the slot
        # just before. Pets give their step as they are
        # evaluated and the persons who were playing claim them afterwards, so nobody is
        # evaluated in a different order for the ball.
        ball_log = getattr(self.home, "_ball_log", None) if tick.balls else None
        self.ball_frozen = ball_log is not None and ball_log["slot"] == tick.slot_base
        if (
            self.ball_frozen
            or ball_log is not None
            and ball_log["slot"] == tick.slot_base - 1
        ):
            self.ball_record = ball_log["pairs"]
        else:
            self.ball_record = {}
        self.ball_pets: dict[str, dict] = {}

    def _season(self):
        tick = self.tick
        # A seasonal event: the tick's step while it can be held, and the run it continues.
        # One may be under way while the next is about to start, so they are kept apart.
        self.event = self.event_phase = self.event_key = self.event_run = (
            self.event_mat
        ) = None
        self.event_wait = 0
        # Whether this tick's plan has already found that the event does not start.
        self.event_missed = False
        self.event_rooms = set()
        # The room each resident got away from, while that hold lasts.
        self.left_rooms: dict[str, str | None] = {}
        # Those who come to it from other rooms: for a birthday, whose it is and friends.
        self.event_guests = set()
        self.event_hosts = set()
        last_run = getattr(self.home, "_event_run", None)
        if last_run and last_run["slot"] not in (tick.slot_base, tick.slot_base - 1):
            last_run = None
        # The event the first plan of this tick reckoned with, and its key.
        seen_slot, *held = getattr(self.home, "_event_seen", None) or (None,)
        seen = seen_slot == tick.slot_base
        for one in EVENTS:
            wait = one.START - tick.slot_base % 53
            if not -one.LAST <= wait < 8:
                continue
            mats = {
                i.id: i for i in self.home.apartment.floor_items() if i.kind == one.MAT
            }
            if not mats:
                continue
            if seen and wait <= 0:
                # Neither the hour nor a new mat changes that until the next tick.
                key = held[1] if held[0] is one else None
            else:
                key = self.home._event_key(
                    one, tick.now + max(wait, 0) * MOVEMENT_SECONDS
                )
            if key is None:
                continue
            done = self.home._event_done(one, key)
            run = last_run if last_run and last_run["mat"] in mats else None
            shown = run and run["slot"] == tick.slot_base
            # Hobbies and chores follow a clock of 53 ticks too, so one that is always
            # under way when the event starts would block it for good. Those near the mat
            # that would still be on by then are not begun, rather than cut off.
            if wait >= 0 and not done:
                self.event_wait = wait
                self.event_rooms = {i.room_id for i in mats.values()}
                self.event_guests = set()
                self.event_hosts = set()
                if one in birthday.PARTIES:
                    for host in self.home._birthdays_due(one, key):
                        self.event_hosts.add(host.id)
                        self.event_guests.add(host.id)
                        self.event_guests.update(
                            who.id
                            for who in birthday.friends_of(self.home.apartment, host)
                        )
                elif one is christmas.TRIM or any(
                    k in self.home.apartment.props for k in mats
                ):
                    # Everybody may come to the tree, and to a prop laid out for them.
                    self.event_guests.update(
                        who.id
                        for who in self.home.apartment.residents.values()
                        if who.kind.startswith("person_")
                    )
            if (
                wait > 0
                # A later step needs the run it continues.
                or (wait < 0 and not run)
                # One given up earlier in this tick is over.
                or (wait < 0 and seen and not shown)
                # The tick that finished it still shows its last step.
                or (done and not shown)
            ):
                continue
            self.event, self.event_key, self.event_run = one, key, run
            self.event_phase = one.phase_of(tick.slot_base)
            self.event_mat = mats[run["mat"]] if run else None
            # Whether it starts is settled once, by the first plan of the tick. Later
            # looks at the same tick still hold back what that plan held back.
            self.event_missed = seen and not shown

    def local_hour(self, timestamp: float) -> int:
        return dt_util.as_local(datetime.fromtimestamp(timestamp, UTC)).hour

    def base_room(self, res) -> tuple[str, bool]:
        """Where a resident is before coping moves them, and whether a held
        refuge has just ended (the caller clears it; this reads only)."""
        tick = self.tick
        res_pinned = self.home._onboarding_pinned(res)
        res_reaction = (
            res.reaction
            if res.reaction and tick.now < res.reaction.get("until", 0)
            else None
        )
        if res_pinned and ROOM_ID in self.home.apartment.spaces:
            return ROOM_ID, False
        if res_reaction and res_reaction.get("room_id") in self.home.apartment.spaces:
            return res_reaction["room_id"], False
        room_id = resident_room(res, tick.space_ids, tick.now)
        # A sleeper is not sent on rounds.
        start = self.choice_start(res)
        if start.slept:
            room_id = start.room_id
        if res_pinned or res_reaction is not None:
            return room_id, False
        return comfort_rule.refuge(
            tick,
            res,
            room_id,
            self.home._air_refuge(res, tick.air_readings, tick.now)
            if not res.refuge
            else None,
        )

    def error_helper(self, room_id: str) -> str | None:
        """The person who helps a robot vacuum in error in this room: the lowest ID of
        those who were in the room as the tick began, awake and in no urgent need."""
        tick = self.tick
        # Those at a party in another room are not here to help. On its first tick
        # that is still open, for the plan as for later looks.
        gone = (
            self.event_run["pair"]
            if self.event_run and self.event_phase and self.event_mat.room_id != room_id
            else ()
        )
        if room_id not in self.error_helpers:
            self.error_helpers[room_id] = device_rule.helper(
                tick.present, room_id, gone, self.choice_start
            )
        return self.error_helpers[room_id]

    def at_ease(self, who) -> bool:
        """Whether no discomfort keeps somebody from the event.

        On a hot day the bench is for those who have just cooled off and carry on, and
        so are the fire and the warm floor on a cold one.
        As everywhere, humidity waits while the temperature is felt.
        """
        tick = self.tick
        axis = feelings.active_temperature_axis(who) or feelings.active_humidity_axis(
            who
        )
        return not axis or (
            self.event in (pyeongsang, *comforts.COMFORTS)
            and feelings.coping_paused(who, axis, tick.now)
        )

    def choice_start(self, res):
        tick = self.tick
        return self.home._choice_start(
            res,
            tick.slot_base,
            tick.turns.get(res.id),
            tick.activity_before[res.id] in ("sleep", "nap", "charge"),
            partial(
                leisure.company_of,
                res,
                tick.turns,
                tick.present,
                self.home.family_links,
                self.home._done,
            ),
        )

    def wanted_in(self, member, rooms, start, slot, hour) -> tuple[str | None, bool]:
        """The room where something with a time of its own is due for this resident.

        Reads only. Everything here has a rule of its own further down, which takes
        the place of an idle moment; this only sees to it that they are there. The
        second value says whether that something is a game.
        """
        tick = self.tick
        look = _Look(self.seats)
        who = member.id
        items_of = {
            room: self.home._room_context(room, tick.lit_rooms)[0] for room in rooms
        }
        clock_room = resident_room(member, tick.space_ids, tick.now)
        if clock_room in rooms and not start.slept:
            items = items_of[clock_room]
            # As often as ever: when their rounds would have them there.
            if device_rule._appliance_reaction(
                tick, member, items, look
            ) or device_rule._notice_reaction(member, items, look, tick.notices):
                return clock_room, False
        if member.kind.startswith("person_"):
            room = chore_rule.wanted_in(tick, who, rooms, items_of, look)
            if room is not None:
                return room, False
            return hobbies.wanted_in(
                tick,
                member,
                rooms,
                items_of,
                look,
                hour,
                self.closed_now,
                self.result,
                self.errands,
            ), False
        return pet_rule.wanted_in(
            tick,
            member,
            rooms,
            items_of,
            look,
            self.tree_log,
            self.home._busy_litter_boxes,
        )

    def order(self):
        tick = self.tick
        # Pinned residents choose first so nobody takes their desk; a turn at the
        # mirror, a meal at a bowl or a sleep in a pet bed that is under way keeps its
        # place before a new one starts (or a refill: the pourer waits for the next
        # turn, not the eater).
        return sorted(
            tick.present.values(),
            key=lambda item: (
                not self.home._onboarding_pinned(item),
                not self.bathroom.continuing_turn(item),
                not (
                    self.bathroom.toilet_turn(item) is not None
                    and self.bathroom.toilet_turn(item)["step"] != "use"
                ),
                not (self.bathroom.drying(item.id) or self.bathroom.bathing(item.id)),
                not meal_rule.continuing_meal(tick, item, self.bowls),
                not (
                    self.choice_start(item).napping
                    or (item.kind in PET_KINDS and self.sleep_places.sleeping_run(item))
                ),
                self.sleep_places.sleeper_rank(item),
                pet_rule.tree_due(tick, self.tree_log, item)
                in (None, pet_rule.CAT_TREE_STEPS[0]),
                item.id,
            ),
        )

    def finish(self, decisions):
        """Resolve shared activities, then publish the slot records."""
        tick = self.tick
        checkpoint(decisions, "individual_plan", self.result)
        joint.pair_balls(self.participants, self.ball_pets, tick.balls)
        commit.residents(
            self.home,
            tick,
            cooking=self.cooking,
            meal_turns=self.meal_turns,
            runs=self.runs,
            shades=self.shades,
            lids=self.lids,
            toilet_log=self.toilet_log,
            shower_log=self.shower_log,
            wash_state=self.wash_state,
            ball_pets=self.ball_pets,
            ball_frozen=self.ball_frozen,
        )
        checkpoint(decisions, "ball_pairing", self.result)

        if self.event_phase is not None and not self.event_missed:
            run = joint.gathering(
                self.home,
                tick,
                self.participants,
                self.result,
                self.event,
                self.event_run,
                self.event_key,
                self.left_rooms,
            )
            self.home._event_run = run
            if (
                run
                and run["phase"] == self.event.LAST
                and not self.home._event_done(self.event, self.event_key)
            ):
                pair = [self.home.apartment.residents[who] for who in run["pair"]]
                if self.event is yutnori and yutnori.second_wins(tick.slot_base):
                    # The journal is the winner's.
                    pair.reverse()
                mat = run["mat"]
                room_id = (
                    self.home.apartment.furniture.get(mat)
                    or self.home.apartment.props[mat]
                ).room_id
                self.home._finish_event(
                    self.event, self.event_key, pair, room_id, tick.now, run["trail"]
                )
            checkpoint(decisions, "shared_event", self.result)
        self.home._event_seen = (tick.slot_base, self.event, self.event_key)
        awake = joint.social(
            self.home,
            tick,
            self.participants,
            self.result,
            decisions,
            self.seats,
            cooking=self.cooking,
            present=tick.present,
            seat_input=tick.seat_input,
        )
        urgent = self.participants.urgent
        self.home._share_growth(awake, urgent, self.result, tick.now)
        self.home._show_idle(self.picks, self.result)
        checkpoint(decisions, "idle_step", self.result)
        commit.plan(
            self.home,
            tick,
            self.result,
            chored=self.chored,
            bowl_log=self.bowl_log,
            bowl_meals=self.bowl_meals,
            pours=self.pours,
            levels=self.levels,
            bed_log=self.bed_log,
            bed_seen=self.bed_seen,
            bed_updates=self.bed_updates,
            tree_log=self.tree_log,
            errand_log=self.errand_log,
            targets=self.seats.targets,
            picks=self.picks,
            decisions=decisions,
            urgent=urgent,
        )
        return self.result
