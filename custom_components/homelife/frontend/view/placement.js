import { isWallMounted, wallPlacement } from "../scene/wall-mount.js";
import { snapToEdges, furnitureHistoryState } from "../editor-gestures.js";
import { FURNITURE_WALL_CLEARANCE, wallCellOf, doorKeyOf, furniturePlacementError, furnitureRect, cellTakes, isYard, sharesDoorway } from "../scene/shared.js";
import { sides, options } from "./catalog.js";

/** `LIMIT` of layout_history.py. */
const LAYOUT_HISTORY_LIMIT = 20;

function validSlotsForKind(world, kind, ignoreTarget = null) {
  if (!world?.spaces?.length || !kind) return [];
  const isOccupied = (cell) => {
    for (const d of world.doors ?? []) {
      if (ignoreTarget?.doorKey && doorKeyOf(d) === ignoreTarget.doorKey) continue;
      if (d.axis !== cell.axis || sharesDoorway(world.spaces, kind, d)) continue;
      const df = cell.axis === "horizontal" ? d.y : d.x;
      const da = cell.axis === "horizontal" ? d.x : d.y;
      if (Math.abs(df - cell.fixed) < 0.05 && da > cell.along - 0.01 && da < cell.along + 1.01) return true;
    }
    for (const op of world.openings ?? []) {
      if (ignoreTarget?.openingId && op.id === ignoreTarget.openingId) continue;
      const sp = world.spaces.find((s) => s.id === op.room_id);
      if (!sp) continue;
      const other = wallCellOf(sp, op.side, op.offset);
      if (other.axis === cell.axis && other.fixed === cell.fixed && other.along === cell.along) return true;
    }
    return false;
  };
  const seen = new Set();
  const slots = [];
  const preservesConnections = (cell) => {
    if (kind !== "door" || !ignoreTarget) return true;
    const neighbours = new Map(world.spaces.map((space) => [space.id, new Set()]));
    const connect = (rooms) => {
      if (!rooms || rooms.length !== 2) return;
      neighbours.get(rooms[0])?.add(rooms[1]);
      neighbours.get(rooms[1])?.add(rooms[0]);
    };
    const roomsAt = (target) => world.spaces.filter((space) => {
      if (target.axis === "horizontal") {
        return (space.y === target.fixed || space.y + space.height === target.fixed)
          && target.along >= space.x && target.along < space.x + space.width;
      }
      return (space.x === target.fixed || space.x + space.width === target.fixed)
        && target.along >= space.y && target.along < space.y + space.height;
    }).map((space) => space.id);
    for (const door of world.doors ?? []) {
      if (doorKeyOf(door) !== ignoreTarget.doorKey) connect(door.rooms);
    }
    for (const opening of world.openings ?? []) {
      if (opening.kind !== "door" || opening.id === ignoreTarget.openingId) continue;
      const space = world.spaces.find((entry) => entry.id === opening.room_id);
      if (space) connect(roomsAt(wallCellOf(space, opening.side, opening.offset)));
    }
    connect(roomsAt(cell));
    const reached = new Set(["home"]);
    const pending = ["home"];
    const outdoors = world.spaces.find(isYard)?.id;
    while (pending.length) {
      const here = pending.pop();
      // The yard is never a way through.
      if (here === outdoors) continue;
      for (const room of neighbours.get(here) ?? []) {
        if (!reached.has(room)) { reached.add(room); pending.push(room); }
      }
    }
    return world.spaces.every((space) => reached.has(space.id));
  };
  for (const sp of world.spaces) {
    if (isYard(sp)) continue;
    for (const side of sides) {
      const limit = side === "east" || side === "west" ? sp.height : sp.width;
      for (let offset = 0; offset < limit; offset++) {
        const cell = wallCellOf(sp, side, offset);
        const key = `${cell.axis},${cell.fixed},${cell.along}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const fits = cellTakes(world.spaces, kind, cell);
        if (!fits || isOccupied(cell) || !preservesConnections(cell)) continue;
        slots.push({ room_id: sp.id, side, offset });
      }
    }
  }
  return slots;
}

export class ViewPlacementMethods {
  draftTargetIsCurrent() {
    const draft = this.draft;
    if (!draft || this.mode !== draft.mode || !this.world?.spaces.some((room) => room.id === draft.roomId)) return false;
    if (draft.targetType === "lamp") return Boolean(!this.room?.lamp?.hidden);
    if (!draft.objectId) return this.roomId === draft.roomId;
    const item = draft.kind
      ? this.world?.furniture?.find((f) => f.id === draft.objectId)
      : this.world?.lights?.find((l) => l.id === draft.objectId);
    return Boolean(
      item && item.room_id === draft.originalRoomId && item.id === draft.objectId
      && item.x === draft.originalX && item.y === draft.originalY,
    );
  }

  setDraftRoom(roomId, snapCenter = true) {
    if (!this.draft || !this.world?.spaces.some((s) => s.id === roomId)) return;
    this.draft.roomId = roomId;
    this.roomId = roomId;
    this.updatePlacementLimits();
    if (snapCenter) {
      this.setDraft(50, 50);
      this.renderer?.enterPlacementCamera(roomId);
    } else {
      this.setDraft(this.draft.x, this.draft.y);
    }
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.refresh();
  }

  snapWallDraft(x, y, cycle = false) {
    const pose = wallPlacement(this.world, { ...this.draft, x, y }, this.room?.lamp, cycle);
    if (pose) Object.assign(this.draft, pose);
    this.updatePlacementLimits();
    return pose;
  }

  setDraft(x, y, snap = true) {
    if (this.pending || !this.draftTargetIsCurrent() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const { elements } = this.find(".plan-placement");
    if (isWallMounted(this.draft.kind)) {
      const previous = this.draft.rotation;
      this.snapWallDraft(x, y);
      if (previous !== this.draft.rotation) this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
      else this.renderer?.updateDraftPosition(this.draft.x, this.draft.y);
      this.refreshPlacementValidity();
      this.wake();
      return;
    }
    const enabled = snap && elements.snap.checked;
    this.draft.x = snapToEdges(x, Number(elements.x.min), Number(elements.x.max), enabled);
    this.draft.y = snapToEdges(y, Number(elements.y.min), Number(elements.y.max), enabled);
    elements.x.value = this.draft.x;
    elements.y.value = this.draft.y;
    this.renderer?.updateDraftPosition(this.draft.x, this.draft.y);
    this.refreshPlacementValidity();
    this.wake();
  }

  refreshPlacementValidity() {
    if (!this.draft) return null;
    const mounted = isWallMounted(this.draft.kind);
    const pose = mounted && wallPlacement(this.world, this.draft, this.room?.lamp);
    const error = mounted && (!pose || pose.x !== this.draft.x || pose.y !== this.draft.y || pose.rotation !== this.draft.rotation)
      ? "wallUnavailable" : furniturePlacementError(this.world, this.draft, this.room?.lamp);
    this.find(".plan-placement .confirm-placement").disabled = this.pending || Boolean(error);
    const hint = this.find(".plan-placement .placement-hint");
    const text = this.copy[error ?? (mounted ? "placeWallFixture" : this.draft.kind ? "placeFurniture" : "placeLight")];
    if (hint.textContent !== text) hint.textContent = text;
    this.renderer?.setDraftValidity(!error);
    return error;
  }

  updatePlacementLimits() {
    const draft = this.draft;
    const size = this.draftSize(draft);
    const space = this.world.spaces.find(({ id }) => id === draft.roomId);
    const isLamp = draft.targetType === "lamp";
    const footprint = space && (size || isLamp) ? furnitureRect(space, size, 50, 50, draft.rotation) : null;
    const { elements } = this.find(".plan-placement");
    const minX = footprint ? (footprint.halfWidth + FURNITURE_WALL_CLEARANCE) * 100 / space.width : 10;
    const minY = footprint ? (footprint.halfDepth + FURNITURE_WALL_CLEARANCE) * 100 / space.height : 10;
    for (const [input, minimum, value] of [[elements.x, minX, draft.x], [elements.y, minY, draft.y]]) {
      input.min = Math.min(50, Math.max(isLamp ? 10 : 0, Math.ceil(minimum - 1e-9)));
      input.max = 100 - Number(input.min);
      input.value = value;
    }
  }

  beginPlacement(mode, kind) {
    this.cancelOpeningPlacement(false);
    this.mode = mode;
    const isLamp = mode === "move-lamp";
    const object = mode === "move" ? this.fixture : mode === "move-furniture" ? this.furniture : null;
    if (isLamp) {
      this.lightId = undefined;
      this.itemId = undefined;
    } else if (kind) {
      this.lightId = undefined;
      this.lampSelected = false;
    } else {
      this.itemId = undefined;
      this.lampSelected = false;
    }
    this.openingId = undefined;
    this.doorSelection = null;
    const lampRoomId = this.room?.lamp?.room_id || this.room?.id || this.roomId;
    const x = isLamp ? (this.room?.lamp?.position?.[0] ?? 24) : (object?.x ?? 50);
    const y = isLamp ? (this.room?.lamp?.position?.[1] ?? 20) : (object?.y ?? 50);
    const roomId = isLamp ? lampRoomId : (object?.room_id ?? this.roomId);
    const rotation = mode === "move-furniture" && object ? (this.world?.rotations?.[object.id] ?? 0) : 0;
    this.roomId = roomId;
    this.draft = {
      mode,
      targetType: isLamp ? "lamp" : (kind ? "furniture" : "fixture"),
      roomId,
      originalRoomId: roomId,
      x,
      y,
      kind,
      rotation,
      objectId: isLamp ? "lamp" : object?.id,
      originalX: object?.x,
      originalY: object?.y,
      historyBefore: mode === "move-furniture" ? furnitureHistoryState(object, this.world) : null,
    };
    if (isWallMounted(kind)) this.snapWallDraft(x, y);
    else this.updatePlacementLimits();
    this.renderer?.enterPlacementCamera(this.roomId);
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.syncCameraFlags();
    this.refresh();
    this.find(".plan-placement [data-diorama-action=cancel]")?.focus();
    this.wake();
  }

  rotateDraft() {
    if (!this.draft?.kind || this.pending) return;
    if (isWallMounted(this.draft.kind)) this.snapWallDraft(this.draft.x, this.draft.y, true);
    else {
      this.draft.rotation = ((this.draft.rotation ?? 0) + 90) % 360;
      this.updatePlacementLimits();
      this.setDraft(this.draft.x, this.draft.y, false);
    }
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.refreshPlacementValidity();
    this.wake();
  }

  cancelPlacement(refreshAfter = true) {
    if (!this.draft) return;
    if (refreshAfter && this.draft.objectId && this.draft.originalRoomId) this.roomId = this.draft.originalRoomId;
    this.draft = null;
    this.mode = "";
    this.renderer?.setDraft(null);
    this.renderer?.exitPlacementCamera();
    this.syncCameraFlags();
    if (refreshAfter) this.refresh();
  }

  recordFurnitureHistory(before, after) {
    this.undoMoves.push({ id: (before ?? after).id, before, after });
    this.redoMoves = [];
  }

  /** Furniture and floor plan edits share one list, undone newest first. */
  recordLayoutHistory(historyId) {
    this.undoMoves.push({ historyId });
    this.redoMoves = [];
    // The server keeps this many; what lies before an older one cannot be reached.
    if (this.undoMoves.filter((entry) => entry.historyId).length > LAYOUT_HISTORY_LIMIT) {
      this.undoMoves.splice(0, this.undoMoves.findIndex((entry) => entry.historyId) + 1);
    }
  }

  clearEditHistory() {
    this.undoMoves = [];
    this.redoMoves = [];
  }

  async confirmPlacement() {
    if (this.pending || !this.draftTargetIsCurrent() || this.refreshPlacementValidity()) return;
    const { targetType, kind, objectId, roomId, originalRoomId, x, y, originalX, originalY, rotation, historyBefore } = this.draft;
    let result;
    if (targetType === "lamp") {
      result = await this.request("move_lamp", { room_id: roomId, x, y });
    } else if (kind && objectId && historyBefore) {
      const after = { ...historyBefore, room_id: roomId, x, y, rotation: rotation ?? 0 };
      result = await this.request("apply_furniture_history", { item_id: objectId, expected: historyBefore, desired: after });
      if (result && JSON.stringify(historyBefore) !== JSON.stringify(after)) this.recordFurnitureHistory(historyBefore, after);
    } else {
      const type = kind ? "furniture" : "fixture";
      const target = objectId
        ? { [kind ? "item_id" : "light_id"]: objectId, expected_x: originalX, expected_y: originalY,
            ...(kind ? { expected_room_id: originalRoomId } : {}), ...(roomId !== originalRoomId ? { room_id: roomId } : {}) }
        : { room_id: roomId, ...(kind ? { kind, rotation: rotation ?? 0 } : {}) };
      result = await this.request(`${objectId ? "move" : "add"}_${type}`, { ...target, x, y });
      if (result && !objectId) {
        if (kind) this.nextItemId = result.item_id;
        else this.nextLightId = result.light_id;
      }
      const startingRotation = objectId ? (this.world?.rotations?.[objectId] ?? 0) : rotation ?? 0;
      let finalRotation = startingRotation;
      if (result && kind && (rotation ?? 0) !== finalRotation) {
        const rotated = await this.request("rotate_furniture", { item_id: objectId || result.item_id, rotation: rotation ?? 0 });
        if (rotated) finalRotation = rotation ?? 0;
      }
      if (result && kind && !objectId) {
        this.recordFurnitureHistory(null, { id: result.item_id, room_id: roomId, kind, x, y, color: "default", material: "default", rotation: finalRotation, label: "", entity_id: null });
      }
    }
    if (!result) return;
    if (targetType === "lamp") this.lampSelected = true;
    this.preserveScroll(() => {
      this.draft = null;
      this.mode = "";
      this.objectCatalogOpen = false;
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
      this.syncCameraFlags();
      this.refresh();
    });
  }

  async replayFurnitureMove(undo) {
    const source = undo ? this.undoMoves : this.redoMoves;
    const destination = undo ? this.redoMoves : this.undoMoves;
    const entry = source[source.length - 1];
    if (!entry || this.pending || this.draft) return;
    const result = entry.historyId
      ? await this.request("apply_layout_history", { history_id: entry.historyId, direction: undo ? "undo" : "redo" })
      : await this.request("apply_furniture_history", {
        item_id: entry.id,
        expected: undo ? entry.after : entry.before,
        desired: undo ? entry.before : entry.after,
      });
    if (result) { source.pop(); destination.push(entry); }
    else this.clearEditHistory();
    this.refresh();
  }

  async rotateFurnitureWithHistory(item) {
    const before = furnitureHistoryState(item, this.world);
    if (!before) {
      if (await this.request("rotate_furniture", { item_id: item.id })) { this.undoMoves = []; this.redoMoves = []; this.refresh(); }
      return;
    }
    const change = isWallMounted(item.kind)
      ? wallPlacement(this.world, { ...before, roomId: item.room_id, objectId: item.id }, this.room?.lamp, true)
      : { rotation: (before.rotation + 90) % 360 };
    if (!change || (change.rotation === before.rotation && change.x === before.x && change.y === before.y)) return;
    const after = { ...before, ...change };
    if (await this.request("apply_furniture_history", { item_id: item.id, expected: before, desired: after })) {
      this.recordFurnitureHistory(before, after);
      this.refresh();
    }
  }

  beginOpeningPlacement(kind, movingTarget = null) {
    this.cancelPlacement(false);
    this.mode = movingTarget ? "move-opening" : "add-opening";
    this.openingDraftKind = kind;
    this.movingOpening = movingTarget;
    this.lightId = undefined;
    this.itemId = undefined;
    this.lampSelected = false;
    if (!movingTarget) {
      this.openingId = undefined;
      this.doorSelection = null;
    }
    this.renderer?.setOpeningDraft(kind, movingTarget);
    this._pendingOpeningTarget = movingTarget?.roomId
      ? {
          roomId: movingTarget.roomId,
          side: movingTarget.side ?? null,
          offset: movingTarget.offset != null ? String(movingTarget.offset) : null,
        }
      : null;
    if (movingTarget?.doorKey) {
      const horizontal = movingTarget.axis === "horizontal";
      const fixed = horizontal ? movingTarget.y : movingTarget.x;
      const along = horizontal ? movingTarget.x : movingTarget.y;
      let nearestDistance = Infinity;
      for (const slot of validSlotsForKind(this.world, kind, movingTarget)) {
        const room = this.world.spaces.find(({ id }) => id === slot.room_id);
        const cell = wallCellOf(room, slot.side, slot.offset);
        if (cell.axis !== movingTarget.axis || Math.abs(cell.fixed - fixed) >= 0.05) continue;
        const distance = Math.abs(cell.along + 0.5 - along);
        if (distance < nearestDistance) {
          this._pendingOpeningTarget = { roomId: slot.room_id, side: slot.side, offset: String(slot.offset) };
          nearestDistance = distance;
        }
      }
    }
    this.refresh();
    this.find(".opening-placement [data-diorama-action=cancel]")?.focus();
    this.wake();
  }

  cancelOpeningPlacement(refreshAfter = true) {
    if (!this.openingDraftKind) return;
    this.openingDraftKind = null;
    this.mode = "";
    this.movingOpening = null;
    this._pendingOpeningTarget = null;
    this.renderer?.setOpeningDraft(null);
    if (refreshAfter) this.refresh();
  }

  refreshOpeningPlacement() {
    const form = this.find(".opening-placement");
    form.querySelector(".placement-hint").textContent =
      this.copy[this.movingOpening ? "moveOpeningHint" : "placeOpeningHint"];
    const slots = validSlotsForKind(this.world, this.openingDraftKind, this.movingOpening);
    const status = this.find(".opening-status");
    const submit = form.querySelector("[type=submit]");
    if (!slots.length) {
      this.renderer?.setAvailableOpeningSlots?.(slots);
      status.textContent = this.copy.opening_unavailable;
      this._pendingOpeningTarget = null;
      for (const el of form.querySelectorAll("select")) {
        options(el, []);
        el.disabled = true;
      }
      submit.disabled = true;
      return;
    }
    const roomIds = [...new Set(slots.map((s) => s.room_id))];
    const pendingRoom = this._pendingOpeningTarget?.roomId;
    const preferredRoom = pendingRoom && roomIds.includes(pendingRoom)
      ? pendingRoom
      : roomIds.includes(form.elements.room.value)
        ? form.elements.room.value
        : roomIds.includes(this.roomId) ? this.roomId : roomIds[0];
    options(
      form.elements.room,
      roomIds.map((id) => [id, this.roomName(this.world.spaces.find((s) => s.id === id))]),
      preferredRoom,
    );
    form.elements.room.disabled = this.pending;
    this.syncOpeningSelects(slots);
    this._pendingOpeningTarget = null;
    submit.disabled = this.pending;
  }

  syncOpeningSelects(cachedSlots) {
    const form = this.find(".opening-placement");
    const slots = cachedSlots ?? validSlotsForKind(this.world, this.openingDraftKind, this.movingOpening);
    this.renderer?.setAvailableOpeningSlots?.(slots);
    const roomSlots = slots.filter((s) => s.room_id === form.elements.room.value);
    const sideList = [...new Set(roomSlots.map((s) => s.side))];
    const pendingSide = this._pendingOpeningTarget?.side;
    const preferredSide = pendingSide && sideList.includes(pendingSide)
      ? pendingSide
      : sideList.includes(form.elements.side.value) ? form.elements.side.value : sideList[0];
    options(form.elements.side, sideList.map((s) => [s, this.copy[s]]), preferredSide);
    form.elements.side.disabled = this.pending || !sideList.length;

    const offsetSlots = roomSlots.filter((s) => s.side === form.elements.side.value);
    const pendingOffset = this._pendingOpeningTarget?.offset;
    const preferredOffset = pendingOffset && offsetSlots.some((s) => String(s.offset) === pendingOffset)
      ? pendingOffset
      : offsetSlots.some((s) => String(s.offset) === form.elements.offset.value)
        ? form.elements.offset.value
        : String(offsetSlots[0]?.offset ?? "");
    options(
      form.elements.offset,
      offsetSlots.map((s) => [String(s.offset), String(s.offset + 1)]),
      preferredOffset,
    );
    form.elements.offset.disabled = this.pending || !offsetSlots.length;
    if (offsetSlots.length) {
      const { room, side, offset } = form.elements;
      this.renderer?.selectOpeningSlot(room.value, side.value, Number(offset.value));
      this.setText(".opening-status", `${room.selectedOptions[0].text} · ${side.selectedOptions[0].text} · ${offset.selectedOptions[0].text}`);
    }
    this.wake();
  }

  async confirmOpeningPlacement() {
    const form = this.find(".opening-placement");
    const roomId = form.elements.room.value;
    const side = form.elements.side.value;
    const offset = Number(form.elements.offset.value);
    if (!validSlotsForKind(this.world, this.openingDraftKind, this.movingOpening).some(
      (slot) => slot.room_id === roomId && slot.side === side && slot.offset === offset,
    )) return;
    await this.placeOpeningAt(roomId, side, offset, this.openingDraftKind);
  }

  async placeOpeningAt(roomId, side, offset, kind) {
    if (this.pending) return;
    const moving = this.movingOpening;
    let result;
    if (moving?.openingId) {
      result = await this.request("move_opening", {
        opening_id: moving.openingId,
        room_id: roomId,
        side,
        offset,
      });
      if (!result) return;
      this.openingId = moving.openingId;
      this.doorSelection = null;
    } else if (moving?.doorKey) {
      result = await this.request("move_door", {
        x: moving.x,
        y: moving.y,
        axis: moving.axis,
        room_id: roomId,
        side,
        offset,
      });
      if (!result) return;
      this.openingId = undefined;
      this.doorSelection = { ...result, key: doorKeyOf(result) };
    } else {
      result = await this.request("add_opening", { room_id: roomId, side, offset, kind });
      if (!result) return;
      this.openingId = result.opening_id;
      this.doorSelection = null;
    }
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.mode = "";
    this.objectCatalogOpen = false;
    this.renderer?.setOpeningDraft(null);
    this.roomId = roomId;
    this.refresh();
  }

  async removeSelectedOpening() {
    if (this.pending) return;
    const op = this.opening;
    const doorSel = this.doorSelection;
    if ((!op && !doorSel) || !(await this.confirmAction(this.copy.confirmOpening))) return;
    this.setText(".object-destructive-status", "");
    const ok = op
      ? await this.request("remove_opening", { opening_id: op.id }, "card")
      : await this.request("remove_door", { x: doorSel.x, y: doorSel.y, axis: doorSel.axis }, "card");
    if (!ok) {
      this.setText(".object-destructive-status", this.copy[this.requestError?.()] ?? this.copy.failed);
      return;
    }
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.mode = "";
    this.renderer?.setOpeningDraft(null);
    this.openingId = undefined;
    this.doorSelection = null;
    this.refresh();
  }

  async removeObject(kind) {
    const confirmKey = kind === "furniture"
      ? "confirmFurniture"
      : kind === "lamp" ? "confirmLamp" : "confirmFixture";
    const target = kind === "furniture"
      ? this.furniture
      : kind === "lamp" ? this.lampSelected : this.fixture;
    if (!target || !(await this.confirmAction(this.copy[confirmKey]))) return;
    const before = kind === "furniture" ? furnitureHistoryState(target, this.world) : null;
    const result = await (
      kind === "furniture" && before
        ? this.request("apply_furniture_history", { item_id: target.id, expected: before, desired: null })
        : kind === "furniture"
        ? this.request("remove_furniture", { item_id: target.id })
        : kind === "lamp"
          ? this.request("remove_lamp")
          : this.request("remove_fixture", { light_id: target.id })
    );
    if (!result) return;
    if (before) this.recordFurnitureHistory(before, null);
    else if (kind === "furniture") { this.undoMoves = []; this.redoMoves = []; }
    if (kind === "lamp") this.lampSelected = false;
    this.preserveScroll(() => {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
      this.syncCameraFlags();
      this.refresh();
    });
  }

  moveSelectedObject() {
    if (this.fixture) {
      this.preserveScroll(() => this.beginPlacement("move"));
    } else if (this.furniture) {
      this.preserveScroll(() => this.beginPlacement("move-furniture", this.furniture.kind));
    } else if (this.lampSelected) {
      this.preserveScroll(() => this.beginPlacement("move-lamp"));
    } else if (this.opening) {
      this.preserveScroll(() => this.beginOpeningPlacement(this.opening.kind, {
        openingId: this.opening.id,
        roomId: this.opening.room_id,
        side: this.opening.side,
        offset: this.opening.offset,
      }));
    } else if (this.doorSelection) {
      this.preserveScroll(() => this.beginOpeningPlacement("door", {
        doorKey: this.doorSelection.key,
        x: this.doorSelection.x,
        y: this.doorSelection.y,
        axis: this.doorSelection.axis,
        rooms: this.doorSelection.rooms,
        roomId: this.roomId,
      }));
    }
  }

  deleteSelectedObject() {
    if (this.draft || this.openingDraftKind) return;
    if (this.fixture) void this.removeObject("fixture");
    else if (this.furniture) void this.removeObject("furniture");
    else if (this.lampSelected) void this.removeObject("lamp");
    else if (this.opening || this.doorSelection) void this.removeSelectedOpening();
  }
}
