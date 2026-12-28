"""The homes ``plan_trace.py`` plays to compare two commits of the integration.

Every call into the integration goes through ``Home``, so a commit that changes the
shape of the planner needs a change here only. Scenes are built from what the tests
already use: the homes of ``choice_engine``, of ``test_choice_refuge_matrix`` and of
``day_sim``.
"""

import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import product

from custom_components.homelife.apartment import ResidentMember
from custom_components.homelife.room_perception import Reading

from .choice_engine import (
    CLIMATES,
    HOUSEHOLDS,
    ROOM_PLANS,
    SCOPES,
    TIMES,
    _values,
)
from .plan_situations import FOCUS, Lived
from .test_choice_refuge_matrix import AXES, BEDS, ENERGY, HOURS, KINDS, _house
from .test_pet_bed import TICK, _at, _home

LIVED = 48
# Seconds a hundred ticks of a household take, measured; only used to share out shards.
SECONDS = {"solo": 0.23, "pets": 0.4, "many": 0.57}


class Home:
    """One running home, started and driven as the server does it.

    ``build`` makes a runtime with its world and its sensors patched in. It is started
    by the server's own ``async_start``, so every listener and index the server has is
    there; a restart builds another one and gives it what was saved. ``watched`` is a
    home with a panel open.
    """

    def __init__(self, build, move, record, start, *, watched=False):
        self.build = build
        self.move = move
        self.record = record
        self.watched = watched
        move(start)
        self.runtime = self._start(self._quiet(build()), start)

    @staticmethod
    def _quiet(runtime):
        # Nothing is published or stored, and no timer wakes the home between ticks.
        # The server brings the notices up to date as it publishes, so that part stays.
        runtime._schedule_and_publish = runtime._refresh_notices
        runtime.store.async_delay_save = lambda *args, **kwargs: None
        return runtime

    def _start(self, runtime, now):
        runtime.async_start()
        if self.watched:
            runtime._observed_at = now
        return runtime

    def close(self):
        """Let go of everything the home listens to, as ``async_stop`` does."""
        runtime = self.runtime
        runtime._stopped = True
        runtime._stop_welcome()
        runtime._stop_family()
        for unsubscribe in runtime._registry_listeners:
            unsubscribe()
        runtime._registry_listeners.clear()
        for name in ("_light_listener", "_timer", "_publish_timer"):
            if cancel := getattr(runtime, name):
                cancel()
                setattr(runtime, name, None)

    def tick(self, now):
        """The server's tick, and then what a panel reads of it."""
        self.move(now)
        began = time.thread_time()
        self.runtime._tick(datetime.fromtimestamp(now, UTC))
        screen = self.runtime.snapshot(now)
        # CPU seconds of the integration; the frozen clock leaves this one running.
        self.record.seconds += time.thread_time() - began
        self.record(screen, self.runtime._storage_data())

    def restart(self, now):
        """Start over from nothing but what was saved."""
        self.move(now)
        saved = json.dumps(self.runtime._storage_data())
        self.close()
        runtime = self._quiet(self.build())
        runtime._restore_world(json.loads(saved), now)
        self.runtime = self._start(runtime, now)


@dataclass(frozen=True)
class Scene:
    name: str
    weight: float
    play: Callable


def _ticks(home, start, ticks, restart_every=0, each=None):
    for n in range(ticks):
        now = start + n * TICK
        if restart_every and n and n % restart_every == 0:
            home.restart(now)
        if each:
            each(home, n, now)
        home.tick(now)
    home.close()


def _readings(rooms, values):
    return {room: Reading(values(room), "real", 0.0, True) for room in rooms}


def _engine(climate, scope, rooms, household, time, *, ticks=None, restart_every=0):
    """A home of ``test_choice_engine_matrix``."""
    hour, whole = TIMES[time]
    ticks = ticks or whole

    def play(hass, monkeypatch, move, record):
        start = _at(hour)
        kinds = HOUSEHOLDS[household]
        step = [0]
        rooms_of = ROOM_PLANS[rooms]

        def build():
            members = [
                ResidentMember(
                    f"r{n}",
                    f"r{n}",
                    kind,
                    "home",
                    energy=70 if time == "day" else 50,
                    hunger=80,
                    fun=80,
                )
                for n, kind in enumerate(kinds)
            ]
            runtime = _home(hass, members, rooms_of, start)
            # ``_home`` lines the furniture up past the far wall in a full room.
            placed = {}
            for item in runtime.apartment.furniture.values():
                n = placed[item.room_id] = placed.get(item.room_id, -1) + 1
                item.x, item.y = 15 + 23 * (n % 4), 20 + 30 * (n // 4)
            for index, name in enumerate(
                ("_room_humidity_readings", "_room_temperature_readings")
            ):
                monkeypatch.setattr(
                    runtime,
                    name,
                    lambda now, index=index: _readings(
                        rooms_of,
                        lambda room: _values(climate, scope, room, step[0], whole)[
                            index
                        ],
                    ),
                )
            monkeypatch.setattr(runtime, "_weather_condition", lambda: "cloudy")
            monkeypatch.setattr(runtime, "_lit_rooms", lambda: set(rooms_of))
            return runtime

        home = Home(build, move, record, start)
        _ticks(
            home,
            start,
            ticks,
            restart_every,
            each=lambda home, n, now: step.__setitem__(0, n),
        )

    name = "/".join(("engine", climate, scope, rooms, household, time))
    if restart_every:
        name += "/restart"
    return Scene(name, ticks / 100 * SECONDS[household], play)


def _shared_counter():
    """Two cooking reactions name the same counter. Only one can reserve it."""

    def play(hass, monkeypatch, move, record):
        start = _at(12)

        def build():
            members = [
                ResidentMember(
                    who, who, "person_cozy", "home", energy=80, hunger=80, fun=80
                )
                for who in ("a", "b")
            ]
            for member in members:
                member.reaction = {
                    "activity": "cook",
                    "furniture_id": "kitchen_counter0",
                    "until": start + 3 * TICK,
                }
            return _home(hass, members, {"home": ("kitchen_counter",)}, start)

        _ticks(Home(build, move, record, start), start, 3)

    return Scene("shared-counter", 0.02, play)


def _joint():
    """Friends share successive 53-tick windows. A pet can join idle turns."""

    def play(hass, monkeypatch, move, record):
        start = _at(10)

        def build():
            people = [
                ResidentMember(
                    w, w, "person_cozy", "home", energy=95, hunger=95, fun=95
                )
                for w in ("a", "b")
            ]
            a, b = people
            a.affinity[b.id] = b.affinity[a.id] = 4000
            people.append(
                ResidentMember(
                    "cat", "cat", "cat", "home", energy=95, hunger=95, fun=95
                )
            )
            runtime = _home(
                hass,
                people,
                {
                    "home": (
                        "dining_table",
                        "tea_table",
                        "board_game",
                        "floor_table",
                        "photo_booth",
                        "home_theater",
                        "sofa",
                        "cat_wand",
                        "pet_ball",
                    )
                },
                start,
            )
            for i, item in enumerate(runtime.apartment.furniture.values()):
                item.x, item.y = 15 + 23 * (i % 4), 20 + 30 * (i // 4)
            return runtime

        _ticks(Home(build, move, record, start), start, 106)

    return Scene("joint", 0.5, play)


def _bird():
    """Offer the same window visit as test_bird_watchers_and_feather."""

    def play(hass, monkeypatch, move, record):
        from custom_components.homelife.room import RoomRuntime
        from custom_components.homelife.room_onboarding import OnboardingStep

        from .test_world_events import WINDOW, bird_home, local

        now = local() + 1080

        def build():
            runtime = RoomRuntime(hass)
            runtime.onboarding.state = OnboardingStep.DONE
            apartment = runtime.apartment
            apartment.furniture.clear()
            apartment.openings = {WINDOW: apartment.openings[WINDOW]}
            apartment.residents["cat"] = ResidentMember("cat", "Cat", "cat", "home")
            runtime.world_id, _ = bird_home(apartment, now)
            return runtime

        home = Home(build, move, record, now)
        home.tick(now)
        visit = home.runtime.events.active[0]
        home.tick(visit.transition)
        home.tick(visit.ends)
        home.close()

    return Scene("bird", 0.02, play)


def _refuge(hour, bed, *, ticks=50):
    """The flights of ``test_choice_refuge_matrix`` from one hour and bed."""

    def play(hass, monkeypatch, move, record):
        for energy, kind, axis in product(ENERGY, KINDS, AXES):
            rooms = _house(kind, bed)
            worst = "third" if bed == "bad" else "home"
            start = _at(int(hour), int(hour % 1 * 60))

            def build(
                energy=energy,
                kind=kind,
                axis=axis,
                rooms=rooms,
                worst=worst,
                start=start,
            ):
                member = ResidentMember(
                    "a", "a", kind, "home", energy=energy, hunger=95, fun=80
                )
                runtime = _home(hass, [member], rooms, start)
                bad = 20.0 if axis == "dry" else 12.0
                for name, mine, good in (
                    ("_room_humidity_readings", "dry", 50.0),
                    ("_room_temperature_readings", "cold", 22.0),
                ):
                    monkeypatch.setattr(
                        runtime,
                        name,
                        lambda now, mine=mine, good=good: _readings(
                            rooms,
                            lambda room: (
                                bad if axis == mine and room == worst else good
                            ),
                        ),
                    )
                monkeypatch.setattr(runtime, "_weather_condition", lambda: "sunny")
                monkeypatch.setattr(runtime, "_lit_rooms", lambda: set(rooms))
                return runtime

            _ticks(Home(build, move, record, start), start, ticks)

    return Scene(f"refuge/{hour}/{bed}", ticks / 10, play)


def _lived(n, *, focus=None, ticks=600):
    """A home drawn from ``n`` with a little of everything going on."""

    def play(hass, monkeypatch, move, record):
        drawn = Lived(n, focus)
        home = Home(
            lambda: drawn.build(hass, monkeypatch, drawn.start),
            move,
            record,
            drawn.start,
            watched=drawn.watched,
        )
        _ticks(
            home,
            drawn.start,
            ticks,
            drawn.restart_every,
            each=lambda home, i, now: drawn.happen(hass, home, i, now),
        )

    name = f"lived/{focus}-{n}" if focus else f"lived/{n}"
    return Scene(name, ticks / 100 * (0.52 if focus else 0.65), play)


def scenes(*, quick=False):
    """What a comparison plays; ``quick`` is a sample that takes under a minute."""
    weathers = [
        (climate, scope)
        for climate, scope in product(CLIMATES, SCOPES)
        if climate != "comfort" or scope == "all"
    ]
    combos = [
        (*weather, rooms, household, time)
        for weather in weathers
        for rooms, household, time in product(ROOM_PLANS, HOUSEHOLDS, TIMES)
    ]
    if quick:
        return [
            _joint(),
            _bird(),
            *(_engine(*combo, ticks=120) for combo in combos[::17]),
            _engine(*combos[-1], ticks=240, restart_every=50),
            _refuge(HOURS[0], BEDS[0], ticks=12),
            *(_lived(n, ticks=100) for n in range(4)),
        ]
    return [
        _shared_counter(),
        _joint(),
        _bird(),
        *(_engine(*combo) for combo in combos),
        # A restart every couple of hours; every seventh home takes all households.
        *(_engine(*combo, restart_every=131) for combo in combos[::7]),
        *(_refuge(hour, bed) for hour, bed in product(HOURS, BEDS)),
        *(_lived(n) for n in range(LIVED)),
        *(_lived(n, focus=focus) for focus in FOCUS for n in range(4)),
    ]
