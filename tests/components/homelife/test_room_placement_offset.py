"""Room creation preserves wall offsets and validates their bounds."""

import pytest
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.apartment import Apartment, Space


def test_add_room_with_wall_offset():
    apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={},
        residents={},
    )
    room_id = apartment.add_space("home", "bedroom", "east", 3, 3, 2)
    assert (apartment.spaces[room_id].x, apartment.spaces[room_id].y) == (3, 2)
    assert len(apartment.doors) == 1


def test_add_room_rejects_offset_without_shared_wall():
    apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={},
        residents={},
    )
    with pytest.raises(HomeAssistantError, match="invalid_room_offset"):
        apartment.add_space("home", "bedroom", "east", 3, 3, 3)
    assert len(apartment.spaces) == 1
