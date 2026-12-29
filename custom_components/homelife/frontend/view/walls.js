import { sharedWalls } from "../scene/shared.js";
import { options } from "./catalog.js";

const SIDE_KEYS = { north: "wallSideNorth", east: "wallSideEast", south: "wallSideSouth", west: "wallSideWest" };

// Taking walls away between two rooms and standing them up again, in the room structure tab.
export class ViewWallMethods {
  bindWallPanel() {
    const form = this.find(".plan-wall");
    this.find(".wall-details").addEventListener("toggle", () => this.refresh());
    form.addEventListener("submit", (event) => event.preventDefault());
    form.addEventListener("change", () => this.refresh());
    form.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (button?.dataset.offset !== undefined) {
        const offset = Number(button.dataset.offset), { offsets } = this.wallChoice;
        if (!offsets.delete(offset)) offsets.add(offset);
        this.refresh();
      } else if (button) void this.setWall(button.classList.contains("wall-open"));
    });
  }

  /** The wall picked in the form and, of its chosen cells, those still standing and those gone. */
  wallSelection(roomId = this.roomId) {
    const walls = sharedWalls(this.world, roomId);
    const value = this.find(".plan-wall").elements.wall.value;
    const wall = walls.find((item) => `${item.side}:${item.neighbor}` === value) ?? walls[0];
    const cells = wall?.cells.filter((cell) => this.wallChoice.offsets.has(cell.offset)) ?? [];
    return { walls, wall, cells, closed: cells.filter((cell) => !cell.open), open: cells.filter((cell) => cell.open) };
  }

  refreshWallPanel(selected, roomPlacement) {
    const details = this.find(".wall-details");
    const walls = sharedWalls(this.world, selected.id);
    details.hidden = roomPlacement || !walls.length;
    const form = this.find(".plan-wall");
    options(form.elements.wall, walls.map((wall) => [
      `${wall.side}:${wall.neighbor}`,
      `${this.roomName(this.world.spaces.find(({ id }) => id === wall.neighbor))} (${this.copy[SIDE_KEYS[wall.side]]})`,
    ]));
    const { wall } = this.wallSelection(selected.id);
    // Another wall starts with all of it chosen.
    const chosen = wall ? `${selected.id}:${wall.side}:${wall.neighbor}:${wall.cells.map((cell) => cell.offset)}` : "";
    if (chosen !== this.wallChoice.key) this.wallChoice = { key: chosen, offsets: new Set(wall?.cells.map((cell) => cell.offset)) };
    const { cells, closed, open } = this.wallSelection(selected.id);
    this.drawWallCells(wall);

    const shown = this.editing && this.editTab === "rooms" && !details.hidden && details.open;
    const asks = shown ? [["open", closed], ["close", open]].filter(([, list]) => list.length)
      .map(([name, list]) => [name, { room_id: selected.id, side: wall.side, offsets: list.map((cell) => cell.offset), open: name === "open" }]) : [];
    // The answers go stale with anything they were worked out from.
    const key = asks.length ? JSON.stringify([asks, this.world.spaces, this.world.furniture, this.world.openings, this.world.doors, this.world.bindings, this.world.labels, this.room.lamp]) : "";
    if (key !== this.wallCheck.key) {
      this.wallCheck = { key, results: {} };
      if (this.previewWall) for (const [name, data] of asks) void this.checkWall(this.wallCheck, name, data);
    }
    const { results } = this.wallCheck;
    for (const [name, list, selector] of [["open", closed, ".wall-open"], ["close", open, ".wall-close"]]) {
      const result = results[name];
      const refused = this.previewWall && (!result || result.error || result.blocked.length > 0);
      form.querySelector(selector).disabled = this.pending || !list.length || Boolean(refused);
    }
    const status = shown ? this.wallStatus(results) : "";
    const node = form.querySelector(".wall-status");
    if (node.textContent !== status) node.textContent = status;
    this.wallPreview = shown && cells.length ? {
      cells: cells.map(({ x, y, axis }) => ({ x, y, axis })),
      doors: results.close?.added_doors ?? [],
      occupied: Object.values(results).some((result) => result.error || result.blocked.length),
    } : null;
  }

  drawWallCells(wall) {
    const group = this.find(".wall-cells");
    const cells = wall?.cells ?? [];
    // Kept while their number is, so a press does not lose the focused button.
    while (group.children.length > cells.length) group.lastElementChild.remove();
    while (group.children.length < cells.length) {
      const button = group.ownerDocument.createElement("button");
      button.type = "button";
      group.append(button);
    }
    cells.forEach((cell, index) => {
      const button = group.children[index];
      button.dataset.offset = cell.offset;
      button.dataset.open = String(cell.open);
      button.textContent = String(index + 1);
      button.disabled = this.pending;
      button.setAttribute("aria-pressed", String(this.wallChoice.offsets.has(cell.offset)));
      button.setAttribute("aria-label", this.copy[cell.open ? "wallCellOpen" : "wallCellClosed"].replace("{n}", index + 1));
    });
  }

  wallStatus(results) {
    const lines = [];
    const { open, close } = results;
    for (const result of [open, close]) {
      if (result?.error) lines.push(this.copy[result.error] ?? this.copy.failed);
      else if (result?.blocked.length) lines.push(this.copy.wallBlocked.replace("{items}", result.blocked.map((id) => this.placedName(id)).join(", ")));
    }
    if (open && !open.error) {
      const doors = open.removed_doors.length + open.removed_openings.length;
      if (doors) lines.push(this.copy.wallRemovesDoors.replace("{count}", doors));
      const linked = open.removed_openings.filter((id) => this.world.bindings?.[`opening:${id}`] || this.world.labels?.[`opening:${id}`]);
      if (linked.length) lines.push(this.copy.wallRemovesLinks.replace("{items}", linked.map((id) => this.placedOpeningName(id)).join(", ")));
      lines.push(this.copy.wallKeeps);
    }
    if (close?.added_doors?.length) lines.push(this.copy.wallAddsDoor);
    return [...new Set(lines)].join("\n");
  }

  async checkWall(check, name, data) {
    let result;
    try {
      result = await this.previewWall(data);
    } catch (error) {
      result = { error: error?.message ?? "failed" };
    }
    check.results[name] = { blocked: [], removed_doors: [], removed_openings: [], added_doors: [], ...result };
    if (check === this.wallCheck) this.refresh();
  }

  async setWall(opened) {
    if (this.pending) return;
    const { wall, closed, open } = this.wallSelection();
    const offsets = (opened ? closed : open).map((cell) => cell.offset);
    if (offsets.length && await this.request("set_wall_open", { room_id: this.roomId, side: wall.side, offsets, open: opened })) this.refresh();
  }
}
