"""A resident only joins the stages that were open after the individual plan."""

from types import SimpleNamespace

import pytest

from custom_components.homelife.planner import joint


def _register(group, name, *, pinned=False, urgent=False, activity="play", **changes):
    member = SimpleNamespace(id=name, kind="person_casual")
    who = SimpleNamespace(
        member=member,
        pinned=pinned,
        reaction=None,
        climate_axis=None,
        urgent_sleep=False,
        urgent_food=False,
        urgent_fun=urgent,
    )
    view = {"id": name, "activity": activity, "ball_step": None}
    flags = dict(
        activity=activity,
        furniture_kind=None,
        current_room_id="home",
        coping=None,
        pet_bed_step=None,
        cat_tree_step=None,
        cat_prop_step=None,
        care_step=None,
        leisure_step=None,
        ball_role=None,
        leisure_pick=True,
        reason="leisure",
        event_start=True,
        opening_id=None,
        cat_phase=0,
        balls=True,
    )
    joint.open_to_joint(group, who, view, **(flags | changes))
    return view


@pytest.mark.parametrize(
    ("changes", "stages"),
    [
        ({"pinned": True}, set()),
        ({"leisure_step": "exercise"}, set()),
        ({"activity": "rest"}, {"awake", "shared", "events", "pets"}),
        (
            {"activity": "play", "urgent": True},
            {"awake", "events", "urgent", "ball_people"},
        ),
        ({"reason": "shared_event", "leisure_pick": False}, {"awake", "events"}),
        ({"ball_role": "fetch"}, {"ball_views"}),
    ],
)
def test_open_stages(changes, stages):
    group = joint.Participants()
    _register(group, "a", **changes)
    assert {
        key
        for key in (
            "awake",
            "shared",
            "events",
            "pets",
            "urgent",
            "ball_people",
            "ball_views",
        )
        if getattr(group, key)
    } == stages


def test_ball_claim_uses_first_eligible_person_and_keeps_other_plans():
    group = joint.Participants()
    locked = _register(group, "a", pinned=True)
    later = _register(group, "c")
    first = _register(group, "b")
    dog = _register(group, "dog", ball_role="chase")
    pets = {
        "dog": {
            "room": "home",
            "claimed": False,
            "person": None,
            "step": "chase",
            "ball": "toy",
        }
    }
    ball = SimpleNamespace(id="toy", kind="pet_ball", x=12, y=20)
    joint.pair_balls(group, pets, {"toy": ball})
    assert first["ball_step"] == "throw"
    assert dog["ball_partner_id"] == "b"
    assert locked["ball_step"] is later["ball_step"] is None
    assert [m.id for m, _ in group.awake] == ["c"]
