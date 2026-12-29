"""Furniture, opening, space and fixture editing commands."""

from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import asdict, replace
from typing import Any
from unicodedata import normalize

from homeassistant.core import (
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry as ar
from homeassistant.util import dt as dt_util

from . import creativity, device_reactions, layout_history, shade, snowman
from .apartment import (
    FURNITURE_COLORS,
    FURNITURE_MATERIALS,
    FURNITURE_SIZES,
    Furniture,
)
from .const import (
    ENTITY_LINK_DOMAINS,
    READING_KINDS,
    RESIDENT_ID,
    ROOM_ID,
    VALID_ROTATIONS,
)
from .keep_place import rect_of, relocate
from .room_kinds import ROOM_KINDS, shown_kind
from .room_merge import merge_spaces
from .room_move import plan_move
from .room_onboarding import OnboardingStep
from .room_split import plan_split
from .wall_mount import remount_fixtures
from .wall_move import plan_wall_move


def _room_name_key(name: str) -> str:
    return normalize("NFC", name.strip()).casefold()


class EditingMixin:
    """Furniture, opening, space and fixture editing commands."""

    def _placed_lamp(self) -> Furniture | None:
        if not self.lamp_hidden and self.lamp_position and self.lamp_room_id:
            return Furniture("lamp", self.lamp_room_id, "lamp", *self.lamp_position)
        return None

    def _lamp_values(self) -> dict[str, Any]:
        """The lamp's part of a floor plan record; it is not in the apartment."""
        return {
            "lamp_room_id": self.lamp_room_id,
            "lamp_position": self.lamp_position,
            "lamp_hidden": self.lamp_hidden,
            "lamp_light_id": self.onboarding.light_id,
            "onboarding_state": self.onboarding.state,
            "resident_rooms": {
                who: member.room_id for who, member in self.apartment.residents.items()
            },
        }

    def _capture_layout(self) -> dict[str, Any]:
        return layout_history.capture(self.apartment, self._lamp_values())

    @callback
    def async_record_layout[T](
        self, command: Callable[..., T], *args: Any
    ) -> tuple[T, str | None]:
        """Run one structure command and keep the plan from before and after it.

        The history ID is None when the command changed nothing.
        """
        before = self._capture_layout()
        result = command(*args)
        after = self._capture_layout()
        if layout_history.comparable(before) == layout_history.comparable(
            after
        ) and not layout_history.renamed(before, after):
            return result, None
        return result, self.layout_history.add(before, after)

    @callback
    def async_apply_layout_history(self, history_id: str, direction: str) -> None:
        """Undo or redo one recorded structure command, without device calls.

        Every check comes before the first change, so a refusal changes nothing.
        """
        if (record := self.layout_history.get(history_id)) is None:
            raise HomeAssistantError("layout_history_gone")
        undo = direction == "undo"
        source, target = ("after", "before") if undo else ("before", "after")
        current = self._capture_layout()
        expected = record[source]
        if layout_history.comparable(current) != layout_history.comparable(expected):
            raise HomeAssistantError("layout_changed")
        values = layout_history.restored(current, record[target])
        layout_history.put_back_kind_edit(
            values["spaces"], current["spaces"], expected["spaces"], record[target]
        )
        if self._command_running and any(
            current[key] != values[key]
            for key in ("lights", "lamp_hidden", "lamp_light_id")
        ):
            raise HomeAssistantError("light_busy")
        # The light check goes back only over a step this command itself made.
        step = current["onboarding_state"]
        if step == expected["onboarding_state"] != record[target]["onboarding_state"]:
            step = record[target]["onboarding_state"]
        removed = current["spaces"].keys() - values["spaces"].keys()
        added = values["spaces"].keys() - current["spaces"].keys()
        # What is here now holds the latest names and finishes for the way back.
        record[source] = current

        values["props"] = self._restored_props(current, expected, record[target])
        for name in layout_history.LAYOUT_VALUES:
            if name not in self._lamp_values():
                setattr(self.apartment, name, values[name])
        self._sync_snowman()
        # Whoever an edit moved goes back, unless they were moved again since.
        for who, room_id in expected["resident_rooms"].items():
            member = self.apartment.residents.get(who)
            if member and member.room_id == room_id:
                member.room_id = record[target]["resident_rooms"].get(who, room_id)
        for room_id in removed:
            self.apartment.leave_room(room_id)
        self.lamp_room_id = values["lamp_room_id"]
        self.lamp_position = values["lamp_position"]
        self.lamp_hidden = values["lamp_hidden"]
        if values["lamp_light_id"] != current["lamp_light_id"]:
            self._confirm_until = 0
            self._confirm_context = None
        self.onboarding.light_id = values["lamp_light_id"]
        self.onboarding.state = step

        self._follow_rooms()
        if removed or added:
            self._match_unlinked_room_areas()
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        if removed:
            self._prune_traces(now)
            self._update_requests(now, create=False)
        # As applied: a consent the policy dropped on the way must not block the next.
        record[target] = self._capture_layout()
        record["undone"] = undo
        self._changed(now)

    def _restored_props(
        self,
        current: dict[str, Any],
        expected: dict[str, Any],
        target: dict[str, Any],
    ) -> dict[str, Furniture]:
        """Props keep their spot of the plan; one not moved since goes back exactly."""
        before = {key: rect_of(s) for key, s in current["spaces"].items()}
        after = {key: rect_of(s) for key, s in target["spaces"].items()}
        props = {}
        for key, prop in current["props"].items():
            if prop == expected["props"].get(key) and key in target["props"]:
                props[key] = replace(target["props"][key])
                continue
            spot = relocate(before, after, prop.room_id, prop.x, prop.y)
            if spot:
                props[key] = replace(prop, room_id=spot[0], x=spot[1], y=spot[2])
        return props

    def _sync_snowman(self) -> None:
        """The saved figure stands where its prop does."""
        figure = self._snow["figure"]
        if figure and (prop := self.apartment.props.get(snowman.PROP)):
            figure.update(room=prop.room_id, x=prop.x, y=prop.y)

    def _room_of(self, key: str) -> str | None:
        """The room of "furniture:<id>", "opening:<id>", "light:<id>" or "shade:<id>"."""
        kind, _, item_id = key.partition(":")
        if kind == "shade":
            item_id = shade.split_target(item_id)[0]
        item = {
            "furniture": self.apartment.furniture,
            "opening": self.apartment.openings,
            "shade": self.apartment.openings,
            "light": self.apartment.lights,
        }.get(kind, {}).get(item_id)
        return item.room_id if item else None

    def _follow_rooms(self) -> None:
        """Records that point at a thing take the room that thing is in now.

        A record that points at a room itself keeps it; see SPACE-DESIGN's table.
        """
        home = self.apartment

        def room_of_piece(item_id) -> str | None:
            for prefix in ("furniture", "opening"):
                if room := self._room_of(f"{prefix}:{item_id}"):
                    return room
            return None

        for who, held in list(self._choices.items()):
            if room := self._room_of(f"furniture:{held.furniture_id}"):
                self._choices[who] = replace(held, room_id=room)
        # Where somebody is using a thing, they are where the thing is.
        for who, turn in list(self._activity_turns.items()):
            activity, _, item_id, *rest = turn.key
            if room := self._room_of(f"furniture:{item_id}"):
                self._activity_turns[who] = replace(
                    turn, key=(activity, room, item_id, *rest)
                )
        for member in home.residents.values():
            reaction = member.reaction
            if reaction and (
                room := self._room_of(f"furniture:{reaction.get('furniture_id')}")
            ):
                member.reaction = {**reaction, "room_id": room}
        for who, meal in list(self._cooking.items()):
            for item_id in (meal.source, meal.table, *meal.prep):
                if room := self._room_of(f"furniture:{item_id}"):
                    self._cooking[who] = replace(meal, room=room)
                    break
        bound = {entity: key for key, entity in reversed(home.bindings.items())}
        for entity_id, record in self.notice_state["hazards"].items():
            if room := self._room_of(bound.get(entity_id, "")):
                record["room_id"] = room
        for request in self.requests:
            key = request.get("object_key") or bound.get(request.get("entity_id"), "")
            if room := self._room_of(key):
                request["room_id"] = room
        for scene in self.events.active:
            if room := room_of_piece(scene.target):
                scene.room = room
        for trace in self.events.traces:
            if room := room_of_piece(trace["target"]):
                trace["room"] = room
        # What was planned before the edit names rooms as they were.
        self._plan = None
        self._starts = {}
        self._activity_input = (None, {}, None)

    def _move_users(self, room_id: str) -> None:
        """Residents of a split room go with the piece they are using."""
        for who, turn in self._activity_turns.items():
            member = self.apartment.residents.get(who)
            item = self.apartment.furniture.get(turn.key[2])
            if item and member and member.room_id == room_id == turn.key[1]:
                member.room_id = item.room_id

    def _split_lamp(self, room_id: str) -> Furniture | None:
        """The lamp as a split has to treat it: placed, or drawn on a bare floor.

        A lamp nobody has placed stands by a desk of its room and needs no spot of
        its own (see _lamp_room_after_split); without one it is drawn near a corner.
        """
        if lamp := self._placed_lamp():
            return lamp
        if (
            self.lamp_hidden
            or (self.lamp_room_id or ROOM_ID) != room_id
            or self._lamp_desk(room_id)
            or not (
                self.onboarding.light_id or self.onboarding.state != OnboardingStep.DONE
            )
        ):
            return None
        return Furniture("lamp", room_id, "lamp", 24, 20)

    def _lamp_desk(self, room_id: str) -> Furniture | None:
        return next(
            (
                item
                for item in self.apartment.furniture.values()
                if item.room_id == room_id and item.kind == "desk"
            ),
            None,
        )

    @callback
    def async_merge_spaces(self, room_id: str, other_id: str) -> None:
        """Keep the first room, including its finishes and area."""
        lamp_room = self.lamp_room_id or ROOM_ID
        lamp = self._split_lamp(lamp_room) if lamp_room in (room_id, other_id) else None
        merge_spaces(self.apartment, room_id, other_id, lamp)
        if lamp:
            self.lamp_room_id = room_id
            self.lamp_position = (lamp.x, lamp.y)
        elif lamp_room == other_id:
            self.lamp_room_id = room_id
        for member in self.apartment.residents.values():
            if member.room_id == other_id:
                member.room_id = room_id
        self.apartment.leave_room(other_id)
        self._sync_snowman()
        self._follow_rooms()
        self._match_unlinked_room_areas()
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        self._prune_traces(now)
        self._update_requests(now, create=False)
        self._changed(now)

    @callback
    def async_split_space(
        self,
        room_id: str,
        axis: str,
        at: int,
        new_side: str,
        kind: str,
        opened: bool,
    ) -> str:
        """Cut a room in two; no device is ever moved by this."""
        lamp = self._split_lamp(room_id)
        desk = None
        if self.lamp_position is None and (self.lamp_room_id or ROOM_ID) == room_id:
            desk = self._lamp_desk(room_id)
        new_id = self.apartment.split_space(
            room_id, axis, at, new_side, kind, opened, placed_lamp=lamp
        )
        if lamp:
            self.lamp_room_id = lamp.room_id
            self.lamp_position = (lamp.x, lamp.y)
        elif desk and not self.lamp_hidden and desk.room_id != room_id:
            self.lamp_room_id = desk.room_id
        self._move_users(room_id)
        self._sync_snowman()
        self._follow_rooms()
        self._match_unlinked_room_areas()
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())
        return new_id

    @callback
    def preview_split_space(
        self,
        room_id: str,
        axis: str,
        at: int,
        new_side: str,
        kind: str,
        opened: bool,
    ) -> dict[str, Any]:
        """What split_space would do, without doing any of it."""
        try:
            plan = plan_split(
                self.apartment,
                room_id,
                axis,
                at,
                new_side,
                kind,
                opened,
                placed_lamp=self._split_lamp(room_id),
            )
        except HomeAssistantError as err:
            return {
                "error": str(err),
                "blocked": [],
                "pushed": [],
                "lost_openings": [],
                "rooms": [],
            }
        return {
            "error": None,
            "blocked": list(plan.blocked),
            "pushed": list(plan.pushed),
            "lost_openings": list(plan.lost_openings),
            # The room that keeps the name, then the new one.
            "rooms": [
                {
                    k: getattr(plan.home.spaces[key], k)
                    for k in ("x", "y", "width", "height")
                }
                for key in (room_id, plan.room_id)
            ],
        }

    @callback
    def async_add_furniture(
        self, room_id: str, kind: str, x: int, y: int, rotation: int = 0
    ) -> str:
        """Save the new item in the selected room."""
        item = self.apartment.add_furniture(
            room_id, kind, x, y, rotation, placed_lamp=self._placed_lamp()
        )
        self._changed(dt_util.utcnow().timestamp())
        return item.id

    @callback
    def async_move_furniture(
        self,
        item_id: str,
        x: int,
        y: int,
        expected: tuple[int, int],
        room_id: str | None = None,
        expected_room_id: str | None = None,
    ) -> None:
        """Update the placed item; a book left beside it moves with it."""
        previous_room = self.apartment.get_furniture(item_id).room_id
        self.apartment.move_furniture(
            item_id,
            x,
            y,
            expected,
            room_id,
            expected_room_id,
            placed_lamp=self._placed_lamp(),
        )
        now = dt_util.utcnow().timestamp()
        item = self.apartment.get_furniture(item_id)
        if (
            previous_room != item.room_id
            and f"furniture:{item_id}" in self.apartment.bindings
        ):
            self._watch_light()
        self._changed(now)

    @callback
    def async_move_lamp(self, room_id: str, x: int, y: int) -> None:
        """Move the bedroom desk lamp to a custom position or room."""
        if room_id not in self.apartment.spaces:
            raise HomeAssistantError("invalid_space")
        self.apartment._check_furniture_position(room_id, "lamp", x, y)
        self.lamp_room_id = room_id
        self.lamp_position = (x, y)
        self.lamp_hidden = False
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_lamp(self) -> None:
        """Hide and unbind the bedroom desk lamp."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        self.onboarding.light_id = None
        self.lamp_hidden = True
        self.lamp_room_id = None
        self.lamp_position = None
        self._confirm_until = 0
        self._confirm_context = None
        now = dt_util.utcnow().timestamp()
        if self.onboarding.state != OnboardingStep.DONE:
            self.onboarding.state = OnboardingStep.CONNECT
        self._watch_light()
        self._changed(now)

    @callback
    def async_add_opening(self, room_id: str, side: str, offset: int, kind: str) -> str:
        """Add a window or door opening to a room wall."""
        opening = self.apartment.add_opening(room_id, side, offset, kind)
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())
        return opening.id

    @callback
    def async_move_opening(
        self, opening_id: str, room_id: str, side: str, offset: int
    ) -> None:
        """Move an existing window or door opening to another wall cell."""
        opening = self.apartment.openings.get(opening_id)
        previous_room = opening.room_id if opening else None
        self.apartment.move_opening(opening_id, room_id, side, offset)
        if previous_room != room_id and any(
            device_reactions.placed(self.apartment, key) is opening
            for key in self.apartment.bindings
        ):
            self._watch_light()
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_remove_opening(self, opening_id: str) -> None:
        """Remove a window or door opening from the layout."""
        self.apartment.remove_opening(opening_id)
        self._watch_light()
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_wall_open(
        self, room_id: str, side: str, offsets: list[int], opened: bool
    ) -> None:
        """Take wall cells away between two rooms, or stand them up again."""
        if self.apartment.set_wall_open(
            room_id, side, offsets, opened, placed_lamp=self._placed_lamp()
        ):
            self._changed(dt_util.utcnow().timestamp())

    @callback
    def preview_wall_open(
        self, room_id: str, side: str, offsets: list[int], opened: bool
    ) -> dict[str, Any]:
        """What set_wall_open would do, without doing any of it."""
        try:
            plan = self.apartment.plan_wall_open(
                room_id, side, offsets, opened, placed_lamp=self._placed_lamp()
            )
        except HomeAssistantError as err:
            return {"error": str(err)}
        return {
            "error": None,
            "added_doors": [
                {"x": d.x, "y": d.y, "axis": d.axis} for d in plan.added_doors
            ],
            "removed_doors": [
                {"x": d.x, "y": d.y, "axis": d.axis} for d in plan.removed_doors
            ],
            "removed_openings": list(plan.removed_openings),
            "blocked": list(plan.blocked),
        }

    @callback
    def async_set_window_shade(self, opening_id: str, kind: str | None) -> None:
        """Choose a window's curtain or blind; no device is ever moved by this."""
        self.apartment.set_shade(opening_id, kind)
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_move_door(
        self, x: float, y: float, axis: str, room_id: str, side: str, offset: int
    ) -> dict[str, Any]:
        """Move a structural shared-wall door opening."""
        door = self.apartment.move_door(x, y, axis, room_id, side, offset)
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())
        payload = asdict(door)
        if payload.get("color") == "default":
            payload.pop("color", None)
        return payload

    @callback
    def async_remove_door(self, x: float, y: float, axis: str) -> None:
        """Remove a structural shared-wall door opening."""
        self.apartment.remove_door(x, y, axis)
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_auto_display(self, enabled: bool) -> None:
        """Apply to future completions only."""
        self.apartment.auto_display = enabled
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_place_work(
        self, work_id: str, expected: str | None, desk: str | None
    ) -> None:
        """Check both ends of the move before releasing the original slot."""
        home = self.apartment
        work = home.works.get(work_id)
        if (
            not work
            or work["display"] != expected
            or (desk is not None and desk not in creativity.display_slots(home))
        ):
            raise HomeAssistantError("Work or display slot unavailable")
        work["display"] = desk
        now = dt_util.utcnow().timestamp()
        self._tidy_works(now)
        self._changed(now)

    @callback
    def async_remove_furniture(self, item_id: str) -> None:
        """Remove the item; a book left beside it goes back to the reader's desk."""
        self.apartment.get_furniture(item_id)
        del self.apartment.furniture[item_id]
        self.apartment.bindings.pop(f"furniture:{item_id}", None)
        self.apartment.requestable.pop(f"furniture:{item_id}", None)
        self.apartment.rotations.pop(item_id, None)
        self.apartment.bowls.pop(item_id, None)
        self.apartment.soil_thresholds.pop(item_id, None)
        self.apartment.labels.pop(f"furniture:{item_id}", None)
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        self._prune_traces(now)
        self._changed(now)

    @callback
    def _prune_traces(self, now: float) -> None:
        """Drop books of residents who left; send others' books to a surviving desk."""
        self._tidy_works(now)
        self.traces = [
            trace
            for trace in self.traces
            if trace["resident_id"] in self.apartment.residents
        ]
        for trace in self.traces:
            if (
                trace["furniture_id"] is None
                or trace["furniture_id"] in self.apartment.furniture
            ):
                continue
            member = self.apartment.residents[trace["resident_id"]]
            desk = next(
                (
                    piece
                    for piece in sorted(
                        self.apartment.furniture.values(), key=lambda i: i.id
                    )
                    if piece.kind in READING_KINDS and piece.room_id == member.room_id
                ),
                None,
            )
            trace["furniture_id"] = desk.id if desk else None
            if trace["location"] == "chair":
                trace.update(location="desk", reason="chairRemoved", at=now)

    def _furniture_history_state(self, item_id: str) -> dict[str, Any] | None:
        item = self.apartment.furniture.get(item_id)
        if item is None:
            return None
        return {
            **asdict(item),
            "rotation": self.apartment.rotations.get(item_id, 0),
            "label": self.apartment.labels.get(f"furniture:{item_id}", ""),
            "entity_id": self.apartment.bindings.get(f"furniture:{item_id}"),
        }

    @callback
    def async_apply_furniture_history(
        self, item_id: str, expected: dict | None, desired: dict | None
    ) -> None:
        """Atomically compare and restore a normal furniture item, without device calls."""
        if expected is None and desired is None:
            raise HomeAssistantError("history_unsupported")
        if (expected and expected["id"] != item_id) or (
            desired and desired["id"] != item_id
        ):
            raise HomeAssistantError("history_unsupported")
        if self._furniture_history_state(item_id) != expected:
            raise HomeAssistantError("furniture_moved")
        if desired:
            if expected is None and (
                item_id in self.apartment.spaces
                or item_id in self.apartment.lights
                or item_id in self.apartment.openings
                or item_id in self.apartment.residents
                or item_id in ("lamp", RESIDENT_ID)
            ):
                raise HomeAssistantError("history_unsupported")
            if desired["room_id"] not in self.apartment.spaces:
                raise HomeAssistantError("invalid_space")
            if desired["kind"] not in FURNITURE_SIZES:
                raise HomeAssistantError("invalid_furniture")
            if (
                desired["rotation"] not in VALID_ROTATIONS
                or desired["color"] not in FURNITURE_COLORS
                or desired["material"] not in FURNITURE_MATERIALS
            ):
                raise HomeAssistantError("history_unsupported")
            if (
                expected is None
                or expected["rotation"] % 180 != desired["rotation"] % 180
                or any(
                    expected[key] != desired[key]
                    for key in ("room_id", "kind", "x", "y")
                )
            ):
                self.apartment._check_furniture_position(
                    desired["room_id"],
                    desired["kind"],
                    desired["x"],
                    desired["y"],
                    desired["rotation"],
                    item_id,
                    placed_lamp=self._placed_lamp(),
                )
            label = desired["label"]
            if len(label) > 40 or label != label.strip():
                raise HomeAssistantError("invalid_object_name")
            entity_id = desired["entity_id"]
            if entity_id:
                domain = entity_id.partition(".")[0]
                state = self.hass.states.get(entity_id)
                unchanged = expected is not None and expected["entity_id"] == entity_id
                if domain not in ENTITY_LINK_DOMAINS or (
                    state is None and expected is not None and not unchanged
                ):
                    raise HomeAssistantError("invalid_entity")
            self.apartment.furniture[item_id] = Furniture(
                **{
                    key: desired[key]
                    for key in ("id", "room_id", "kind", "x", "y", "color", "material")
                }
            )
        else:
            del self.apartment.furniture[item_id]
            self.apartment.bowls.pop(item_id, None)
            self.apartment.soil_thresholds.pop(item_id, None)
        key = f"furniture:{item_id}"
        previous_entity = self.apartment.bindings.get(key)
        self.apartment.rotations.pop(item_id, None)
        self.apartment.labels.pop(key, None)
        self.apartment.bindings.pop(key, None)
        if not desired or desired["entity_id"] != previous_entity:
            # Consent to be asked about one device does not carry to another.
            self.apartment.requestable.pop(key, None)
        if desired:
            if desired["rotation"]:
                self.apartment.rotations[item_id] = desired["rotation"]
            if desired["label"]:
                self.apartment.labels[key] = desired["label"]
            if desired["entity_id"]:
                self.apartment.bindings[key] = desired["entity_id"]
        now = dt_util.utcnow().timestamp()
        if not desired:
            self._prune_traces(now)
        elif expected and expected["kind"] == "desk" and desired["kind"] != "desk":
            self._tidy_works(now)
        self._watch_light()
        self._changed(now)

    @callback
    def async_set_weather_source(self, entity_id: str | None) -> None:
        """Save the preferred weather entity, or let the panel choose one."""
        if entity_id is not None:
            state = self.hass.states.get(entity_id)
            if state is None or state.domain != "weather":
                raise HomeAssistantError("invalid_weather")
        if entity_id != self.weather_entity_id:
            self._rain_observation = None
            self.weather_entity_id = entity_id
            self._forecast_cache = None
            self._watch_light()
            now = dt_util.utcnow().timestamp()
            self._observe_sky(now, self._weather_state(), check_only=True)
            self._changed(now)

    @callback
    def async_rotate_furniture(self, item_id: str, rotation: int | None = None) -> int:
        """Rotate a furniture item by 90 degrees or set an explicit angle."""
        angle = self.apartment.rotate_furniture(
            item_id, rotation, placed_lamp=self._placed_lamp()
        )
        self._changed(dt_util.utcnow().timestamp())
        return angle

    @callback
    def async_rename_object(self, target_type: str, target_id: str, name: str) -> None:
        """Set or clear a custom display name on a placed object."""
        self.apartment.rename_object(target_type, target_id, name)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_add_space(
        self,
        anchor_id: str,
        kind: str,
        side: str,
        width: int | None = None,
        height: int | None = None,
        offset: int = 0,
    ) -> str:
        """Insert a connected room."""
        room_id = self.apartment.add_space(anchor_id, kind, side, width, height, offset)
        if self._match_unlinked_room_areas():
            self._watch_light()
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())
        return room_id

    @callback
    def async_resize_space(
        self,
        room_id: str,
        width: int,
        height: int,
        sides: list[str] | None = None,
    ) -> None:
        """Resize an existing room and republish the updated apartment."""
        lamp = self._placed_lamp()
        self.apartment.resize_space(
            room_id, width, height, sides=sides, placed_lamp=lamp
        )
        if lamp:
            self.lamp_position = (lamp.x, lamp.y)
        self._sync_snowman()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def preview_resize_space(
        self,
        room_id: str,
        width: int,
        height: int,
        sides: list[str] | None = None,
    ) -> dict[str, object]:
        """What a resize would be stopped by and what it would remove.

        A refusal is an answer here, not a failed command: the form asks as one types.
        """
        try:
            plan = self.apartment.plan_resize(
                room_id, width, height, sides=sides, placed_lamp=self._placed_lamp()
            )
        except HomeAssistantError as err:
            return {"error": str(err), "blocked": [], "lost_openings": []}
        return {
            "blocked": list(plan.blocked) if plan else [],
            "lost_openings": list(plan.lost_openings) if plan else [],
        }

    @callback
    def async_move_wall(
        self,
        room_id: str,
        side: str,
        delta: int,
        expected: dict[str, list[int]],
    ) -> None:
        """Push a wall and publish every room it changed."""
        lamp = self._placed_lamp()
        self.apartment.move_wall(room_id, side, delta, expected, placed_lamp=lamp)
        if lamp:
            self.lamp_position = (lamp.x, lamp.y)
        self._sync_snowman()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def preview_move_wall(
        self,
        room_id: str,
        side: str,
        delta: int,
        expected: dict[str, list[int]],
    ) -> dict[str, object]:
        """What pushing a wall would be stopped by and what it would remove.

        A refusal is an answer here, as with preview_resize_space.
        """
        try:
            plan = plan_wall_move(
                self.apartment,
                room_id,
                side,
                delta,
                expected,
                placed_lamp=self._placed_lamp(),
            )
        except HomeAssistantError as err:
            return {"error": str(err), "blocked": [], "lost_openings": []}
        return {
            "blocked": list(plan.blocked) if plan else [],
            "lost_openings": list(plan.lost_openings) if plan else [],
        }

    @callback
    def async_set_space_kind(
        self, room_id: str, kind: str, bedroom_name: str | None = None
    ) -> None:
        """Change what kind of room this is; no device is ever moved by this."""
        if bedroom_name is None:
            english, korean = ROOM_KINDS["bedroom"].names
            bedroom_name = korean if self.hass.config.language == "ko" else english
        self.apartment.set_space_kind(room_id, kind, bedroom_name)
        # Only this room: a kind change shifts the numbers of others, and undo
        # takes back no more than what happened to the room it changed.
        if self._match_unlinked_room_areas(room_id):
            self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_rename_space(self, room_id: str, name: str) -> None:
        """Rename a room and notify subscribers."""
        self.apartment.rename_space(room_id, name)
        if self._match_unlinked_room_areas():
            self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    def _room_area_registry(self) -> ar.AreaRegistry | None:
        try:
            return ar.async_get(self.hass)
        except KeyError, RuntimeError:
            return None

    @callback
    def _match_unlinked_room_areas(self, only: str | None = None) -> bool:
        """Persist unambiguous name matches without touching existing area IDs."""
        registry = self._room_area_registry()
        if registry is None:
            return False
        areas_by_name = defaultdict(set)
        for area in registry.async_list_areas():
            areas_by_name[_room_name_key(area.name)].add(area.id)
        counts = Counter()
        changed = False
        for space in self.apartment.indoor_spaces().values():
            kind = shown_kind(space.id, space.kind)
            counts[kind] += 1
            if only not in (None, space.id):
                continue
            if space.area_id is not None or space.area_unlinked:
                continue
            index = counts[kind]
            suffix = f" {index}" if index > 1 else ""
            names = (
                (space.name,)
                if space.name
                else (
                    f"{name}{suffix}"
                    for name in (ROOM_KINDS[kind].names if kind in ROOM_KINDS else ())
                )
            )
            matches = {
                area_id
                for name in names
                for area_id in areas_by_name.get(_room_name_key(name), ())
            }
            if len(matches) == 1:
                space.area_id = matches.pop()
                changed = True
        return changed

    @callback
    def async_set_room_area(self, room_id: str, area_id: str | None) -> None:
        """Link a room explicitly to an existing Home Assistant area."""
        space = self.apartment.indoor_spaces().get(room_id)
        if space is None:
            raise HomeAssistantError("invalid_space")
        if area_id is not None:
            registry = self._room_area_registry()
            if registry is None:
                raise HomeAssistantError("area_unavailable")
            if registry.async_get_area(area_id) is None:
                raise HomeAssistantError("area_not_found")
        space.area_id = area_id
        # An explicit unlink must not be undone by matching the room's name again.
        space.area_unlinked = area_id is None
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_room_finishes(self, room_id: str, wallpaper: str, floor: str) -> None:
        """Apply room finishes and publish the updated home."""
        if wallpaper in {"blush", "lavender", "gold"} and wallpaper not in self.unlocks:
            raise HomeAssistantError("finish_locked")
        self.apartment.set_room_finishes(room_id, wallpaper, floor)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_furniture_finish(
        self, item_id: str, color: str, material: str
    ) -> None:
        """Apply a furniture finish and publish the updated home."""
        self.apartment.set_furniture_finish(item_id, color, material)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_opening_finish(self, opening_id: str, color: str) -> None:
        """Apply an opening color and publish the updated home."""
        self.apartment.set_opening_finish(opening_id, color)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_set_door_finish(self, x: float, y: float, axis: str, color: str) -> None:
        """Apply a shared-wall door color and publish the updated home."""
        self.apartment.set_door_finish(x, y, axis, color)
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def preview_move_space(
        self,
        room_id: str,
        anchor_id: str,
        side: str,
        offset: int,
        expected: tuple[int, int],
        destination: tuple[int, int],
    ) -> dict[str, object]:
        """What a move would be stopped by and which doors and windows it removes.

        A refusal is an answer here, as with preview_resize_space.
        """
        answer = {"cut_off": [], "lost_doors": [], "lost_openings": []}
        home = self.apartment
        try:
            plan = plan_move(
                home, room_id, anchor_id, side, offset, expected, destination
            )
        except HomeAssistantError as err:
            return {**answer, "error": str(err)}
        if plan.cut_off:
            return {
                **answer,
                "error": "room_move_cuts_off",
                "cut_off": list(plan.cut_off),
            }
        answer["lost_doors"] = [
            {"x": door.x, "y": door.y, "axis": door.axis, "rooms": list(door.rooms)}
            for door in plan.lost_doors
        ]
        for key in plan.lost_openings:
            op = home.openings[key]
            axis, fixed, along = home._wall_cell(
                home.spaces[op.room_id], op.side, op.offset
            )
            x, y = (
                (along + 0.5, fixed) if axis == "horizontal" else (fixed, along + 0.5)
            )
            answer["lost_openings"].append({"id": key, "x": x, "y": y, "axis": axis})
        return answer

    @callback
    def async_move_space(
        self,
        room_id: str,
        anchor_id: str,
        side: str,
        offset: int,
        expected: tuple[int, int],
        destination: tuple[int, int],
    ) -> None:
        """Move a room and publish the new geometry in a single snapshot."""
        self.apartment.move_space(
            room_id, anchor_id, side, offset, expected, destination
        )
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_add_fixture(
        self, room_id: str, x: int, y: int, entity_id: str | None = None
    ) -> str:
        """Place a ceiling light, optionally connected to a real light."""
        if room_id not in self.apartment.spaces:
            raise HomeAssistantError("invalid_space")
        if entity_id:
            if self._command_running:
                raise HomeAssistantError("light_busy")
            self._validate_fixture_binding(room_id, entity_id)
        light = self.apartment.add_light(room_id, x, y)
        light.entity_id = entity_id
        if entity_id:
            self._watch_light()
        self._changed(dt_util.utcnow().timestamp())
        return light.id

    @callback
    def async_remove_space(self, room_id: str) -> None:
        """Remove a room and stop watching its former light bindings."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        self.apartment.remove_space(room_id)
        # What went with the room cannot come back, so no earlier record applies.
        self.layout_history.clear()
        if self.lamp_room_id == room_id:
            self.lamp_room_id = None
            self.lamp_position = None
        self._match_unlinked_room_areas()
        self._watch_light()
        now = dt_util.utcnow().timestamp()
        self._prune_traces(now)
        self._update_requests(now, create=False)
        remount_fixtures(self.apartment, self._placed_lamp())
        self._changed(now)

    @callback
    def async_remove_fixture(self, light_id: str) -> None:
        """Remove a fixture without changing its Home Assistant entity."""
        if self._command_running:
            raise HomeAssistantError("light_busy")
        fixture = self.apartment.get_light(light_id)
        del self.apartment.lights[fixture.id]
        self.apartment.requestable.pop(f"light:{fixture.id}", None)
        self.apartment.labels.pop(f"fixture:{fixture.id}", None)
        self._watch_light()
        self._changed(dt_util.utcnow().timestamp())

    @callback
    def async_move_fixture(
        self,
        light_id: str,
        x: int,
        y: int,
        expected: tuple[int, int] | None = None,
        room_id: str | None = None,
    ) -> None:
        """Move a ceiling light within or across rooms unless it changed elsewhere."""
        light = self.apartment.get_light(light_id)
        if expected is not None and (light.x, light.y) != expected:
            raise HomeAssistantError("fixture_moved")
        now = dt_util.utcnow().timestamp()
        if room_id is not None and room_id != light.room_id:
            if room_id not in self.apartment.indoor_spaces():
                raise HomeAssistantError("invalid_space")
            if light.entity_id:
                self._validate_fixture_binding(room_id, light.entity_id)
            light.room_id = room_id
            light.x, light.y = x, y
        else:
            light.x, light.y = x, y
        self._changed(now)
