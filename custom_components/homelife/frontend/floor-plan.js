import { drawSprite, furnitureArt, scenePositions } from "./room-art.js";
import { planEntrance } from "./floor-plan-geometry.js";
import { themeFor } from "./themes.js";
import { lightingEntityType, lightPool } from "./lighting.js";

export const planLayout = `
  <section class="floor-plan" hidden>
    <div class="map-card">
      <div class="map-scroll" tabindex="0"><div class="apartment-map"></div></div>
      <div class="object-actions" hidden>
        <strong class="object-name"></strong>
        <div>
          <button type="button" data-plan-action="move" data-plan-text="moveLight"></button>
          <button type="button" data-plan-action="move-furniture" data-plan-text="moveFurniture"></button>
          <button type="button" data-plan-action="toggle"></button>
          <button type="button" data-plan-action="bind" data-plan-text="lightBinding"></button>
          <button class="danger" type="button" data-plan-action="remove-fixture" data-plan-text="removeFixture"></button>
          <button class="danger" type="button" data-plan-action="remove-furniture" data-plan-text="removeFurniture"></button>
        </div>
      </div>
      <div class="furniture-picker" hidden>
        <strong data-plan-text="chooseFurniture"></strong>
        <div class="furniture-options"></div>
      </div>
      <form class="plan-placement" hidden>
        <p class="placement-hint"></p>
        <details class="placement-coordinates">
          <summary data-plan-text="positionCoordinates"></summary>
          <div>
            <label><span data-plan-text="horizontal"></span><input type="number" name="x" min="10" max="90" required></label>
            <label><span data-plan-text="vertical"></span><input type="number" name="y" min="10" max="90" required></label>
          </div>
        </details>
        <div class="placement-actions">
          <button class="confirm-placement" type="submit" data-plan-text="placeObject"></button>
          <button type="button" data-plan-action="cancel" data-plan-text="cancel"></button>
          <button class="danger" type="button" data-plan-action="remove-placement" data-plan-text="deleteObject" hidden></button>
        </div>
      </form>
      <p class="plan-summary" aria-live="polite"></p>
    </div>
    <aside class="plan-toolbar">
      <div class="plan-selection">
        <h2 class="selected-room"></h2>
        <div class="map-room-actions">
          <button type="button" data-plan-action="enter-room" data-plan-text="openRoom"></button>
          <button type="button" data-plan-action="edit-plan" data-plan-text="editPlan" aria-controls="plan-edit" aria-expanded="false"></button>
          <button type="button" data-plan-action="add-fixture" data-plan-text="addCeiling"></button>
          <button type="button" data-plan-action="add-furniture" data-plan-text="addFurniture" aria-expanded="false" hidden></button>
        </div>
      </div>
      <div class="plan-edit" id="plan-edit" hidden>
        <div class="plan-navigation">
          <button type="button" data-plan-action="create-room" data-plan-text="addRoom"></button>
          <button type="button" data-plan-action="move-space" data-plan-text="moveRoom"></button>
        </div>
        <form class="plan-add-room" hidden>
          <label class="room-kind"><span data-plan-text="roomType"></span><select name="kind"></select></label>
          <label class="room-anchor" hidden><span data-plan-text="anchorRoom"></span><select name="anchor"></select></label>
          <label><span data-plan-text="sharedWall"></span><select name="side"></select></label>
          <div class="room-offset" hidden>
            <label for="room-offset" data-plan-text="wallOffset"></label>
            <div class="offset-buttons">
              <button type="button" data-plan-action="offset-down" data-offset="-1" data-plan-label="offsetDown">−</button>
              <input id="room-offset" type="number" name="offset" value="0" required>
              <button type="button" data-plan-action="offset-up" data-offset="1" data-plan-label="offsetUp">+</button>
            </div>
          </div>
          <p class="room-preview-status" role="status"></p>
          <button type="button" data-plan-action="view-plan" data-plan-text="viewPlan"></button>
          <button type="submit" data-plan-text="saveRoom"></button>
          <button type="button" data-plan-action="cancel" data-plan-text="cancel"></button>
        </form>
        <form class="plan-rename-room">
          <label><span data-plan-text="roomName"></span><input name="roomName" maxlength="60" required></label>
          <button type="submit" data-plan-text="renameRoom"></button>
        </form>
        <p class="remove-room-reason" role="status"></p>
        <section class="plan-fixtures">
          <button class="connect-existing" type="button" data-plan-action="connect-existing" data-plan-text="connectExisting"></button>
          <label class="fixture-picker"><span data-plan-text="ceilingLights"></span><select class="fixture-list"></select></label>
        </section>
        <button class="danger remove-room" type="button" data-plan-action="remove-space" data-plan-text="removeRoom"></button>
        <form class="plan-binding" hidden>
          <label><span data-plan-text="searchLights"></span><input name="search" type="search" autocomplete="off"></label>
          <label><span data-plan-text="choose"></span><select name="entity"></select></label>
          <p class="binding-details"></p>
          <p class="binding-status" role="status"></p>
          <button type="submit" data-plan-text="apply"></button>
          <button type="button" data-plan-action="cancel" data-plan-text="cancel"></button>
        </form>
      </div>
    </aside>
  </section>
`;

const kinds = ["living", "bathroom", "bedroom", "kitchen", "hallway"];
const sides = ["north", "east", "south", "west"];
const element = (tag, classes) =>
  Object.assign(document.createElement(tag), { className: classes });

function position(node, x, y) {
  node.style.left = `${x}%`;
  node.style.top = `${y}%`;
}

function options(select, items, preferred) {
  const desired = preferred ?? select.value;
  if (JSON.stringify(items) !== select.dataset.items) {
    select.replaceChildren(
      ...items.map(([value, label]) => new Option(label, value)),
    );
    select.dataset.items = JSON.stringify(items);
    if (items.some(([value]) => value === desired)) select.value = desired;
  } else if (preferred !== undefined) {
    select.value = preferred;
  }
}

export class FloorPlanView {
  constructor(root, request, listLights, openRoom) {
    this.root = root;
    this.request = request;
    this.listLights = listLights;
    this.openRoom = openRoom;
    this.find = (selector) => root.querySelector(selector);
    this.roomId = "home";
    this.mode = "";
    this.find(".plan-add-room").addEventListener("submit", (event) =>
      this.addRoom(event),
    );
    this.find(".plan-add-room").addEventListener("change", (event) => {
      if (event.target.name === "anchor") this.moveAnchor = event.target.value;
      this.refresh();
    });
    this.find("[name=offset]").addEventListener("input", () => this.refresh());
    this.find(".plan-rename-room").addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = event.currentTarget.elements.roomName.value.trim();
      if (name && await this.request("rename_space", { room_id: this.roomId, name })) this.refresh();
    });
    const placement = this.find(".plan-placement");
    placement.addEventListener("input", (event) => {
      const { x, y } = placement.elements;
      if (x.validity.valid && y.validity.valid) {
        this.setDraft(x.valueAsNumber, y.valueAsNumber);
      }
    });
    placement.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.confirmPlacement();
    });
    const map = this.find(".apartment-map");
    map.addEventListener("pointerdown", (event) => this.startDrag(event));
    map.addEventListener("pointermove", (event) => this.dragObject(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      map.addEventListener(type, (event) => this.finishDrag(event));
    }
    this.find(".plan-binding").addEventListener("submit", (event) =>
      this.bindFixture(event),
    );
    this.find(".plan-binding [name=search]").addEventListener("input", () => this.updateBindingOptions());
    this.find(".plan-binding [name=entity]").addEventListener("change", () => this.updateBindingStatus());
    this.find(".fixture-list").addEventListener("change", (event) => {
      this.selectRoom(this.roomId, event.currentTarget.value || undefined);
    });
    root.addEventListener("click", (event) => this.clicked(event));
  }

  get fixture() {
    return this.world?.lights.find((light) => light.id === this.lightId);
  }

  get furniture() {
    return this.world?.furniture?.find((item) => item.id === this.itemId);
  }

  update(room, copy, pending, visible) {
    if (room !== this.room) this.snapshotReceivedAt = performance.now();
    this.room = room;
    this.world = room?.apartment;
    this.copy = copy;
    this.pending = pending;
    this.root.hidden = !visible || !this.world;
    if (!this.root.hidden) this.refresh();
  }

  roomName(space, world = this.world, copy = this.copy) {
    if (space.name) return space.name;
    const rooms = world.spaces.filter((room) => room.kind === space.kind);
    const index = rooms.findIndex((room) => room.id === space.id);
    return index ? `${copy[space.kind]} ${index + 1}` : copy[space.kind];
  }

  refresh() {
    if (this.draft && this.mode !== this.draft.mode) this.draft = null;
    if (!this.world || this.root.hidden) return;
    const { copy, world } = this;
    const addedRoom = world.spaces.some(({ id }) => id === this.nextRoomId);
    if (addedRoom) {
      this.roomId = this.nextRoomId;
      this.nextRoomId = null;
    }
    if (world.lights.some(({ id }) => id === this.nextLightId)) {
      this.lightId = this.nextLightId;
      this.nextLightId = null;
    }
    const selected =
      world.spaces.find((space) => space.id === this.roomId) ?? world.spaces[0];
    this.roomId = selected.id;
    const fixtures = world.lights.filter(
      (light) => light.room_id === selected.id,
    );
    if (!fixtures.some(({ id }) => id === this.lightId)) this.lightId = undefined;
    if (world.furniture?.some(({ id }) => id === this.nextItemId)) {
      this.itemId = this.nextItemId;
      this.nextItemId = null;
    }
    if (this.furniture?.room_id !== selected.id) this.itemId = undefined;
    const current = this.fixture;
    if (this.draft && !this.draftTargetIsCurrent()) {
      this.draft = null;
      this.mode = "";
    }
    if (["bind", "connect-existing"].includes(this.mode) && !this.bindingTargetIsCurrent()) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.bindingLights = null;
      this.bindingTarget = null;
      this.mode = "";
    }
    const litCount = world.spaces.filter((space) => space.lit).length;
    const linkedRooms = new Set(
      world.lights
        .filter((light) => light.entity_id)
        .map((light) => light.room_id),
    );
    if (this.room.lamp.entity_id) linkedRooms.add("home");
    const disconnected = new Set(
      world.lights
        .filter((light) => light.entity_id && light.state === "unavailable")
        .map((light) => light.entity_id),
    );
    if (this.room.lamp.entity_id && this.room.lamp.state === "unavailable")
      disconnected.add(this.room.lamp.entity_id);
    this.find(".plan-summary").textContent = [
      `${copy.litRooms} ${litCount}`,
      `${copy.linkedRooms} ${linkedRooms.size}`,
      ...(disconnected.size
        ? [`${copy.unavailable} ${disconnected.size}`]
        : []),
    ].join("   ·   ");
    this.root.querySelectorAll("[data-plan-text]").forEach((node) => {
      node.textContent = copy[node.dataset.planText];
    });
    this.find(".map-scroll").setAttribute("aria-label", copy.apartment);
    const selectedName = this.roomName(selected);
    this.find(".selected-room").textContent = selectedName;
    this.root.querySelectorAll("[data-plan-label]").forEach((node) => {
      node.setAttribute("aria-label", copy[node.dataset.planLabel]);
    });
    this.find(".plan-edit").hidden = !this.editing;
    this.root.toggleAttribute("data-editing", Boolean(this.editing));
    const edit = this.find("[data-plan-action=edit-plan]");
    edit.textContent = copy[this.editing ? "finishEditing" : "editPlan"];
    edit.setAttribute("aria-expanded", String(Boolean(this.editing)));
    const protectedRoom = selected.id === this.room.id;
    const doorCount = world.doors.filter((door) => door.rooms.includes(selected.id)).length;
    this.find(".remove-room-reason").textContent = protectedRoom ? copy.protectedRoom : doorCount > 1 ? copy.room_connects_spaces : "";
    this.find(".remove-room").disabled = this.pending || protectedRoom || doorCount > 1;
    this.find("[data-plan-action=move-space]").disabled = this.pending || protectedRoom || doorCount !== 1;
    const nameInput = this.find("[name=roomName]");
    if (this.nameRoomId !== selected.id || (this.nameValue !== selected.name && this.root.getRootNode().activeElement !== nameInput)) {
      nameInput.value = this.roomName(selected);
      this.nameRoomId = selected.id;
      this.nameValue = selected.name;
    }
    nameInput.disabled = this.pending;
    for (const action of ["enter-room", "edit-plan", "create-room", "remove-fixture"]) {
      this.find(`[data-plan-action=${action}]`).disabled = this.pending;
    }
    options(
      this.find("[name=kind]"),
      kinds.map((kind) => [kind, copy[kind]]),
    );
    options(
      this.find("[name=side]"),
      sides.map((side) => [side, copy[side]]),
    );
    options(
      this.find(".fixture-list"),
      [["", copy.selectFixture], ...fixtures.map((light, index) => [
        light.id, light.name ?? `${copy.ceilingLight} ${index + 1}`,
      ])],
      this.lightId ?? "",
    );
    this.find(".fixture-list").disabled = !fixtures.length || this.pending;
    this.find(".fixture-picker").hidden = fixtures.length === 0;
    this.refreshFurniturePicker();
    const placing = Boolean(this.draft);
    this.root.toggleAttribute("data-placing", placing);
    this.find(".plan-placement").hidden = !placing;
    this.find(".placement-hint").textContent = copy[this.draft?.kind ? "placeFurniture" : "placeLight"];
    const removeDraft = this.find("[data-plan-action=remove-placement]");
    removeDraft.hidden = !this.draft?.objectId;
    removeDraft.disabled = this.pending;
    for (const input of this.find(".plan-placement").querySelectorAll("input")) input.disabled = this.pending;
    this.find(".plan-summary").hidden = placing || this.mode === "furniture-picker";
    const item = this.furniture;
    this.find(".object-actions").hidden = placing || this.mode === "furniture-picker" || (!current && !item);
    this.find(".object-name").textContent = current
      ? `${current.name ?? copy.ceilingLight} · ${copy[current.state]}`
      : item ? this.furnitureName(item.kind) : "";
    for (const action of ["toggle", "move", "bind", "remove-fixture"])
      this.find(`[data-plan-action=${action}]`).hidden = !current;
    for (const action of ["move-furniture", "remove-furniture"])
      this.find(`[data-plan-action=${action}]`).hidden = !item;
    const toggle = this.find("[data-plan-action=toggle]");
    toggle.textContent = copy[current?.state === "on" ? "turnOffCeiling" : "turnOnCeiling"];
    toggle.disabled = this.pending || current?.state === "unavailable";
    this.find(".plan-binding").hidden = !["bind", "connect-existing"].includes(this.mode) || (this.mode === "bind" && !current);
    for (const button of this.root.querySelectorAll(
      "form button[type=submit], [data-plan-action=add-fixture], [data-plan-action=connect-existing], [data-plan-action=move], [data-plan-action=bind], [data-plan-action=move-furniture], [data-plan-action=add-furniture], [data-plan-action=remove-furniture]",
    )) {
      button.disabled =
        this.pending ||
        (button.closest(".plan-binding") && this.loadingBindings) ||
        false;
    }
    this.find("[data-plan-action=bind]").disabled =
      this.pending || this.loadingBindings;
    if (!this.find(".plan-binding").hidden) {
      if (this.bindingLights) this.updateBindingStatus();
      else this.find(".plan-binding button[type=submit]").disabled = true;
    }
    this.refreshRoomPlacement(selected);
    this.renderMap();
    const previewKey = this.preview && !this.preview.occupied
      ? `${this.preview.x},${this.preview.y},${this.preview.width},${this.preview.height}`
      : null;
    const roomKey = `${selected.id}:${selected.x},${selected.y}`;
    if (this.mapRoomKey !== roomKey || this.previewKey !== previewKey) {
      this.mapRoomKey = roomKey;
      this.previewKey = previewKey;
      this.revealRoom(previewKey ? ".preview-door" : '.plan-space[data-selected="true"]');
    }
    if (addedRoom) {
      this.find('.plan-space[data-selected="true"] .space-hit')?.focus({ preventScroll: true });
    }
  }

  revealRoom(selector) {
    const scroll = this.find(".map-scroll");
    const target = this.find(selector);
    if (!target) return;
    const room = target.getBoundingClientRect();
    const viewport = scroll.getBoundingClientRect();
    const left = viewport.left + scroll.clientLeft;
    const top = viewport.top + scroll.clientTop;
    scroll.scrollLeft += room.left < left
      ? room.left - left
      : Math.max(0, room.right - left - scroll.clientWidth);
    scroll.scrollTop += room.top < top
      ? room.top - top
      : Math.max(0, room.bottom - top - scroll.clientHeight);
  }

  refreshRoomPlacement(selected) {
    const form = this.find(".plan-add-room");
    const moving = this.mode === "move-space";
    const visible = moving || this.mode === "create-room";
    form.hidden = !visible;
    this.preview = null;
    if (!visible) return;

    const { anchor, kind, side, offset } = form.elements;
    this.find(".room-kind").hidden = moving;
    this.find(".room-anchor").hidden = !moving;
    this.find(".room-offset").hidden = !moving;
    offset.disabled = !moving;
    let origin = selected;
    if (moving) {
      const targets = this.world.spaces.filter(({ id }) => id !== selected.id);
      options(anchor, targets.map((space) => [space.id, this.roomName(space)]),
        targets.some(({ id }) => id === this.moveAnchor) ? this.moveAnchor : targets[0]?.id);
      origin = targets.find(({ id }) => id === anchor.value);
    }
    if (origin) {
      const vertical = side.value === "east" || side.value === "west";
      const [width, height] = moving
        ? [selected.width, selected.height] : this.world.room_sizes[kind.value];
      const min = 1 - (vertical ? height : width);
      const max = (vertical ? origin.height : origin.width) - 1;
      offset.min = min;
      offset.max = max;
      if (moving && Number.isFinite(offset.valueAsNumber) && !offset.validity.valid) {
        offset.value = Math.max(min, Math.min(max, offset.valueAsNumber));
      }
      if (!moving || offset.validity.valid) {
        this.preview = this.roomPreview(origin, side.value, moving ? offset.valueAsNumber : 0,
          width, height, moving ? selected.kind : kind.value, moving ? selected.id : null);
      }
      this.find("[data-offset='-1']").disabled = this.pending || offset.valueAsNumber <= min;
      this.find("[data-offset='1']").disabled = this.pending || offset.valueAsNumber >= max;
    }
    this.find(".room-preview-status").textContent = this.preview?.occupied
      ? this.copy.room_overlap : this.preview
        ? this.copy[moving ? "previewMoveRoom" : "previewRoom"] : "";
    const submit = form.querySelector("[type=submit]");
    submit.textContent = this.copy[moving ? "apply" : "saveRoom"];
    submit.disabled = this.pending || !this.preview || this.preview.occupied;
  }

  roomPreview(anchor, side, offset, width, height, kind, roomId) {
    const vertical = side === "east" || side === "west";
    const x = anchor.x + (side === "east" ? anchor.width : side === "west" ? -width : 0)
      + (vertical ? 0 : offset);
    const y = anchor.y + (side === "south" ? anchor.height : side === "north" ? -height : 0)
      + (vertical ? offset : 0);
    const occupied = this.world.spaces.some((room) => room.id !== roomId
      && x < room.x + room.width && room.x < x + width
      && y < room.y + room.height && room.y < y + height);
    const door = vertical
      ? { x: Math.max(anchor.x, x), y: (Math.max(anchor.y, y) + Math.min(anchor.y + anchor.height, y + height)) / 2, axis: "vertical" }
      : { x: (Math.max(anchor.x, x) + Math.min(anchor.x + anchor.width, x + width)) / 2, y: Math.max(anchor.y, y), axis: "horizontal" };
    return { x, y, width, height, occupied, kind, door, roomId };
  }

  renderMap() {
    const { world, room } = this;
    const map = this.find(".apartment-map");
    const visit = room.resident.visit;
    const signature = JSON.stringify([
      world,
      room.lamp,
      room.chair.spot,
      room.resident.activity,
      visit?.started_at,
      visit?.room_id,
      room.book.trace?.location,
      this.roomId,
      this.lightId,
      this.itemId,
      this.mode,
      this.copy.apartment,
      this.pending,
      this.preview,
      this.draft,
    ]);
    if (this.mapSignature === signature) return;
    this.mapSignature = signature;
    const focused = this.root.getRootNode().activeElement?.dataset.planKey;
    const preview = this.preview && !this.preview.occupied ? this.preview : null;
    const spaces = preview ? world.spaces.filter(({ id }) => id !== preview.roomId) : world.spaces;
    const bounds = preview ? [...spaces, preview] : spaces;
    const minX = Math.min(...bounds.map(({ x }) => x));
    const minY = Math.min(...bounds.map(({ y }) => y));
    const width =
      Math.max(...bounds.map((space) => space.x + space.width)) - minX;
    const height =
      Math.max(...bounds.map((space) => space.y + space.height)) - minY;
    map.style.aspectRatio = `${width} / ${height}`;
    map.style.minWidth = `${width * 47}px`;
    map.style.setProperty("--plan-ratio", width / height);
    map.dataset.mode = this.mode;
    const palette = themeFor(world.theme);
    map.dataset.theme = palette.id;
    for (const key of ["wall", "trim", "floor", "accent"]) {
      map.style.setProperty(`--plan-${key}`, palette[key]);
    }

    const tiles = spaces.map((space) => {
      const tile = element("div", "plan-space");
      tile.dataset.id = space.id;
      tile.dataset.kind = space.kind;
      tile.dataset.lit = String(space.lit);
      tile.dataset.lampOn = String(space.id === room.id && room.lamp.state === "on");
      tile.dataset.selected = String(this.roomId === space.id);
      const lights = world.lights.filter((light) => light.room_id === space.id);
      tile.dataset.hasLight = String(
        Boolean(lights.length || (space.id === "home" && room.lamp.entity_id)),
      );
      position(
        tile,
        ((space.x - minX) / width) * 100,
        ((space.y - minY) / height) * 100,
      );
      tile.style.width = `${(space.width / width) * 100}%`;
      tile.style.height = `${(space.height / height) * 100}%`;
      if (palette.rooms[space.kind])
        tile.style.setProperty(
          "--plan-art",
          `url("${palette.rooms[space.kind]}")`,
        );
      const hit = element("button", "space-hit");
      hit.type = "button";
      hit.disabled = this.pending;
      hit.dataset.planAction = "space";
      hit.dataset.planKey = `space-${space.id}`;
      hit.setAttribute("aria-pressed", String(this.roomId === space.id));
      const label = element("span", "space-name");
      label.textContent = this.roomName(space);
      hit.append(label);
      if (space.id === room.id) {
        const positions = scenePositions("overview", room);
        const props = [["book", "book"]];
        if (!visit) props.push(["resident", room.resident.activity === "sleep" ? "sleep" : "resident"]);
        for (const [prop, sprite] of props) {
          const canvas = element("canvas", `map-prop map-${prop}`);
          canvas.setAttribute("aria-hidden", "true");
          position(canvas, ...positions[prop]);
          tile.append(canvas);
          void drawSprite(canvas, "overview", sprite);
        }
      }
      if (space.id === (visit?.room_id ?? room.id) && (!visit || visit.phase === "visit")) {
        const marker = element("span", "space-mori");
        const activity = this.copy[visit ? "visitActivity" : room.resident.activity + "Activity"];
        marker.textContent = this.copy.residentName;
        marker.title = activity;
        marker.setAttribute("aria-label", activity);
        hit.append(marker);
      }
      if (space.lit) {
        const glow = element("span", "space-lit");
        glow.textContent = "☀";
        glow.setAttribute("aria-label", this.copy.on);
        hit.append(glow);
      }
      for (const fixture of lights) {
        if (fixture.state === "on" && this.draft?.objectId !== fixture.id) tile.append(lightPool(fixture));
      }
      for (const item of world.furniture ?? []) {
        if (item.room_id !== space.id || this.draft?.objectId === item.id) continue;
        tile.append(this.furnitureMarker(item, false));
      }
      if (this.draft?.roomId === space.id) {
        if (this.draft.kind) {
          tile.append(this.furnitureMarker(this.draft, true));
        } else {
          tile.append(lightPool(this.draft, false, true));
          const marker = element("button", "ceiling-marker draft-marker");
          marker.type = "button";
          marker.disabled = this.pending;
          marker.dataset.state = "on";
          marker.dataset.planAction = "drag-object";
          marker.dataset.planKey = "placement";
          marker.setAttribute("aria-label", this.copy.dragLightHandle);
          position(marker, this.draft.x, this.draft.y);
          tile.append(marker);
        }
      }
      tile.append(hit);
      for (const fixture of lights) {
        if (this.draft?.objectId === fixture.id) continue;
        const marker = element("button", "ceiling-marker");
        marker.type = "button";
        marker.disabled = this.pending;
        marker.dataset.planAction = "select-fixture";
        marker.dataset.planKey = `light-${fixture.id}`;
        marker.dataset.id = fixture.id;
        marker.dataset.state = fixture.state;
        position(marker, fixture.x, fixture.y);
        marker.setAttribute(
          "aria-label",
          `${fixture.name ?? this.copy.ceilingLight} · ${this.copy[fixture.state]}`,
        );
        marker.setAttribute(
          "aria-pressed",
          String(fixture.id === this.lightId),
        );
        tile.append(marker);
      }
      return tile;
    });
    if (preview) {
      const node = element("div", "plan-preview");
      position(node, ((preview.x - minX) / width) * 100, ((preview.y - minY) / height) * 100);
      node.style.width = `${preview.width / width * 100}%`;
      node.style.height = `${preview.height / height * 100}%`;
      const art = palette.rooms[preview.kind];
      if (art) node.style.setProperty("--plan-art", `url("${art}")`);
      node.textContent = this.copy[preview.kind];
      node.setAttribute("aria-hidden", "true");
      tiles.push(node);
    }
    const doors = preview
      ? [...world.doors.filter(({ rooms }) => !rooms.includes(preview.roomId)),
        { ...preview.door, preview: true }]
      : world.doors;
    const openings = doors.map((door) => {
      const node = element("span", door.preview ? "shared-door preview-door" : "shared-door");
      node.dataset.axis = door.axis;
      position(node, ((door.x - minX) / width) * 100, ((door.y - minY) / height) * 100);
      node.style.setProperty("--door-span", `${65 / (door.axis === "vertical" ? height : width)}%`);
      node.setAttribute("aria-hidden", "true");
      return node;
    });
    const entry = planEntrance(bounds);
    if (entry) {
      const node = element("span", "apartment-entry");
      node.dataset.axis = entry.axis;
      position(node, ((entry.x - minX) / width) * 100, ((entry.y - minY) / height) * 100);
      node.style.setProperty("--door-span", `${65 / (entry.axis === "vertical" ? height : width)}%`);
      node.title = this.copy.entryDoor;
      node.setAttribute("role", "img");
      node.setAttribute("aria-label", this.copy.entryDoor);
      openings.push(node);
    }
    map.replaceChildren(...tiles, ...openings);
    if (visit && !preview) {
      const home = world.spaces.find(({ id }) => id === room.id);
      const guestRoom = world.spaces.find(({ id }) => id === visit.room_id);
      if (home && guestRoom) {
        const [bedroomX, bedroomY] = scenePositions("overview", room).resident;
        const start = [home.x + home.width * bedroomX / 100, home.y + home.height * bedroomY / 100];
        const stop = [guestRoom.x + guestRoom.width / 2, guestRoom.y + guestRoom.height / 2];
        const steps = visit.phase === "back" ? [stop, visit.door, start] : [start, visit.door, stop];
        const frames = steps.map(([x, y]) => ({
          left: `${(x - minX) * 100 / width}%`,
          top: `${(y - minY) * 100 / height}%`,
        }));
        const sprite = element("canvas", "map-prop map-walker");
        sprite.style.width = `${45 / width}%`;
        sprite.style.left = frames[2].left;
        sprite.style.top = frames[2].top;
        sprite.setAttribute("role", "img");
        sprite.setAttribute("aria-label", this.copy[visit.phase === "visit" ? "visitActivity" : "walkActivity"]);
        map.append(sprite);
        void drawSprite(sprite, "overview", "resident");
        if (visit.phase !== "visit" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
          const duration = visit.duration * 1000;
          const motion = sprite.animate(frames, { duration, fill: "both" });
          motion.currentTime = Math.min(duration, visit.elapsed * 1000 + performance.now() - this.snapshotReceivedAt);
        }
      }
    }
    if (focused)
      [...map.querySelectorAll("[data-plan-key]")]
        .find((node) => node.dataset.planKey === focused)
        ?.focus({ preventScroll: true });
  }

  async addRoom(event) {
    event.preventDefault();
    if (!this.preview || this.preview.occupied || !["create-room", "move-space"].includes(this.mode)) return;
    const { anchor, kind, side, offset } = event.currentTarget.elements;
    const moving = this.mode === "move-space";
    if (moving) {
      const result = await this.request("move_space", {
        room_id: this.roomId,
        anchor: anchor.value,
        side: side.value,
        offset: offset.valueAsNumber,
        expected_x: this.moveOrigin.x,
        expected_y: this.moveOrigin.y,
        target_x: this.preview.x,
        target_y: this.preview.y,
      });
      if (!result) return;
    } else {
      const result = await this.request("add_space", {
        anchor: this.roomId,
        kind: kind.value,
        side: side.value,
      });
      if (!result) return;
      this.nextRoomId = result.room_id;
      this.lightId = null;
    }
    this.mode = "";
    this.refresh();
    if (moving)
      this.find('.plan-space[data-selected="true"] .space-hit')?.focus({ preventScroll: true });
  }

  furnitureName(kind) {
    return this.copy[`furniture_${kind}`];
  }

  refreshFurniturePicker() {
    const toggle = this.find("[data-plan-action=add-furniture]");
    toggle.hidden = !this.world.furniture_sizes;
    const open = this.mode === "furniture-picker";
    toggle.setAttribute("aria-expanded", String(open));
    this.find(".furniture-picker").hidden = !open;
    if (!open || !this.world.furniture_sizes) return;
    const list = this.find(".furniture-options");
    if (list.dataset.language === this.copy.chooseFurniture && list.childElementCount) return;
    list.dataset.language = this.copy.chooseFurniture;
    list.replaceChildren(...Object.keys(this.world.furniture_sizes).map((kind) => {
      const button = element("button", "furniture-option");
      button.type = "button";
      button.dataset.planAction = "furniture-kind";
      button.dataset.kind = kind;
      button.append(furnitureArt(kind), document.createTextNode(this.furnitureName(kind)));
      return button;
    }));
  }

  furnitureMarker(item, dragging) {
    const node = element("button", `furniture-marker${dragging ? " draft-marker" : ""}`);
    const [width, height] = this.world.furniture_sizes[item.kind];
    node.type = "button";
    node.disabled = this.pending;
    node.dataset.planAction = dragging ? "drag-object" : "select-furniture";
    node.dataset.kind = item.kind;
    node.dataset.planKey = dragging ? "placement" : `furniture-${item.id}`;
    node.dataset.id = item.id ?? "";
    node.style.width = `${width}%`;
    node.style.height = `${height}%`;
    node.setAttribute("aria-label", this.furnitureName(item.kind));
    if (!dragging) node.setAttribute("aria-pressed", String(this.itemId === item.id));
    position(node, item.x, item.y);
    node.append(furnitureArt(item.kind));
    return node;
  }

  draftTargetIsCurrent() {
    const draft = this.draft;
    if (!draft || this.mode !== draft.mode || this.roomId !== draft.roomId || !this.world?.spaces.some((room) => room.id === draft.roomId)) return false;
    if (!draft.objectId) return true;
    const item = draft.kind ? this.furniture : this.fixture;
    return Boolean(item && item.room_id === draft.roomId && item.id === draft.objectId
      && item.x === draft.originalX && item.y === draft.originalY);
  }

  startDrag(event) {
    if (this.pending || !event.isPrimary || event.button !== 0 || !this.draftTargetIsCurrent()
      || !event.target.closest('[data-plan-action="drag-object"]')) return;
    const bounds = event.target.closest(".plan-space").getBoundingClientRect();
    const x = (event.clientX - bounds.left) * 100 / bounds.width;
    const y = (event.clientY - bounds.top) * 100 / bounds.height;
    this.drag = {
      pointerId: event.pointerId, draft: this.draft,
      x: this.draft.x, y: this.draft.y,
      dx: x - this.draft.x, dy: y - this.draft.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  dragObject(event) {
    if (this.drag?.pointerId !== event.pointerId || this.draft !== this.drag.draft) return;
    const tile = this.find('.plan-space[data-selected="true"]');
    if (!tile) return;
    const bounds = tile.getBoundingClientRect();
    this.setDraft((event.clientX - bounds.left) * 100 / bounds.width - this.drag.dx,
      (event.clientY - bounds.top) * 100 / bounds.height - this.drag.dy);
  }

  finishDrag(event) {
    const drag = this.drag;
    if (drag?.pointerId !== event.pointerId) return;
    this.drag = null;
    if (this.draft !== drag.draft) return;
    if (event.type === "pointerup") this.find(".draft-marker")?.focus({ preventScroll: true });
    else this.setDraft(drag.x, drag.y);
  }

  setDraft(x, y) {
    if (this.pending || !this.draftTargetIsCurrent() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const { elements } = this.find(".plan-placement");
    this.draft.x = Math.max(Number(elements.x.min), Math.min(Number(elements.x.max), Math.round(x)));
    this.draft.y = Math.max(Number(elements.y.min), Math.min(Number(elements.y.max), Math.round(y)));
    elements.x.value = this.draft.x;
    elements.y.value = this.draft.y;
    const pool = this.find(".draft-pool");
    pool?.style.setProperty("--light-x", `${this.draft.x}%`);
    pool?.style.setProperty("--light-y", `${this.draft.y}%`);
    const marker = this.find(".draft-marker");
    if (marker) position(marker, this.draft.x, this.draft.y);
  }

  beginPlacement(mode, kind) {
    this.mode = mode;
    const object = mode === "move" ? this.fixture : mode === "move-furniture" ? this.furniture : null;
    const [width, height] = kind ? this.world.furniture_sizes[kind] : [20, 20];
    if (kind) this.lightId = undefined;
    else this.itemId = undefined;
    const x = object?.x ?? 50;
    const y = object?.y ?? 50;
    this.draft = {
      mode, roomId: this.roomId, x, y, kind, objectId: object?.id,
      originalX: object?.x, originalY: object?.y, brightness: object?.brightness, rgb_color: object?.rgb_color,
    };
    const { elements } = this.find(".plan-placement");
    for (const [input, size, value] of [[elements.x, width, x], [elements.y, height, y]]) {
      input.min = Math.ceil(size / 2);
      input.max = 100 - Number(input.min);
      input.value = value;
    }
    this.refresh();
    this.find(".map-card").scrollIntoView({ block: "nearest" });
    this.revealRoom('.plan-space[data-selected="true"]');
    this.revealRoom(".draft-marker");
    this.find(".draft-marker")?.focus({ preventScroll: true });
  }

  async confirmPlacement() {
    if (this.pending || !this.draftTargetIsCurrent()) return;
    const { kind, objectId, roomId, x, y, originalX, originalY } = this.draft;
    const type = kind ? "furniture" : "fixture";
    const target = objectId
      ? { [kind ? "item_id" : "light_id"]: objectId, expected_x: originalX, expected_y: originalY }
      : { room_id: roomId, ...(kind ? { kind } : {}) };
    const result = await this.request(`${objectId ? "move" : "add"}_${type}`, { ...target, x, y });
    if (!result) return;
    if (!objectId) {
      if (kind) this.nextItemId = result.item_id;
      else this.nextLightId = result.light_id;
    }
    this.draft = null;
    this.mode = "";
    this.refresh();
    this.focusObject();
  }

  focusObject() {
    const marker = this.itemId
      ? this.find('.furniture-marker[aria-pressed="true"]')
      : this.find('.ceiling-marker[aria-pressed="true"]');
    (marker ?? this.find('.plan-space[data-selected="true"] .space-hit'))?.focus({ preventScroll: true });
  }

  async removeObject(furniture) {
    const target = furniture ? this.furniture : this.fixture;
    if (!target || !window.confirm(this.copy[furniture ? "confirmFurniture" : "confirmFixture"])) return;
    const result = await (furniture ? this.request("remove_furniture", { item_id: target.id })
      : this.request("remove_fixture", { light_id: target.id }));
    if (!result) return;
    this.draft = null;
    this.mode = "";
    this.refresh();
    this.find(`[data-plan-action=${furniture ? "add-furniture" : "add-fixture"}]`)?.focus({ preventScroll: true });
  }

  bindingTargetIsCurrent() {
    const target = this.bindingTarget;
    return Boolean(target && this.world?.spaces.some((room) => room.id === target.roomId) &&
      this.roomId === target.roomId &&
      (target.mode !== "bind" || (this.lightId === target.lightId &&
        this.world.lights.some((light) => light.id === target.lightId && light.room_id === target.roomId))));
  }

  async showBindings(mode = "bind") {
    const light = this.fixture;
    const roomId = this.roomId;
    this.bindingTarget = { mode, roomId, lightId: mode === "bind" ? light.id : null };
    const token = this.bindingToken = (this.bindingToken ?? 0) + 1;
    this.mode = mode;
    this.loadingBindings = true;
    this.bindingLights = null;
    const status = this.find(".binding-status");
    this.find(".binding-details").textContent = "";
    const select = this.find(".plan-binding select");
    this.find(".plan-binding [name=search]").value = "";
    select.disabled = true;
    options(select, [["", this.copy.selectLight]], "");
    status.textContent = this.copy.loading;
    this.refresh();
    try {
      const lights = await this.listLights();
      if (this.bindingToken !== token || this.mode !== mode || this.roomId !== roomId || (mode === "bind" && this.lightId !== light.id)) return;
      this.bindingLights = lights;
      if (light?.entity_id && mode === "bind" && !lights.some(({ entity_id }) => entity_id === light.entity_id)) {
        this.bindingLights = [...lights, { entity_id: light.entity_id, name: light.entity_id, state: "unavailable" }];
      }
      this.loadingBindings = false;
      this.updateBindingOptions(mode === "bind" ? light.entity_id ?? "__virtual__" : "");
      this.find(".plan-binding [name=search]").focus();
    } catch {
      if (this.bindingToken === token && this.mode === mode && this.roomId === roomId) {
        this.loadingBindings = false;
        status.textContent = this.copy.failed;
      }
    } finally {
      if (this.bindingToken === token && this.mode === mode && this.roomId === roomId) {
        this.loadingBindings = false;
        this.refresh();
      }
    }
  }

  updateBindingOptions(preferred) {
    if (!this.bindingLights) return;
    const query = this.find(".plan-binding [name=search]").value.trim().toLocaleLowerCase();
    const filtered = this.bindingLights.filter(({name, entity_id, area}) =>
      [name, entity_id, area, lightingEntityType(entity_id, this.copy)]
        .some((value) => value?.toLocaleLowerCase().includes(query)),
    );
    const items = [["", this.copy.selectLight]];
    if (this.mode === "bind") items.push(["__virtual__", this.copy.virtualLight]);
    for (const light of filtered) {
      const assigned = this.world.lights.filter((fixture) => fixture.entity_id === light.entity_id && (this.mode !== "bind" || fixture.id !== this.lightId))
        .map((fixture) => this.world.spaces.find((room) => room.id === fixture.room_id))
        .filter(Boolean).map((room) => this.roomName(room));
      const label = [lightingEntityType(light.entity_id, this.copy), light.name, light.entity_id, light.area, this.copy[light.state] || this.copy.unavailable,
        assigned.length ? `${this.copy.assignedTo}: ${[...new Set(assigned)].join(", ")}` : null].filter(Boolean).join(" · ");
      items.push([light.entity_id, label]);
    }
    const select = this.find(".plan-binding select");
    options(select, items, preferred);
    select.disabled = this.pending || this.loadingBindings || (this.mode === "connect-existing" && !filtered.length);
    this.updateBindingStatus();
  }

  updateBindingStatus() {
    if (this.loadingBindings || !this.bindingLights) return;
    const select = this.find(".plan-binding select");
    const entityId = select.value;
    select.disabled = this.pending || this.loadingBindings || (this.mode === "connect-existing" && select.options.length <= 1);
    this.find(".plan-binding [name=search]").disabled = this.pending || this.loadingBindings;
    const selected = this.bindingLights.find((light) => light.entity_id === entityId);
    const rooms = selected ? this.world.lights.filter((light) => light.entity_id === entityId)
      .map((light) => this.world.spaces.find((room) => room.id === light.room_id))
      .filter(Boolean).map((room) => this.roomName(room)) : [];
    if (selected && this.room.lamp.entity_id === entityId) {
      const bedroom = this.world.spaces.find((room) => room.id === this.room.id);
      if (bedroom) rooms.push(`${this.roomName(bedroom)} (${this.copy.lamp})`);
    }
    this.find(".binding-details").textContent = selected
      ? [lightingEntityType(selected.entity_id, this.copy), selected.name, selected.entity_id, selected.area, this.copy[selected.state] || this.copy.unavailable,
        rooms.length ? `${this.copy.assignedTo}: ${[...new Set(rooms)].join(", ")}` : null].filter(Boolean).join(" · ")
      : "";
    const duplicate = entityId && this.world.lights.some((light) => light.room_id === this.roomId && light.entity_id === entityId && (this.mode !== "bind" || light.id !== this.lightId));
    const noResults = select.options.length <= (this.mode === "bind" ? 2 : 1);
    this.find(".binding-status").textContent = duplicate ? this.copy.duplicate_room_light : noResults ? (this.bindingLights.length ? this.copy.noMatchingLights : this.copy.noLights) : "";
    this.find(".plan-binding button[type=submit]").disabled = this.pending || this.loadingBindings || Boolean(duplicate) || !entityId;
  }

  async bindFixture(event) {
    event.preventDefault();
    const adding = this.mode === "connect-existing";
    if (!this.bindingTargetIsCurrent()) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.bindingTarget = null;
      this.mode = "";
      this.refresh();
      return;
    }
    if ((!adding && (this.mode !== "bind" || !this.fixture)) || this.loadingBindings) return;
    const { entity } = event.currentTarget.elements;
    if (entity.disabled || (adding && !entity.value) || event.currentTarget.querySelector("button[type=submit]").disabled) return;
    const result = await this.request(adding ? "add_fixture" : "bind_fixture", adding
      ? { room_id: this.bindingTarget.roomId, x: 50, y: 50, entity_id: entity.value }
      : { light_id: this.bindingTarget.lightId, entity_id: entity.value === "__virtual__" ? null : entity.value });
    if (result) {
      if (adding) this.nextLightId = result.light_id;
      this.mode = "";
      this.refresh();
      this.find(adding ? "[data-plan-action=connect-existing]" : "[data-plan-action=bind]").focus();
    }
  }

  selectRoom(roomId, lightId, itemId) {
    this.bindingToken = (this.bindingToken ?? 0) + 1;
    this.loadingBindings = false;
    this.roomId = roomId;
    this.lightId = lightId;
    this.itemId = itemId;
    this.nextRoomId = null;
    this.nextLightId = null;
    this.nextItemId = null;
    this.mode = "";
    this.refresh();
  }

  clicked(event) {
    const button = event.target.closest("[data-plan-action]");
    if (!button || this.pending) return;
    if (["cancel", "edit-plan", "create-room", "move-space", "add-fixture", "move", "add-furniture", "move-furniture", "furniture-kind"].includes(button.dataset.planAction)) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
    }
    switch (button.dataset.planAction) {
      case "space": {
        const tile = button.closest(".plan-space");
        if (this.draft) {
          if (tile.dataset.id === this.roomId && event.detail) {
            const bounds = tile.getBoundingClientRect();
            this.setDraft((event.clientX - bounds.left) * 100 / bounds.width,
              (event.clientY - bounds.top) * 100 / bounds.height);
          }
          return;
        }
        if (this.mode === "move-space" && tile.dataset.id !== this.roomId) {
          this.moveAnchor = tile.dataset.id;
          this.refresh();
        } else if (this.mode !== "move-space") {
          this.selectRoom(tile.dataset.id);
        }
        return;
      }
      case "select-fixture":
        if (!this.draft) this.selectRoom(button.closest(".plan-space").dataset.id, button.dataset.id);
        return;
      case "select-furniture":
        if (!this.draft) this.selectRoom(button.closest(".plan-space").dataset.id, undefined, button.dataset.id);
        return;
      case "drag-object":
        return;
      case "view-plan":
        if (this.preview && !this.preview.occupied) this.revealRoom(".preview-door");
        this.find(".map-scroll").focus({ preventScroll: true });
        this.find(".map-scroll").scrollIntoView({ block: "nearest" });
        return;
      case "edit-plan":
        this.editing = !this.editing;
        this.mode = "";
        break;
      case "create-room":
        this.mode = "create-room";
        break;
      case "move-space": {
        const form = this.find(".plan-add-room");
        this.mode = "move-space";
        this.moveOrigin = this.world.spaces.find(({ id }) => id === this.roomId);
        const door = this.world.doors.find(({ rooms }) => rooms.includes(this.roomId));
        this.moveAnchor = door.rooms.find((id) => id !== this.roomId);
        const anchor = this.world.spaces.find(({ id }) => id === this.moveAnchor);
        if (door.axis === "vertical") {
          form.elements.side.value = this.moveOrigin.x < anchor.x ? "west" : "east";
          form.elements.offset.value = this.moveOrigin.y - anchor.y;
        } else {
          form.elements.side.value = this.moveOrigin.y < anchor.y ? "north" : "south";
          form.elements.offset.value = this.moveOrigin.x - anchor.x;
        }
        break;
      }
      case "offset-down":
      case "offset-up": {
        const input = this.find("[name=offset]");
        input.stepUp(Number(button.dataset.offset));
        break;
      }
      case "add-fixture":
        this.beginPlacement("add");
        return;
      case "move":
        if (this.fixture) this.beginPlacement("move");
        return;
      case "add-furniture":
        this.mode = this.mode === "furniture-picker" ? "" : "furniture-picker";
        this.refresh();
        if (this.mode) this.find(".furniture-option")?.focus();
        return;
      case "furniture-kind":
        this.beginPlacement("add-furniture", button.dataset.kind);
        return;
      case "move-furniture":
        if (this.furniture) this.beginPlacement("move-furniture", this.furniture.kind);
        return;
      case "toggle":
        if (this.fixture)
          void this.request("set_fixture", {
            light_id: this.fixture.id,
            entity_id: this.fixture.entity_id,
            on: this.fixture.state !== "on",
          });
        return;
      case "enter-room":
        this.openRoom(this.roomId);
        return;
      case "remove-space":
        if (window.confirm(this.copy.confirmRoom))
          void this.request("remove_space", { room_id: this.roomId });
        return;
      case "remove-fixture":
        void this.removeObject(false);
        return;
      case "remove-furniture":
        void this.removeObject(true);
        return;
      case "remove-placement":
        void this.removeObject(Boolean(this.draft?.kind));
        return;
      case "connect-existing":
        void this.showBindings("connect-existing");
        return;
      case "bind":
        if (this.fixture) {
          this.editing = true;
          void this.showBindings();
        }
        return;
      case "cancel": {
        const placing = Boolean(this.draft);
        const startAction = {
          "create-room": "create-room",
          "move-space": "move-space",
          add: "add-fixture",
          move: "move",
          bind: "bind",
          "connect-existing": "connect-existing",
        }[this.mode];
        this.draft = null;
        this.mode = "";
        this.refresh();
        if (placing) this.focusObject();
        else this.find(`[data-plan-action="${startAction}"]`)?.focus({ preventScroll: true });
        return;
      }
    }
    this.refresh();
  }
}
