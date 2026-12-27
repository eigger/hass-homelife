"""One whole day of a lived-in home, replayed tick by tick without Home Assistant.

``run_day`` returns what every resident was planned to do on each tick, so tests of the
daily rhythm can look for patterns that no single plan shows. Extend the checks here
rather than building another home.
"""

import json
from contextlib import suppress
from dataclasses import dataclass
from types import SimpleNamespace

from custom_components.homelife import diagnostic_planner
from custom_components.homelife.const import WorldPreset
from custom_components.homelife.room_perception import Reading

LIVING = "home"
ROOMS = (
    (LIVING, "living", 0, 0, 5, 8),
    ("bed_desk", "bedroom", -6, 0, 3, 4),
    ("bed_plain", "bedroom", -3, 0, 3, 4),
    ("bed_charger", "bedroom", 5, 0, 4, 5),
    ("bathroom", "bathroom", 5, 5, 3, 3),
)
FURNITURE = (
    ("sofa", "sofa", LIVING, 81, 19),
    ("rug", "rug", LIVING, 54, 38),
    ("tv", "tv", LIVING, 7, 23),
    ("computer", "computer", LIVING, 25, 64),
    ("table", "dining_table", LIVING, 54, 64),
    ("dishwasher", "dishwasher", LIVING, 54, 95),
    ("fridge", "fridge", LIVING, 92, 70),
    ("microwave", "microwave", LIVING, 7, 96),
    ("cat_tree", "cat_tree", LIVING, 79, 4),
    ("pet_bed", "pet_bed", LIVING, 84, 31),
    ("pet_bowl", "pet_bowl", LIVING, 89, 50),
    ("desk_bed", "bed", "bed_desk", 25, 87),
    ("desk", "desk", "bed_desk", 19, 10),
    ("plain_bed", "bed", "bed_plain", 18, 19),
    ("charger_bed", "bed", "bed_charger", 64, 53),
    ("charger", "charging_station", "bed_charger", 24, 6),
    ("shower", "shower_booth", "bathroom", 84, 84),
    ("basin", "washbasin", "bathroom", 90, 48),
    ("toilet", "toilet", "bathroom", 84, 16),
    ("bathtub", "bathtub", "bathroom", 25, 83),
)
# ID -> (kind, energy, hunger, fun, comfort) at the start of the day.
RESIDENTS = {
    "anna": ("person_casual", 50, 96, 98, 99),
    "ben": ("person_cozy", 53, 65, 100, 97),
    "mori": ("mori", 75, 97, 97, 100),
    "cat": ("cat", 69, 47, 100, 99),
    "robot": ("robot", 58, 98, 52, 100),
}
SLEEPING = ("sleep", "nap", "charge")


@dataclass(frozen=True)
class Step:
    """One resident's plan on one tick."""

    at: float
    hour: int
    activity: str
    room_id: str
    furniture_id: str | None
    furniture_kind: str | None
    energy: float
    hunger: float
    # What a rest on the bare floor is shown as (CHOICE-05).
    idle_step: str | None = None

    @property
    def asleep(self) -> bool:
        return self.activity in SLEEPING

    @property
    def night(self) -> bool:
        return self.hour >= 22 or self.hour < 7


def _home(needs, extra=(), only=None, friends=(), without=()):
    """``only`` keeps the living room and those residents; ``friends`` are close.

    ``without`` takes away the furniture of those kinds.
    """
    rooms = ROOMS[:1] if only else ROOMS
    who_is = {who: RESIDENTS[who] for who in (only or RESIDENTS)}
    return SimpleNamespace(
        layout={
            "spaces": [
                {"id": i, "kind": k, "x": x, "y": y, "width": w, "height": h}
                for i, k, x, y, w, h in rooms
            ],
            "furniture": [
                {"id": i, "kind": k, "room_id": r, "x": x, "y": y}
                for i, k, r, x, y in (*FURNITURE, *extra)
                if (only is None or r == LIVING) and k not in without
            ],
            "openings": [],
            "bowls": {},
            "rotations": {},
            "profiles": {
                who: {
                    "kind": values[0],
                    "room_id": LIVING,
                    "personality": "",
                    "traits": [],
                    "preferences": {},
                    "habits": {},
                    "affinity": {
                        other: 9000 for other in friends if who in friends != other
                    },
                }
                for who, values in who_is.items()
            },
        },
        needs={
            who: dict(
                zip(
                    ("energy", "hunger", "fun", "comfort"),
                    needs.get(who, values[1:]),
                    strict=True,
                )
            )
            for who, values in who_is.items()
        },
        observed_at="2026-12-25T00:00:00+00:00",
    )


def restart(planner, saved: str, now: float) -> None:
    """Start over with nothing but what was saved, as Home Assistant does."""
    # The replay goes on with this very dictionary of residents.
    residents = planner.apartment.residents
    given = {
        key: getattr(planner, key)
        for key in ("_simulation_seed", "light", "weather", "temperature")
    }
    planner.__dict__.clear()
    planner._initialize_world(WorldPreset.MINIMAL)
    # A replay makes no requests, so there are none to trim either.
    planner.__dict__.update(given, _observed_at=None, _trim_requests=lambda: None)
    planner._restore_world(json.loads(saved), now)
    residents.clear()
    residents.update(planner.apartment.residents)
    planner.apartment.residents = residents


class _Enough(Exception):
    """Ends a replay whose ``until`` is met."""


async def run_day(
    monkeypatch,
    *,
    start_hour: int = 0,
    seed: int = 1,
    needs: dict | None = None,
    days: int = 1,
    lit=None,
    main_lamp: bool = False,
    works: list | None = None,
    start: str | None = None,
    props: bool = False,
    journal: list | None = None,
    humidity: dict | None = None,
    until=None,
    restart_hours: int | None = None,
    off_minutes: float = 0,
    **home,
) -> dict[str, list[Step]]:
    """Plan ``days`` days from ``start_hour``.

    ``start_hour`` is UTC; the hours of the day follow the test's time zone
    (US/Pacific unless a test sets another).

    Every room is lit unless ``lit`` returns the rooms whose lamps are on in a
    given hour. ``main_lamp`` connects the home's one main lamp, in the living
    room. ``works`` collects every finished work and pantry item.

    ``start`` is the UTC date the replay begins on. ``props`` lays out and puts
    away the props of events, as the server's tick does. ``journal`` collects what
    was written in the journal. ``humidity`` overrides the relative humidity of
    rooms (the others stay at 50 %).

    ``until`` is asked after every tick with all works and pantry items finished so
    far (nothing ever leaves them) and ends the replay early once it is true; ``days``
    is then the longest it may take.

    ``restart_hours`` restarts Home Assistant that often, and it is off for
    ``off_minutes`` each time: nobody is planned or recorded meanwhile.

    Call it once per test: a second call would record into the first one too.

    ``needs`` overrides a resident's (energy, hunger, fun, comfort) at the start;
    ``home`` changes the home as in ``_home``.
    """
    timelines: dict[str, list[Step]] = {
        who: [] for who in (home.get("only") or RESIDENTS)
    }
    original = diagnostic_planner._Planner._evaluate_residents
    finished = {}
    # When it was last started, and what was saved and shown as it went off.
    power = {"on": None, "saved": None, "plans": None}

    def running(self, now) -> bool:
        if power["on"] is None:
            power["on"] = now
        if power["saved"] is None:
            if restart_hours is None or now - power["on"] < restart_hours * 3600:
                return True
            power["saved"] = now, json.dumps(self._storage_data())
        at, saved = power["saved"]
        if now - at < off_minutes * 60:
            return False
        restart(self, saved, now)
        power.update(on=now, saved=None)
        return True

    def record(self, now, lit_rooms, **kwargs):
        if not running(self, now):
            return power["plans"]
        hour = diagnostic_planner._local(now).hour
        if main_lamp:
            self.onboarding.light_id = "light.main"
        if lit is not None:
            lit_rooms = lit(hour)
            on = "on" if LIVING in lit_rooms else "off"
            self.light = on if main_lamp else "unavailable"
        if props:
            self._prune_event_props(now)
        plans = power["plans"] = original(self, now, lit_rooms, **kwargs)
        if props:
            self._add_event_props(now, plans)
        if journal is not None:
            journal.extend(self.journal)
            self.journal.clear()
        finished.update(self.apartment.works)
        finished.update(self.apartment.pantry)
        for view in plans:
            timelines[view["id"]].append(
                Step(
                    now,
                    hour,
                    view["activity"],
                    view["current_room_id"],
                    view["furniture_id"],
                    view["furniture_kind"],
                    self.apartment.residents[view["id"]].energy,
                    self.apartment.residents[view["id"]].hunger,
                    view["idle_step"],
                )
            )
        if until is not None and until(finished.values()):
            raise _Enough
        return plans

    monkeypatch.setattr(diagnostic_planner._Planner, "_evaluate_residents", record)
    # A memory of a shared moment notes the weather entity, and a replay has none.
    monkeypatch.setattr(
        diagnostic_planner._Planner,
        "_weather_source",
        lambda self: None,
        raising=False,
    )
    if humidity:
        monkeypatch.setattr(
            diagnostic_planner._Planner,
            "_room_humidity_readings",
            lambda self, now: {
                room: Reading(humidity.get(room, 50), "real", 0, True)
                for room in self.apartment.indoor_spaces()
            },
        )
    clone = _home(needs or {}, **home)
    if start:
        clone.observed_at = f"{start}T00:00:00+00:00"
    with suppress(_Enough):
        await diagnostic_planner.replay_plans(
            clone,
            {
                "mode": "full",
                "resident_id": "anna",
                "weather": "cloudy",
                "temperature": 22,
                "seed": seed,
                "steps": 96 * days,
                "start_hour": start_hour,
            },
        )
    if works is not None:
        works.extend(finished.values())
    return timelines
