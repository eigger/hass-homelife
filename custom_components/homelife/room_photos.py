"""The shared photo album and its short-lived, display-only reaction."""

from copy import deepcopy
from math import pi
from uuid import uuid4

from homeassistant.core import callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util

from . import hazards
from .apartment import (
    FURNITURE_SIZES,
    MAX_ROOM_SIZE,
    MIN_ROOM_SIZE,
    OPEN_WALL,
    OPENING_KINDS,
    PROP_SIZES,
    SIDES,
)
from .const import MAX_RESIDENTS, PET_KINDS, RESIDENT_KINDS, VALID_ROTATIONS
from .looks import BUSY_KEYS
from .memory_book import _actors, _pieces, _room, _text
from .stories import finite

PHOTO_LIMIT = 12
PHOTO_SECONDS = 2
_POSES = ("peace", "wave", "together", "tilt", "look")
_STANDING = ("peace", "wave", "together")
_IDLE = ("rest", "sit", "fresh_air")
_PIECE_KINDS = FURNITURE_SIZES.keys() | PROP_SIZES.keys()
# The renderer handles these steps as part of the ordinary pose underneath the reaction.
_ACTOR_TEXT = (
    "activity",
    "comfort",
    "computer_mode",
    "game_screen",
    "coffee_stage",
    "mirror_step",
    "wash_step",
    "shower_step",
    "toilet_step",
    "pet_bed_step",
    "cat_tree_step",
    "cat_prop_step",
    "pet_care_step",
    "exercise_step",
    "household_step",
    "household_source_id",
    "listening_to",
    "meal_kind",
    "shared_step",
    "shared_id",
    "shared_peer_id",
    "tv_id",
    "dance_peer_id",
    "pet_step",
    "pet_partner_id",
    "ball_step",
    "calendar_step",
    "idle_step",
    "social_peer_id",
    "dol_pick",
    "memory_recall",
    "present",
    "mood",
    "personality",
)


def _bounded(raw, low, high):
    value = finite(raw)
    return value if value is not None and low <= value <= high else None


def _fields(raw: dict, keys: tuple[str, ...]) -> dict:
    return {key: value for key in keys if (value := _text(raw.get(key)))}


def _rows(raw, limit: int):
    return (
        (row for row in raw[:limit] if isinstance(row, dict))
        if isinstance(raw, list)
        else ()
    )


def _point(raw, limit):
    if isinstance(raw, (list, tuple)) and len(raw) == 2:
        pair = [_bounded(value, 0, limit) for value in raw]
        if None not in pair:
            return pair
    return None


def _photo_events(raw, room_id, pieces, at):
    """Keep only local visual props, without sources, witnesses or history."""
    events = {}
    for row in _rows(raw, MAX_RESIDENTS):
        event = _fields(row, ("id", "kind", "phase"))
        offset = _point(row.get("offset"), MAX_ROOM_SIZE)
        started = _bounded(row.get("started"), 0, at)
        ends = _bounded(row.get("ends"), at, 4e9)
        if (
            row.get("room") != room_id
            or event.get("kind") not in ("parcel", "paper", "ball")
            or not event.get("id")
            or not offset
            or started is None
            or not ends
            or ends <= at
        ):
            continue
        if event["kind"] != "parcel":
            if (target := _text(row.get("target"))) not in pieces:
                continue
            event["target"] = target
        events[event["id"]] = dict(
            event,
            room=room_id,
            offset=offset,
            started=started,
            ends=ends,
            seed=int(_bounded(row.get("seed"), 0, 2**53) or 0),
            opened=_bounded(row.get("opened"), started, at),
            transition=_bounded(row.get("transition"), started, 4e9),
        )
    return events


def _photo_actor(raw: dict, pieces: dict, openings: set, events: dict) -> dict | None:
    actors = _actors([raw])
    x, y = (_bounded(raw.get(key), 0, 100) for key in ("x", "y"))
    if not actors or actors[0]["kind"] not in RESIDENT_KINDS or x is None or y is None:
        return None
    actor = {**actors[0], "x": x, "y": y, **_fields(raw, _ACTOR_TEXT)}
    if _text(raw.get("event_id")) in events:
        actor.update(_fields(raw, ("event_id", "event_role")))
    if stray := _point(raw.get("stray_at"), 100):
        actor["stray_at"] = stray
    if raw.get("shade_eyes") is True:
        actor["shade_eyes"] = True
    if (item := pieces.get(_text(raw.get("furniture_id")))) is not None:
        actor.update(furniture_id=item["id"], furniture_kind=item["kind"])
        seat = raw.get("seat_index")
        if type(seat) is int and 0 <= seat < MAX_RESIDENTS:
            actor["seat_index"] = seat
    if (opening := _text(raw.get("opening_id"))) in openings:
        actor["opening_id"] = opening
    if raw.get("photo_pose") in _POSES:
        actor["photo_pose"] = raw["photo_pose"]
    project = raw.get("project")
    if isinstance(project, dict) and isinstance(goal := project.get("goal"), dict):
        details = _fields(goal, ("kind", "stage"))
        if (desk := _text(goal.get("desk"))) in pieces:
            details["desk"] = desk
        actor["project"] = {"goal": details}
    if isinstance(music := raw.get("music"), dict) and (
        step := _text(music.get("step"))
    ):
        level = _bounded(music.get("level"), 0, 5)
        actor["music"] = {"step": step, "level": int(level or 0)}
    if (
        isinstance(comfort := raw.get("discomfort"), dict)
        and isinstance(cold := comfort.get("cold"), dict)
        and cold.get("active") is True
    ):
        actor["discomfort"] = {"cold": {"active": True}}
    sun = raw.get("sun_spot")
    if isinstance(sun, dict) and (yaw := _bounded(sun.get("yaw"), -pi, pi)) is not None:
        actor["sun_spot"] = {"yaw": yaw}
    if isinstance(coping := raw.get("coping"), dict):
        actor["coping"] = _fields(coping, ("kind",))
    return actor


def _photo_piece(raw: dict) -> dict | None:
    pieces = _pieces([raw])
    x, y = (_bounded(raw.get(key), 0, 100) for key in ("x", "y"))
    if not pieces or pieces[0]["kind"] not in _PIECE_KINDS or x is None or y is None:
        return None
    piece = {**pieces[0], "x": x, "y": y}
    if piece["rotation"] not in VALID_ROTATIONS:
        piece["rotation"] = 0
    for key in ("lid_open", "trimmed"):
        if type(raw.get(key)) is bool:
            piece[key] = raw[key]
    if isinstance(snow := raw.get("snow"), dict):
        piece["snow"] = {
            **_fields(snow, ("hat", "scarf", "nose")),
            "built": int(_bounded(snow.get("built"), 0, 6) or 0),
            "melt": _bounded(snow.get("melt"), 0, 1) or 0,
            **{
                key: snow[key]
                for key in ("solo", "done", "gone")
                if type(snow.get(key)) is bool
            },
        }
    return piece


def clean_photo(raw: dict) -> dict | None:
    """Read one self-contained scene using the memory book's visual fields."""
    photo_id = _text(raw.get("id"))
    at = _bounded(raw.get("at"), 1, 4e9)
    angle = _bounded(raw.get("angle"), -pi, pi)
    room = raw.get("room")
    if photo_id is None or at is None or angle is None or not isinstance(room, dict):
        return None
    room = _room(room)
    if (
        not room["id"]
        or not room["kind"]
        or any(
            not MIN_ROOM_SIZE <= room[key] <= MAX_ROOM_SIZE
            for key in ("width", "height")
        )
    ):
        return None
    # One game's room has at most 20 units on a side. The caps apply on restore as
    # well as capture, so a broken save cannot make an unbounded scene.
    pieces = {
        piece["id"]: piece
        for row in _rows(raw.get("furniture"), 4 * MAX_ROOM_SIZE**2)
        if (piece := _photo_piece(row))
    }
    openings = {
        op["id"]: {**op, "offset": offset}
        for row in _rows(raw.get("openings"), 4 * MAX_ROOM_SIZE)
        if (op := _fields(row, ("id", "kind", "side", "color"))).get("id")
        and op.get("kind") in OPENING_KINDS
        and op.get("side") in SIDES
        and (offset := _bounded(row.get("offset"), 0, MAX_ROOM_SIZE)) is not None
    }
    events = _photo_events(raw.get("events"), room["id"], pieces, at)
    actors = {
        actor["id"]: actor
        for row in _rows(raw.get("actors"), MAX_RESIDENTS)
        if (actor := _photo_actor(row, pieces, openings.keys(), events))
    }
    return {
        "id": photo_id,
        "at": at,
        "angle": angle,
        "room": room,
        "season": _text(raw.get("season")),
        "actors": list(actors.values()),
        "events": list(events.values()),
        "furniture": list(pieces.values()),
        "openings": list(openings.values()),
        "lit": raw.get("lit") is True,
    }


def _place(view: dict) -> tuple:
    return tuple(
        view.get(key)
        for key in ("activity", "x", "y", "furniture_id", "seat_index", "idle_step")
    )


class PhotosMixin:
    """Capture snapshots and annotate their live reactions without changing plans."""

    def _restore_photos(self, raw) -> None:
        raw = raw if isinstance(raw, dict) else {}
        self._photos = {
            photo["id"]: photo
            for row in _rows(raw.get("photos"), PHOTO_LIMIT)
            if (photo := clean_photo(row))
        }
        self._last_photo = _bounded(raw.get("last"), 1, 4e9)
        self._last_photo_clock = None
        self._clear_live_photo()

    def _clear_live_photo(self) -> None:
        if (cancel := getattr(self, "_photo_timer", None)) is not None:
            cancel()
        self._photo_timer = None
        self._live_photo = None

    def _photos_data(self) -> dict | None:
        if self._last_photo is None and not self._photos:
            return None
        return {"last": self._last_photo, "photos": list(self._photos.values())}

    def _photos_view(self) -> list[dict]:
        return [
            {"id": photo["id"], "at": photo["at"], "name": photo["room"]["name"]}
            for photo in reversed(self._photos.values())
        ]

    def _photo_ready(self, view: dict, now: float) -> bool:
        """Only quiet, free residents can yield their head or one hand."""
        who = view["id"]
        member = self.apartment.residents[who]
        urgent = self._plan[1] if self._plan else ()
        pet = member.kind in PET_KINDS
        return (
            not view.get("away")
            and who not in urgent
            and not self._onboarding_pinned(member)
            and member.hunger >= 30
            and member.energy >= 25
            and member.fun >= 20
            and not hazards.asleep(view)
            and view["activity"] in (_IDLE + ("play",) if pet else _IDLE)
            and view.get("idle_step") in (None, "floor_sit")
            and (not pet or not view.get("furniture_id"))
            and not view.get("opening_id")
            and not any(
                view.get(key) for key in (*BUSY_KEYS, "listening_to", "sun_spot")
            )
            and not (view.get("player") or {}).get("reaction")
            and not view.get("snack")
            and not (
                self._throw
                and self._throw["pet"] == who
                and self._throw["started"] <= now < self._throw["ends"]
            )
            and not (member.creative.goal and member.creative.goal.since_us is not None)
            and not any(axis.get("active") for axis in member.discomfort.values())
            and not any(
                hazard["room_id"] == view["current_room_id"]
                for hazard in self.notice_state["hazards"].values()
            )
            and who not in self._taken_for_look(now)
        )

    def _photo_poses(self, views: list[dict], now: float) -> dict[str, str]:
        poses = {}
        standing = people = 0
        for view in sorted(views, key=lambda view: view["id"]):
            if not self._photo_ready(view, now):
                continue
            if view["kind"] in PET_KINDS:
                poses[view["id"]] = "look"
            elif people < 3:
                people += 1
                if not view["kind"].startswith("person_"):
                    poses[view["id"]] = "look"
                elif (
                    view["activity"] == "sit"
                    or view.get("idle_step") == "floor_sit"
                    or view.get("seat_index") is not None
                ):
                    poses[view["id"]] = "tilt"
                else:
                    poses[view["id"]] = _STANDING[standing]
                    standing += 1
        return poses

    def _photo_deadline(self, now: float) -> float | None:
        if self._live_photo is not None:
            at = self._live_photo["at"]
            if (
                at <= now < at + PHOTO_SECONDS
                and self.hass.loop.time() < self._live_photo["end_clock"]
            ):
                return at + PHOTO_SECONDS
        return None

    def _show_photo_poses(self, views: list[dict], now: float) -> None:
        """Read the active reaction, yielding immediately to changed plans or edits."""
        if self._photo_deadline(now) is None:
            return
        photo = self._live_photo
        room = self.apartment.spaces.get(photo["room"])
        if room is None or (room.x, room.y, room.width, room.height) != photo["bounds"]:
            return
        for view in views:
            who = view["id"]
            if who not in photo["poses"] or view["current_room_id"] != room.id:
                continue
            item = self.apartment.furniture.get(view.get("furniture_id"))
            if (
                _place(view) == photo["places"][who]
                and (item, self.apartment.rotations.get(view.get("furniture_id")))
                == photo["seats"][who]
                and self._photo_ready(view, now)
            ):
                view["photo_pose"] = {
                    "kind": photo["poses"][who],
                    "angle": photo["angle"],
                    "at": photo["at"],
                    "until": photo["at"] + PHOTO_SECONDS,
                }

    @callback
    def async_take_photo(self, room_id: str, angle: float) -> dict:
        """Take one picture via the same displayed plans as the live view."""
        now = dt_util.utcnow().timestamp()
        angle = _bounded(angle, -pi, pi)
        room = self.apartment.spaces.get(room_id)
        if not room or angle is None:
            raise HomeAssistantError("photo_invalid_room")
        if len(self._photos) >= PHOTO_LIMIT:
            raise HomeAssistantError("photo_album_full")
        clock = self.hass.loop.time()
        if (
            self._last_photo is not None and 0 <= now - self._last_photo < PHOTO_SECONDS
        ) or (
            self._last_photo_clock is not None
            and 0 <= clock - self._last_photo_clock < PHOTO_SECONDS
        ):
            raise HomeAssistantError("photo_cooldown")
        snapshot = self.snapshot(now, advance=False)
        world = snapshot["apartment"]
        space = next(space for space in world["spaces"] if space["id"] == room_id)
        views = [
            view
            for view in world["residents"]
            if view["current_room_id"] == room_id and not view.get("away")
        ]
        poses = self._photo_poses(views, now)
        pieces = [
            {**piece, "rotation": world["rotations"].get(piece["id"], 0)}
            for piece in (*world["furniture"], *world.get("event_props", ()))
            if piece["room_id"] == room_id
        ]
        if (
            (throw := world.get("throw"))
            and throw["room"] == room_id
            and throw["started"] <= now < throw["ends"]
        ):
            for piece in pieces:
                if piece["id"] == throw["target"]:
                    piece.update(x=throw["x"], y=throw["y"])
                    break
        photo = clean_photo(
            {
                "id": uuid4().hex,
                "at": now,
                "angle": angle,
                "room": {**space, "yard": room == self.apartment.yard},
                "season": snapshot["season"],
                "events": snapshot["events"]["active"],
                "actors": [
                    {**view, "photo_pose": poses.get(view["id"])} for view in views
                ],
                "furniture": pieces,
                # A wall taken away from the other side is this room's too.
                "openings": [
                    opening
                    for opening in world["openings"]
                    if opening["room_id"] == room_id and opening["kind"] != OPEN_WALL
                ]
                + [
                    {"id": op.id, "kind": op.kind, "side": side, "offset": offset}
                    for op, side, offset in self.apartment.open_cells(room_id)
                ],
                "lit": space["lit"],
            }
        )
        if photo is None:
            raise HomeAssistantError("photo_invalid_room")
        self._photos[photo["id"]] = photo
        self._last_photo = now
        self._last_photo_clock = clock
        self._clear_live_photo()
        if poses:
            self._live_photo = {
                "at": now,
                "end_clock": clock + PHOTO_SECONDS,
                "room": room_id,
                "angle": angle,
                "poses": poses,
                "bounds": (room.x, room.y, room.width, room.height),
                "places": {
                    view["id"]: _place(view) for view in views if view["id"] in poses
                },
                "seats": {
                    view["id"]: (
                        deepcopy(
                            self.apartment.furniture.get(view.get("furniture_id"))
                        ),
                        self.apartment.rotations.get(view.get("furniture_id")),
                    )
                    for view in views
                    if view["id"] in poses
                },
            }
            if not self._stopped:
                self._photo_timer = async_call_later(
                    self.hass, PHOTO_SECONDS, self._expire_photo
                )
        self.store.async_delay_save(self._storage_data, 1)
        self._publish_photo_change(now)
        return {"id": photo["id"]}

    @callback
    def _expire_photo(self, _when) -> None:
        """Drop the live reaction on the scheduler's monotonic clock."""
        self._photo_timer = None
        self._clear_live_photo()
        self._publish_photo_change(dt_util.utcnow().timestamp())

    @callback
    def async_read_photo(self, photo_id: str) -> dict:
        """Read one capture, independently of the current room or its residents."""
        if photo_id not in self._photos:
            raise HomeAssistantError("photo_missing")
        return deepcopy(self._photos[photo_id])

    @callback
    def async_delete_photo(self, photo_id: str) -> None:
        """Make room for another picture by removing the selected capture."""
        if self._photos.pop(photo_id, None) is not None:
            now = dt_util.utcnow().timestamp()
            self.store.async_delay_save(self._storage_data, 1)
            self._publish_photo_change(now)
