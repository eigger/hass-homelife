import { isYard, MAX_ROOM_SIZE } from "../scene/shared.js";
import { options, INDOOR_KINDS } from "./catalog.js";

// The halves of a cut, the one that usually keeps the room first.
const SIDES = { vertical: [["west", "wallLeft"], ["east", "wallRight"]], horizontal: [["north", "wallTop"], ["south", "wallBottom"]] };

// Cutting a room into two, in the room structure tab.
export class ViewSplitMethods {
  bindSplitPanel() {
    this.find(".plan-merge").addEventListener("submit", (event) => void this.mergeRooms(event));
    const form = this.find(".plan-split");
    this.find(".split-details").addEventListener("toggle", () => this.refresh());
    form.addEventListener("input", () => this.refresh());
    form.addEventListener("submit", (event) => void this.splitRoom(event));
  }

  /** What the form asks for, or null while it asks for nothing that can be done. */
  splitRequest(selected) {
    const { axis, at, newSide, kind, open } = this.find(".plan-split").elements;
    const cut = at.valueAsNumber;
    const length = axis.value === "vertical" ? selected.width : selected.height;
    if (!Number.isInteger(cut) || cut < 1 || cut >= length) return null;
    return { room_id: selected.id, axis: axis.value, at: cut, new_side: newSide.value, kind: kind.value, open: open.checked };
  }

  /** Keep the choices to what this room and direction allow. */
  fillSplitForm(selected) {
    const { axis, at, newSide, kind, open } = this.find(".plan-split").elements;
    // A room one cell wide can only be cut the other way.
    for (const option of axis.options) option.disabled = (option.value === "vertical" ? selected.width : selected.height) < 2;
    const fresh = this.splitRoomId !== `${selected.id}:${selected.width}x${selected.height}`;
    if (fresh) {
      this.splitRoomId = `${selected.id}:${selected.width}x${selected.height}`;
      axis.value = selected.height > selected.width ? "horizontal" : "vertical";
      open.checked = true;
    }
    const length = axis.value === "vertical" ? selected.width : selected.height;
    at.max = Math.max(1, length - 1);
    if (fresh || this.splitAxis !== axis.value) {
      this.splitAxis = axis.value;
      at.value = Math.max(1, Math.floor(length / 2));
      options(newSide, SIDES[axis.value].map(([value, key]) => [value, this.copy[key]]));
      newSide.value = SIDES[axis.value][1][0];
    } else {
      options(newSide, SIDES[axis.value].map(([value, key]) => [value, this.copy[key]]));
    }
    options(kind, INDOOR_KINDS.map((value) => [value, this.copy[value]]));
    if (fresh) kind.value = "kitchen";
    for (const field of [axis, at, newSide, kind, open]) field.disabled = this.pending;
  }

  async mergeRooms(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const room_id = this.roomId;
    const other_id = form.elements.other.value;
    if (this.pending || !other_id) return;
    const keep = this.world.spaces.find((room) => room.id === room_id);
    const message = this.copy.mergeConfirm.replace("{keep}", this.roomName(keep))
      .replace("{other}", form.elements.other.selectedOptions[0].textContent);
    if (!(await this.confirmAction(message, this.copy.mergeRooms))) return;
    if (this.roomId !== room_id || form.elements.other.value !== other_id) return;
    if (await this.request("merge_spaces", { room_id, other_id })) {
      this.find(".merge-details").open = false;
      this.refresh();
    }
  }

  refreshMergePanel(room, roomPlacement) {
    const choices = this.world.spaces.filter((other) => {
      if (other.id === "home" || other.id === room.id || isYard(other)) return false;
      const across = room.y === other.y && room.height === other.height && room.width + other.width <= MAX_ROOM_SIZE
        && (room.x + room.width === other.x || other.x + other.width === room.x);
      const down = room.x === other.x && room.width === other.width && room.height + other.height <= MAX_ROOM_SIZE
        && (room.y + room.height === other.y || other.y + other.height === room.y);
      return across || down;
    });
    const details = this.find(".merge-details");
    details.hidden = roomPlacement || isYard(room) || !choices.length;
    if (details.hidden) return;
    const form = this.find(".plan-merge");
    options(form.elements.other, choices.map((other) => [other.id, this.roomName(other)]));
    for (const field of form.elements) field.disabled = this.pending;
  }

  refreshSplitPanel(selected, roomPlacement) {
    this.refreshMergePanel(selected, roomPlacement);
    const details = this.find(".split-details");
    details.hidden = roomPlacement || isYard(selected) || (selected.width < 2 && selected.height < 2);
    if (!details.hidden) this.fillSplitForm(selected);
    const shown = this.editing && this.editTab === "rooms" && !details.hidden && details.open;
    const data = shown ? this.splitRequest(selected) : null;
    // The answer goes stale with anything it was worked out from.
    const key = data ? JSON.stringify([data, this.world.spaces, this.world.furniture, this.world.openings, this.world.doors, this.room.lamp]) : "";
    if (key !== this.splitCheck.key) {
      this.splitCheck = { key, data, result: null };
      if (data && this.previewSplit) void this.checkSplit(this.splitCheck);
    }
    const { result } = this.splitCheck;
    const status = shown ? this.splitStatus(result) : "";
    const node = this.find(".split-status");
    if (node.textContent !== status) node.textContent = status;
    const refused = this.previewSplit && (!result || result.error || result.blocked.length > 0);
    this.find(".plan-split [type=submit]").disabled = this.pending || !data || Boolean(refused);
    this.splitPreview = data && result?.rooms?.length ? this.splitOutline(data, result) : null;
  }

  splitStatus(result) {
    if (!result) return "";
    if (result.error) return this.copy[result.error] ?? this.copy.failed;
    const names = (ids) => ids.map((id) => this.placedName(id)).join(", ");
    if (result.blocked.length) return this.copy.splitBlocked.replace("{items}", names(result.blocked));
    const [kept, added] = result.rooms.map((room) => `${room.width}×${room.height}`);
    const lines = [this.copy.splitSizes.replace("{kept}", kept).replace("{added}", added)];
    if (result.pushed.length) lines.push(this.copy.splitPushes.replace("{items}", names(result.pushed)));
    if (result.lost_openings.length) {
      lines.push(this.copy.resizeLoses.replace("{items}", result.lost_openings.map((id) => this.placedOpeningName(id)).join(", ")));
    }
    lines.push(this.copy.splitAreaNote);
    return lines.join("\n");
  }

  /** The new room, the line it is cut along and the pieces that would be pushed or are in the way. */
  splitOutline(data, result) {
    const [kept, added] = result.rooms;
    const vertical = data.axis === "vertical";
    const fixed = vertical ? Math.max(kept.x, added.x) : Math.max(kept.y, added.y);
    const line = Array.from({ length: vertical ? added.height : added.width }, (_, index) => vertical
      ? { x: fixed, y: added.y + index + 0.5, axis: "vertical" }
      : { x: added.x + index + 0.5, y: fixed, axis: "horizontal" });
    const space = this.world.spaces.find(({ id }) => id === data.room_id);
    const spot = (id) => {
      const item = id === "lamp" ? this.room.lamp : this.world.furniture?.find((piece) => piece.id === id);
      const [x, y] = id === "lamp" ? item?.position ?? [] : [item?.x, item?.y];
      return Number.isFinite(x) ? { x: space.x + space.width * x / 100, y: space.y + space.height * y / 100 } : null;
    };
    const blocked = result.blocked.length > 0;
    const marks = (blocked ? result.blocked : result.pushed).map(spot).filter(Boolean);
    return { split: { room: added, line, marks, blocked } };
  }

  async checkSplit(check) {
    let result;
    try {
      result = await this.previewSplit(check.data);
    } catch (error) {
      result = { error: error?.message ?? "failed" };
    }
    check.result = { blocked: [], pushed: [], lost_openings: [], rooms: [], ...result };
    if (check === this.splitCheck) this.refresh();
  }

  async splitRoom(event) {
    event.preventDefault();
    if (this.pending) return;
    const data = this.splitRequest(this.world?.spaces.find(({ id }) => id === this.roomId));
    if (!data || !(await this.request("split_space", data))) return;
    this.find(".split-details").open = false;
    this.refresh();
  }
}
