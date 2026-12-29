"""The server and the screen read the same doorways from the same home."""

import json
from pathlib import Path

from custom_components.homelife.apartment import Apartment, Door, Opening, Space
from custom_components.homelife.connections import connections
from custom_components.homelife.event_sites import door_points

CASES = json.loads(
    (Path(__file__).parents[2] / "connection_cases.json").read_text("utf-8")
)


def _home() -> Apartment:
    world = CASES["world"]
    return Apartment(
        spaces={item["id"]: Space(**item) for item in world["spaces"]},
        doors=[
            Door(tuple(item["rooms"]), item["x"], item["y"], item["axis"])
            for item in world["doors"]
        ],
        openings={item["id"]: Opening(**item) for item in world["openings"]},
    )


def test_connections_match_the_shared_cases() -> None:
    home = _home()
    for room_id, expected in CASES["expected"].items():
        assert [
            {
                "x": link.x,
                "y": link.y,
                "axis": link.axis,
                "rooms": sorted(link.rooms),
                "via": link.via,
                "to": link.to,
            }
            for link in connections(home, room_id)
        ] == expected, room_id


def test_door_points_see_a_door_stored_on_the_other_side() -> None:
    home = _home()
    # "own_side" is stored in the south room, on its north wall.
    assert (1.5, 4) in door_points(home, home.spaces["home"])
    assert (1.5, 0) in door_points(home, home.spaces["south"])
    # A patio door keeps its floor clear without being a connection.
    assert (0.5, 0) in door_points(home, home.spaces["home"])
