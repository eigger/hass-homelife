"""Server-owned two-line conversations. Only a live timer can settle speech."""

from dataclasses import asdict, dataclass, field
from math import isfinite

DAY = 86400
LINE = 4
GAP = 1800


@dataclass(frozen=True)
class Fact:
    cause: str
    kind: str
    who: str
    target: str
    at: float


@dataclass
class ConversationTurn:
    """Only the timer's plan may offer new visits. Other evaluations replay them."""

    urgent: set[str] = field(default_factory=set)
    offered: dict[str, Fact] = field(default_factory=dict)


@dataclass
class Delivery:
    cause: str
    speaker: str
    listener: str
    at: float
    pending: bool


@dataclass
class Talk:
    fact: Fact
    listener: str
    room: str
    topic: str
    start: float
    answered: bool = False

    @property
    def deadline(self):
        return self.start + (2 if self.answered else 1) * LINE


def _rows(saved, key, cls, limit):
    rows = saved.get(key)
    if isinstance(rows, list):
        for row in rows[-limit:]:
            if not isinstance(row, dict):
                continue
            try:
                entry = cls(**row)
            except TypeError:
                continue
            if (
                isinstance(entry.at, (int, float))
                and abs(entry.at) < 1e12
                and isfinite(entry.at)
                and all(
                    isinstance(v, str) and len(v) <= 256
                    for k, v in row.items()
                    if k not in ("at", "pending")
                )
                and isinstance(row.get("pending", False), bool)
            ):
                yield entry


def free_to_talk(p, urgent):
    """An ordinary leisure plan that nothing else has a claim on."""
    return bool(
        p["id"] not in urgent
        and p["activity"] in ("rest", "sit", "window", "groom", "play")
        and not (
            p.get("event_id")
            or p.get("ball_step")
            or p.get("ball_partner_id")
            or p.get("tv_id")
            or p.get("player", {}).get("reaction")
        )
        and (
            not p.get("furniture_id")
            or p["furniture_kind"] in ("sofa", "chair", "armchair", "rug", "runner_rug")
        )
    )


def _pairs(plans, urgent):
    free = {p["id"]: p for p in plans if free_to_talk(p, urgent)}
    for who, p in free.items():
        other = free.get(p.get("social_peer_id"))
        if (
            other
            and other is not p
            and other.get("social_peer_id") == who
            and p["current_room_id"] == other["current_room_id"]
        ):
            yield who, other["id"], p["current_room_id"]


class Conversations:
    def __init__(self):
        self.facts = {}
        self.history = []
        self.active = None
        self.visits = {}

    def dump(self):
        # Never resume an unfinished line across downtime.
        return {
            "facts": [
                asdict(f)
                for f in self.facts.values()
                if f.kind not in ("picture", "text")
            ],
            "history": [asdict(d) for d in self.history],
        }

    @classmethod
    def restore(cls, saved, home, now):
        state = cls()
        if isinstance(saved, dict):
            state.facts = {
                (f.cause, f.who): f for f in _rows(saved, "facts", Fact, 256)
            }
            state.history = list(_rows(saved, "history", Delivery, 48 * 28))
            state.clean(home, now)
        return state

    def observe(self, events):
        """Keep direct witnesses after the original event and feather expire."""
        targets = {s.id: s.target for s in events.active}
        targets.update({t["id"]: t["target"] for t in events.traces})
        for cause, who, kind, at in events.sightings():
            self.facts[cause, who] = Fact(cause, kind, who, targets[cause] or "", at)

    def clean(self, home, now):
        """Rebuild work facts from surviving originals, never from hearsay."""
        self.facts = {
            key: f
            for key, f in self.facts.items()
            if f.who in home.residents
            and now - DAY < f.at <= now
            and f.kind in ("bird", "rainbow", "paper", "parcel")
            and (
                f.kind != "bird"
                or (
                    f.target in home.openings
                    and home.openings[f.target].kind == "window"
                )
            )
        }
        for work in home.works.values():
            if (
                work["author"] in home.residents
                and now - DAY < work["created_at"] <= now
            ):
                f = Fact(
                    "work/" + work["id"],
                    work["result"],
                    work["author"],
                    work["display"] or "",
                    work["created_at"],
                )
                self.facts[f.cause, f.who] = f
        self.history = [
            d
            for d in self.history
            if now - DAY < d.at < now + DAY
            and d.speaker in home.residents
            and d.listener in home.residents
        ]
        counts = {}
        for d in reversed(self.history):
            f = self.facts.get((d.cause, d.speaker))
            if d.at > now:
                # Keep the pair's duplicate guard when the clock moves back.
                d.at = now
                d.pending = False
            if not d.pending:
                continue
            if (
                not f
                or not f.target
                or (d.cause, d.listener) in self.facts
                or counts.get(d.listener, 0) >= 3
            ):
                d.pending = False
            else:
                counts[d.listener] = counts.get(d.listener, 0) + 1
        self.visits = {
            who: (slot, f)
            for who, (slot, f) in self.visits.items()
            if slot == int(now // 55)
            and who in home.residents
            and self.facts.get((f.cause, f.who)) == f
        }

    def _topic(self, f, listener):
        if (f.cause, listener) in self.facts:
            return "shared_bird" if f.kind == "bird" else "shared"
        return f.kind if f.kind in ("bird", "picture", "text") else None

    def valid(self, plans, urgent, now):
        t = self.active
        return (
            t
            and t.start <= now
            and (not t.answered or now >= t.start + LINE)
            and self.facts.get((t.fact.cause, t.fact.who)) == t.fact
            and self._topic(t.fact, t.listener) == t.topic
            and (t.fact.who, t.listener, t.room) in _pairs(plans, urgent)
        )

    def tick(self, home, events, plans, urgent, now, offered=None):
        self.observe(events)
        self.clean(home, now)
        for p in plans:
            who = p["id"]
            chosen = (offered or {}).get(who)
            if not chosen or who in self.visits:
                continue
            for d in reversed(self.history):
                if d.listener != who or not d.pending or d.cause != chosen.cause:
                    continue
                f = self.facts[d.cause, d.speaker]
                if f != chosen:
                    continue
                if (
                    p["activity"] == "window"
                    and p.get("opening_id") == f.target
                    or p["activity"] == "admire"
                    and p.get("furniture_id") == f.target
                ):
                    d.pending = False
                    self.visits[who] = (int(now // 55), f)
                    break
        t = self.active
        if t:
            if not self.valid(plans, urgent, now):
                self.active = None
            elif now >= t.deadline:
                if t.answered:
                    self.active = None
                else:
                    t.answered = True
                    self.history.append(
                        Delivery(
                            t.fact.cause,
                            t.fact.who,
                            t.listener,
                            now,
                            bool(t.fact.target)
                            and t.topic in ("bird", "picture", "text"),
                        )
                    )
                    self.clean(home, now)
                    if now >= t.deadline:
                        self.active = None
            return
        for who, listener, room in _pairs(plans, urgent):
            past = [
                d for d in self.history if {d.speaker, d.listener} == {who, listener}
            ]
            if any(now - d.at < GAP for d in past):
                continue
            for f in sorted(self.facts.values(), key=lambda f: f.at, reverse=True):
                if f.who != who or any(d.cause == f.cause for d in past):
                    continue
                topic = self._topic(f, listener)
                if topic:
                    self.active = Talk(f, listener, room, topic, now)
                    return

    def interests(self, who, now, offer):
        slot = int(now // 55)
        if who in self.visits and self.visits[who][0] == slot:
            yield self.visits[who][1]
            return
        # One extra chance in four ordinary leisure slots, stable across reads.
        if not offer or (slot + sum(map(ord, who))) % 4:
            return
        for d in reversed(self.history):
            if d.listener == who and d.pending and now - DAY < d.at < slot * 55:
                f = self.facts.get((d.cause, d.speaker))
                if f and now - DAY < f.at <= now:
                    yield f

    def annotate(self, plans, urgent, now):
        t = self.active
        if not self.valid(plans, urgent, now) or now >= t.deadline:
            return
        speaker, listener = t.fact.who, t.listener
        if t.answered:
            speaker, listener = listener, speaker
        line = {
            "id": f"{t.fact.cause}/{t.fact.who}/{t.listener}/{t.start}",
            "speaker": speaker,
            "listener": listener,
            "key": "talk_" + t.topic + ("_reply" if t.answered else ""),
            "started": t.deadline - LINE,
            "ends": t.deadline,
        }
        for p in plans:
            if p["id"] in (speaker, listener):
                p["conversation"] = line.copy()
