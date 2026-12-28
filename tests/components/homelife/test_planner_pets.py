"""Pet rules may inspect seats and earlier turns without claiming them."""

from types import SimpleNamespace as NS

from custom_components.homelife.planner.rules import pets

FREE = NS(full=lambda *_: False)


def test_climb_only_replaces_a_play_and_perch_requires_a_climb():
    cat = NS(id="a", kind="cat")
    tree = NS(id="tree", kind="cat_tree")
    who = NS(member=cat, items=[tree], room_id="home")
    tick = NS(slot_base=5, trees={tree.id: tree})
    assert pets.tree(tick, who, FREE, {}, True, "rest") is None
    assert pets.tree(tick, who, FREE, {}, False, "play") is None
    assert pets.tree(tick, who, FREE, {}, True, "play").step == "climb"
    tick.slot_base += 1
    assert pets.tree(tick, who, FREE, {}, True, "rest") is None
    previous = {"slot": 5, "tree": "tree", "step": "climb"}
    log = {"a": {"slot": 6, "tree": "tree", "step": "perch", "prev": previous}}
    assert pets.tree(tick, who, FREE, log, True, "rest").step == "perch"
    assert pets.tree(tick, who, FREE, log, True, "nap") is None
    assert log["a"]["prev"] == previous


def test_frozen_ball_never_substitutes_a_different_ball():
    dog = NS(id="dog", kind="dog")
    ball = NS(id="new", kind="pet_ball")
    who = NS(member=dog, items=[ball], room_id="home")
    tick = NS(balls={"new": ball})
    held = {"dog": {"ball": "old", "step": "fetch", "person": "a"}}
    assert pets.ball_offer(tick, who, FREE, True, held) == (
        None,
        ("no_frozen_ball_match", {}),
    )
    held["dog"]["ball"] = "new"
    offer, reason = pets.ball_offer(tick, who, FREE, True, held)
    assert reason is None
    assert (offer.target_id, offer.step, offer.record) == ("new", "fetch", "a")
