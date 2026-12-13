import { drawSprite, scenePositions } from "./room-art.js";
import { themeFor } from "./themes.js";
import { lightPool } from "./lighting.js";

export const planLayout = `
  <section class="floor-plan" hidden>
    <div class="plan-navigation" hidden>
      <div class="plan-room-picker">
        <label for="plan-room-list" data-plan-text="selectRoom"></label>
        <select id="plan-room-list" class="plan-room-list"></select>
      </div>
      <button class="open-room" type="button" data-plan-action="open-room" data-plan-text="openRoom"></button>
      <button class="create-room" type="button" data-plan-action="create-room" data-plan-text="addRoom"></button>
    </div>
    <div class="plan-toolbar" hidden>
      <h2 class="selected-room"></h2>
      <form class="plan-add-room" hidden>
        <label><span data-plan-text="roomType"></span><select name="kind"></select></label>
        <label><span data-plan-text="sharedWall"></span><select name="side"></select></label>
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
        <div class="fixture-row">
          <label><span data-plan-text="ceilingLights"></span><select class="fixture-list"></select></label>
          <button type="button" data-plan-action="add-fixture" data-plan-text="addCeiling"></button>
        </div>
        <div class="fixture-controls" hidden>
          <span class="fixture-state" role="status"></span>
          <button type="button" data-plan-action="toggle"></button>
          <button type="button" data-plan-action="move" data-plan-text="moveLight"></button>
          <button type="button" data-plan-action="bind" data-plan-text="lightBinding"></button>
          <button class="danger" type="button" data-plan-action="remove-fixture" data-plan-text="removeFixture"></button>
        </div>
      </section>
      <form class="plan-placement" hidden>
        <p data-plan-text="placeLight"></p>
        <button type="button" data-plan-action="view-plan" data-plan-text="viewPlan"></button>
        <label><span data-plan-text="horizontal"></span><input type="number" name="x" min="10" max="90" required></label>
        <label><span data-plan-text="vertical"></span><input type="number" name="y" min="10" max="90" required></label>
        <button type="submit" data-plan-text="apply"></button>
        <button type="button" data-plan-action="cancel" data-plan-text="cancel"></button>
      </form>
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
    <div class="map-card">
      <p class="plan-summary" aria-live="polite"></p>
      <div class="map-scroll" tabindex="0"><div class="apartment-map"></div></div>
    </div>
  </section>
`;

const kinds = ["living", "bathroom", "bedroom", "kitchen", "hallway"];
const sides = ["north", "east", "south", "west"];
const limit = (percent) => Math.max(10, Math.min(90, Math.round(percent)));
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
    this.find(".plan-add-room").addEventListener("change", () => this.refresh());
    this.find(".plan-room-list").addEventListener("change", (event) => {
      if (!this.pending) this.selectRoom(event.currentTarget.value);
    });
    this.find(".plan-rename-room").addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = event.currentTarget.elements.roomName.value.trim();
      if (name && await this.request("rename_space", { room_id: this.roomId, name })) this.refresh();
    });
    this.find(".plan-placement").addEventListener("input", (event) => {
      const { x, y } = event.currentTarget.elements;
      if (this.draftTargetIsCurrent() && x.validity.valid && y.validity.valid && Number.isFinite(x.valueAsNumber) && Number.isFinite(y.valueAsNumber)) {
        this.draft.x = x.valueAsNumber;
        this.draft.y = y.valueAsNumber;
        this.renderMap();
      }
    });
    this.find(".plan-placement").addEventListener("submit", (event) => {
      event.preventDefault();
      const { x, y } = event.currentTarget.elements;
      this.placeFixture(x.valueAsNumber, y.valueAsNumber);
    });
    this.find(".plan-binding").addEventListener("submit", (event) =>
      this.bindFixture(event),
    );
    this.find(".plan-binding [name=search]").addEventListener("input", () => this.updateBindingOptions());
    this.find(".plan-binding [name=entity]").addEventListener("change", () => this.updateBindingStatus());
    this.find(".fixture-list").addEventListener("change", (event) => {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.lightId = event.currentTarget.value;
      this.mode = "";
      this.refresh();
    });
    root.addEventListener("click", (event) => this.clicked(event));
  }

  get fixture() {
    return this.world?.lights.find((light) => light.id === this.lightId);
  }

  update(room, copy, pending, visible, editing) {
    this.room = room;
    this.world = room?.apartment;
    this.copy = copy;
    this.pending = pending;
    if (editing !== this.editing) {
      this.editing = editing;
      this.mode = "";
      this.draft = null;
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.mapRoomId = null;
      this.root.dataset.editing = String(editing);
      this.find(".plan-navigation").hidden = !editing;
      this.find(".plan-toolbar").hidden = !editing;
    }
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
    if (!fixtures.some(({ id }) => id === this.lightId))
      this.lightId = fixtures[0]?.id;
    const current = this.fixture;
    if (["add", "move"].includes(this.mode) && !this.draftTargetIsCurrent()) {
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
    this.find(".selected-room").textContent = this.roomName(selected);
    const roomList = this.find(".plan-room-list");
    options(
      roomList,
      world.spaces.map((space) => [space.id, this.roomName(space)]),
      selected.id,
    );
    roomList.disabled = this.pending;
    const protectedRoom = selected.id === this.room.id;
    const connected = world.doors.filter((door) => door.rooms.includes(selected.id)).length > 1;
    this.find(".remove-room-reason").textContent = protectedRoom ? copy.protectedRoom : connected ? copy.room_connects_spaces : "";
    this.find(".remove-room").disabled = this.pending || protectedRoom || connected;
    const nameInput = this.find("[name=roomName]");
    if (this.nameRoomId !== selected.id || (this.nameValue !== selected.name && this.root.getRootNode().activeElement !== nameInput)) {
      nameInput.value = this.roomName(selected);
      this.nameRoomId = selected.id;
      this.nameValue = selected.name;
    }
    nameInput.disabled = this.pending;
    this.find(".plan-add-room").hidden = this.mode !== "create-room";
    this.find(".create-room").disabled = this.pending;
    for (const action of ["open-room", "remove-fixture"]) {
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
      fixtures.map((light, index) => [
        light.id,
        `${copy.ceilingLight} ${index + 1}${light.name ? " · " + light.name : ""}`,
      ]),
      this.lightId,
    );
    this.find(".fixture-list").disabled = !fixtures.length || this.pending;
    this.find(".fixture-list").closest("label").hidden = fixtures.length === 0;
    this.find(".fixture-controls").hidden = !current;
    if (current) {
      this.find(".fixture-state").textContent =
        `${copy[current.state]} · ${current.name ?? copy.virtualLight}`;
      const toggle = this.find("[data-plan-action=toggle]");
      toggle.textContent =
        copy[current.state === "on" ? "turnOffCeiling" : "turnOnCeiling"];
      toggle.disabled = this.pending || current.state === "unavailable";
    }
    this.find(".plan-placement").hidden = !["add", "move"].includes(this.mode);
    this.find(".plan-binding").hidden = !["bind", "connect-existing"].includes(this.mode) || (this.mode === "bind" && !current);
    for (const button of this.root.querySelectorAll(
      "form button[type=submit], [data-plan-action=add-fixture], [data-plan-action=connect-existing], [data-plan-action=move], [data-plan-action=bind]",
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
    this.preview = this.mode === "create-room" ? this.roomPreview(selected) : null;
    this.find(".room-preview-status").textContent = this.preview?.occupied ? copy.room_overlap : this.preview ? copy.previewRoom : "";
    this.find(".plan-add-room button[type=submit]").disabled = this.pending || !this.preview || this.preview.occupied;
    this.renderMap();
    if (this.editing && this.mapRoomId !== selected.id) {
      this.mapRoomId = selected.id;
      this.revealRoom();
    }
    if (addedRoom) {
      this.focusRoom(selected.id);
    }
  }

  focusRoom(roomId) {
    this.find(`.plan-space[data-id="${CSS.escape(roomId)}"] .space-hit`)
      ?.focus({ preventScroll: true });
  }

  revealRoom() {
    const scroll = this.find(".map-scroll");
    const room = this.find('.plan-space[data-selected="true"]').getBoundingClientRect();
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

  roomPreview(anchor) {
    const kind = this.find("[name=kind]").value;
    const side = this.find("[name=side]").value;
    const [width, height] = this.world.room_sizes[kind];
    const x = anchor.x + (side === "east" ? anchor.width : side === "west" ? -width : 0);
    const y = anchor.y + (side === "south" ? anchor.height : side === "north" ? -height : 0);
    const occupied = this.world.spaces.some((room) => x < room.x + room.width && room.x < x + width && y < room.y + room.height && room.y < y + height);
    const vertical = side === "east" || side === "west";
    return { x, y, width, height, occupied, kind, door: vertical
      ? { x: Math.max(anchor.x, x), y: anchor.y + Math.min(anchor.height, height) / 2, axis: "vertical" }
      : { x: anchor.x + Math.min(anchor.width, width) / 2, y: Math.max(anchor.y, y), axis: "horizontal" } };
  }

  renderMap() {
    const { world, room } = this;
    const map = this.find(".apartment-map");
    const signature = JSON.stringify([
      world,
      room.lamp,
      room.chair.spot,
      room.resident.activity,
      room.book.trace?.location,
      this.roomId,
      this.lightId,
      this.mode,
      this.editing,
      this.copy.apartment,
      this.pending,
      this.preview,
      this.draft,
    ]);
    if (this.mapSignature === signature) return;
    this.mapSignature = signature;
    const focused = this.root.getRootNode().activeElement?.dataset.planKey;
    const bounds = this.preview && !this.preview.occupied ? [...world.spaces, this.preview] : world.spaces;
    const minX = Math.min(...bounds.map(({ x }) => x));
    const minY = Math.min(...bounds.map(({ y }) => y));
    const width =
      Math.max(...bounds.map((space) => space.x + space.width)) - minX;
    const height =
      Math.max(...bounds.map((space) => space.y + space.height)) - minY;
    map.style.aspectRatio = `${width} / ${height}`;
    map.style.setProperty("--plan-ratio", width / height);
    map.style.minWidth = this.editing ? `${width * 51}px` : "";
    map.dataset.mode = this.mode;
    const palette = themeFor(world.theme);
    map.dataset.theme = palette.id;
    for (const key of ["wall", "trim", "floor", "accent"]) {
      map.style.setProperty(`--plan-${key}`, palette[key]);
    }

    const tiles = world.spaces.map((space) => {
      const tile = element("div", "plan-space");
      tile.dataset.id = space.id;
      tile.dataset.kind = space.kind;
      tile.dataset.lit = String(space.lit);
      tile.dataset.lampOn = String(space.id === room.id && room.lamp.state === "on");
      tile.dataset.selected = String(this.editing && this.roomId === space.id);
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
      if (this.editing) hit.setAttribute("aria-pressed", String(this.roomId === space.id));
      const label = element("span", "space-name");
      label.textContent = this.roomName(space);
      hit.setAttribute("aria-label", label.textContent);
      hit.append(label);
      if (space.id === "home") {
        const positions = scenePositions("overview", room);
        for (const [prop, sprite] of [
          ["chair", "chair"],
          ["book", "book"],
          [
            "resident",
            room.resident.activity === "sleep" ? "sleep" : "resident",
          ],
        ]) {
          const canvas = element("canvas", `map-prop map-${prop}`);
          canvas.setAttribute("aria-hidden", "true");
          position(canvas, ...positions[prop]);
          tile.append(canvas);
          void drawSprite(canvas, "overview", sprite);
        }
        const marker = element("span", "space-mori");
        const activity = this.copy[room.resident.activity + "Activity"];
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
        if (fixture.state === "on" && !(this.mode === "move" && this.draft?.lightId === fixture.id)) tile.append(lightPool(fixture));
      }
      if (this.draft && this.draft.roomId === space.id) {
        tile.append(lightPool(this.draft, false, true));
        const draftMarker = element("span", "ceiling-marker draft-marker");
        draftMarker.setAttribute("aria-hidden", "true");
        position(draftMarker, this.draft.x, this.draft.y);
        tile.append(draftMarker);
      }
      tile.append(hit);
      for (const fixture of lights) {
        const marker = element(this.editing ? "button" : "span", "ceiling-marker");
        marker.dataset.state = fixture.state;
        position(marker, fixture.x, fixture.y);
        if (this.editing) {
          marker.type = "button";
          marker.disabled = this.pending;
          marker.dataset.planAction = "select-fixture";
          marker.dataset.planKey = `light-${fixture.id}`;
          marker.dataset.id = fixture.id;
          marker.setAttribute(
            "aria-label",
            `${fixture.name ?? this.copy.ceilingLight} · ${this.copy[fixture.state]}`,
          );
          marker.setAttribute("aria-pressed", String(fixture.id === this.lightId));
        } else {
          marker.setAttribute("aria-hidden", "true");
        }
        tile.append(marker);
      }
      return tile;
    });
    if (this.preview && !this.preview.occupied) {
      const preview = element("div", "plan-preview");
      position(preview, ((this.preview.x - minX) / width) * 100, ((this.preview.y - minY) / height) * 100);
      preview.style.width = `${this.preview.width / width * 100}%`;
      preview.style.height = `${this.preview.height / height * 100}%`;
      preview.textContent = this.copy[this.preview.kind];
      preview.setAttribute("aria-hidden", "true");
      tiles.push(preview);
    }
    const doors = this.preview && !this.preview.occupied ? [...world.doors, { ...this.preview.door, preview: true }] : world.doors;
    const openings = doors.map((door) => {
      const node = element("span", "shared-door");
      node.dataset.axis = door.axis;
      if (door.preview) node.classList.add("preview-door");
      position(
        node,
        ((door.x - minX) / width) * 100,
        ((door.y - minY) / height) * 100,
      );
      node.style.setProperty(
        "--door-size",
        `${66 / (door.axis === "vertical" ? height : width)}%`,
      );
      node.setAttribute("aria-hidden", "true");
      return node;
    });
    const hall = world.spaces.find(({ id }) => id === "hall");
    const hallBelow =
      hall &&
      (world.doors.some(
        ({ x, y, rooms }) =>
          rooms.includes("hall") && y === hall.y + hall.height && x > hall.x,
      ) ||
        (this.roomId === hall.id &&
          this.preview &&
          !this.preview.occupied &&
          this.preview.door.y === hall.y + hall.height &&
          this.preview.door.axis === "horizontal"));
    if (hall && !hallBelow) {
      const entrance = element("span", "apartment-entry");
      position(
        entrance,
        ((hall.x + hall.width / 2 - minX) / width) * 100,
        ((hall.y + hall.height - minY) / height) * 100,
      );
      entrance.style.width = `${65 / width}%`;
      entrance.setAttribute("aria-hidden", "true");
      openings.push(entrance);
    }
    map.replaceChildren(...tiles, ...openings);
    if (focused)
      [...map.querySelectorAll("[data-plan-key]")]
        .find((node) => node.dataset.planKey === focused)
        ?.focus({ preventScroll: true });
  }

  async addRoom(event) {
    event.preventDefault();
    if (this.mode !== "create-room" || this.preview?.occupied) return;
    const { kind, side } = event.currentTarget.elements;
    const result = await this.request("add_space", {
      anchor: this.roomId,
      kind: kind.value,
      side: side.value,
    });
    if (!result) return;
    this.nextRoomId = result.room_id;
    this.lightId = null;
    this.mode = "";
    this.refresh();
  }

  draftTargetIsCurrent() {
    const draft = this.draft;
    if (!draft || this.mode !== draft.mode || this.roomId !== draft.roomId || !this.world?.spaces.some((room) => room.id === draft.roomId)) return false;
    if (draft.mode !== "move") return true;
    const light = this.world.lights.find((item) => item.id === draft.lightId);
    return Boolean(light && light.room_id === draft.roomId && this.lightId === draft.lightId && light.x === draft.originalX && light.y === draft.originalY);
  }

  setDraft(x, y) {
    if (!this.draftTargetIsCurrent()) return;
    this.draft.x = limit(x);
    this.draft.y = limit(y);
    const inputs = this.find(".plan-placement").elements;
    inputs.x.value = this.draft.x;
    inputs.y.value = this.draft.y;
    this.renderMap();
  }

  async placeFixture(x, y) {
    if (!this.draftTargetIsCurrent() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const draft = this.draft;
    const moving = draft.mode === "move";
    const result = await this.request(moving ? "move_fixture" : "add_fixture", {
      ...(moving ? { light_id: draft.lightId, expected_x: draft.originalX, expected_y: draft.originalY } : { room_id: draft.roomId }),
      x: limit(x), y: limit(y),
    });
    if (!result) return;
    if (!moving) this.nextLightId = result.light_id;
    this.draft = null;
    this.mode = "";
    this.refresh();
    this.find(".fixture-list").focus();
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
      [name, entity_id, area].some((value) => value?.toLocaleLowerCase().includes(query)),
    );
    const items = [["", this.copy.selectLight]];
    if (this.mode === "bind") items.push(["__virtual__", this.copy.virtualLight]);
    for (const light of filtered) {
      const assigned = this.world.lights.filter((fixture) => fixture.entity_id === light.entity_id && (this.mode !== "bind" || fixture.id !== this.lightId))
        .map((fixture) => this.world.spaces.find((room) => room.id === fixture.room_id))
        .filter(Boolean).map((room) => this.roomName(room));
      const label = [light.name, light.entity_id, light.area, this.copy[light.state] || this.copy.unavailable,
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
      ? [selected.name, selected.entity_id, selected.area, this.copy[selected.state] || this.copy.unavailable,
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

  selectRoom(roomId, lightId) {
    this.bindingToken = (this.bindingToken ?? 0) + 1;
    this.loadingBindings = false;
    this.roomId = roomId;
    this.lightId = lightId;
    this.nextRoomId = null;
    this.nextLightId = null;
    this.mode = "";
    this.refresh();
  }

  clicked(event) {
    const button = event.target.closest("[data-plan-action]");
    if (!button || this.pending) return;
    if (["cancel", "create-room", "add-fixture", "move"].includes(button.dataset.planAction)) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
    }
    switch (button.dataset.planAction) {
      case "space": {
        const tile = button.closest(".plan-space");
        if (!this.editing) {
          this.openRoom(tile.dataset.id);
          return;
        }
        if (
          tile.dataset.id === this.roomId &&
          (this.mode === "add" || this.mode === "move")
        ) {
          if (event.detail === 0) return;
          const bounds = tile.getBoundingClientRect();
          this.setDraft(
            ((event.clientX - bounds.left) * 100) / bounds.width,
            ((event.clientY - bounds.top) * 100) / bounds.height,
          );
          return;
        }
        this.selectRoom(tile.dataset.id, this.lightId);
        return;
      }
      case "select-fixture":
        this.selectRoom(button.closest(".plan-space").dataset.id, button.dataset.id);
        return;
      case "view-plan":
        this.find(".map-scroll").focus();
        this.find(".map-scroll").scrollIntoView({ block: "nearest" });
        return;
      case "create-room":
        this.mode = "create-room";
        break;
      case "add-fixture":
      case "move": {
        this.mode = button.dataset.planAction === "move" ? "move" : "add";
        const { x, y } = this.find(".plan-placement").elements;
        x.value = this.mode === "move" ? this.fixture.x : 50;
        y.value = this.mode === "move" ? this.fixture.y : 50;
        this.draft = { mode: this.mode, roomId: this.roomId, lightId: this.mode === "move" ? this.lightId : null,
          originalX: this.mode === "move" ? this.fixture.x : null, originalY: this.mode === "move" ? this.fixture.y : null,
          x: Number(x.value), y: Number(y.value),
          brightness: this.mode === "move" ? this.fixture.brightness : null,
          rgb_color: this.mode === "move" ? this.fixture.rgb_color : null };
        break;
      }
      case "toggle":
        if (this.fixture)
          void this.request("set_fixture", {
            light_id: this.fixture.id,
            entity_id: this.fixture.entity_id,
            on: this.fixture.state !== "on",
          });
        return;
      case "open-room":
        this.openRoom(this.roomId);
        return;
      case "remove-space":
        if (window.confirm(this.copy.confirmRoom))
          void this.request("remove_space", { room_id: this.roomId });
        return;
      case "remove-fixture":
        if (this.fixture && window.confirm(this.copy.confirmFixture)) {
          this.mode = "";
          void this.request("remove_fixture", { light_id: this.lightId });
        }
        return;
      case "connect-existing":
        void this.showBindings("connect-existing");
        return;
      case "bind":
        if (this.fixture) void this.showBindings();
        return;
      case "cancel":
        this.draft = null;
        this.mode = "";
        break;
    }
    this.refresh();
  }
}
