import { movedRooms, wallSegment } from "../scene/shared.js";

const SIDES = ["north", "east", "south", "west"];
const OPPOSITE = { north: "south", south: "north", east: "west", west: "east" };
// Touch targets; also how far apart the two facing handles of a small room are kept.
const HANDLE = 44;
const APART = 48;

// What the server is told it pushes, as the screen knows it now.
export function wallMoveData(spaces, roomId, side, delta) {
  const expected = {};
  for (const id of Object.keys(wallSegment(spaces, roomId, side))) {
    const { x, y, width, height } = spaces.find((space) => space.id === id);
    expected[id] = [x, y, width, height];
  }
  return { room_id: roomId, side, delta, expected };
}

// Dragging a wall of the selected room on the floor plan.
export class ViewWallDragMethods {
  bindWallDrag() {
    this.wallDrag = null;
    this.wallDragPreview = null;
    this.find(".wall-handles").addEventListener("pointerdown", (event) => this.startWallDrag(event));
    this.find(".wall-drag-apply").addEventListener("click", () => void this.applyWallDrag());
    this.find(".wall-drag-cancel").addEventListener("click", () => this.cancelWallDrag());
  }

  canDragWall() {
    return Boolean(this.editing && !this.viewingMode && this.editTab === "rooms" && this.topView && !this.pending
      && !this.mode && !this.draft && !this.openingDraftKind && !this.movingOpening && !this.rendererFailed
      && this.renderer && this.previewWallMove && this.world?.spaces.some(({ id }) => id === this.roomId));
  }

  /** What of the plan a drag was worked out from. */
  wallDragKey() {
    const { spaces, openings = [], doors = [], furniture = [] } = this.world;
    // Only where things stand: a light going on leaves a drag alone.
    return JSON.stringify([
      this.roomId,
      spaces.map(({ id, x, y, width, height }) => [id, x, y, width, height]),
      openings.map(({ id, room_id, side, offset, kind }) => [id, room_id, side, offset, kind]),
      doors.map(({ x, y, axis }) => [x, y, axis]),
      furniture.map(({ id, room_id, x, y }) => [id, room_id, x, y]),
    ]);
  }

  startWallDrag(event) {
    const handle = event.target.closest(".wall-handle");
    if (!handle || event.button !== 0 || !this.canDragWall()) return;
    if (this.wallDrag?.phase === "waiting") return;
    event.preventDefault();
    event.stopPropagation();
    this.cancelWallDrag();
    const side = handle.dataset.side;
    const axis = side === "east" || side === "west" ? "x" : "y";
    const at = (e) => {
      const space = this.world.spaces.find(({ id }) => id === this.roomId);
      const point = space && this.renderer.floorPointAt(e.clientX, e.clientY, space.id);
      return point ? space[axis] + point[axis] * space[axis === "x" ? "width" : "height"] / 100 : null;
    };
    const start = at(event);
    if (start === null) return;
    const drag = {
      pointerId: event.pointerId, side, roomId: this.roomId, spaces: this.world.spaces,
      key: this.wallDragKey(), delta: 0, answers: new Map(), phase: "drag",
    };
    this.wallDrag = drag;

    const view = this.root.ownerDocument.defaultView;
    const move = (e) => {
      if (e.pointerId !== drag.pointerId || drag.phase !== "drag") return;
      const now = at(e);
      if (now === null) return;
      const delta = Math.round(now - start) || 0;
      if (delta === drag.delta) return;
      drag.delta = delta;
      void this.askWallDrag(drag, delta);
      this.showWallDrag();
    };
    const up = (e) => {
      if (e.pointerId === drag.pointerId && drag.phase === "drag") void this.dropWallDrag(drag);
    };
    const lost = (e) => {
      if (e.pointerId === drag.pointerId && drag.phase === "drag") this.cancelWallDrag();
    };
    // Another finger, leaving the window and Escape send nothing.
    const other = (e) => {
      if (e.pointerId === drag.pointerId || drag.phase !== "drag") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.cancelWallDrag();
    };
    const key = (e) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.cancelWallDrag();
    };
    const blur = () => { if (drag.phase !== "confirm") this.cancelWallDrag(); };
    const listeners = [
      [handle, "pointermove", move], [handle, "pointerup", up], [handle, "pointercancel", lost],
      [handle, "lostpointercapture", lost], [view, "pointerdown", other, true], [view, "keydown", key, true],
      [view, "blur", blur],
    ];
    for (const [target, type, listener, capture] of listeners) target.addEventListener(type, listener, capture);
    drag.stop = () => {
      for (const [target, type, listener, capture] of listeners) target.removeEventListener(type, listener, capture);
      if (handle.hasPointerCapture?.(drag.pointerId)) handle.releasePointerCapture(drag.pointerId);
    };
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without an active pointerId
    }
  }

  wallDragData(drag) {
    return wallMoveData(drag.spaces, drag.roomId, drag.side, drag.delta);
  }

  /** The server's word on one distance, asked once. */
  askWallDrag(drag, delta) {
    if (!delta || movedRooms(drag.spaces, drag.roomId, drag.side, delta).error) return null;
    let answer = drag.answers.get(delta);
    if (answer) return answer.promise;
    answer = { result: null };
    drag.answers.set(delta, answer);
    const data = wallMoveData(drag.spaces, drag.roomId, drag.side, delta);
    answer.promise = Promise.resolve(this.previewWallMove(data))
      .catch((error) => ({ error: error?.message ?? "failed" }))
      .then((result) => {
        answer.result = { blocked: [], lost_openings: [], ...result };
        if (drag === this.wallDrag && drag.delta === delta) this.showWallDrag();
        return answer.result;
      });
    return answer.promise;
  }

  /** Why the wall may not go there, in words; empty while it may. */
  wallDragRefusal(drag) {
    const moved = movedRooms(drag.spaces, drag.roomId, drag.side, drag.delta);
    const result = drag.answers.get(drag.delta)?.result;
    const error = moved.error ?? result?.error;
    if (error) return this.copy[error] ?? this.copy.failed;
    if (result?.blocked.length) return this.copy.resizeBlocked.replace("{items}", result.blocked.map((id) => this.placedName(id)).join(", "));
    return "";
  }

  showWallDrag() {
    const drag = this.wallDrag;
    if (!drag) return;
    const moved = movedRooms(drag.spaces, drag.roomId, drag.side, drag.delta);
    const refusal = drag.delta ? this.wallDragRefusal(drag) : "";
    const lost = drag.delta ? drag.answers.get(drag.delta)?.result?.lost_openings ?? [] : [];
    this.wallDragPreview = drag.delta ? { walls: moved.rooms, occupied: Boolean(refusal) } : null;
    const lines = [this.roomSizes(moved.rooms)];
    if (refusal) lines.push(refusal);
    else if (lost.length) lines.push(this.copy.resizeLoses.replace("{items}", lost.map((id) => this.placedOpeningName(id)).join(", ")));
    const box = this.find(".wall-drag-box");
    box.hidden = false;
    box.querySelector(".wall-drag-status").textContent = lines.join("\n");
    box.querySelector(".wall-drag-apply").hidden = drag.phase !== "confirm";
    box.querySelector(".wall-drag-cancel").hidden = drag.phase === "drag" || drag.phase === "waiting";
    this.refresh();
  }

  roomSizes(rooms) {
    return rooms.map((room) => {
      const space = this.world.spaces.find(({ id }) => id === room.id);
      return `${space ? this.roomName(space) : room.id} ${room.width}×${room.height}`;
    }).join(", ");
  }

  /** The wall is let go: apply at once, or first say what goes with it. */
  async dropWallDrag(drag) {
    if (!drag.delta) return this.cancelWallDrag();
    drag.phase = "waiting";
    await this.askWallDrag(drag, drag.delta);
    if (drag !== this.wallDrag) return;
    if (this.wallDragRefusal(drag)) drag.phase = "refused";
    else if (drag.answers.get(drag.delta).result.lost_openings.length) drag.phase = "confirm";
    else return this.applyWallDrag();
    this.showWallDrag();
  }

  async applyWallDrag() {
    const drag = this.wallDrag;
    if (!drag || this.pending) return;
    const data = this.wallDragData(drag);
    this.cancelWallDrag();
    await this.request("move_wall", data);
    this.refresh();
  }

  cancelWallDrag() {
    const drag = this.wallDrag;
    if (!drag) return;
    this.wallDrag = null;
    this.wallDragPreview = null;
    drag.stop();
    this.find(".wall-drag-box").hidden = true;
    this.refresh();
  }

  /** Drop a drag the screen has moved on from, then put the handles where the walls are. */
  refreshWallDrag() {
    if (this.wallDrag && (!this.canDragWall() || this.wallDragKey() !== this.wallDrag.key)) this.cancelWallDrag();
    this.updateWallHandles();
  }

  updateWallHandles() {
    const layer = this.find(".wall-handles");
    if (!layer) return;
    const space = this.canDragWall() && this.world.spaces.find(({ id }) => id === this.roomId);
    layer.hidden = !space;
    if (!space) return;
    const middle = {
      north: [space.x + space.width / 2, space.y],
      south: [space.x + space.width / 2, space.y + space.height],
      west: [space.x, space.y + space.height / 2],
      east: [space.x + space.width, space.y + space.height / 2],
    };
    const points = Object.fromEntries(SIDES.map((side) => [side, this.renderer.projectPlanPoint(...middle[side])]));
    for (const side of SIDES) {
      const handle = layer.querySelector(`[data-side="${side}"]`);
      const point = points[side], facing = points[OPPOSITE[side]];
      // Kept while it is held, so the capture is not lost with the element.
      handle.hidden = !point?.visible && !(this.wallDrag?.phase === "drag" && this.wallDrag.side === side);
      if (!point?.visible || !facing) continue;
      const dx = point.x - facing.x, dy = point.y - facing.y;
      const length = Math.hypot(dx, dy);
      // A small room's handles stand outside it, so one does not cover another.
      const push = length ? Math.max(0, APART - length) / 2 / length : 0;
      const transform = `translate(${Math.round(point.x + dx * push - HANDLE / 2)}px, ${Math.round(point.y + dy * push - HANDLE / 2)}px)`;
      if (handle.style.transform !== transform) handle.style.transform = transform;
    }
  }
}
