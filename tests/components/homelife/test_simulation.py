"""Rules that can be verified without a lighting event source."""

from custom_components.homelife.simulation import Activity, Resident, Room


def test_same_lights_out_time_reflects_previous_rest():
    """Two residents can be reading at the same instant with different fatigue."""
    lights_out = 500
    continuously_reading = Room(
        resident=Resident(Activity.DESK, fatigue=24, updated_at=200),
    )
    recently_rested = Room(
        chair_spot="corner",
        resident=Resident(Activity.REST, fatigue=25, updated_at=300),
    )
    recently_rested.resident.begin(Activity.DESK, 440)

    for room in (continuously_reading, recently_rested):
        room.lights_out(lights_out)

    assert continuously_reading.resident.activity == Activity.SLEEP
    assert continuously_reading.trace.location == "desk"
    assert recently_rested.resident.activity == Activity.CHAIR
    assert recently_rested.trace.location == "chair"
    assert recently_rested.position() == (70, 72)
    assert recently_rested.book_position() == (78, 75)


def test_dark_room_keeps_going_without_erasing_the_trace():
    """The resident takes breaks in the dark and keeps the book until reading again."""
    room = Room(resident=Resident(Activity.DESK, updated_at=120))
    room.lights_out(130)
    trace = room.trace
    room.advance(700, lamp_on=False)
    assert room.resident.activity in (Activity.REST, Activity.SLEEP)
    assert room.resident.due_at > 700
    assert room.trace == trace

    room.advance(900, lamp_on=True)
    assert room.resident.activity == Activity.DESK
    assert room.trace is None


def test_lights_out_with_no_chair_leaves_the_book_on_the_desk():
    """Removing the chair rules out reading in it on the next lights-out."""
    room = Room(chair_spot=None, resident=Resident(Activity.DESK, updated_at=120))
    room.lights_out(130)

    assert room.resident.activity == Activity.REST
    assert room.trace.location == "desk"
    assert room.trace.reason == "noChair"
    assert room.book_position() == (24, 31)


def test_light_on_fatigue_clamping_and_chair_position_precedence():
    """Verify Room.light_on, fatigue [0, 100] bounds, and chair_position precedence."""
    room = Room(
        chair_spot="rug",
        chair_position=(61, 37),
        resident=Resident(Activity.REST, fatigue=5, updated_at=0, due_at=None),
    )
    # Fatigue clamps at 0 during rest and 100 during desk work
    assert room.resident.fatigue_at(1000) == 0
    room.light_on(100)
    assert room.resident.due_at == 145
    room.resident.begin(Activity.DESK, 200)
    assert room.resident.fatigue_at(5000) == 100

    # chair_position overrides legacy named chair_spot
    assert room.seat_position() == (61, 37)
    room.resident.activity = Activity.CHAIR
    assert room.position() == (61, 37)

