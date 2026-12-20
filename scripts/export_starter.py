"""Export the real starter apartment as JSON for README screenshots."""

import json
import sys

sys.path.insert(0, ".")
from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    OPENING_KINDS,
    ROOM_SIZES,
    Apartment,
)

a = Apartment.starter()
a.add_light("home", 50, 50)
a.add_light("kitchen", 50, 50)
data = a.dump()
data["room_sizes"] = ROOM_SIZES
data["furniture_sizes"] = {k: list(v) for k, v in FURNITURE_SIZES.items()}
data["opening_kinds"] = list(OPENING_KINDS)
for s in data["spaces"]:
    s["lit"] = True
for light in data["lights"]:
    light.update(state="on", name=None, brightness=None, rgb_color=None)
# The frontend receives a list of works in the live snapshot.
data["works"] = list(a.works.values())
data["residents"] = []
json.dump(data, sys.stdout)
