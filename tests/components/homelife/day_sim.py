"""One whole day of a lived-in home, replayed tick by tick without Home Assistant.

``run_day`` returns what every resident was planned to do on each tick, so tests of the
daily rhythm can look for patterns that no single plan shows. Extend the checks here
rather than building another home.
"""

from dataclasses import dataclass
from types import SimpleNamespace

from custom_components.homelife import diagnostic_planner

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

    @property
    def asleep(self) -> bool:
        return self.activity in SLEEPING

    @property
    def night(self) -> bool:
        return self.hour >= 22 or self.hour < 7


def _home(needs):
    return SimpleNamespace(
        layout={
            "spaces": [
                {"id": i, "kind": k, "x": x, "y": y, "width": w, "height": h}
                for i, k, x, y, w, h in ROOMS
            ],
            "furniture": [
                {"id": i, "kind": k, "room_id": r, "x": x, "y": y}
                for i, k, r, x, y in FURNITURE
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
                }
                for who, values in RESIDENTS.items()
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
            for who, values in RESIDENTS.items()
        },
        observed_at="2026-12-25T00:00:00+00:00",
    )


async def run_day(
    monkeypatch, *, start_hour: int = 0, seed: int = 1, needs: dict | None = None
) -> dict[str, list[Step]]:
    """Plan 24 hours from ``start_hour`` (local time is the test's UTC).

    ``needs`` overrides a resident's (energy, hunger, fun, comfort) at the start.
    """
    timelines: dict[str, list[Step]] = {who: [] for who in RESIDENTS}
    original = diagnostic_planner._Planner._evaluate_residents

    def record(self, now, lit_rooms, **kwargs):
        plans = original(self, now, lit_rooms, **kwargs)
        hour = diagnostic_planner._local(now).hour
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
                )
            )
        return plans

    monkeypatch.setattr(diagnostic_planner._Planner, "_evaluate_residents", record)
    await diagnostic_planner.replay_plans(
        _home(needs or {}),
        {
            "mode": "full",
            "resident_id": "anna",
            "weather": "cloudy",
            "temperature": 22,
            "seed": seed,
            "steps": 96,
            "start_hour": start_hour,
        },
    )
    return timelines
