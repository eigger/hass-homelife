"""House-wide event clock, independent of viewers and device services."""

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from hashlib import sha256

from homeassistant.util import dt as dt_util

from . import nest, sofa_ball, visitors
from .paper import paper_sites
from .parcel import parcel_sites

PICKUP_VISIT = 15
PICKUP_RETURN = 3
PARCEL_APPROACH = 15
PARCEL_UNPACK = 8
PARCEL_FOLD = 6
PARCEL_PLAY = 90
HALF_HOUR = 1800
DAY = 86400
RECALL = 6 * 3600
TIMED = ("bird", "parcel")
# Duration limits (seconds), target cooldown, signal probability.
RULES = {
    "bird": (180, 480, DAY, None),
    "parcel": (1200, 1200, 3 * DAY, None),
    "paper": (600, 600, 6 * 3600, 1),
    "rainbow": (300, 720, 0, 0.5),
    "ball": (300, 300, DAY, 0.1),
    visitors.STRAY: (180, 420, visitors.STRAY_MINIMUM_GAP, None),
    nest.FLEDGE: (120, 240, 0, None),
}


def _local(now):
    return dt_util.as_local(datetime.fromtimestamp(now, UTC))


def _slot(local):
    # Use HA wall time, including zones offset by 45 minutes.
    start = local.replace(minute=local.minute // 30 * 30, second=0, microsecond=0)
    return int(start.timestamp())


def _digest(*parts):
    return sha256(repr(parts).encode()).hexdigest()[:16]


def _number(value):
    return type(value) in (int, float) and 0 <= value < 253402300800


def _hex(value):
    return (
        isinstance(value, str)
        and len(value) == 16
        and all(c in "0123456789abcdef" for c in value)
    )


@dataclass(frozen=True)
class Opportunity:
    """An eligible site from a scene rule. Never expose raw signals in snapshots."""

    kind: str
    room: str
    target: str
    offset: tuple[float, float] = (0, 0)
    signal: str = ""
    observed: float = 0
    ball: dict | None = None

    def valid(self, home):
        if not (
            isinstance(self.kind, str)
            and self.kind in RULES
            and isinstance(self.room, str)
            and self.room in home.spaces
            and isinstance(self.target, str)
            and isinstance(self.offset, (list, tuple))
            and len(self.offset) == 2
            and all(type(n) in (float, int) and -100 <= n <= 100 for n in self.offset)
        ):
            return False
        if self.kind in ("rainbow", "parcel"):
            return self.target == self.room
        if self.kind == visitors.STRAY:
            return any(
                item.id == self.target and item.room_id == self.room
                for item in visitors.yard_windows(home)
            )
        if self.kind in ("bird", nest.FLEDGE):
            item = home.openings.get(self.target)
            return bool(item and item.kind == "window" and item.room_id == self.room)
        item = home.furniture.get(self.target)
        if self.kind == "ball" and not sofa_ball.valid_anchor(home, self):
            return False
        return bool(
            item
            and item.room_id == self.room
            and item.kind == ("desk" if self.kind == "paper" else "pet_ball")
        )

    @property
    def key(self):
        if self.kind in ("parcel", "rainbow", visitors.STRAY):
            return self.kind
        return f"{self.kind}:{self.room if self.kind == 'paper' else self.target}"


@dataclass
class Scene:
    id: str
    kind: str
    room: str
    target: str
    offset: tuple[float, float]
    started: float
    ends: float
    seed: int
    roles: dict[str, str] = field(default_factory=dict)
    witnesses: dict[str, float] = field(default_factory=dict)
    phase: str = "arrival"
    approaching: float | None = None
    opened: float | None = None
    ball: dict | None = None
    # A returning visitor's visit: which one it is and how familiar it has become.
    visit: int = 0
    level: int = 0

    @property
    def cause(self):
        return {
            "bird": "daytime",
            "parcel": "daytime",
            "rainbow": "weather_change",
            "ball": "play_ended",
            "paper": "window_opened",
            visitors.STRAY: "daytime",
            nest.FLEDGE: "daytime",
        }[self.kind]

    @property
    def transition(self):
        if self.kind in ("ball", "paper") and self.approaching is not None:
            return self.approaching + PICKUP_VISIT
        if self.opened is not None:
            return self.opened + PARCEL_UNPACK
        if self.approaching is not None:
            return self.approaching + PARCEL_APPROACH
        return self.started + 5

    def valid(self, home, now):
        if not Opportunity(
            self.kind, self.room, self.target, self.offset, ball=self.ball
        ).valid(home):
            return False
        shortest, longest, _, _ = RULES[self.kind]
        if not _number(self.started):
            return False
        if self.kind == visitors.STRAY and not (
            type(self.visit) is int
            and 0 < self.visit <= visitors.MAX_COUNT
            and type(self.level) is int
            and 0 <= self.level <= len(visitors.FAMILIAR_AFTER)
        ):
            return False
        phases = ("arrival", "active")
        if self.kind == "rainbow" and self.phase == "fading":
            phases = ("fading",)
            shortest = 5
        if self.kind in ("paper", "ball"):
            phases = ("arrival", "active", "returning")
            if self.kind == "paper":
                phases += ("collecting",)
            if self.phase == "returning":
                shortest = 5 + PICKUP_VISIT + PICKUP_RETURN
                if (
                    self.approaching is not None
                    or not _number(self.ends)
                    or self.ends > now + PICKUP_RETURN
                ):
                    return False
        if self.opened is not None:
            if not (
                self.kind == "parcel"
                and _number(self.opened)
                and self.started + 5 + PARCEL_APPROACH <= self.opened <= now
                and self.opened < self.started + longest
                and self.approaching is None
            ):
                return False
            phases = ("opened", "folding", "playing")
            if self.phase != "opened" and now < self.transition:
                return False
            shortest = longest = (
                self.opened - self.started + PARCEL_UNPACK + PARCEL_PLAY
            )
            if self.phase == "folding":
                shortest = self.opened - self.started + PARCEL_UNPACK + PARCEL_FOLD
        elif self.approaching is not None and not (
            self.kind in ("parcel", "paper", "ball")
            and self.phase
            in (("active", "collecting") if self.kind == "paper" else ("active",))
            and _number(self.approaching)
            and self.started + 5 <= self.approaching <= now
        ):
            return False
        return (
            _hex(self.id)
            and self.started <= now
            and _number(self.ends)
            and self.started + shortest <= self.ends <= self.started + longest
            and type(self.seed) is int
            and 0 <= self.seed < 2**32
            and self.phase in phases
            and isinstance(self.roles, dict)
            and isinstance(self.witnesses, dict)
        )


def _rows(raw):
    return raw if isinstance(raw, list) else []


def _items(raw):
    return raw.items() if isinstance(raw, dict) else ()


@dataclass
class WorldEvents:
    slot: int = -1
    day: int = 0
    count: int = 0
    rainbow: bool = False
    next_response: float = 0
    cooldowns: dict[str, float] = field(default_factory=dict)
    consumed: dict[str, float] = field(default_factory=dict)
    active: list[Scene] = field(default_factory=list)
    traces: list[dict] = field(default_factory=list)
    recent: dict[str, dict] = field(default_factory=dict)
    # One small history per returning visitor (see visitors.py).
    visitors: dict[str, dict] = field(default_factory=dict)
    # This spring's nest outside a window (see nest.py).
    nest: dict = field(default_factory=dict)

    def witness(self, scene, who, now):
        """Keep one confirmed sighting per resident, independent of props and roles."""
        if who in scene.witnesses:
            return
        record = self.visitors.get(scene.kind)
        if record and not scene.witnesses:
            record["met"] = min(record["met"] + 1, record["visits"])
        scene.witnesses[who] = now
        self.recent[who] = {"id": scene.id, "kind": scene.kind, "at": now}

    def dump(self):
        return asdict(self)

    def view(self, now):
        """Detach nested collections and exclude opportunity history and sources."""
        return {
            "recent": {
                who: row.copy()
                for who, row in self.recent.items()
                if row["at"] <= now < row["at"] + RECALL
            },
            "active": [
                dict(asdict(scene), transition=scene.transition, cause=scene.cause)
                for scene in self.active
                if scene.started <= now < scene.ends
            ],
            "traces": [
                dict(trace, witnesses=dict(trace["witnesses"]))
                for trace in self.traces
                if trace["expires"] > now
            ],
        }

    def sightings(self):
        """Growth input, keyed by event and resident even after a role ends."""
        for scene in self.active:
            for who, at in scene.witnesses.items():
                yield scene.id, who, scene.kind, at
        for trace in self.traces:
            for who, at in trace["witnesses"].items():
                yield trace["id"], who, "bird", at

    def deadlines(self, now):
        local = _local(now)
        if 8 <= local.hour < 19 or (local.hour == 19 and local.minute < 30):
            yield _slot(local) + HALF_HOUR
        else:
            morning = local.replace(hour=8, minute=0, second=0, microsecond=0)
            if morning <= local:
                morning += timedelta(days=1)
            yield morning.timestamp()
        for scene in self.active:
            if scene.transition > now:
                yield scene.transition
            if scene.ends > now:
                yield scene.ends
        for row in self.recent.values():
            if row["at"] + RECALL > now:
                yield row["at"] + RECALL
        for trace in self.traces:
            if trace["expires"] > now:
                yield trace["expires"]

    def _start(self, site, now, local, token, identity=None):
        background = site.kind == "rainbow"
        if any((scene.kind == "rainbow") == background for scene in self.active):
            return
        if background:
            if self.rainbow:
                return
        elif self.count >= 3 or self.next_response > now or not 7 <= local.hour < 22:
            return
        if self.cooldowns.get(site.key, 0) > now:
            return
        low, high, delay, chance = RULES[site.kind]
        if chance is not None and int(token[:8], 16) >= chance * 2**32:
            return
        seed = int(token[8:], 16)
        duration = low + seed % (high - low + 1)
        known = {}
        if site.kind in ("bird", visitors.STRAY):
            record = self.visitors.setdefault(
                site.kind, {"visits": 0, "met": 0, "last": 0}
            )
            record["visits"] = min(record["visits"] + 1, visitors.MAX_COUNT)
            record["last"] = now
        if site.kind == nest.FLEDGE:
            # Set as it starts: a flight that runs out while HA is off stays flown.
            if not self.nest or self.nest["flown"]:
                return
            self.nest["flown"] = now
        if site.kind == visitors.STRAY:
            known = {
                "visit": record["visits"],
                "level": visitors.familiarity(record["met"]),
            }
            seed = identity
        self.active.append(
            Scene(
                token,
                site.kind,
                site.room,
                site.target,
                tuple(site.offset),
                now,
                now + duration,
                seed,
                ball=site.ball,
                **known,
            )
        )
        if delay:
            self.cooldowns[site.key] = now + delay
        if background:
            self.rainbow = True
        else:
            self.count += 1
            self.next_response = now + HALF_HOUR

    def timed_due(self, now):
        local = _local(now)
        return 8 <= local.hour < 20 and self.slot < _slot(local)

    def offer(self, home, world_id, now, sites):
        """Consume a batch of simultaneous candidates, expiring signals first."""
        local = _local(now)
        day = local.date().toordinal()
        if self.day > day or _slot(local) < self.slot:
            return
        if self.day != day:
            self.day, self.count, self.rainbow = day, 0, False
        timed = set()
        strays = []
        fledges = []
        for site in sorted(
            sites, key=lambda s: (s.observed, s.kind, s.target, s.signal)
        ):
            if site.kind != "paper" and not site.valid(home):
                continue
            if site.kind in TIMED:
                if (
                    site.kind == "bird" or 10 <= local.hour < 18
                ) and self.cooldowns.get(site.key, 0) <= now:
                    timed.add((site.kind, site.room, site.target, tuple(site.offset)))
                continue
            if site.kind == visitors.STRAY:
                strays.append(site)
                continue
            if site.kind == nest.FLEDGE:
                fledges.append(site)
                continue
            if (
                not site.signal
                or not _number(site.observed)
                or not 0 <= now - site.observed < 300
            ):
                continue
            # A single window edge may reach multiple rooms. Consume failed
            # landings too, before checking whether a desk was available.
            token = (
                _digest(world_id, site.kind, site.signal)
                if site.kind == "paper"
                else _digest(world_id, site.kind, site.key, site.signal)
            )
            if token in self.consumed or len(self.consumed) >= 256:
                continue
            self.consumed[token] = site.observed + 300
            if site.kind != "paper" or site.valid(home):
                self._start(site, now, local, token)
        # One draw across both kinds, independent of furniture iteration order.
        slot = _slot(local)
        if slot <= self.slot or not 8 <= local.hour < 20:
            return
        self.slot = slot
        # The first flight goes first and needs no draw, so nothing crowds it out.
        for site in fledges[:1]:
            self._start(site, now, local, _digest(world_id, slot, site.kind))
        draw = _digest(world_id, slot)
        if timed and int(draw[:8], 16) < 0.1 * 2**32:
            site = Opportunity(*sorted(timed)[int(draw[8:], 16) % len(timed)])
            self._start(site, now, local, _digest(world_id, slot, site.key))
        # A draw of its own, after the others, so theirs stay as they were.
        draw = _digest(world_id, slot, visitors.STRAY)
        if strays and int(draw[:8], 16) < visitors.STRAY_CHANCE * 2**32:
            self._start(
                strays[int(draw[8:], 16) % len(strays)],
                now,
                local,
                draw,
                # The same coat every time: it comes from the world and the key alone.
                identity=int(_digest(world_id, visitors.STRAY)[:8], 16),
            )

    def fade_rainbow(self, now):
        """Shorten the shared deadline once, including during arrival."""
        for scene in self.active:
            if scene.kind == "rainbow" and scene.started <= now < scene.ends - 5:
                scene.phase = "fading"
                scene.ends = now + 5
                return True
        return False

    def confirm(self, now, plans):
        """Replace roles from confirmed event actions only. Never infer from proximity."""
        pickups = []
        taken = set()
        for scene in self.active:
            if now < scene.started or scene.phase == "returning":
                continue
            if scene.kind == "rainbow":
                continue
            previous = scene.roles.copy()
            scene.roles.clear()
            if scene.phase == "arrival" or not scene.started + 5 <= now < scene.ends:
                continue
            for plan in plans:
                role = plan.get("event_role")
                who = plan["id"]
                if (
                    plan.get("event_id") != scene.id
                    or plan["current_room_id"] != scene.room
                    or plan.get("activity")
                    in ("nap", "sleep", "shower", "toilet", "bathe")
                    or plan.get("coping")
                    or plan.get("reaction")
                    or plan.get("social_peer_id")
                    or plan.get("ball_partner_id")
                    or role not in ("lead", "companion")
                    or role in scene.roles
                    or who in taken
                ):
                    continue
                taken.add(who)
                scene.roles[role] = who
                self.witness(scene, who, now)
            if scene.kind == "parcel":
                self._confirm_parcel(scene, previous, now)
            elif scene.kind in ("paper", "ball"):
                if scene.kind == "paper" and "companion" not in scene.roles:
                    scene.phase = "collecting"
                if not scene.roles or (
                    scene.kind == "ball" and "lead" not in scene.roles
                ):
                    scene.approaching = None
                elif (
                    (scene.kind == "paper" and scene.roles != previous)
                    or scene.roles.get("lead") != previous.get("lead")
                    or scene.approaching is None
                ):
                    scene.approaching = now
                elif now >= scene.transition:
                    scene.approaching = None
                    if "lead" in scene.roles and now + PICKUP_RETURN <= scene.ends:
                        scene.phase = "returning"
                        scene.ends = now + PICKUP_RETURN
                        pickups.append(scene)
        return pickups

    @staticmethod
    def _confirm_parcel(scene, previous, now):
        if scene.phase == "active":
            lead = scene.roles.get("lead")
            if not lead:
                scene.approaching = None
            elif previous.get("lead") != lead or scene.approaching is None:
                scene.approaching = now
            elif now >= scene.transition:
                scene.phase = "opened"
                scene.approaching = None
                scene.opened = now
                scene.ends = now + PARCEL_UNPACK + PARCEL_PLAY
        elif scene.phase == "opened" and now >= scene.transition:
            if "lead" in scene.roles:
                scene.phase = "folding"
                scene.ends = min(scene.ends, now + PARCEL_FOLD)
            else:
                scene.phase = "playing"

    def _trace(self, scene):
        if scene.kind != "bird" or scene.seed % 3:
            return
        self.traces = [
            t
            for t in self.traces
            if t["target"] != scene.target and t["id"] != scene.id
        ]
        self.traces.append(
            {
                "id": scene.id,
                "kind": "feather",
                "room": scene.room,
                "target": scene.target,
                "offset": tuple(scene.offset),
                "started": scene.started,
                "expires": scene.ends + 6 * 3600,
                "witnesses": dict(scene.witnesses),
            }
        )
        self.traces.sort(key=lambda t: t["expires"])
        self.traces = self.traces[-8:]

    def advance(self, home, now, *, lamp=None):
        """Close each scene once. A cancellation preserves only actual witnesses."""
        finished = []
        for scene in self.active.copy():
            if now < scene.started:
                continue
            if (
                not scene.valid(home, now)
                or (
                    scene.kind == "ball"
                    and not sofa_ball.current_edge(home, scene, lamp)
                )
                or (
                    scene.kind == "paper"
                    and not any(
                        note == tuple(scene.offset)
                        for note, _ in paper_sites(
                            home, home.furniture[scene.target], lamp
                        )
                    )
                )
                or (
                    scene.kind == "parcel"
                    and not any(
                        box == tuple(scene.offset)
                        for box, _ in parcel_sites(home, home.spaces[scene.room], lamp)
                    )
                )
            ):
                self.active.remove(scene)
                scene.roles.clear()
                finished.append(scene)
                # A flight cut short is tried again.
                if scene.kind == nest.FLEDGE and self.nest and now < scene.ends:
                    self.nest["flown"] = 0
                continue
            scene.roles = {
                role: who for role, who in scene.roles.items() if who in home.residents
            }
            if now >= scene.ends:
                self.active.remove(scene)
                scene.roles.clear()
                self._trace(scene)
                finished.append(scene)
            elif scene.phase == "arrival" and now >= scene.transition:
                scene.phase = "active"
        self.traces = [
            t
            for t in self.traces
            if t["expires"] > now
            and Opportunity("bird", t["room"], t["target"]).valid(home)
        ]
        self.recent = {
            who: row
            for who, row in self.recent.items()
            if who in home.residents and now < row["at"] + RECALL
        }
        self.consumed = {k: v for k, v in self.consumed.items() if v > now}
        for key, until in list(self.cooldowns.items()):
            kind, _, target = key.partition(":")
            if until <= now or not (
                key in ("parcel", visitors.STRAY)
                or kind == "bird"
                and target in home.openings
                or kind == "ball"
                and target in home.furniture
                or kind == "paper"
                and target in home.spaces
            ):
                del self.cooldowns[key]
        return finished

    @classmethod
    def restore(cls, raw, home, now, *, lamp=None):
        """Skip offline opportunities and stale actions. Preserve absolute expiry."""
        raw = raw if isinstance(raw, dict) else {}
        local = _local(now)
        state = cls(slot=_slot(local), day=local.date().toordinal())
        if raw.get("day") == state.day:
            count = raw.get("count")
            state.count = count if type(count) is int and 0 <= count <= 3 else 0
            state.rainbow = raw.get("rainbow") is True
        state.visitors = visitors.clean_visitors(raw.get("visitors"), now)
        state.nest = nest.clean_nest(raw.get("nest"), now)
        until = raw.get("next_response")
        if _number(until) and now < until <= now + HALF_HOUR:
            state.next_response = until
        state.cooldowns = {
            k: v
            for k, v in _items(raw.get("cooldowns"))
            if isinstance(k, str) and _number(v) and now < v <= now + 3 * DAY
        }
        state.consumed = {
            k: v
            for k, v in _items(raw.get("consumed"))
            if _hex(k) and _number(v) and now < v <= now + 300
        }
        state.consumed = dict(
            sorted(state.consumed.items(), key=lambda pair: pair[1])[-256:]
        )
        for who, row in _items(raw.get("recent")):
            if who not in home.residents or not isinstance(row, dict):
                continue
            kind, at = row.get("kind"), row.get("at")
            if (
                _hex(row.get("id"))
                and isinstance(kind, str)
                and kind in RULES
                and _number(at)
                and at <= now < at + RECALL
            ):
                state.recent[who] = {"id": row["id"], "kind": kind, "at": at}

        def restore_witnesses(scene):
            # Older saves only carry witnesses on scenes and feathers.
            _clean_witnesses(scene, home, now)
            for who, at in scene.witnesses.items():
                if at > state.recent.get(who, {}).get("at", -1):
                    state.recent[who] = {"id": scene.id, "kind": scene.kind, "at": at}

        for row in _rows(raw.get("traces")):
            if not isinstance(row, dict) or row.get("kind") != "feather":
                continue
            expires, started = row.get("expires"), row.get("started")
            if not (
                _number(expires)
                and _number(started)
                and started <= now < expires
                and expires - 6 * 3600 <= now
            ):
                continue
            scene = Scene(
                row.get("id"),
                "bird",
                row.get("room"),
                row.get("target"),
                row.get("offset"),
                started,
                expires - 6 * 3600,
                0,
                witnesses=row.get("witnesses"),
            )
            if scene.valid(home, now):
                restore_witnesses(scene)
                state._trace(scene)
        for row in _rows(raw.get("active")):
            if not isinstance(row, dict):
                continue
            try:
                scene = Scene(**row)
            except TypeError:
                continue
            if not scene.valid(home, now) or any(
                t["id"] == scene.id for t in state.traces
            ):
                continue
            if any(
                s.id == scene.id or (s.kind == "rainbow") == (scene.kind == "rainbow")
                for s in state.active
            ):
                continue
            restore_witnesses(scene)
            if scene.ends <= now:
                continue
            # Only previously confirmed floor event actors can resume. The live plan
            # rechecks availability and placement before displaying the role.
            role = (
                "companion"
                if scene.phase == "playing"
                or (scene.kind == "paper" and scene.phase == "active")
                else "lead"
            )
            actor = scene.roles.get(role)
            scene.roles = (
                {role: actor}
                if scene.kind in ("parcel", "paper")
                and scene.phase != "returning"
                and isinstance(actor, str)
                and actor in scene.witnesses
                else {}
            )
            if scene.kind == "ball" and scene.phase == "active":
                scene.roles = {
                    role: who
                    for role, who in row.get("roles", {}).items()
                    if role in ("lead", "companion")
                    and isinstance(who, str)
                    and who in scene.witnesses
                    and (who == scene.ball["pet"]) == (role == "companion")
                }
            scene.offset = tuple(scene.offset)
            scene.approaching = None
            if scene.opened is None and scene.phase not in (
                "collecting",
                "returning",
                "fading",
            ):
                scene.phase = "active" if now >= scene.transition else "arrival"
            state.active.append(scene)
        state.advance(home, now, lamp=lamp)
        return state


def _clean_witnesses(scene, home, now):
    scene.witnesses = {
        who: at
        for who, at in scene.witnesses.items()
        if who in home.residents
        and _number(at)
        and scene.started + 5 <= at <= now
        and at < scene.ends
    }
