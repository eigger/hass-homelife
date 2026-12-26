"""The armchair: one comfy seat to sit, read, sip coffee and doze in."""

from custom_components.homelife.apartment import (
    FURNITURE_SIZES,
    Apartment,
    Furniture,
    ResidentMember,
    Space,
)
from custom_components.homelife.room import RoomRuntime

from .test_coping import HOMEBODY, NOON, _readings
from .test_coping import _person as _cold_person
from .test_coping import _runtime as _coping_runtime

DAY = 86400 + 55 * 13


def _runtime(hass, residents, kinds=("armchair",)):
    runtime = RoomRuntime(hass)
    runtime.apartment = Apartment(
        spaces={"home": Space("home", "bedroom", 0, 0, 3, 3)},
        doors=[],
        furniture={
            f"{kind}{index}": Furniture(
                f"{kind}{index}", "home", kind, 20 + index * 25, 40
            )
            for index, kind in enumerate(kinds)
        },
        residents={item.id: item for item in residents},
    )
    return runtime


def _person(resident_id, kind="person_casual", personality="calm", energy=90):
    return ResidentMember(
        resident_id,
        resident_id,
        kind,
        "home",
        needs_updated_at=DAY,
        personality=personality,
        energy=energy,
        fun=50,
    )


def _ticks(runtime, steps=600, lit=("home",)):
    return [
        {
            item["id"]: item
            for item in runtime._evaluate_residents(
                DAY + 55 * step, set(lit), update_plan=True
            )
        }
        for step in range(steps)
    ]


def test_armchair_is_a_placeable_kind():
    assert FURNITURE_SIZES["armchair"] == (26, 24)


def test_armchair_round_trips_through_save_and_restore():
    data = Apartment.starter().dump()
    data["furniture"].append(
        {"id": "ac", "room_id": "home", "kind": "armchair", "x": 60, "y": 40}
    )
    restored = Apartment.restore(data)
    assert restored.furniture["ac"].kind == "armchair"
    assert Apartment.restore(restored.dump()).furniture["ac"].kind == "armchair"


def test_calm_resident_reads_and_others_sit_in_the_armchair(hass):
    calm = _ticks(_runtime(hass, [_person("a")]))
    kinds = {v["a"]["activity"] for v in calm if v["a"]["furniture_kind"] == "armchair"}
    assert "read" in kinds
    playful = _ticks(_runtime(hass, [_person("a", personality="social")]))
    kinds = {
        v["a"]["activity"] for v in playful if v["a"]["furniture_kind"] == "armchair"
    }
    assert kinds == {"sit"}


def test_a_tired_resident_dozes_in_the_armchair_with_one_seat(hass):
    runtime = _runtime(hass, [_person("a", energy=50), _person("b", energy=50)])
    seen = False
    for view in _ticks(runtime, 1200):
        dozing = [
            v
            for v in view.values()
            if v["activity"] == "nap" and v["furniture_kind"] == "armchair"
        ]
        assert len(dozing) <= 1
        seen = seen or bool(dozing)
        if dozing:
            assert dozing[0]["seat_index"] is None
    assert seen


def test_a_bed_is_preferred_to_dozing_in_the_armchair(hass):
    runtime = _runtime(hass, [_person("a", energy=50)], ("armchair", "bed"))
    for view in _ticks(runtime, 1200):
        assert not (
            view["a"]["activity"] == "nap" and view["a"]["furniture_kind"] == "armchair"
        )


def test_the_coffee_is_sipped_in_the_armchair_first(hass):
    runtime = _runtime(
        hass, [_person("a")], ("coffee_machine", "armchair", "sofa", "chair")
    )
    sips = [
        v["a"]
        for v in _ticks(runtime, 800)
        if v["a"]["activity"] == "coffee" and v["a"]["coffee_stage"] == "sip"
    ]
    assert sips
    assert {item["furniture_kind"] for item in sips} == {"armchair"}


def test_tv_prefers_the_sofa_then_the_armchair_then_the_chair(hass):
    runtime = _runtime(
        hass,
        [_person("a"), _person("b"), _person("c")],
        ("tv", "sofa", "armchair", "chair"),
    )
    runtime.apartment.bindings["furniture:tv0"] = "media_player.tv"
    hass.states.async_set("media_player.tv", "playing")
    view = _ticks(runtime, 1)[0]
    kinds = [view[who]["furniture_kind"] for who in "abc"]
    assert kinds == ["sofa", "sofa", "armchair"]


def test_one_seat_with_residents_of_mixed_seed_parity_over_many_ticks(hass):
    def build():
        residents = [
            _person(name, personality=p)
            for name, p in zip("abc", ("calm", "social", "calm"), strict=True)
        ]
        return _runtime(hass, residents, ("armchair", "chair", "coffee_machine"))

    for view in _ticks(build(), 1500):
        for kind in ("armchair0", "chair1", "coffee_machine2"):
            assert len([v for v in view.values() if v["furniture_id"] == kind]) <= 1
    # The same state gives the same plan.
    assert _ticks(build(), 80) == _ticks(build(), 80)


def test_a_taken_armchair_falls_back_to_the_chair_or_sofa(hass):
    runtime = _runtime(
        hass,
        [_person("a", personality="social"), _person("b", personality="social")],
        ("armchair", "chair", "sofa"),
    )
    fallback = False
    for view in _ticks(runtime, 800):
        if view["a"]["furniture_kind"] == "armchair" and view["b"]["activity"] == "sit":
            assert view["b"]["furniture_kind"] in ("chair", "sofa")
            fallback = True
    assert fallback


def test_pets_sit_in_an_armchair_but_never_read_or_doze_there(hass):
    runtime = _runtime(
        hass, [_person("a", "cat", "calm", 50), _person("b", "dog", "calm", 50)]
    )
    used = False
    for view in _ticks(runtime, 800):
        for item in view.values():
            if item["furniture_kind"] == "armchair":
                used = True
                assert item["activity"] == "sit"
    assert used


def test_cold_blanket_coping_uses_the_armchair(monkeypatch, hass):
    from custom_components.homelife.room_snapshot import SnapshotMixin

    items = [
        Furniture("ac", "home", "armchair", 50, 50),
        Furniture("s", "home", "sofa", 20, 20),
    ]
    assert SnapshotMixin._coping_target("blanket", items) == ("sit", items[0])
    only_sofa = [items[1]]
    assert SnapshotMixin._coping_target("blanket", only_sofa) == ("sit", items[1])
    runtime = _coping_runtime(
        hass, furniture=[items[0]], residents=[_cold_person("a", HOMEBODY)]
    )
    _readings(monkeypatch, runtime, {"home": 5.0})
    seen = set()
    for now in range(NOON, NOON + 12 * 3600, 55):
        for view in runtime._resident_members_snapshot(now, {"home"}):
            if view["coping"] and view["coping"]["kind"] == "blanket":
                seen.add((view["activity"], view["furniture_kind"]))
    assert seen == {("sit", "armchair")}


def test_the_armchair_does_not_freeze_a_calm_resident_into_one_activity(hass):
    for kinds in (
        ("desk", "computer", "armchair"),
        ("desk", "coffee_machine", "armchair"),
    ):
        runtime = _runtime(hass, [_person("a")], kinds)
        activities = {v["a"]["activity"] for v in _ticks(runtime, 800)}
        assert len(activities) >= 3, (kinds, activities)
        assert activities & {"computer", "coffee"}, kinds


def test_a_calm_resident_still_reads_with_a_desk_and_an_armchair(hass):
    runtime = _runtime(hass, [_person("a")], ("desk", "armchair"))
    activities = {v["a"]["activity"] for v in _ticks(runtime, 300)}
    assert "read" in activities


def test_reading_in_the_dark_in_an_armchair_gets_dark_coping(hass):
    traits = {
        "sociability": 0.1,
        "activity": 0.1,
        "sensitivity": 0.9,
        "independence": 0.9,
        "curiosity": 0.2,
    }
    runtime = _runtime(hass, [_person("a")])
    runtime.apartment.residents["a"].traits = traits
    copings = set()
    for step in range(400):
        # The book is taken up under a lamp, which then goes out.
        lit = {"home"} if step % 20 < 2 else set()
        [v] = runtime._evaluate_residents(DAY + 55 * step, lit, update_plan=True)
        coping = v["coping"]["kind"] if v["coping"] else None
        copings.add((v["activity"], coping))
    assert ("rest", "dark_switch") in copings


def test_using_the_armchair_calls_no_services(hass):
    runtime = _runtime(hass, [_person("a", energy=50)])
    runtime.apartment.bindings["furniture:armchair0"] = "switch.massage"
    hass.states.async_set("switch.massage", "on")
    calls = []
    hass.bus.async_listen("call_service", calls.append)
    _ticks(runtime, 300)
    assert calls == []
