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
    """One running home, driven as the server drives it.

    ``build`` makes a runtime with its sensors patched in; a restart builds another
    one and gives it what was saved.
    """

    def __init__(self, build, move, record):
        self.build = build
        self.move = move
        self.record = record
        # CPU seconds the integration took; the frozen clock leaves this one running.
        self.runtime = self._index(self._quiet(build()))

    @staticmethod
    def _quiet(runtime):
        # Nothing is scheduled, published or stored while a scene runs. The server
        # brings the notices up to date as it publishes, so that part stays.
        runtime._schedule_and_publish = runtime._refresh_notices
        runtime.store.async_delay_save = lambda *args, **kwargs: None
        return runtime

    @staticmethod
    def _index(runtime):
        """Find the sensors of each room, as the server does when it starts."""
        runtime._room_sensor_sources, runtime._area_sensor_sources = (
            runtime._find_sensor_sources()
        )
        runtime._hazards_ready = True
        return runtime

    def tick(self, now):
        """The server's tick, and then what a panel reads of it."""
        self.move(now)
        began = time.thread_time()
        self.runtime._tick(datetime.fromtimestamp(now, UTC))
        screen = self.runtime.snapshot(now)
        self.record.seconds += time.thread_time() - began
        self.record(screen, self.runtime._storage_data())

    def restart(self, now):
        """Start over from nothing but what was saved."""
        self.move(now)
        saved = json.dumps(self.runtime._storage_data())
        self.runtime = self._quiet(self.build())
        self.runtime._restore_world(json.loads(saved), now)
        self._index(self.runtime)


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

        home = Home(build, move, record)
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

            _ticks(Home(build, move, record), start, ticks)

    return Scene(f"refuge/{hour}/{bed}", ticks / 10, play)


def _lived(n, *, focus=None, ticks=600):
    """A home drawn from ``n`` with a little of everything going on."""

    def play(hass, monkeypatch, move, record):
        drawn = Lived(n, focus)
        home = Home(lambda: drawn.build(hass, monkeypatch, drawn.start), move, record)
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
            *(_engine(*combo, ticks=120) for combo in combos[::17]),
            _engine(*combos[-1], ticks=240, restart_every=50),
            _refuge(HOURS[0], BEDS[0], ticks=12),
            *(_lived(n, ticks=100) for n in range(4)),
        ]
    return [
        *(_engine(*combo) for combo in combos),
        # A restart every couple of hours; every seventh home takes all households.
        *(_engine(*combo, restart_every=131) for combo in combos[::7]),
        *(_refuge(hour, bed) for hour, bed in product(HOURS, BEDS)),
        *(_lived(n) for n in range(LIVED)),
        *(_lived(n, focus=focus) for focus in FOCUS for n in range(4)),
    ]
