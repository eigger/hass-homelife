"""Lived-in homes with everything going on, for ``plan_scenes``.

``lived(n)`` draws a home, its date and what happens in it from ``n`` alone: furniture of
every kind, bound devices that change state, weather, lamps, climate, hands on the
residents, people going out and coming in. Both commits of a comparison draw the same
ones. Nothing here reads what the integration decided, except to name who is there.
"""

import random
import zlib
from contextlib import suppress
from datetime import datetime, timedelta

from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    CeilingLight,
    Furniture,
    Opening,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_onboarding import OnboardingStep
from custom_components.homelife.room_perception import Reading

ROOMS = (
    ("home", "living", 0, 0, 6, 6),
    ("kitchen", "kitchen", 6, 0, 4, 4),
    ("bed", "bedroom", -5, 0, 4, 4),
    ("study", "study", -5, 4, 4, 4),
    ("bath", "bathroom", 6, 4, 3, 3),
)
# Where a kind goes; the rest go anywhere.
PLACES = {
    "kitchen": (
        "fridge", "dining_table", "dishwasher", "microwave", "kitchen_counter",
        "induction", "oven", "toaster", "blender", "rice_cooker", "coffee_machine",
        "water_purifier", "kimchi_fridge", "food_waste_bin", "fruit_basket",
        "ice_cream_freezer", "holiday_table",
    ),
    "bath": ("toilet", "washbasin", "shower_booth", "bathtub", "laundry_basket",
             "washer", "dryer", "drying_rack"),
    "bed": ("bed", "wardrobe", "dresser", "full_length_mirror", "alarm_clock",
            "electric_blanket", "humidifier"),
    "study": ("desk", "computer", "bookcase", "comic_shelf", "easel",
              "sewing_machine", "camera", "telescope", "puzzle_table", "game_console"),
    "home": ("sofa", "armchair", "tv", "rug", "shoe_cabinet", "doorbell", "mailbox",
             "wall_calendar", "umbrella_stand", "smart_panel", "cat_tree", "pet_bed",
             "pet_bowl"),
}  # fmt: skip
# Kind of furniture -> entity domain and the states it goes between.
DEVICES = {
    "washer": ("sensor", ("running", "end", "power_off")),
    "dryer": ("sensor", ("running", "end", "power_off")),
    "dishwasher": ("sensor", ("running", "end", "power_off")),
    "fridge": ("binary_sensor", ("on", "off")),
    "water_purifier": ("binary_sensor", ("on", "off")),
    "tv": ("media_player", ("playing", "off")),
    "home_theater": ("media_player", ("playing", "off")),
    "turntable": ("switch", ("on", "off")),
    "fan": ("fan", ("on", "off")),
    "circulator": ("fan", ("on", "off")),
    "air_purifier": ("fan", ("on", "off")),
    "heater": ("switch", ("on", "off")),
    "thermostat": ("climate", ("heat", "off")),
    "air_conditioner": ("climate", ("cool", "off")),
    "humidifier": ("humidifier", ("unavailable", "on", "off")),
    "robot_vacuum": ("vacuum", ("cleaning", "returning", "docked", "error")),
    "doorbell": ("binary_sensor", ("on", "off")),
    "mailbox": ("binary_sensor", ("on", "off")),
    "wall_calendar": ("calendar", ("on", "off")),
    "alarm_clock": ("sensor", ("timestamp", "unknown")),
    "bathtub": ("water_heater", ("ready", "off")),
    "umbrella_stand": ("sensor", ("on", "off")),
}
HAZARDS = ("smoke", "moisture")
WHO = ("person_casual", "person_cozy", "mori", "robot", "cat", "dog")
SEATS = ("sofa", "armchair", "chair", "rug", "floor_table", "tea_table", "pyeongsang")
STOVES = ("kitchen_counter", "induction", "oven", "rice_cooker", "microwave")
# Days of the year with something on them, and plain ones in every season.
DATES = (
    "2026-12-24", "2026-12-31", "2027-02-06", "2027-02-07", "2027-03-14",
    "2027-04-10", "2027-05-05", "2027-07-20", "2027-09-15", "2027-10-31",
    "2026-09-25", "2026-11-22", "2027-01-11", "2027-08-12", "2027-10-10",
    "2027-12-25",
)  # fmt: skip
WEATHER = ("sunny", "cloudy", "rainy", "snowy", "clear-night", "fog")
CLIMATE = ((50.0, 22.0), (25.0, 22.0), (80.0, 22.0), (50.0, 30.0), (50.0, 15.0))


# Several people and one of something, all in the living room, so that they meet at it.
FOCUS = {
    "table": ("dining_table",),
    "beds": ("sofa",),
    "coffee": ("coffee_machine",),
    "pets": ("sofa", "pet_bowl"),
    "bowl": ("pet_bowl", "fridge", "sofa"),
    "tank": ("humidifier", "humidifier", "sofa"),
    "kimchi": ("dining_table", "fridge", "kimchi_fridge", "sofa"),
    "yard": ("sofa",),
    "snow": ("sofa",),
    "battery": ("battery_box", "sofa"),
}
# What stands in a home's yard.
YARD = (
    "planter_box", "jangdokdae", "pyeongsang", "hammock", "chair", "dog_cushion",
    "drying_rack", "azalea_pot", "dining_table", "plant", "planter_box",
)  # fmt: skip


def _switch(hass, entity, state, now):
    """Set a bound entity, with the attributes its kind is read by."""
    attributes = {"all_day": False}
    if state == "timestamp":
        attributes["device_class"] = "timestamp"
        state = dt_util.utc_from_timestamp(now - 30).isoformat()
    elif entity.startswith("humidifier.") and entity.endswith("0"):
        attributes["device_class"] = "dehumidifier"
    elif state == "ready":
        attributes.update(current_temperature=60, temperature=55)
        state = "eco"
    hass.states.async_set(entity, state, attributes)


def _start(date, hour):
    local = datetime.fromisoformat(f"{date}T{hour:02d}:00:00").replace(
        tzinfo=dt_util.get_default_time_zone()
    )
    return local.timestamp() // 55 * 55


class Lived:
    """One drawn home: how to build it, and what happens on each tick."""

    def __init__(self, n, focus=None):
        rng = random.Random(f"lived:{focus}:{n}" if focus else f"lived:{n}")
        self.focus = focus
        self.rng = rng
        self.date = DATES[n % len(DATES)]
        self.hour = (6, 9, 15, 19, 22)[n % 5]
        self.start = _start(self.date, self.hour)
        if focus == "tank":
            # A tank is looked after in two turns out of 400, a turn being two ticks
            # and each unit's turns its own: begin where one of the two units' come.
            unit = zlib.crc32(f"humidifier{(n + 1) % 2}".encode()) % 400
            self.start += (unit - int(self.start // 110)) % 400 * 110
            # Some ticks ahead of it, so that somebody has settled in by then.
            self.start -= 10 * 110
        # Some homes have nearly everything, some only a little.
        share = (0.9, 0.55, 0.3)[n % 3]
        kinds = sorted(FURNITURE_SIZES)
        self.kinds = [k for k in kinds if rng.random() < share]
        self.kinds += ["bed"] * rng.randint(1, 2) + ["pet_bed", "sofa"]
        # Some have nowhere to sit, others nothing to cook on.
        if n % 12 == 9:
            self.kinds = [k for k in self.kinds if k not in SEATS]
            self.kinds += ["coffee_machine"]
        if n % 8 == 5:
            self.kinds = [k for k in self.kinds if k not in STOVES]
            self.kinds += ["dining_table"]
        if focus:
            self.kinds = list(FOCUS[focus])
        # A ball and somebody to fetch it.
        if n % 4 == 2:
            self.kinds += ["pet_ball"]
        self.people = ["mori", "person_casual"]
        self.people += rng.sample([w for w in WHO if w not in self.people], n % 4)
        if n % 4 == 2 and "cat" not in self.people:
            self.people.append("cat")
        # A crowd of people gets in each other's way at a seat, a cup and a bowl.
        if n % 6 == 3:
            self.people += ["person_cozy", "person_casual", "person_cozy"]
        self.needs = [
            tuple(rng.randint(10, 100) for _ in range(3)) for _ in self.people
        ]
        if focus:
            self.people = ["mori", "person_casual", "person_cozy", "person_casual"]
            self.people += ["cat"] if focus == "bowl" else []
            self.people += ["cat", "dog", "cat"] if focus == "pets" else []
            self.people += ["person_cozy", "mori"] if focus == "coffee" else []
            self.needs = [
                tuple(rng.choice((5, 20, 45, 90)) for _ in range(3))
                for _ in self.people
            ]
        self.yard = focus in ("yard", "snow") if focus else n % 3 == 1
        if focus in ("yard", "snow", "tank"):
            # Rested and fed enough to go out, or to take up a chore.
            self.needs = [
                tuple(rng.choice((45, 70, 90)) for _ in range(3)) for _ in self.people
            ]
        self.traits = n % 2 == 0
        self.lit = {room for room, *_ in ROOMS}
        self.weather = rng.choice(WEATHER)
        if focus in ("yard", "snow"):
            self.weather = "snowy" if focus == "snow" else "sunny"
        self.climate = {room: CLIMATE[0] for room, *_ in ROOMS}
        self.bad_air = set()
        self.restart_every = 233 if n % 4 == 1 else 0
        # A panel open: time spent together is noted and residents talk about it.
        self.watched = n % 5 != 2

    def build(self, hass, monkeypatch, start):
        rng = random.Random(f"layout:{self.date}:{len(self.kinds)}")
        runtime = RoomRuntime(hass)
        if self.focus == "battery":
            hass.states.async_set(
                "sensor.remote_battery",
                "9",
                {"device_class": "battery", "unit_of_measurement": "%"},
            )
        spaces = {r[0]: Space(*r) for r in ROOMS}
        furniture = {}
        count = {}
        for kind in self.kinds:
            room = next((r for r, found in PLACES.items() if kind in found), None)
            # A paper blown in lands on a desk by the window it came through.
            if kind == "desk" and len(self.kinds) % 2:
                room = "home"
            if kind == "pet_ball":
                room = "home"
            room = "home" if self.focus else room or rng.choice(list(spaces))
            i = count[room] = count.get(room, -1) + 1
            item_id = f"{kind}{len(furniture)}"
            furniture[item_id] = Furniture(
                item_id, room, kind, 10 + 16 * (i % 6), 12 + 18 * (i // 6 % 5)
            )
        if self.yard:
            spaces["yard"] = Space("yard", "yard", 0, 6, 6, 3)
            for i, kind in enumerate(YARD):
                item_id = f"yard_{kind}{i}"
                furniture[item_id] = Furniture(
                    item_id, "yard", kind, 8 + 14 * (i % 7), 25 + 50 * (i // 7)
                )
        # The window looks north, west or east from one home to the next.
        side = ("north", "west", "east")[len(self.kinds) % 3]
        openings = {
            "window": Opening("window", "home", side, 2, "window"),
            "patio": Opening("patio", "home", "south", 4, "patio_door"),
            "bedwindow": Opening("bedwindow", "bed", "north", 1, "window"),
        }
        # Some homes have no front door, only the one to the patio.
        if len(self.kinds) % 4:
            openings["front"] = Opening("front", "home", "south", 1, "entry_door")
        residents = {}
        for i, (kind, needs) in enumerate(zip(self.people, self.needs, strict=True)):
            who = "mori" if kind == "mori" and "mori" not in residents else f"{kind}{i}"
            residents[who] = ResidentMember(
                who,
                who,
                kind,
                "home",
                energy=needs[0],
                hunger=needs[1],
                fun=needs[2],
                needs_updated_at=start,
                # Some moved in a year or two ago to the day: a birthday.
                joined_at=(
                    start - (365 if len(self.kinds) % 2 else 730) * 86400
                    if len(self.kinds) % 3 == 0
                    else None
                ),
                traits=["early_bird", "homebody"] if self.traits and i % 2 else [],
            )
        runtime.apartment = Apartment(
            spaces=spaces,
            doors=[],
            furniture=furniture,
            openings=openings,
            residents=residents,
            lights={
                room: CeilingLight(room, room, 50, 50, on=True)
                for room, *_ in ROOMS
                if room != "home"
            },
            bowls={f.id: 2 for f in furniture.values() if f.kind == "pet_bowl"},
        )
        if self.yard:
            # Friends, so that what two do together is open to them.
            for one in residents.values():
                for other in residents.values():
                    if one is not other:
                        one.affinity[other.id] = 9999
        if "kimchi_fridge" in self.kinds:
            runtime.apartment.pantry["kimjang:2026"] = {
                "id": "kimjang:2026",
                "result": "kimchi",
                "year": 2026,
                "created_at": start - 86400,
                "left": 6,
                "makers": [{"id": w, "name": w} for w in list(residents)[:2]],
                "crop": None,
                "grower": None,
                "grower_name": None,
            }
        for item in furniture.values():
            # A humidifier nothing is connected to: its tank is looked after by hand.
            if item.kind == "humidifier" and item.id.endswith(("1", "3", "5", "7")):
                continue
            if item.kind in DEVICES and item.room_id != "yard":
                domain, _ = DEVICES[item.kind]
                runtime.apartment.bindings[f"furniture:{item.id}"] = (
                    f"{domain}.{item.id}"
                )
        # A window that reports being opened, and safety sensors on two other things.
        runtime.apartment.bindings["opening:window"] = "binary_sensor.window"
        plain = [
            f.id
            for f in furniture.values()
            if f.kind not in DEVICES and f.room_id != "yard"
        ]
        for item_id, hazard in zip(plain, HAZARDS, strict=False):
            runtime.apartment.bindings[f"furniture:{item_id}"] = (
                f"binary_sensor.{hazard}"
            )
        runtime.onboarding.light_id = "light.main"
        runtime.onboarding.state = OnboardingStep.DONE
        runtime.request_settings["presence_entity"] = "person.home"
        runtime.request_settings["welcome_home"] = True
        # One of the people is somebody of the household, followed in and out.
        linked = next(w for w in sorted(residents) if w.startswith("person_"))
        runtime.family_links = {linked: "person.linked"}
        self._sky(hass)
        if hass.states.get("light.main") is None:
            hass.states.async_set("light.main", "on")
        for entity in ("person.home", "person.linked"):
            if hass.states.get(entity) is None:
                hass.states.async_set(entity, "home")
        # Bound entities say something before the server first looks at them.
        for key, entity in sorted(runtime.apartment.bindings.items()):
            item = furniture.get(key.partition(":")[2])
            if item and item.kind in DEVICES and hass.states.get(entity) is None:
                states = DEVICES[item.kind][1]
                _switch(hass, entity, states[0 if self.focus == "tank" else -1], start)
        for index, name in enumerate(
            ("_room_humidity_readings", "_room_temperature_readings")
        ):
            monkeypatch.setattr(
                runtime,
                name,
                lambda now, index=index: {
                    room: Reading(value[index], "real", 0.0, True)
                    for room, value in self.climate.items()
                },
            )
        monkeypatch.setattr(
            runtime,
            "_room_air_readings",
            lambda metric, now: {
                room: Reading(2000 if room in self.bad_air else 5, "real", 0.0, True)
                for room, *_ in ROOMS
            },
        )
        monkeypatch.setattr(runtime, "_weather_condition", lambda: self.weather)
        return runtime

    def _sky(self, hass):
        temperature = -3 if self.weather == "snowy" else 18
        hass.states.async_set(
            "weather.home", self.weather, {"temperature": temperature}
        )

    def happen(self, hass, home, n, now):
        """Change the world a little before tick ``n``."""
        rng = self.rng
        runtime = home.runtime
        home.move(now)
        residents = runtime.apartment.residents
        ids = sorted(residents)
        hour = dt_util.as_local(dt_util.utc_from_timestamp(now)).hour
        if n % 140 == 70:
            away = rng.random() < 0.5
            for entity in ("person.home", "person.linked"):
                hass.states.async_set(entity, "not_home" if away else "home")
        if n % 40 == 0:
            drawn = rng.choice(WEATHER)
            if self.focus not in ("yard", "snow"):
                self.weather = drawn
                self._sky(hass)
        if n % 25 == 0:
            roll = rng.random()
            night = hour >= 22 or hour < 7
            if roll < (0.6 if night else 0.1):
                self.lit = set()
            elif roll < 0.8:
                self.lit = {r for r, *_ in ROOMS}
            else:
                self.lit = set(rng.sample([r for r, *_ in ROOMS], 2))
            # The lamp through its entity, as the server hears it; then the rest.
            hass.states.async_set("light.main", "on" if "home" in self.lit else "off")
            for fixture in runtime.apartment.lights.values():
                fixture.on = fixture.room_id in self.lit
        if n % 30 == 15:
            bad = rng.choice(CLIMATE)
            self.climate = {
                room: (bad if rng.random() < 0.6 else CLIMATE[0]) for room, *_ in ROOMS
            }
        if n % 50 == 30:
            self.bad_air = {r for r, *_ in ROOMS if rng.random() < 0.3}
        for key, entity in sorted(runtime.apartment.bindings.items()):
            # In a tank home nothing is heard from either unit.
            if rng.random() < 0.025 and self.focus != "tank":
                item = runtime.apartment.furniture.get(key.partition(":")[2])
                if item and item.kind in DEVICES:
                    _switch(hass, entity, rng.choice(DEVICES[item.kind][1]), now)
        # Morning: alarms go off around whoever is still asleep.
        if 5 <= hour < 9 and n % 12 == 0:
            for item in runtime.apartment.furniture.values():
                if item.kind == "alarm_clock":
                    entity = runtime.apartment.bindings[f"furniture:{item.id}"]
                    _switch(hass, entity, "timestamp", now)
        if n % 90 == 45:
            singer = residents[rng.choice(ids)]
            singer.creative.recital = {
                "work": "work",
                "kind": "little_tune",
                "topic": "record",
                "seed": n,
                "at": now - 100,
                "turn": None,
                "spot": None,
            }
        if n % 35 == 20:
            state = rng.choice(("on", "off", "off"))
            hass.states.async_set(
                "binary_sensor.window", state, {"device_class": "window"}
            )
        if n % 55 == 40:
            hazard = rng.choice(HAZARDS)
            state = rng.choice(("on", "off", "off", "unavailable"))
            hass.states.async_set(
                f"binary_sensor.{hazard}", state, {"device_class": hazard}
            )
        roll = rng.random()
        who = rng.choice(ids)
        member = residents[who]
        if roll < 0.02:
            need = rng.choice(("energy", "hunger", "fun"))
            setattr(member, need, rng.choice((2, 12, 35, 95)))
        elif roll < 0.035:
            # A refusal (cooldown, the wrong kind) is the same on both sides.
            with suppress(HomeAssistantError):
                runtime.async_interact_resident(
                    who, rng.choice(("greet", "play", "pet"))
                )
        elif roll < 0.045 and not member.outing:
            member.outing = {"at": now, "book": "due", "read": 0.0}
        elif roll < 0.052:
            member.outing = {"at": now - 86400, "book": "held", "read": 0.0}
        elif roll < 0.064:
            # Somebody comes home after a long while out: the house welcomes them.
            runtime._welcome.observe(True, False, now - 7200)
            runtime._welcome.observe(False, True, now - 30)
        elif roll < 0.072:
            # A throw while somebody is out raises (RESIDENT-PLANNER-DESIGN §8).
            with suppress(HomeAssistantError, TypeError):
                runtime.async_throw_ball(
                    "home", rng.randint(20, 80), rng.randint(20, 80)
                )
        elif roll < 0.075:
            member.reaction = {
                "activity": rng.choice(("play", "read", "greet")),
                "furniture_id": rng.choice(sorted(runtime.apartment.furniture)),
                "until": now + timedelta(minutes=5).total_seconds(),
            }
        elif roll < 0.079:
            runtime.onboarding.state = rng.choice(
                (OnboardingStep.GAME_ON, OnboardingStep.DONE)
            )
        elif roll < 0.085:
            runtime.apartment.bowls = {
                f.id: rng.choice((0, 3))
                for f in runtime.apartment.furniture.values()
                if f.kind == "pet_bowl"
            }
