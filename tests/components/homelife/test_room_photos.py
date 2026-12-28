"""PLAY-04 capture, read, and share a room without changing its activities."""

from asyncio import gather
from copy import deepcopy
from datetime import UTC, datetime

import pytest
from homeassistant.exceptions import HomeAssistantError

from custom_components.homelife.const import DOMAIN
from custom_components.homelife.room import RoomRuntime
from custom_components.homelife.room_photos import PHOTO_LIMIT, PHOTO_SECONDS
from custom_components.homelife.room_storage import STORAGE_VERSION
from custom_components.homelife.world_events import Scene

from .helpers import _command, _room
from .test_pet_bed import _person, _runtime
from .test_storage import _setup

AT = datetime(2026, 6, 1, 12, tzinfo=UTC)


def _plan(who, kind="person_casual", **fields):
    return {
        "id": who,
        "name": f"At capture {who}",
        "kind": kind,
        "color": "#ae604d",
        "activity": "rest",
        "current_room_id": "home",
        "x": 16 * (ord(who) - ord("a") + 1),
        "y": 60.5,
        **fields,
    }


@pytest.fixture
def staged(hass, freezer, monkeypatch):
    freezer.move_to(AT)
    plans = [
        _plan("a"),
        _plan("b"),
        _plan("c"),
        _plan("d", activity="sleep", furniture_id="bed1", seat_index=0),
        _plan("e", "cat"),
        _plan("f", "dog", away=True),
    ]
    runtime = _runtime(
        hass,
        [_person(p["id"], p["kind"], energy=85) for p in plans],
        kinds=("sofa", "bed", "pet_ball", "desk", "guitar"),
    )
    runtime._stopped = True
    runtime._plan = (plans, set(), None)
    monkeypatch.setattr(runtime, "_resident_scene_views", lambda _: deepcopy(plans))
    return runtime, plans


@pytest.mark.parametrize(
    ("kind", "target"), [("parcel", "door"), ("paper", "desk3"), ("ball", "pet_ball2")]
)
def test_photo_keeps_local_prop_and_gaze_without_event_history(staged, kind, target):
    runtime, plans = staged
    at = AT.timestamp()
    plans[0].update(event_id="local", event_role="lead")
    plans[1].update(stray_at=[20, 40], shade_eyes=True)
    plans[2].update(stray_at=[-1, 30])
    runtime.events.active = [
        Scene(
            who,
            kind,
            room,
            target,
            point,
            at - 6,
            at + 20,
            17,
            witnesses={"private": at},
            phase="active",
        )
        for who, room, point in [
            ("local", "home", (1, 2)),
            ("elsewhere", "other", (1, 2)),
            ("broken", "home", (1, -3)),
        ]
    ]
    key = runtime.async_take_photo("home", 0)["id"]
    runtime._restore_photos(runtime._photos_data())
    photo = runtime.async_read_photo(key)
    (event,) = photo["events"]
    assert event["id"] == "local" and event["offset"] == [1, 2]
    assert event["kind"] == kind and event["phase"] == "active"
    assert "witnesses" not in event and "cause" not in event
    if kind != "parcel":
        assert event["target"] == target
    lead, watcher, other = photo["actors"][:3]
    assert lead["event_id"] == "local" and lead["event_role"] == "lead"
    assert "photo_pose" not in lead
    assert watcher["stray_at"] == [20, 40] and watcher["shade_eyes"]
    assert "stray_at" not in other


def test_three_poses_and_everyone_else_are_replayed_after_restore(hass, staged):
    runtime, plans = staged
    original = deepcopy(plans)
    photo_id = runtime.async_take_photo("home", 0.65)["id"]
    photo = runtime.async_read_photo(photo_id)
    assert [(p["id"], p.get("photo_pose")) for p in photo["actors"]] == [
        ("a", "peace"),
        ("b", "wave"),
        ("c", "together"),
        ("d", None),
        ("e", "look"),
    ]
    assert photo["actors"][3]["furniture_id"] == "bed1"
    assert photo["actors"][3]["activity"] == "sleep"
    assert photo["actors"][0]["y"] == 60.5
    live = deepcopy(plans)
    runtime._show_photo_poses(live, AT.timestamp() + 0.5)
    assert [p["photo_pose"]["kind"] for p in live if "photo_pose" in p] == [
        "peace",
        "wave",
        "together",
        "look",
    ]
    assert plans == original
    assert STORAGE_VERSION == 1
    saved = deepcopy(runtime._storage_data())
    saved["apartment"]["residents"] = []
    saved["apartment"]["furniture"] = []
    saved["apartment"]["spaces"][0]["name"] = "Changed later"
    restored = RoomRuntime(hass)
    restored._restore_world(saved, AT.timestamp() + 1)
    assert restored._live_photo is None
    assert restored.async_read_photo(photo_id) == photo
    assert restored._photos_view()[0]["name"] == photo["room"]["name"]
    changed = restored.async_read_photo(photo_id)
    changed["actors"].clear()
    assert restored.async_read_photo(photo_id) == photo


@pytest.mark.parametrize(
    "changed",
    [
        {"activity": "sleep"},
        {"activity": "cook"},
        {"activity": "create"},
        {"activity": "read"},
        {"coping": {"kind": "blanket"}},
        {"away": True},
        {"current_room_id": "outside"},
        {"event_id": "event"},
        {"shared_step": "roll"},
        {"social_peer_id": "b"},
        {"player": {"reaction": "greet"}},
        {"x": 17},
    ],
)
def test_busy_or_departed_residents_take_priority(staged, changed):
    runtime, plans = staged
    runtime.async_take_photo("home", 0.5)
    views = deepcopy(plans)
    views[0].update(changed)
    runtime._show_photo_poses(views, AT.timestamp() + 1)
    assert "photo_pose" not in views[0]
    assert views[1]["photo_pose"]["kind"] == "wave"


@pytest.mark.parametrize(
    "block",
    [
        "urgent",
        "comfort",
        "safety",
        "seat_move",
        "seat_delete",
        "room_delete",
        "delete",
    ],
)
def test_capture_only_uses_current_places_and_interruptions_win(staged, block):
    runtime, plans = staged
    plans[0].update(activity="sit", furniture_id="sofa0", seat_index=0)
    photo_id = runtime.async_take_photo("home", 0)["id"]
    assert runtime.async_read_photo(photo_id)["actors"][0]["photo_pose"] == "tilt"
    if block == "urgent":
        runtime._plan[1].add("a")
    if block == "comfort":
        runtime.apartment.residents["a"].discomfort["hot"] = {"active": True}
    if block == "safety":
        runtime.notice_state["hazards"]["binary_sensor.smoke"] = {"room_id": "home"}
    if block == "seat_move":
        runtime.apartment.rotations["sofa0"] = 90
    if block == "seat_delete":
        runtime.apartment.furniture.pop("sofa0")
    if block == "room_delete":
        runtime.apartment.spaces.pop("home")
    views = deepcopy(plans)
    if block == "delete":
        runtime.apartment.residents.pop("a")
        views.pop(0)  # The ordinary plan reader filters removed IDs.
    runtime._show_photo_poses(views, AT.timestamp() + 1)
    assert not any(p["id"] == "a" and "photo_pose" in p for p in views)
    assert runtime.async_read_photo(photo_id)["actors"][0]["furniture_id"] == "sofa0"


def test_keeps_a_project_instrument_and_in_progress_ball(staged):
    runtime, plans = staged
    at = AT.timestamp()
    plans[0].update(
        activity="create",
        project={
            "goal": {
                "kind": "memo",
                "stage": "draft",
                "desk": "desk3",
                "private": True,
            }
        },
    )
    plans[1].update(
        activity="play", music={"step": "recital", "level": 2, "private": True}
    )
    runtime._throw = {
        "room": "home",
        "pet": "e",
        "target": "pet_ball2",
        "started": at - 1,
        "ends": at + 9,
        "x": 85,
        "y": 85,
    }
    photo = runtime.async_read_photo(runtime.async_take_photo("home", 0)["id"])
    by_id = {actor["id"]: actor for actor in photo["actors"]}
    assert by_id["a"]["project"] == {
        "goal": {"kind": "memo", "stage": "draft", "desk": "desk3"}
    }
    assert by_id["b"]["music"] == {"step": "recital", "level": 2}
    assert "photo_pose" not in by_id["e"]
    assert by_id["e"]["x"] == 85
    assert (
        next(piece for piece in photo["furniture"] if piece["kind"] == "pet_ball")["x"]
        == 85
    )
    assert runtime.apartment.furniture["pet_ball2"].x == 70


def test_expired_pose_cannot_return_when_wall_clock_goes_back(staged, monkeypatch):
    runtime, plans = staged
    clock = 10.0
    monkeypatch.setattr(runtime.hass.loop, "time", lambda: clock)
    runtime.async_take_photo("home", 0)
    clock += 1
    current = deepcopy(plans)
    runtime._show_photo_poses(current, AT.timestamp() + 1)
    assert current[0]["photo_pose"]["kind"] == "peace"
    clock += 2
    resumed = deepcopy(plans)
    runtime._show_photo_poses(resumed, AT.timestamp() + 1)
    assert not any("photo_pose" in actor for actor in resumed)


def test_pose_limit_empty_room_and_corruption(staged):
    runtime, plans = staged
    ready = _plan("d")
    plans[3] = ready
    assert set(runtime._photo_poses(plans, AT.timestamp())) == {"a", "b", "c", "e"}
    assert runtime._photo_poses([], AT.timestamp()) == {}
    assert runtime._photo_poses([plans[4]], AT.timestamp()) == {"e": "look"}
    plans.clear()
    photo_id = runtime.async_take_photo("home", 0)["id"]
    stored = deepcopy(runtime._photos_data())
    robot = _plan("a", "robot", entity_id="light.private", relationship={"private": 1})
    stored["photos"][0]["actors"] = [None, _plan("b", x=float("nan")), robot]
    stored["photos"].append({"at": True})
    stored["last"] = float("inf")
    runtime._restore_photos(stored)
    assert runtime._last_photo is None
    assert runtime.async_read_photo(photo_id)["actors"] == [
        {k: robot[k] for k in ("id", "name", "kind", "color", "activity", "x", "y")},
    ]
    runtime._restore_photos(None)
    assert runtime._photos_view() == []


def test_cooldown_deletion_and_clock_rollback(staged, freezer):
    runtime, plans = staged
    first = runtime.async_take_photo("home", 0)["id"]
    with pytest.raises(HomeAssistantError, match="photo_cooldown"):
        runtime.async_take_photo("home", 0)
    runtime.async_delete_photo(first)
    with pytest.raises(HomeAssistantError, match="photo_cooldown"):
        runtime.async_take_photo("home", 0)
    runtime._restore_photos(deepcopy(runtime._photos_data()))
    with pytest.raises(HomeAssistantError, match="photo_cooldown"):
        runtime.async_take_photo("home", 0)
    freezer.tick(PHOTO_SECONDS)
    second = runtime.async_take_photo("home", 0)["id"]
    for at in (
        AT.timestamp() - 1,
        AT.timestamp() + 2 * PHOTO_SECONDS,
        AT.timestamp() + 86400 * 31,
    ):
        views = deepcopy(plans)
        runtime._show_photo_poses(views, at)
        assert not any("photo_pose" in p for p in views)
    freezer.move_to(AT)
    assert runtime.async_take_photo("home", 0)["id"] != second
    with pytest.raises(HomeAssistantError, match="photo_cooldown"):
        runtime.async_take_photo("home", 0)


async def test_shutter_uses_the_existing_plan_even_with_subscribers(
    hass, hass_ws_client, monkeypatch
):
    await _setup(hass, hass_ws_client)
    client = await hass_ws_client()
    await _room(client)
    runtime = hass.data[DOMAIN]["room"]
    before = deepcopy(runtime._plan)

    def planning_called(*_args, **_kwargs):
        pytest.fail("the shutter or its notification started a new plan")

    with monkeypatch.context() as capture:
        capture.setattr(runtime, "_advance_world", planning_called)
        result = await _command(client, "take_photo", room_id="home", angle=0)
        assert result["success"], result
        assert runtime._plan == before
        assert (
            await _command(client, "delete_photo", photo_id=result["result"]["id"])
        )["success"]
    await client.close()


async def test_shared_commands_validate_input_are_admin_only_and_do_not_control_devices(
    hass, hass_ws_client, hass_read_only_access_token, freezer
):
    await _setup(hass, hass_ws_client)
    admin = await hass_ws_client()
    second_admin = await hass_ws_client()
    guest = await hass_ws_client(access_token=hass_read_only_access_token)
    runtime = hass.data[DOMAIN]["room"]

    for action, payload in [
        ("take_photo", {"room_id": "home", "angle": 0}),
        ("read_photo", {"photo_id": "a"}),
        ("delete_photo", {"photo_id": "a"}),
    ]:
        assert (await _command(guest, action, **payload))["error"][
            "code"
        ] == "unauthorized"
    for room_id, angle in [("unknown", 0), ("home", True), ("home", 7)]:
        assert not (await _command(admin, "take_photo", room_id=room_id, angle=angle))[
            "success"
        ]

    services = []
    hass.bus.async_listen("call_service", services.append)
    photos = []
    for _ in range(PHOTO_LIMIT):
        result = await _command(admin, "take_photo", room_id="home", angle=0)
        assert result["success"], result
        photos.append(result["result"]["id"])
        freezer.tick(PHOTO_SECONDS)
    extra = await _command(admin, "take_photo", room_id="home", angle=0)
    assert extra["error"]["message"] == "photo_album_full"
    assert [
        p["id"] for p in runtime.snapshot(datetime.now(UTC).timestamp())["photos"]
    ] == photos[::-1]

    before = deepcopy(runtime._photos_data())
    for _ in range(2):
        assert (await _command(admin, "read_photo", photo_id=photos[0]))["success"]
    assert runtime._photos_data() == before
    assert (await _command(admin, "delete_photo", photo_id=photos[0]))["success"]
    assert not (await _command(admin, "read_photo", photo_id=photos[0]))["success"]
    responses = await gather(
        _command(admin, "take_photo", room_id="home", angle=0),
        _command(second_admin, "take_photo", room_id="home", angle=1),
    )
    assert sum(result["success"] for result in responses) == 1
    assert len(runtime._photos_view()) == PHOTO_LIMIT
    await hass.async_block_till_done()
    assert not services
