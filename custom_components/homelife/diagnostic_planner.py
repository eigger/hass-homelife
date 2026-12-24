"""Replay the resident planner on detached, unbound household objects."""

import asyncio
from collections import Counter
from copy import deepcopy
from datetime import UTC, datetime, timedelta

from homeassistant.util import dt as dt_util

from .activity import TRAVEL_SECONDS, target
from .air import AirMixin
from .apartment import Apartment, Furniture, Opening, ResidentMember, Space
from .const import WorldPreset
from .energy import EnergyMixin
from .looks import LooksMixin
from .memo import MemoMixin
from .mower import MowerMixin
from .nest import NestMixin
from .pet_devices import PetDeviceMixin
from .plants import PlantsMixin
from .room_editing import EditingMixin
from .room_growth import GrowthMixin
from .room_lighting import LightingMixin
from .room_memories import MemoryMixin
from .room_onboarding import OnboardingMixin
from .room_perception import PerceptionMixin, Reading
from .room_residents import ResidentsMixin
from .room_snapshot import SnapshotMixin
from .room_storage import StorageMixin
from .routine import STEP, advance_needs, next_routine_wake
from .sunbathe import SunbatheMixin
from .visitors import VisitorsMixin
from .water_heater import WaterHeaterMixin
from .world_events import HALF_HOUR


class _Planner(
    StorageMixin,
    SnapshotMixin,
    ResidentsMixin,
    GrowthMixin,
    LightingMixin,
    EditingMixin,
    OnboardingMixin,
    PerceptionMixin,
    MemoryMixin,
    PlantsMixin,
    AirMixin,
    MemoMixin,
    EnergyMixin,
    PetDeviceMixin,
    MowerMixin,
    VisitorsMixin,
    NestMixin,
    SunbatheMixin,
    WaterHeaterMixin,
    LooksMixin,
):
    """No Home Assistant, devices, storage handle, subscriptions or timers."""

    def __init__(self, clone, args, start):
        self._initialize_world(WorldPreset.MINIMAL)
        self._observed_at = None
        self.light = "off"
        self.weather = args["weather"]
        self._simulation_seed = args["seed"]
        self.temperature = args["temperature"]
        layout = deepcopy(clone.layout)
        residents = {
            who: ResidentMember(
                who, who, **profile, **clone.needs[who], needs_updated_at=start
            )
            for who, profile in layout["profiles"].items()
        }
        self.apartment = Apartment(
            {s["id"]: Space(**s) for s in layout["spaces"]},
            [],
            furniture={f["id"]: Furniture(**f) for f in layout["furniture"]},
            openings={o["id"]: Opening(**o) for o in layout["openings"]},
            residents=residents,
            bowls=layout["bowls"],
            rotations=layout["rotations"],
        )

    def _season(self, now):
        """A replay has no home location; subjects stay everyday ones."""
        return None, ""

    def _kimjang_year(self, now):
        """A replay copies no pantry, so it cannot know whether the kimchi is made."""
        return None

    def _holiday(self, now):
        """Nor whether the holiday has been celebrated: that is not kept either."""
        return None

    def _advance_yard(self, now):
        """A replay follows one day indoors; visits to the yard are not replayed."""

    def _weather_condition(self):
        return self.weather

    def _low_battery_count(self):
        return 0

    def _exposure_context(self, now, weather):
        return {"bright": weather == "sunny", "music": False}

    def _room_temperature_readings(self, now):
        return dict.fromkeys(
            self.apartment.indoor_spaces(), Reading(self.temperature, "real", 0, True)
        )

    def _room_humidity_readings(self, now):
        return dict.fromkeys(
            self.apartment.indoor_spaces(), Reading(50, "real", 0, True)
        )

    def _room_illuminance_readings(self, now):
        return {}

    def _room_air_readings(self, metric, now):
        return {}


def _local(ts):
    return dt_util.as_local(datetime.fromtimestamp(ts, UTC))


async def replay_plans(clone, args):
    """Count actual elapsed seconds, including the clipped final movement slot."""
    start = datetime.fromisoformat(clone.observed_at).replace(
        hour=args["start_hour"], minute=0, second=0, microsecond=0
    )
    end = start + timedelta(seconds=STEP * args["steps"])
    now, stop = int(start.timestamp()), int(end.timestamp())
    planner = _Planner(clone, args, now)
    residents = planner.apartment.residents
    who = args["resident_id"]
    counts, seconds, longest = Counter(), Counter(), Counter()
    previous = current = None
    since = now
    early = reversals = ticks = 0
    while True:
        if ticks % 8 == 0:
            await asyncio.sleep(0)
        for member in residents.values():
            advance_needs(
                member,
                now,
                lambda t: _local(t).hour,
                local_day=lambda t: _local(t).date().toordinal(),
            )
        if now == stop:
            break
        plans = planner._evaluate_residents(
            now, set(planner.apartment.indoor_spaces()), update_plan=True
        )
        key = target(next(v for v in plans if v["id"] == who))
        if key != current:
            if current and now - since < TRAVEL_SECONDS:
                early += 1
            if key == previous and now - since <= 10:
                reversals += 1
            previous, current, since = current, key, now
            counts[key[0]] += 1
        wake = min(stop, next_routine_wake(now), (now // HALF_HOUR + 1) * HALF_HOUR)
        seconds[key[0]] += wake - now
        longest[key[0]] = max(longest[key[0]], wake - since)
        ticks += 1
        now = wake
    return {
        **{
            k: args[k]
            for k in ("mode", "resident_id", "weather", "temperature", "seed", "steps")
        },
        "start": start.isoformat(),
        "end": end.isoformat(),
        "step_seconds": STEP,
        "ticks": ticks,
        "residents": len(residents),
        "activity_counts": dict(counts),
        "activity_seconds": dict(seconds),
        "longest_target_seconds": dict(longest),
        "early_changes": early,
        "rapid_returns": reversals,
        "final_needs": {
            k: round(getattr(residents[who], k), 2) for k in clone.needs[who]
        },
    }
