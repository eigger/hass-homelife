"""What each kind of room is like, in one table (SPACE-07).

A saved room may carry a kind that is not here (written by a later version); it
is then barred from nothing and takes part in nothing that asks for a kind.
"""

from dataclasses import dataclass

from .const import ROOM_ID
from .yard import YARD


@dataclass(frozen=True)
class RoomKind:
    """One row of the table; every field has to be decided for every kind."""

    size: tuple[int, int]  # what a new room of this kind starts with
    names: tuple[str, str]  # in English and Korean, also matched to HA areas
    sunbathe: bool  # a pet lies down in the sun that falls in
    event_props: bool  # a party or a kimjang may be set up here
    parcel: bool  # a parcel may be put down even without a front door
    gathers: bool  # the household celebrates here when nothing else decides


ROOM_KINDS = {
    "bedroom": RoomKind((3, 3), ("Bedroom", "침실"), True, True, False, False),
    "hallway": RoomKind((1, 3), ("Hallway", "복도"), False, True, False, False),
    "kitchen": RoomKind((2, 3), ("Kitchen", "주방"), False, True, False, False),
    "living": RoomKind((3, 3), ("Living room", "거실"), True, True, True, True),
    "bathroom": RoomKind((2, 2), ("Bathroom", "화장실"), False, False, False, False),
    YARD: RoomKind((3, 3), ("Yard", "마당"), False, False, False, False),
    "entrance": RoomKind((2, 2), ("Entrance", "현관"), False, True, False, False),
    "utility": RoomKind(
        (2, 2), ("Utility room", "다용도실"), False, True, False, False
    ),
    "study": RoomKind((3, 3), ("Study", "서재"), True, True, False, False),
}


def shown_kind(room_id: str, kind: str) -> str:
    """The kind a room is called by: the first room of a home is the living room.

    It has been saved as a bedroom since before rooms had names of their own.
    """
    return "living" if room_id == ROOM_ID and kind == "bedroom" else kind
