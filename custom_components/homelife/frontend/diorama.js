import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";
import { lightingEntityType } from "./lighting.js";

export const dioramaLayout = `
  <section class="diorama-workspace">
    <div class="diorama-main">
      <div class="diorama-stage">
        <canvas aria-hidden="true"></canvas>
        <div class="diorama-weather">
          <span class="weather-indicator" aria-hidden="true"></span>
          <div>
            <strong class="weather-current"></strong>
            <span class="weather-place"></span>
          </div>
        </div>
        <span class="diorama-hint" data-text="dioramaOrbitHint"></span>
        <span class="diorama-room-badge" hidden></span>
        <div class="diorama-book-reason" role="status" hidden></div>
        <div class="diorama-live-status" aria-live="polite" hidden></div>
        <div class="diorama-camera-bar">
          <button type="button" data-diorama-action="top-view" data-diorama-text="topView" aria-pressed="false"></button>
          <button type="button" data-diorama-action="whole-home" data-diorama-text="wholeHome" hidden></button>
          <button type="button" data-diorama-action="reset-view" data-diorama-text="frontView"></button>
        </div>
        <p class="diorama-fallback" data-text="dioramaUnavailable" hidden></p>
      </div>
      <div class="diorama-summary-bar" hidden>
        <p class="plan-summary" aria-live="polite"></p>
      </div>
    </div>
    <aside class="diorama-sidebar">
      <div class="sidebar-room-bar">
        <label for="diorama-room" data-text="dioramaRoom"></label>
        <div class="room-select-row">
          <select id="diorama-room"></select>
          <button type="button" data-diorama-action="focus-room"></button>
        </div>
      </div>
      <div class="edit-tabs" role="tablist">
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="objects" data-diorama-text="editTabObjects" aria-selected="true"></button>
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="rooms" data-diorama-text="editTabRooms" aria-selected="false"></button>
        <button type="button" role="tab" data-diorama-action="edit-tab" data-edit-tab="settings" data-diorama-text="editTabSettings" aria-selected="false"></button>
      </div>
      <div class="edit-panel" data-edit-panel="objects">
        <form class="plan-placement" hidden>
          <p class="placement-hint"></p>
          <label class="placement-room" hidden><span data-diorama-text="targetRoom"></span><select name="targetRoom"></select></label>
          <details class="placement-coordinates">
            <summary data-diorama-text="positionCoordinates"></summary>
            <div>
              <label><span data-diorama-text="horizontal"></span><input type="number" name="x" min="10" max="90" required></label>
              <label><span data-diorama-text="vertical"></span><input type="number" name="y" min="10" max="90" required></label>
            </div>
          </details>
          <div class="placement-actions">
            <button class="confirm-placement" type="submit" data-diorama-text="placeObject"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
            <button class="danger" type="button" data-diorama-action="remove-placement" data-diorama-text="deleteObject" hidden></button>
          </div>
        </form>
        <form class="opening-placement" hidden>
          <p class="placement-hint" data-diorama-text="placeOpeningHint"></p>
          <p class="opening-status" role="status"></p>
          <div class="opening-selects">
            <label><span data-diorama-text="targetRoom"></span><select name="room"></select></label>
            <label><span data-diorama-text="wallSide"></span><select name="side"></select></label>
            <label><span data-diorama-text="wallSlot"></span><select name="offset"></select></label>
          </div>
          <div class="placement-actions">
            <button class="confirm-placement" type="submit" data-diorama-text="placeObject"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
          </div>
        </form>
        <div class="object-inspector" hidden>
          <div class="inspector-head">
            <strong class="object-name"></strong>
          </div>
          <div class="inspector-ha-slot"></div>
          <div class="object-actions">
            <button type="button" data-diorama-action="toggle"></button>
            <button type="button" data-diorama-action="bind" data-diorama-text="lightBinding"></button>
            <button type="button" data-diorama-action="move" data-diorama-text="moveLight"></button>
            <button type="button" data-diorama-action="move-furniture" data-diorama-text="moveFurniture"></button>
            <button class="danger" type="button" data-diorama-action="remove-fixture" data-diorama-text="removeFixture"></button>
            <button class="danger" type="button" data-diorama-action="remove-furniture" data-diorama-text="removeFurniture"></button>
            <button class="danger" type="button" data-diorama-action="remove-opening" data-diorama-text="removeOpening"></button>
          </div>
        </div>
        <p class="inspector-empty" data-diorama-text="inspectorEmpty" hidden></p>
        <form class="plan-binding" hidden>
          <label><span data-diorama-text="searchLights"></span><input name="search" type="search" autocomplete="off"></label>
          <label><span data-diorama-text="choose"></span><select name="entity"></select></label>
          <p class="binding-details"></p>
          <p class="binding-status" role="status"></p>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="apply"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
          </div>
        </form>
        <div class="furniture-picker" hidden>
          <div class="furniture-picker-head">
            <strong data-diorama-text="chooseFurniture"></strong>
            <div class="furniture-tabs" role="tablist">
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="lighting" data-diorama-text="catLighting"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="furniture" data-diorama-text="catFurniture"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="appliances" data-diorama-text="catAppliances"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="props" data-diorama-text="catProps"></button>
              <button type="button" role="tab" data-diorama-action="picker-tab" data-category="openings" data-diorama-text="catOpenings"></button>
            </div>
          </div>
          <div class="furniture-options"></div>
        </div>
        <section class="room-lighting">
          <h2 data-text="ceilingLights"></h2>
          <div class="fixture-switches"></div>
          <p class="no-fixtures" data-text="noFixtures"></p>
          <button class="connect-existing" type="button" data-diorama-action="connect-existing" data-diorama-text="connectExisting"></button>
        </section>
      </div>
      <div class="edit-panel" data-edit-panel="rooms" hidden>
        <div class="plan-navigation">
          <button type="button" data-diorama-action="create-room" data-diorama-text="addRoom"></button>
          <button type="button" data-diorama-action="move-space" data-diorama-text="moveRoom"></button>
        </div>
        <form class="plan-add-room" hidden>
          <label class="room-kind"><span data-diorama-text="roomType"></span><select name="kind"></select></label>
          <div class="room-size-inputs">
            <label><span data-diorama-text="roomWidth"></span><input type="number" name="roomWidth" min="1" max="6" value="3" required></label>
            <label><span data-diorama-text="roomHeight"></span><input type="number" name="roomHeight" min="1" max="6" value="3" required></label>
          </div>
          <label class="room-anchor" hidden><span data-diorama-text="anchorRoom"></span><select name="anchor"></select></label>
          <label><span data-diorama-text="sharedWall"></span><select name="side"></select></label>
          <div class="room-offset" hidden>
            <label for="room-offset" data-diorama-text="wallOffset"></label>
            <div class="offset-buttons">
              <button type="button" data-diorama-action="offset-down" data-offset="-1" data-diorama-label="offsetDown">−</button>
              <input id="room-offset" type="number" name="offset" value="0" required>
              <button type="button" data-diorama-action="offset-up" data-offset="1" data-diorama-label="offsetUp">+</button>
            </div>
          </div>
          <p class="room-preview-status" role="status"></p>
          <div class="placement-actions">
            <button type="submit" data-diorama-text="saveRoom"></button>
            <button type="button" data-diorama-action="cancel" data-diorama-text="cancel"></button>
          </div>
        </form>
        <form class="plan-resize-room">
          <strong data-diorama-text="roomSizeSection"></strong>
          <div class="room-size-inputs">
            <label><span data-diorama-text="roomWidth"></span><input type="number" name="width" min="1" max="6" required></label>
            <label><span data-diorama-text="roomHeight"></span><input type="number" name="height" min="1" max="6" required></label>
          </div>
          <button type="submit" data-diorama-text="resizeRoom"></button>
        </form>
        <form class="plan-rename-room">
          <label><span data-diorama-text="roomName"></span><input name="roomName" maxlength="60" required></label>
          <button type="submit" data-diorama-text="renameRoom"></button>
        </form>
        <p class="remove-room-reason" role="status"></p>
        <button class="danger remove-room" type="button" data-diorama-action="remove-space" data-diorama-text="removeRoom"></button>
      </div>
      <div class="edit-panel" data-edit-panel="settings" hidden>
        <div class="diorama-source">
          <label for="diorama-source" data-text="weatherSource"></label>
          <select id="diorama-source"></select>
        </div>
        <section class="bedroom-card" hidden>
          <div class="lamp-controls">
            <div class="device">
              <i aria-hidden="true"></i>
              <div><strong data-text="lamp"></strong><span class="lamp-state"></span></div>
            </div>
            <button class="connection" type="button" data-diorama-action="lights"></button>
            <button class="lamp-toggle" type="button" data-diorama-action="lamp" hidden></button>
          </div>
          <div class="bedroom-row">
            <button type="button" class="move-chair" data-diorama-action="move-chair"></button>
            <button type="button" class="book-btn" data-diorama-action="book" aria-expanded="false"></button>
          </div>
          <p class="resident-status"></p>
          <p class="tutorial-hint" aria-live="polite" hidden></p>
        </section>
      </div>
    </aside>
  </section>
`;

const kinds = ["living", "bathroom", "bedroom", "kitchen", "hallway"];
const sides = ["north", "east", "south", "west"];
const OBJECT_CATEGORIES = {
  lighting: ["ceiling_light", "floor_lamp"],
  furniture: [
    "chair", "bed", "sofa", "desk", "table", "dining_table",
    "bookcase", "dresser", "console", "side_table",
  ],
  appliances: [
    "tv", "fridge", "kitchen_counter", "air_conditioner",
    "air_purifier", "washer", "bathtub",
  ],
  props: ["plant", "rug", "runner_rug"],
  openings: ["window", "patio_door", "entry_door", "door"],
};

const OBJECT_SVG = {
  ceiling_light: '<path d="M12 3v5M6.5 13a5.5 5.5 0 0 1 11 0h-11zM9 16.5l-1 2.5M12 16.5v3M15 16.5l1 2.5"/>',
  chair: '<rect x="5" y="4" width="14" height="8" rx="2"/><rect x="4" y="10" width="16" height="8" rx="2"/><path d="M6 18v2M18 18v2"/>',
  bed: '<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="5" y="6" width="6" height="4" rx="1"/><rect x="13" y="6" width="6" height="4" rx="1"/><path d="M3 12h18"/>',
  table: '<rect x="4" y="6" width="16" height="4" rx="1"/><path d="M6 10v9M18 10v9"/>',
  desk: '<rect x="3" y="8" width="18" height="3" rx="1"/><path d="M5 11v9M19 11v9"/><rect x="12" y="4" width="6" height="4" rx="0.5"/>',
  dining_table: '<ellipse cx="12" cy="11" rx="7" ry="4"/><path d="M12 15v5M8 20h8M3 9v5M21 9v5"/>',
  console: '<rect x="4" y="8" width="16" height="9" rx="1"/><path d="M4 12h16M7 17v3M17 17v3"/>',
  sofa: '<rect x="3" y="7" width="18" height="5" rx="2"/><rect x="2" y="10" width="20" height="7" rx="2"/><path d="M5 17v2M19 17v2"/>',
  bookcase: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 9h16M4 15h16M9 4v5M14 10v5"/>',
  plant: '<path d="M8 14h8l-1 6H9z"/><path d="M12 14V7M12 10c-3 0-5-2-5-4 3 0 5 1 5 4M12 11c3 0 5-2 5-4-3 0-5 1-5 4"/>',
  floor_lamp: '<path d="M8 4h8l1.5 5h-11zM12 9v11M9 20h6"/>',
  dresser: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 10h16M4 15h16M11 7h2M11 12.5h2M11 17.5h2"/>',
  rug: '<rect x="3" y="6" width="18" height="12" rx="2"/><rect x="6" y="9" width="12" height="6" rx="1"/>',
  runner_rug: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><rect x="8.5" y="6" width="7" height="12" rx="1"/>',
  side_table: '<circle cx="12" cy="8" r="5"/><path d="M12 13v7M8 20h8"/>',
  fridge: '<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M6 10h12M15 6v2M15 13v4"/>',
  kitchen_counter: '<rect x="3" y="11" width="18" height="9" rx="1"/><path d="M3 11h18M8 5h4v3H8zM16 11V8h2"/>',
  tv: '<rect x="3" y="5" width="18" height="10" rx="1.5"/><path d="M9 18h6M12 15v3"/>',
  air_conditioner: '<rect x="7" y="3" width="10" height="18" rx="1.5"/><path d="M9 7h6M9 10h6M14 16h1"/>',
  air_purifier: '<rect x="7" y="5" width="10" height="15" rx="4"/><path d="M7 14h10M10 8h4"/>',
  washer: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><circle cx="12" cy="13" r="4.2"/><path d="M7 7h10"/>',
  bathtub: '<rect x="3" y="9" width="18" height="8" rx="2"/><path d="M5 17l-1 3M19 17l1 3M6 9V6h2"/>',
  window: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M12 5v14M4 12h16"/>',
  patio_door: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M12 3v18M9 12h1M14 12h1"/>',
  entry_door: '<rect x="6" y="3" width="12" height="18" rx="1"/><circle cx="15" cy="12" r="1"/>',
  door: '<rect x="6" y="3" width="12" height="18" rx="1"/><path d="M12 12h3"/>',
};

const hasWeather = (state) => state && !["unknown", "unavailable", ""].includes(state.state);

export function chooseWeather(states, preference) {
  const entities = Object.keys(states ?? {}).filter((id) => id.startsWith("weather.")).sort();
  const id = preference ?? entities.find((candidate) => hasWeather(states[candidate])) ?? entities[0];
  return { entities, id, state: states?.[id] };
}

function options(select, items, preferred) {
  const desired = preferred ?? select.value;
  const sig = JSON.stringify(items);
  if (sig !== select.dataset.items) {
    select.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
    select.dataset.items = sig;
    if (items.some(([value]) => value === desired)) select.value = desired;
  } else if (preferred !== undefined && select.value !== desired) {
    select.value = desired;
  }
}

function furnitureIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("furniture-icon");
  svg.innerHTML = OBJECT_SVG[kind] ?? OBJECT_SVG.chair;
  return svg;
}

function validSlotsForKind(world, kind) {
  if (!world?.spaces?.length || !kind) return [];
  const wallCell = (sp, side, offset) => {
    if (side === "north") return { axis: "horizontal", fixed: sp.y, along: sp.x + offset };
    if (side === "south") return { axis: "horizontal", fixed: sp.y + sp.height, along: sp.x + offset };
    if (side === "west") return { axis: "vertical", fixed: sp.x, along: sp.y + offset };
    return { axis: "vertical", fixed: sp.x + sp.width, along: sp.y + offset };
  };
  const isShared = (cell) => {
    if (cell.axis === "horizontal") {
      return world.spaces.some((s) => s.y + s.height === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width)
        && world.spaces.some((s) => s.y === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width);
    }
    return world.spaces.some((s) => s.x + s.width === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height)
      && world.spaces.some((s) => s.x === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height);
  };
  const isOccupied = (cell) => {
    for (const d of world.doors ?? []) {
      if (d.axis !== cell.axis) continue;
      const df = cell.axis === "horizontal" ? d.y : d.x;
      const da = cell.axis === "horizontal" ? d.x : d.y;
      if (Math.abs(df - cell.fixed) < 0.05 && da > cell.along - 0.01 && da < cell.along + 1.01) return true;
    }
    for (const op of world.openings ?? []) {
      const sp = world.spaces.find((s) => s.id === op.room_id);
      if (!sp) continue;
      const other = wallCell(sp, op.side, op.offset);
      if (other.axis === cell.axis && other.fixed === cell.fixed && other.along === cell.along) return true;
    }
    return false;
  };
  const seen = new Set();
  const slots = [];
  for (const sp of world.spaces) {
    for (const side of sides) {
      const limit = side === "east" || side === "west" ? sp.height : sp.width;
      for (let offset = 0; offset < limit; offset++) {
        const cell = wallCell(sp, side, offset);
        const key = `${cell.axis},${cell.fixed},${cell.along}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const shared = isShared(cell);
        if ((kind === "door") !== shared || isOccupied(cell)) continue;
        slots.push({ room_id: sp.id, side, offset });
      }
    }
  }
  return slots;
}

export class DioramaView {
  constructor(root, { request, listLights, openLampDialog, onHeadingChange }) {
    this.root = root;
    this.find = (selector) => root.querySelector(selector);
    this.canvas = this.find("canvas");
    this.request = request;
    this.listLights = listLights;
    this.openLampDialog = openLampDialog;
    this.onHeadingChange = onHeadingChange;

    this.roomId = "home";
    this.lightId = undefined;
    this.itemId = undefined;
    this.openingId = undefined;
    this.doorSelection = null;
    this.editTab = "objects";
    this.pickerCategory = "lighting";
    this.addKind = null;
    this.resizeRoomId = null;
    this.resizeDims = "";
    this.openingDraftKind = null;
    this.mode = "";
    this.editing = false;
    this.focused = false;
    this.topView = false;
    this.reasonOpen = false;
    this.draft = null;
    this.preview = null;

    this.roomSelect = this.find("#diorama-room");
    this.source = this.find("#diorama-source");
    this.hintEl = this.find(".diorama-hint");
    this.roomBadgeEl = this.find(".diorama-room-badge");
    this.bookReasonEl = this.find(".diorama-book-reason");
    this.liveStatusEl = this.find(".diorama-live-status");
    this.fallbackEl = this.find(".diorama-fallback");

    this.source.addEventListener("change", () =>
      this.request("set_weather_source", { entity_id: this.source.value || null }),
    );
    this.roomSelect.addEventListener("change", () => this.selectRoom(this.roomSelect.value));
    this.find(".plan-add-room").addEventListener("submit", (event) => void this.addRoom(event));
    this.find(".plan-add-room").addEventListener("change", (event) => {
      if (event.target.name === "anchor") this.moveAnchor = event.target.value;
      if (event.target.name === "kind" && this.world?.room_sizes?.[event.target.value]) {
        const [w, h] = this.world.room_sizes[event.target.value];
        const form = event.currentTarget;
        form.elements.roomWidth.value = w;
        form.elements.roomHeight.value = h;
        this.addKind = event.target.value;
      }
      this.refresh();
    });
    this.find(".plan-add-room").addEventListener("input", () => this.refresh());
    this.find(".plan-resize-room").addEventListener("submit", (event) => void this.resizeRoom(event));
    this.find(".plan-resize-room").addEventListener("input", () => this.syncResizeButton());
    this.find(".plan-rename-room").addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = event.currentTarget.elements.roomName.value.trim();
      if (name && (await this.request("rename_space", { room_id: this.roomId, name }))) this.refresh();
    });
    const placement = this.find(".plan-placement");
    placement.addEventListener("change", (event) => {
      if (event.target.name === "targetRoom" && this.draft && (!this.draft.objectId || this.draft.kind)) {
        this.setDraftRoom(event.target.value);
      }
    });
    placement.addEventListener("input", () => {
      const { x, y } = placement.elements;
      if (x.validity.valid && y.validity.valid) this.setDraft(x.valueAsNumber, y.valueAsNumber);
    });
    placement.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.confirmPlacement();
    });
    const openingForm = this.find(".opening-placement");
    openingForm.addEventListener("change", () => this.syncOpeningSelects());
    openingForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.confirmOpeningPlacement();
    });
    this.find(".plan-binding").addEventListener("submit", (event) => void this.bindFixture(event));
    this.find(".plan-binding [name=search]").addEventListener("input", () => this.updateBindingOptions());
    this.find(".plan-binding [name=entity]").addEventListener("change", () => this.updateBindingStatus());
    root.addEventListener("click", (event) => void this.clicked(event));

    this._initCanvasInput();

    this.resize = new ResizeObserver(() => {
      this.renderer?.resize();
      this.wake();
    });
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.renderFrame = this.renderFrame.bind(this);
    this.onVisibilityChange = () => {
      if (document.hidden) this.stop();
      else if (!this.root.hidden) this.wake();
    };
    this.weather = weatherScene();
    this.rendererFailed = false;
    this.contextLost = false;
    this.copy = undefined;
    this.selectedRoomLabel = "";
  }

  _initCanvasInput() {
    const pointers = new Map();
    let pinchDist = 0;
    let hadPinch = false;
    let draggingDraft = false;
    let movedDist = 0;
    let hintFaded = false;

    const pointerDistance = () => {
      const [a, b] = [...pointers.values()];
      return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0;
    };

    const fadeHint = () => {
      if (!hintFaded) {
        hintFaded = true;
        this.hintEl?.classList.add("is-faded");
      }
    };

    this.canvas.addEventListener("pointerdown", (event) => {
      if (!this.renderer) return;
      if (pointers.size === 0) {
        movedDist = 0;
        hadPinch = false;
        draggingDraft = false;
        if (this.draft && !this.pending) {
          const hit = this.renderer.pickAt(event.clientX, event.clientY);
          if (hit?.type === "draft") draggingDraft = true;
        }
      } else {
        draggingDraft = false;
      }
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        pinchDist = pointerDistance();
        hadPinch = true;
      }
      this.canvas.classList.add("is-dragging");
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic events without an active pointerId
      }
    });

    this.canvas.addEventListener("pointermove", (event) => {
      const prev = pointers.get(event.pointerId);
      if (!prev || !this.renderer) return;
      const dx = event.clientX - prev.x;
      const dy = event.clientY - prev.y;
      prev.x = event.clientX;
      prev.y = event.clientY;
      if (pointers.size === 1 && !hadPinch) {
        movedDist += Math.hypot(dx, dy);
        if (draggingDraft && this.draft) {
          if (!this.draft.objectId || this.draft.kind) {
            const ptAny = this.renderer.floorPointAtAny(event.clientX, event.clientY);
            if (ptAny) {
              if (ptAny.roomId !== this.draft.roomId) this.setDraftRoom(ptAny.roomId, false);
              this.setDraft(ptAny.x, ptAny.y);
              this.wake();
              return;
            }
          }
          const pt = this.renderer.floorPointAt(event.clientX, event.clientY, this.draft.roomId);
          if (pt) {
            this.setDraft(pt.x, pt.y);
            this.wake();
          }
          return;
        }
        this.renderer.orbit(dx, dy);
        this.syncCameraFlags();
        this.wake();
        if (movedDist > 12) fadeHint();
      } else if (pointers.size >= 2) {
        draggingDraft = false;
        const nextDist = pointerDistance();
        if (pinchDist > 0 && nextDist > 0) {
          this.renderer.zoom((pinchDist - nextDist) * 4.5);
          this.wake();
          fadeHint();
        }
        pinchDist = nextDist;
        hadPinch = true;
      }
    });

    const endDrag = (event, cancelled = false) => {
      const existed = pointers.delete(event.pointerId);
      if (pointers.size < 2) pinchDist = 0;
      if (pointers.size === 0) {
        this.canvas.classList.remove("is-dragging");
        const wasDraftDrag = draggingDraft;
        draggingDraft = false;
        if (!cancelled && existed && !hadPinch && !wasDraftDrag && movedDist < 6 && this.renderer) {
          this.handleCanvasTap(event.clientX, event.clientY);
        }
        hadPinch = false;
      }
    };
    this.canvas.addEventListener("pointerup", (event) => endDrag(event, false));
    this.canvas.addEventListener("pointercancel", (event) => endDrag(event, true));

    this.canvas.addEventListener("dblclick", (event) => {
      if (this.draft || this.mode === "move-space" || this.pending) return;
      const id = this.renderer?.roomAt(event.clientX, event.clientY);
      if (id) {
        this.selectRoom(id);
        this.focusRoomView(id);
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (event) => {
        if (!this.renderer) return;
        event.preventDefault();
        this.renderer.zoom(event.deltaY);
        this.wake();
      },
      { passive: false },
    );

    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.stop();
    });

    this.canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      this.renderer?.dispose();
      this.renderer = undefined;
      this.signature = undefined;
      this.condition = undefined;
      if (this.root.hidden) return;
      const renderer = this.ensureRenderer();
      if (renderer && this.room?.apartment) {
        renderer.setRoom(this.room, {
          roomId: this.roomId,
          lightId: this.lightId,
          itemId: this.itemId,
          openingId: this.openingId,
          doorKey: this.doorSelection?.key ?? null,
        });
        renderer.setDraft(this.draft ? { ...this.draft, size: this.draftSize(this.draft) } : null);
        renderer.setOpeningDraft(this.openingDraftKind);
        renderer.setRoomPreview(this.preview && !this.preview.occupied ? this.preview : null);
        renderer.setWeather(this.weather);
        this.wake();
      }
    });
  }

  handleCanvasTap(clientX, clientY) {
    if (!this.renderer || this.pending) return;
    if (this.openingDraftKind) {
      const hit = this.renderer.pickAt(clientX, clientY);
      if (hit?.type === "wall_slot") {
        void this.placeOpeningAt(hit.roomId, hit.side, hit.offset, hit.kind);
      }
      return;
    }
    if (this.draft) {
      if (!this.draft.objectId || this.draft.kind) {
        const ptAny = this.renderer.floorPointAtAny(clientX, clientY);
        if (ptAny) {
          if (ptAny.roomId !== this.draft.roomId) this.setDraftRoom(ptAny.roomId, false);
          this.setDraft(ptAny.x, ptAny.y);
          this.wake();
          return;
        }
      }
      const pt = this.renderer.floorPointAt(clientX, clientY, this.draft.roomId);
      if (pt) {
        this.setDraft(pt.x, pt.y);
        this.wake();
      }
      return;
    }
    const hit = this.renderer.pickAt(clientX, clientY);
    if (!hit) return;
    if (hit.type === "lamp") {
      if (this.roomId !== this.room?.id || !this.editing) {
        if (this.roomId !== this.room?.id) this.selectRoom(this.room.id);
        void this.toggleLamp();
      } else {
        void this.toggleLamp();
      }
      return;
    }
    if (hit.type === "book") {
      if (this.roomId !== this.room?.id) this.selectRoom(this.room.id);
      if (this.room?.book?.trace) {
        this.reasonOpen = !this.reasonOpen;
        this.refresh();
      }
      return;
    }
    if (!this.editing) {
      if (hit.type === "fixture") {
        const light = this.world?.lights.find(({ id }) => id === hit.id);
        this.selectRoom(hit.roomId);
        if (light && light.state !== "unavailable") {
          void this.request("set_fixture", {
            light_id: light.id,
            entity_id: light.entity_id,
            on: light.state === "off",
          });
        }
        return;
      }
      if (hit.type === "opening" || hit.type === "furniture") {
        this.selectRoom(hit.roomId);
        return;
      }
      if (hit.type === "door") {
        const targetRoom = hit.rooms.includes(this.roomId) ? this.roomId : hit.rooms[0];
        this.selectRoom(targetRoom);
        return;
      }
      if (hit.type === "room") {
        this.selectRoom(hit.roomId);
      }
      return;
    }
    if (hit.type === "opening") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, undefined, undefined, hit.id, null);
      });
      return;
    }
    if (hit.type === "door") {
      const targetRoom = hit.rooms.includes(this.roomId) ? this.roomId : hit.rooms[0];
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(targetRoom, undefined, undefined, undefined, hit);
      });
      return;
    }
    if (hit.type === "fixture") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, hit.id, undefined);
      });
      return;
    }
    if (hit.type === "furniture") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, undefined, hit.id);
      });
      return;
    }
    if (hit.type === "room") {
      if (this.mode === "move-space" && hit.roomId !== this.roomId) {
        this.moveAnchor = hit.roomId;
        this.refresh();
      } else if (this.mode !== "move-space") {
        this.selectRoom(hit.roomId);
      }
    }
  }

  ensureRenderer() {
    if (this.renderer || this.rendererFailed || this.root.hidden || this.contextLost) return this.renderer;
    try {
      this.renderer = new Diorama3DRenderer(this.canvas);
      this.renderer.resize();
      if (this.fallbackEl) this.fallbackEl.hidden = true;
    } catch {
      this.rendererFailed = true;
      if (this.fallbackEl) {
        if (!this.fallbackEl.textContent && this.copy?.dioramaUnavailable) {
          this.fallbackEl.textContent = this.copy.dioramaUnavailable;
        }
        this.fallbackEl.hidden = false;
      }
      if (this.roomBadgeEl) this.roomBadgeEl.hidden = true;
      if (this.bookReasonEl) this.bookReasonEl.hidden = true;
      if (this.liveStatusEl) this.liveStatusEl.hidden = true;
    }
    this.root.toggleAttribute("data-fallback", this.rendererFailed);
    return this.renderer;
  }

  connect() {
    this.resize.observe(this.canvas);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  disconnect() {
    this.resize.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.stop();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.room = undefined;
    this.world = undefined;
    this.signature = undefined;
    this.condition = undefined;
    this.rendererFailed = false;
    this.contextLost = false;
  }

  stop() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.prevTime = undefined;
  }

  wake() {
    if (
      this.root.hidden || document.hidden || this.contextLost
      || !this.renderer || this.frame !== undefined
    ) return;
    this.frame = requestAnimationFrame(this.renderFrame);
  }

  get opening() {
    return this.world?.openings?.find((op) => op.id === this.openingId);
  }

  get fixture() {
    return this.world?.lights.find((light) => light.id === this.lightId);
  }

  get furniture() {
    return this.world?.furniture?.find((item) => item.id === this.itemId);
  }

  openingName(kind) {
    return this.copy[`opening_${kind}`] ?? kind;
  }

  roomName(space, world = this.world, copy = this.copy) {
    if (!space) return copy?.homeLayout ?? "";
    if (space.name) return space.name;
    const rooms = world?.spaces?.filter((room) => room.kind === space.kind) ?? [];
    const index = rooms.findIndex((room) => room.id === space.id);
    return index > 0 ? `${copy[space.kind]} ${index + 1}` : copy[space.kind];
  }

  furnitureName(kind) {
    return this.copy[`furniture_${kind}`] ?? kind;
  }

  headingTitle() {
    if (!this.copy) return "";
    if (this.focused && this.world) {
      const space = this.world.spaces.find(({ id }) => id === this.roomId);
      if (space) return space.id === this.room?.id ? (space.name || this.copy.myRoom) : this.roomName(space);
    }
    return this.copy.homeLayout;
  }

  draftSize(draft) {
    return draft?.kind ? this.world?.furniture_sizes?.[draft.kind] : undefined;
  }

  preserveScroll(fn) {
    const scroller = this.root.closest(".room-content");
    const top = scroller?.scrollTop;
    fn();
    if (scroller && top != null) {
      scroller.scrollTop = top;
      requestAnimationFrame(() => {
        if (scroller.isConnected) {
          const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          scroller.scrollTop = Math.min(top, max);
        }
      });
    }
  }

  setEditing(editing) {
    this.editing = Boolean(editing);
    this.renderer?.setEditMode(this.editing);
    if (!this.editing) {
      this.editTab = "objects";
      this.mode = "";
      this.lightId = undefined;
      this.itemId = undefined;
      this.openingId = undefined;
      this.doorSelection = null;
      this.cancelPlacement(false);
      this.cancelOpeningPlacement(false);
    }
    this.preserveScroll(() => this.refresh());
    requestAnimationFrame(() => {
      this.renderer?.resize();
      this.wake();
    });
  }

  focusRoomView(roomId = this.roomId) {
    this.focused = true;
    this.topView = false;
    this.renderer?.focusRoom(roomId);
    this.refresh();
    this.wake();
    this.onHeadingChange?.();
  }

  showWholeHomeView() {
    this.focused = false;
    this.topView = false;
    this.renderer?.showWholeHome();
    this.refresh();
    this.wake();
    this.onHeadingChange?.();
  }

  syncCameraFlags() {
    if (!this.renderer) return;
    const nextTop = Boolean(this.renderer.isTopView);
    if (nextTop !== this.topView) {
      this.topView = nextTop;
      const btn = this.find('[data-diorama-action="top-view"]');
      if (btn) {
        btn.setAttribute("aria-pressed", String(this.topView));
        if (this.copy) btn.textContent = this.copy[this.topView ? "frontView" : "topView"];
      }
    }
  }

  update(room, hass, copy, live, pending) {
    this.copy = copy;
    this.live = live;
    this.pending = pending || !live;

    const renderer = this.ensureRenderer();
    const world = room?.apartment;

    if (room !== this.room) {
      this.room = room;
      this.world = world;
      if (world && !world.spaces.some(({ id }) => id === this.roomId)) {
        this.roomId = world.spaces[0]?.id ?? "home";
      }
      const signature = world
        ? JSON.stringify([
            world.spaces, world.doors, world.openings, world.furniture, world.furniture_sizes,
            world.lights, room.lamp, room.chair, room.resident.position, room.resident.activity,
            room.resident.sleepy, room.resident.visit?.phase, room.resident.visit?.room_id,
            room.book.trace?.location, room.book.trace?.at, room.tutorial,
          ])
        : "";
      if (signature !== this.signature) {
        this.signature = signature;
        if (world && renderer) {
          renderer.setRoom(room, {
            roomId: this.roomId,
            lightId: this.lightId,
            itemId: this.itemId,
            openingId: this.openingId,
            doorKey: this.doorSelection?.key ?? null,
          });
        }
      }
    }

    const preference = room?.weather_entity_id;
    const { entities, id, state } = chooseWeather(hass?.states, preference);
    const condition = live && hasWeather(state) ? state.state : undefined;
    const temperature = condition ? state.attributes?.temperature : undefined;
    const unit = state?.attributes?.temperature_unit ?? hass?.config?.unit_system?.temperature ?? "";
    const weather = weatherScene(condition);
    if (condition !== this.condition) {
      this.weather = weather;
      this.condition = condition;
      renderer?.setWeather(weather);
    }
    this.root.dataset.sky = weather.sky;
    this.root.dataset.condition = condition ?? "unavailable";

    const status = condition
      ? copy.weatherConditions[condition] ?? condition
      : entities.length || preference ? copy.weatherUnavailable : copy.weatherMissing;
    const summary = [status, Number.isFinite(temperature) ? `${temperature}${unit}` : ""].filter(Boolean).join(" · ");
    this.setText(".weather-current", summary);
    this.setText(".weather-place", state?.attributes?.friendly_name ?? id ?? "");

    const choices = entities.map((key) => [key, hass.states[key].attributes?.friendly_name || key]);
    if (preference && !entities.includes(preference)) choices.push([preference, preference]);
    options(this.source, [["", copy.weatherAutomatic], ...choices], preference);
    this.source.disabled = !room || !live || pending || (!entities.length && !preference);

    this.refresh();

    if (renderer) {
      renderer.resize();
      this.wake();
    }
  }

  refresh() {
    if (!this.copy) return;
    const { copy, world, room } = this;
    if (this.draft && this.mode !== this.draft.mode) {
      this.draft = null;
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
    }

    this.root.querySelectorAll("[data-diorama-text]").forEach((node) => {
      node.textContent = copy[node.dataset.dioramaText];
    });
    this.root.querySelectorAll("[data-diorama-label]").forEach((node) => {
      node.setAttribute("aria-label", copy[node.dataset.dioramaLabel]);
    });

    if (!world || !room) {
      this.roomSelect.disabled = true;
      return;
    }

    if (world.spaces.some(({ id }) => id === this.nextRoomId)) {
      this.roomId = this.nextRoomId;
      this.nextRoomId = null;
    }
    if (world.lights.some(({ id }) => id === this.nextLightId)) {
      this.lightId = this.nextLightId;
      this.nextLightId = null;
    }
    const selected = world.spaces.find((space) => space.id === this.roomId) ?? world.spaces[0];
    this.roomId = selected.id;
    const fixtures = world.lights.filter((light) => light.room_id === selected.id);
    if (!fixtures.some(({ id }) => id === this.lightId)) this.lightId = undefined;
    if (world.furniture?.some(({ id }) => id === this.nextItemId)) {
      this.itemId = this.nextItemId;
      this.nextItemId = null;
    }
    if (this.furniture?.room_id !== selected.id && (!this.draft || this.draft.objectId !== this.itemId)) {
      this.itemId = undefined;
    }
    if (!world.openings?.some(({ id }) => id === this.openingId)) this.openingId = undefined;
    if (this.doorSelection && !world.doors?.some((d) => d.axis === this.doorSelection.axis && Math.abs(d.x - this.doorSelection.x) < 0.05 && Math.abs(d.y - this.doorSelection.y) < 0.05)) {
      this.doorSelection = null;
    }

    if (this.draft && !this.draftTargetIsCurrent()) {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
    }
    if (this.openingDraftKind && this.mode !== "add-opening") {
      this.openingDraftKind = null;
      this.renderer?.setOpeningDraft(null);
    }
    if (["bind", "connect-existing"].includes(this.mode) && !this.bindingTargetIsCurrent()) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.bindingLights = null;
      this.bindingTarget = null;
      this.mode = "";
    }

    // Top-level room controls
    options(
      this.roomSelect,
      world.spaces.map((space) => [space.id, this.roomName(space, world, copy)]),
      this.roomId,
    );
    this.roomSelect.disabled = false;
    this.updateSelectedRoomLabel();
    this.renderer?.setSelection({
      roomId: this.roomId,
      lightId: this.lightId,
      itemId: this.itemId,
      openingId: this.openingId,
      doorKey: this.doorSelection?.key ?? null,
    });

    const focusBtn = this.find('[data-diorama-action="focus-room"]');
    focusBtn.textContent = copy[this.focused ? "wholeHome" : "focusRoom"];
    focusBtn.disabled = false;
    focusBtn.setAttribute("aria-pressed", String(this.focused));

    const topBtn = this.find('[data-diorama-action="top-view"]');
    topBtn.textContent = copy[this.topView ? "frontView" : "topView"];
    topBtn.setAttribute("aria-pressed", String(this.topView));
    topBtn.disabled = !this.renderer;
    const wholeBtn = this.find('[data-diorama-action="whole-home"]');
    wholeBtn.hidden = !this.focused;
    wholeBtn.disabled = !this.renderer;
    this.find('[data-diorama-action="reset-view"]').disabled = !this.renderer;

    // Bedroom controls
    const bedroomCard = this.find(".bedroom-card");
    bedroomCard.hidden = !room;
    if (room) {
      const connected = Boolean(room.lamp.entity_id);
      const done = room.bedroom_ready ?? room.tutorial === "done";
      const device = this.find(".device");
      device.dataset.light = room.lamp.state ?? "unavailable";
      this.find(".lamp-state").textContent = connected
        ? `${room.lamp.name} · ${copy[room.lamp.state]}`
        : copy.notConnected;
      const connBtn = this.find(".connection");
      connBtn.hidden = !this.editing && connected;
      connBtn.disabled = this.pending;
      connBtn.textContent = copy[connected ? "changeLight" : "connect"];
      const lampToggle = this.find(".lamp-toggle");
      lampToggle.hidden = !connected;
      lampToggle.disabled = this.pending || room.lamp.state === "unavailable";
      lampToggle.textContent = copy[room.lamp.state === "on" ? "turnOffCeiling" : "turnOnCeiling"];

      const moveChairBtn = this.find(".move-chair");
      moveChairBtn.hidden = !this.editing;
      moveChairBtn.disabled = this.pending;
      moveChairBtn.textContent = copy[room.chair?.position ? "move" : "addChair"];

      const trace = room.book?.trace;
      const bookBtn = this.find(".book-btn");
      bookBtn.hidden = !trace;
      bookBtn.disabled = !trace;
      bookBtn.textContent = copy.discover;
      bookBtn.setAttribute("aria-expanded", String(Boolean(trace && this.reasonOpen)));
      this.find(".bedroom-row").hidden = !this.editing && !trace;

      const activity = room.resident?.activity ?? "rest";
      const visit = room.resident?.visit;
      this.find(".resident-status").textContent = copy[visit ? "awayActivity" : `${activity}Activity`];

      const hint = !done
        ? copy[
            room.tutorial === "connect"
              ? "connectHint"
              : room.tutorial === "game_on" && room.lamp.state === "on"
                ? "startOff"
                : room.tutorial
          ]
        : !trace && activity === "desk" ? copy.tryLeaving : "";
      const hintNode = this.find(".tutorial-hint");
      hintNode.textContent = hint;
      hintNode.hidden = !hint;
    }

    // Room lighting switches
    if (this.hintEl) {
      this.hintEl.hidden = !this.editing;
      if (this.editing) this.hintEl.textContent = copy.dioramaEditHint;
    }
    const switches = this.find(".fixture-switches");
    this.find(".no-fixtures").hidden = fixtures.length > 0;
    const switchSig = JSON.stringify([
      this.pending,
      this.lightId ?? null,
      fixtures.map((l, i) => [l.id, l.name ?? `${copy.ceilingLight} ${i + 1}`, l.state]),
    ]);
    if (switches.dataset.sig !== switchSig) {
      switches.dataset.sig = switchSig;
      switches.replaceChildren(
        ...fixtures.map((light, index) => {
          const name = light.name ?? `${copy.ceilingLight} ${index + 1}`;
          const status = copy[light.state];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.dioramaAction = "toggle-fixture";
          btn.dataset.lightId = light.id;
          btn.dataset.state = light.state;
          btn.disabled = this.pending || light.state === "unavailable";
          btn.setAttribute("aria-pressed", String(light.state === "on"));
          btn.textContent = `${name} · ${status}`;
          return btn;
        }),
      );
    }

    // Summary line
    const litCount = world.spaces.filter((space) => space.lit).length;
    const linkedRooms = new Set(world.lights.filter((l) => l.entity_id).map((l) => l.room_id));
    if (room.lamp.entity_id) linkedRooms.add(room.id);
    const disconnected = new Set(
      world.lights.filter((l) => l.entity_id && l.state === "unavailable").map((l) => l.entity_id),
    );
    if (room.lamp.entity_id && room.lamp.state === "unavailable") disconnected.add(room.lamp.entity_id);
    this.find(".plan-summary").textContent = [
      `${copy.litRooms} ${litCount}`,
      `${copy.linkedRooms} ${linkedRooms.size}`,
      ...(disconnected.size ? [`${copy.unavailable} ${disconnected.size}`] : []),
    ].join("   ·   ");

    // Sidebar tabs, summary bar, and Live-mode chrome declutter
    const showChrome = this.editing || this.rendererFailed;
    this.find(".diorama-sidebar").hidden = !showChrome;
    this.find(".diorama-summary-bar").hidden = !showChrome;
    this.root.toggleAttribute("data-editing", this.editing);
    this.renderer?.setEditMode(this.editing);
    this.find(".edit-tabs").hidden = !this.editing;
    for (const tabBtn of this.root.querySelectorAll("[data-edit-tab]")) {
      tabBtn.setAttribute("aria-selected", String(tabBtn.dataset.editTab === this.editTab));
    }
    for (const panel of this.root.querySelectorAll("[data-edit-panel]")) {
      const name = panel.dataset.editPanel;
      panel.hidden = this.editing ? name !== this.editTab : name === "rooms";
    }
    if (this.liveStatusEl) {
      if (this.editing || this.rendererFailed) {
        this.liveStatusEl.hidden = true;
      } else {
        const done = room.bedroom_ready ?? room.tutorial === "done";
        const activity = room.resident?.activity ?? "rest";
        const visit = room.resident?.visit;
        const trace = room.book?.trace;
        const statusHint = !done
          ? copy[
              room.tutorial === "connect"
                ? "connectHint"
                : room.tutorial === "game_on" && room.lamp.state === "on"
                  ? "startOff"
                  : room.tutorial
            ]
          : !trace && activity === "desk" ? copy.tryLeaving : "";
        const statusActivity = copy[visit ? "awayActivity" : `${activity}Activity`];
        this.liveStatusEl.textContent = statusHint || `${statusActivity} · ${copy.litRooms} ${litCount}`;
        this.liveStatusEl.hidden = false;
      }
    }
    const protectedRoom = selected.id === room.id;
    const doorCount = world.doors.filter((door) => door.rooms.includes(selected.id)).length;
    this.find(".remove-room-reason").textContent = protectedRoom
      ? copy.protectedRoom
      : doorCount > 1 ? copy.room_connects_spaces : "";
    this.find(".remove-room").disabled = this.pending || protectedRoom || doorCount > 1;
    this.find("[data-diorama-action=move-space]").disabled = this.pending || protectedRoom || doorCount !== 1;
    const resizeForm = this.find(".plan-resize-room");
    const resizeDims = `${selected.width}x${selected.height}`;
    const activeEl = this.root.getRootNode().activeElement;
    if (this.resizeRoomId !== selected.id || (this.resizeDims !== resizeDims && activeEl !== resizeForm.elements.width && activeEl !== resizeForm.elements.height)) {
      resizeForm.elements.width.value = selected.width;
      resizeForm.elements.height.value = selected.height;
      this.resizeRoomId = selected.id;
      this.resizeDims = resizeDims;
    }
    for (const input of [resizeForm.elements.width, resizeForm.elements.height]) input.disabled = this.pending;
    this.syncResizeButton(selected);
    const nameInput = this.find("[name=roomName]");
    if (this.nameRoomId !== selected.id || (this.nameValue !== selected.name && activeEl !== nameInput)) {
      nameInput.value = this.roomName(selected);
      this.nameRoomId = selected.id;
      this.nameValue = selected.name;
    }
    nameInput.disabled = this.pending;
    this.find("[data-diorama-action=create-room]").disabled = this.pending;
    options(this.find(".plan-add-room [name=kind]"), kinds.map((k) => [k, copy[k]]));
    options(this.find(".plan-add-room [name=side]"), sides.map((s) => [s, copy[s]]));

    // Objects tab (placement / unified inspector / inline picker / room lighting)
    const placing = Boolean(this.draft);
    const placingOpening = Boolean(this.openingDraftKind);
    this.root.toggleAttribute("data-placing", placing || placingOpening);
    this.find(".plan-placement").hidden = !placing;
    this.find(".opening-placement").hidden = !placingOpening;
    if (placingOpening) this.refreshOpeningPlacement();
    const targetRoomLabel = this.find(".placement-room");
    const canMoveCrossRoom = Boolean(this.draft && (!this.draft.objectId || this.draft.kind) && world.spaces.length > 1);
    targetRoomLabel.hidden = !canMoveCrossRoom;
    if (canMoveCrossRoom) {
      options(
        this.find(".plan-placement [name=targetRoom]"),
        world.spaces.map((s) => [s.id, this.roomName(s)]),
        this.draft.roomId,
      );
    }
    this.find(".placement-hint").textContent = copy[this.draft?.kind ? "placeFurniture" : "placeLight"];
    const removeDraft = this.find("[data-diorama-action=remove-placement]");
    removeDraft.hidden = !this.draft?.objectId;
    removeDraft.disabled = this.pending;
    for (const input of this.find(".plan-placement").querySelectorAll("input, select")) input.disabled = this.pending;

    const current = this.fixture;
    const item = this.furniture;
    const op = this.opening;
    const doorSel = this.doorSelection;
    const bindingOpen = ["bind", "connect-existing"].includes(this.mode) && (this.mode !== "bind" || Boolean(current));
    const hasSelection = Boolean(current || item || op || doorSel);
    this.find(".object-inspector").hidden = !this.editing || placing || placingOpening || !hasSelection || this.mode === "connect-existing";
    this.find(".inspector-empty").hidden = !this.editing || placing || placingOpening || hasSelection || bindingOpen;
    this.find(".object-actions").hidden = bindingOpen;
    this.find(".object-name").textContent = current
      ? `${current.name ?? copy.ceilingLight} · ${copy[current.state]}`
      : item
        ? this.furnitureName(item.kind)
        : op
          ? this.openingName(op.kind)
          : doorSel ? this.openingName("door") : "";
    this.find(".inspector-ha-slot").textContent = current
      ? `${copy.haLinkLabel}: ${current.entity_id ? (current.name ?? current.entity_id) : copy.notConnected}`
      : hasSelection
        ? `${copy.haLinkLabel}: ${copy.haLinkComingSoon}`
        : "";
    for (const action of ["toggle", "move", "bind", "remove-fixture"]) {
      this.find(`[data-diorama-action=${action}]`).hidden = !current;
    }
    for (const action of ["move-furniture", "remove-furniture"]) {
      this.find(`[data-diorama-action=${action}]`).hidden = !item;
    }
    this.find("[data-diorama-action=remove-opening]").hidden = !(op || doorSel);
    const toggle = this.find("[data-diorama-action=toggle]");
    toggle.textContent = copy[current?.state === "on" ? "turnOffCeiling" : "turnOnCeiling"];
    toggle.disabled = this.pending || current?.state === "unavailable";

    this.find(".plan-binding").hidden = !bindingOpen;
    this.find(".room-lighting").hidden = this.editing && (placing || placingOpening);
    this.refreshFurniturePicker(bindingOpen);
    for (const button of this.root.querySelectorAll(
      "form button[type=submit]:not(.plan-resize-room button), .furniture-option, [data-diorama-action=add-fixture], [data-diorama-action=connect-existing], [data-diorama-action=move], [data-diorama-action=bind], [data-diorama-action=move-furniture], [data-diorama-action=remove-furniture]",
    )) {
      button.disabled = this.pending || Boolean(button.closest(".plan-binding") && this.loadingBindings);
    }
    this.find("[data-diorama-action=bind]").disabled = this.pending || this.loadingBindings;
    if (bindingOpen) {
      if (this.bindingLights) this.updateBindingStatus();
      else this.find(".plan-binding button[type=submit]").disabled = true;
    }

    this.refreshRoomPlacement(selected);
    this.renderer?.setRoomPreview(this.preview && !this.preview.occupied ? this.preview : null);
    this.updateBookReason();
    this.wake();
  }

  refreshRoomPlacement(selected) {
    const form = this.find(".plan-add-room");
    const moving = this.mode === "move-space";
    const visible = moving || this.mode === "create-room";
    form.hidden = !visible;
    this.preview = null;
    if (!visible) return;

    const { anchor, kind, side, offset, roomWidth, roomHeight } = form.elements;
    this.find(".room-kind").hidden = moving;
    form.querySelector(".room-size-inputs").hidden = moving;
    this.find(".room-anchor").hidden = !moving;
    this.find(".room-offset").hidden = !moving;
    offset.disabled = !moving;
    roomWidth.disabled = moving;
    roomHeight.disabled = moving;
    if (!moving && this.addKind !== kind.value && this.world.room_sizes?.[kind.value]) {
      const [dw, dh] = this.world.room_sizes[kind.value];
      roomWidth.value = dw;
      roomHeight.value = dh;
      this.addKind = kind.value;
    }
    let origin = selected;
    if (moving) {
      const targets = this.world.spaces.filter(({ id }) => id !== selected.id);
      options(
        anchor,
        targets.map((space) => [space.id, this.roomName(space)]),
        targets.some(({ id }) => id === this.moveAnchor) ? this.moveAnchor : targets[0]?.id,
      );
      origin = targets.find(({ id }) => id === anchor.value);
    }
    if (origin) {
      const vertical = side.value === "east" || side.value === "west";
      const [defW, defH] = this.world.room_sizes[kind.value] ?? [3, 3];
      const clampDim = (el, fallback) => {
        const val = Math.trunc(el.valueAsNumber);
        return Number.isFinite(val) ? Math.max(1, Math.min(6, val)) : fallback;
      };
      const [width, height] = moving
        ? [selected.width, selected.height]
        : [clampDim(roomWidth, defW), clampDim(roomHeight, defH)];
      const min = 1 - (vertical ? height : width);
      const max = (vertical ? origin.height : origin.width) - 1;
      offset.min = min;
      offset.max = max;
      if (moving && Number.isFinite(offset.valueAsNumber) && !offset.validity.valid) {
        offset.value = Math.max(min, Math.min(max, offset.valueAsNumber));
      }
      if (!moving || offset.validity.valid) {
        this.preview = this.roomPreview(
          origin,
          side.value,
          moving ? offset.valueAsNumber : 0,
          width,
          height,
          moving ? selected.kind : kind.value,
          moving ? selected.id : null,
        );
      }
      this.find("[data-offset='-1']").disabled = this.pending || offset.valueAsNumber <= min;
      this.find("[data-offset='1']").disabled = this.pending || offset.valueAsNumber >= max;
    }
    this.find(".room-preview-status").textContent = this.preview?.occupied
      ? this.copy.room_overlap
      : this.preview
        ? this.copy[moving ? "previewMoveRoom" : "previewRoom"]
        : "";
    const submit = form.querySelector("[type=submit]");
    submit.textContent = this.copy[moving ? "apply" : "saveRoom"];
    submit.disabled = this.pending || !this.preview || this.preview.occupied;
  }

  roomPreview(anchor, side, offset, width, height, kind, roomId) {
    const vertical = side === "east" || side === "west";
    const x = anchor.x + (side === "east" ? anchor.width : side === "west" ? -width : 0) + (vertical ? 0 : offset);
    const y = anchor.y + (side === "south" ? anchor.height : side === "north" ? -height : 0) + (vertical ? offset : 0);
    const occupied = this.world.spaces.some(
      (room) =>
        room.id !== roomId
        && x < room.x + room.width && room.x < x + width
        && y < room.y + room.height && room.y < y + height,
    );
    const door = vertical
      ? { x: Math.max(anchor.x, x), y: (Math.max(anchor.y, y) + Math.min(anchor.y + anchor.height, y + height)) / 2, axis: "vertical" }
      : { x: (Math.max(anchor.x, x) + Math.min(anchor.x + anchor.width, x + width)) / 2, y: Math.max(anchor.y, y), axis: "horizontal" };
    return { x, y, width, height, occupied, kind, door, roomId };
  }

  async addRoom(event) {
    event.preventDefault();
    if (!this.preview || this.preview.occupied || !["create-room", "move-space"].includes(this.mode)) return;
    const { anchor, kind, side, offset, roomWidth, roomHeight } = event.currentTarget.elements;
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
        width: Math.max(1, Math.min(6, Math.trunc(roomWidth.valueAsNumber))),
        height: Math.max(1, Math.min(6, Math.trunc(roomHeight.valueAsNumber))),
      });
      if (!result) return;
      this.nextRoomId = result.room_id;
      this.lightId = null;
      this.addKind = null;
    }
    this.mode = "";
    this.refresh();
  }

  syncResizeButton(selected = this.world?.spaces.find(({ id }) => id === this.roomId)) {
    const form = this.find(".plan-resize-room");
    const submit = form.querySelector("[type=submit]");
    if (!selected) {
      submit.disabled = true;
      return;
    }
    const { width, height } = form.elements;
    const w = Math.trunc(width.valueAsNumber);
    const h = Math.trunc(height.valueAsNumber);
    const valid = width.validity.valid && height.validity.valid && w >= 1 && w <= 6 && h >= 1 && h <= 6;
    submit.disabled = this.pending || !valid || (w === selected.width && h === selected.height);
  }

  async resizeRoom(event) {
    event.preventDefault();
    if (this.pending) return;
    const { width, height } = event.currentTarget.elements;
    if (!width.validity.valid || !height.validity.valid) return;
    const w = Math.max(1, Math.min(6, Math.trunc(width.valueAsNumber)));
    const h = Math.max(1, Math.min(6, Math.trunc(height.valueAsNumber)));
    if (await this.request("resize_space", { room_id: this.roomId, width: w, height: h })) {
      this.refresh();
    }
  }

  refreshFurniturePicker(bindingOpen = false) {
    const open = this.editing && !this.draft && !this.openingDraftKind && !bindingOpen && Boolean(this.world?.furniture_sizes);
    this.find(".furniture-picker").hidden = !open;
    if (!open || !this.world?.furniture_sizes) return;

    for (const tab of this.root.querySelectorAll(".furniture-tabs [role=tab]")) {
      const cat = tab.dataset.category;
      const available = cat === "openings"
        ? Boolean(this.world.opening_kinds?.length)
        : cat === "lighting"
          ? true
          : OBJECT_CATEGORIES[cat].some((k) => Boolean(this.world.furniture_sizes[k]));
      tab.hidden = !available;
      tab.setAttribute("aria-selected", String(cat === this.pickerCategory));
    }

    const list = this.find(".furniture-options");
    const cat = this.pickerCategory;
    const items = cat === "openings"
      ? (this.world.opening_kinds ?? [])
      : cat === "lighting"
        ? OBJECT_CATEGORIES.lighting.filter((k) => k === "ceiling_light" || Boolean(this.world.furniture_sizes[k]))
        : OBJECT_CATEGORIES[cat].filter((k) => Boolean(this.world.furniture_sizes[k]));
    const sig = `${cat}:${this.copy.chooseFurniture}:${this.copy.ceilingLight}:${items.join(",")}`;
    if (list.dataset.sig === sig && list.childElementCount) return;
    list.dataset.sig = sig;
    list.replaceChildren(
      ...items.map((kind) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "furniture-option";
        if (kind === "ceiling_light") {
          button.dataset.dioramaAction = "add-fixture";
        } else {
          button.dataset.dioramaAction = cat === "openings" ? "opening-kind" : "furniture-kind";
          button.dataset.kind = kind;
        }
        button.disabled = this.pending;
        button.append(
          furnitureIcon(kind),
          document.createTextNode(
            kind === "ceiling_light"
              ? this.copy.ceilingLight
              : cat === "openings"
                ? this.openingName(kind)
                : this.furnitureName(kind),
          ),
        );
        return button;
      }),
    );
  }

  draftTargetIsCurrent() {
    const draft = this.draft;
    if (!draft || this.mode !== draft.mode || !this.world?.spaces.some((room) => room.id === draft.roomId)) return false;
    if (!draft.objectId) return this.roomId === draft.roomId;
    const item = draft.kind ? this.world?.furniture?.find((f) => f.id === draft.objectId) : this.fixture;
    return Boolean(
      item && item.room_id === draft.originalRoomId && item.id === draft.objectId
      && item.x === draft.originalX && item.y === draft.originalY,
    );
  }

  setDraftRoom(roomId, snapCenter = true) {
    if (!this.draft || !this.world?.spaces.some((s) => s.id === roomId)) return;
    this.draft.roomId = roomId;
    this.roomId = roomId;
    if (snapCenter) {
      this.setDraft(50, 50);
      this.renderer?.enterPlacementCamera(roomId);
    } else {
      this.setDraft(this.draft.x, this.draft.y);
    }
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.refresh();
  }

  setDraft(x, y) {
    if (this.pending || !this.draftTargetIsCurrent() || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const { elements } = this.find(".plan-placement");
    this.draft.x = Math.max(Number(elements.x.min), Math.min(Number(elements.x.max), Math.round(x)));
    this.draft.y = Math.max(Number(elements.y.min), Math.min(Number(elements.y.max), Math.round(y)));
    elements.x.value = this.draft.x;
    elements.y.value = this.draft.y;
    this.renderer?.updateDraftPosition(this.draft.x, this.draft.y);
  }

  beginPlacement(mode, kind) {
    this.cancelOpeningPlacement(false);
    this.mode = mode;
    const object = mode === "move" ? this.fixture : mode === "move-furniture" ? this.furniture : null;
    const [width, height] = kind ? this.world.furniture_sizes[kind] : [20, 20];
    if (kind) this.lightId = undefined;
    else this.itemId = undefined;
    this.openingId = undefined;
    this.doorSelection = null;
    const x = object?.x ?? 50;
    const y = object?.y ?? 50;
    this.draft = {
      mode,
      roomId: this.roomId,
      originalRoomId: object?.room_id ?? this.roomId,
      x,
      y,
      kind,
      objectId: object?.id,
      originalX: object?.x,
      originalY: object?.y,
    };
    const { elements } = this.find(".plan-placement");
    for (const [input, size, value] of [[elements.x, width, x], [elements.y, height, y]]) {
      input.min = Math.ceil(size / 2);
      input.max = 100 - Number(input.min);
      input.value = value;
    }
    this.renderer?.enterPlacementCamera(this.roomId);
    this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
    this.syncCameraFlags();
    this.refresh();
    this.wake();
  }

  cancelPlacement(refreshAfter = true) {
    if (!this.draft) return;
    this.draft = null;
    this.renderer?.setDraft(null);
    this.renderer?.exitPlacementCamera();
    this.syncCameraFlags();
    if (refreshAfter) this.refresh();
  }

  async confirmPlacement() {
    if (this.pending || !this.draftTargetIsCurrent()) return;
    const { kind, objectId, roomId, originalRoomId, x, y, originalX, originalY } = this.draft;
    const type = kind ? "furniture" : "fixture";
    const target = objectId
      ? {
          [kind ? "item_id" : "light_id"]: objectId,
          expected_x: originalX,
          expected_y: originalY,
          ...(kind && roomId !== originalRoomId ? { room_id: roomId } : {}),
        }
      : { room_id: roomId, ...(kind ? { kind } : {}) };
    const result = await this.request(`${objectId ? "move" : "add"}_${type}`, { ...target, x, y });
    if (!result) return;
    if (!objectId) {
      if (kind) this.nextItemId = result.item_id;
      else this.nextLightId = result.light_id;
    }
    this.preserveScroll(() => {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
      this.syncCameraFlags();
      this.refresh();
    });
  }

  beginOpeningPlacement(kind) {
    this.cancelPlacement(false);
    this.mode = "add-opening";
    this.openingDraftKind = kind;
    this.lightId = undefined;
    this.itemId = undefined;
    this.openingId = undefined;
    this.doorSelection = null;
    this.renderer?.setOpeningDraft(kind);
    this.refresh();
    this.wake();
  }

  cancelOpeningPlacement(refreshAfter = true) {
    if (!this.openingDraftKind) return;
    this.openingDraftKind = null;
    this.renderer?.setOpeningDraft(null);
    if (refreshAfter) this.refresh();
  }

  refreshOpeningPlacement() {
    const form = this.find(".opening-placement");
    const slots = validSlotsForKind(this.world, this.openingDraftKind);
    const status = this.find(".opening-status");
    const submit = form.querySelector("[type=submit]");
    if (!slots.length) {
      status.textContent = this.copy.opening_unavailable;
      for (const el of form.querySelectorAll("select")) el.disabled = true;
      submit.disabled = true;
      return;
    }
    status.textContent = "";
    const roomIds = [...new Set(slots.map((s) => s.room_id))];
    const preferredRoom = roomIds.includes(form.elements.room.value)
      ? form.elements.room.value
      : roomIds.includes(this.roomId) ? this.roomId : roomIds[0];
    options(
      form.elements.room,
      roomIds.map((id) => [id, this.roomName(this.world.spaces.find((s) => s.id === id))]),
      preferredRoom,
    );
    form.elements.room.disabled = this.pending;
    this.syncOpeningSelects(slots);
    submit.disabled = this.pending;
  }

  syncOpeningSelects(cachedSlots) {
    const form = this.find(".opening-placement");
    const slots = cachedSlots ?? validSlotsForKind(this.world, this.openingDraftKind);
    const roomSlots = slots.filter((s) => s.room_id === form.elements.room.value);
    const sideList = [...new Set(roomSlots.map((s) => s.side))];
    const preferredSide = sideList.includes(form.elements.side.value) ? form.elements.side.value : sideList[0];
    options(form.elements.side, sideList.map((s) => [s, this.copy[s]]), preferredSide);
    form.elements.side.disabled = this.pending || !sideList.length;

    const offsetSlots = roomSlots.filter((s) => s.side === form.elements.side.value);
    const preferredOffset = offsetSlots.some((s) => String(s.offset) === form.elements.offset.value)
      ? form.elements.offset.value
      : String(offsetSlots[0]?.offset ?? "");
    options(
      form.elements.offset,
      offsetSlots.map((s) => [String(s.offset), String(s.offset + 1)]),
      preferredOffset,
    );
    form.elements.offset.disabled = this.pending || !offsetSlots.length;
  }

  async confirmOpeningPlacement() {
    const form = this.find(".opening-placement");
    const roomId = form.elements.room.value;
    const side = form.elements.side.value;
    const offset = Number(form.elements.offset.value);
    if (!roomId || !side || !Number.isInteger(offset)) return;
    await this.placeOpeningAt(roomId, side, offset, this.openingDraftKind);
  }

  async placeOpeningAt(roomId, side, offset, kind) {
    if (this.pending) return;
    const result = await this.request("add_opening", { room_id: roomId, side, offset, kind });
    if (!result) return;
    this.openingDraftKind = null;
    this.mode = "";
    this.renderer?.setOpeningDraft(null);
    this.openingId = result.opening_id;
    this.doorSelection = null;
    this.roomId = roomId;
    this.refresh();
  }

  async removeSelectedOpening() {
    const op = this.opening;
    const doorSel = this.doorSelection;
    if ((!op && !doorSel) || !window.confirm(this.copy.confirmOpening)) return;
    const ok = op
      ? await this.request("remove_opening", { opening_id: op.id })
      : await this.request("remove_door", { x: doorSel.x, y: doorSel.y, axis: doorSel.axis });
    if (!ok) return;
    this.openingId = undefined;
    this.doorSelection = null;
    this.refresh();
  }

  async removeObject(furniture) {
    const target = furniture ? this.furniture : this.fixture;
    if (!target || !window.confirm(this.copy[furniture ? "confirmFurniture" : "confirmFixture"])) return;
    const result = await (furniture
      ? this.request("remove_furniture", { item_id: target.id })
      : this.request("remove_fixture", { light_id: target.id }));
    if (!result) return;
    this.preserveScroll(() => {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
      this.syncCameraFlags();
      this.refresh();
    });
  }

  bindingTargetIsCurrent() {
    const target = this.bindingTarget;
    return Boolean(
      target
      && this.world?.spaces.some((room) => room.id === target.roomId)
      && this.roomId === target.roomId
      && (target.mode !== "bind" || (this.lightId === target.lightId
        && this.world.lights.some((light) => light.id === target.lightId && light.room_id === target.roomId))),
    );
  }

  async showBindings(mode = "bind") {
    const light = this.fixture;
    const roomId = this.roomId;
    this.bindingTarget = { mode, roomId, lightId: mode === "bind" ? light.id : null };
    const token = (this.bindingToken = (this.bindingToken ?? 0) + 1);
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
      this.find(".plan-binding [name=search]").focus({ preventScroll: true });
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
    const filtered = this.bindingLights.filter(({ name, entity_id, area }) =>
      [name, entity_id, area, lightingEntityType(entity_id, this.copy)].some((value) =>
        value?.toLocaleLowerCase().includes(query),
      ),
    );
    const items = [["", this.copy.selectLight]];
    if (this.mode === "bind") items.push(["__virtual__", this.copy.virtualLight]);
    for (const light of filtered) {
      const assigned = this.world.lights
        .filter((fixture) => fixture.entity_id === light.entity_id && (this.mode !== "bind" || fixture.id !== this.lightId))
        .map((fixture) => this.world.spaces.find((room) => room.id === fixture.room_id))
        .filter(Boolean)
        .map((room) => this.roomName(room));
      const label = [
        lightingEntityType(light.entity_id, this.copy),
        light.name,
        light.entity_id,
        light.area,
        this.copy[light.state] || this.copy.unavailable,
        assigned.length ? `${this.copy.assignedTo}: ${[...new Set(assigned)].join(", ")}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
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
    const rooms = selected
      ? this.world.lights
          .filter((light) => light.entity_id === entityId)
          .map((light) => this.world.spaces.find((room) => room.id === light.room_id))
          .filter(Boolean)
          .map((room) => this.roomName(room))
      : [];
    if (selected && this.room.lamp.entity_id === entityId) {
      const bedroom = this.world.spaces.find((room) => room.id === this.room.id);
      if (bedroom) rooms.push(`${this.roomName(bedroom)} (${this.copy.lamp})`);
    }
    this.find(".binding-details").textContent = selected
      ? [
          lightingEntityType(selected.entity_id, this.copy),
          selected.name,
          selected.entity_id,
          selected.area,
          this.copy[selected.state] || this.copy.unavailable,
          rooms.length ? `${this.copy.assignedTo}: ${[...new Set(rooms)].join(", ")}` : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const duplicate =
      entityId
      && this.world.lights.some(
        (light) => light.room_id === this.roomId && light.entity_id === entityId && (this.mode !== "bind" || light.id !== this.lightId),
      );
    const noResults = select.options.length <= (this.mode === "bind" ? 2 : 1);
    this.find(".binding-status").textContent = duplicate
      ? this.copy.duplicate_room_light
      : noResults
        ? (this.bindingLights.length ? this.copy.noMatchingLights : this.copy.noLights)
        : "";
    this.find(".plan-binding button[type=submit]").disabled =
      this.pending || this.loadingBindings || Boolean(duplicate) || !entityId;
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
    const result = await this.request(
      adding ? "add_fixture" : "bind_fixture",
      adding
        ? { room_id: this.bindingTarget.roomId, x: 50, y: 50, entity_id: entity.value }
        : { light_id: this.bindingTarget.lightId, entity_id: entity.value === "__virtual__" ? null : entity.value },
    );
    if (result) {
      if (adding) this.nextLightId = result.light_id;
      this.mode = "";
      this.refresh();
    }
  }

  async toggleLamp() {
    if (!this.room?.lamp.entity_id) await this.openLampDialog();
    else {
      await this.request("light", {
        entity_id: this.room.lamp.entity_id,
        on: this.room.lamp.state === "off",
      });
    }
  }

  selectRoom(roomId, lightId, itemId, openingId, doorSelection = null) {
    this.bindingToken = (this.bindingToken ?? 0) + 1;
    this.loadingBindings = false;
    this.roomId = roomId;
    this.lightId = lightId;
    this.itemId = itemId;
    this.openingId = openingId;
    this.doorSelection = doorSelection;
    this.nextRoomId = null;
    this.nextLightId = null;
    this.nextItemId = null;
    if (this.draft && this.draft.roomId !== roomId) this.cancelPlacement(false);
    this.cancelOpeningPlacement(false);
    this.mode = "";
    this.refresh();
    this.onHeadingChange?.();
  }

  async clicked(event) {
    const button = event.target.closest("[data-diorama-action]");
    if (!button) return;
    const action = button.dataset.dioramaAction;

    if (action === "top-view") {
      this.topView = !this.topView;
      this.renderer?.setTopView(this.topView);
      this.refresh();
      this.wake();
      return;
    }
    if (action === "whole-home") {
      this.showWholeHomeView();
      return;
    }
    if (action === "reset-view") {
      this.topView = false;
      this.renderer?.resetCamera();
      this.refresh();
      this.wake();
      return;
    }
    if (action === "focus-room") {
      if (this.focused) this.showWholeHomeView();
      else this.focusRoomView(this.roomId);
      return;
    }
    if (action === "book") {
      this.reasonOpen = !this.reasonOpen;
      this.refresh();
      return;
    }

    if (this.pending) return;

    if (["cancel", "create-room", "move-space", "add-fixture", "move", "move-furniture", "furniture-kind", "opening-kind", "move-chair"].includes(action)) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
    }

    switch (action) {
      case "edit-tab":
        this.preserveScroll(() => {
          this.editTab = button.dataset.editTab;
          this.refresh();
        });
        return;
      case "picker-tab":
        this.preserveScroll(() => {
          this.pickerCategory = button.dataset.category;
          this.refreshFurniturePicker();
        });
        return;
      case "lights":
        await this.openLampDialog();
        return;
      case "lamp":
        await this.toggleLamp();
        return;
      case "move-chair": {
        const chair = this.world?.furniture?.find(({ id }) => id === this.room.chair.id);
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.selectRoom(this.room.id, undefined, chair?.id);
          this.beginPlacement(chair ? "move-furniture" : "add-furniture", "chair");
        });
        return;
      }
      case "toggle-fixture": {
        const light = this.world?.lights.find(({ id }) => id === button.dataset.lightId);
        if (light && light.state !== "unavailable") {
          this.selectRoom(this.roomId, this.editing ? light.id : undefined, undefined);
          await this.request("set_fixture", {
            light_id: light.id,
            entity_id: light.entity_id,
            on: light.state === "off",
          });
        }
        return;
      }
      case "create-room":
        this.mode = "create-room";
        this.addKind = null;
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
        const input = this.find(".plan-add-room [name=offset]");
        input.stepUp(Number(button.dataset.offset));
        break;
      }
      case "add-fixture":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginPlacement("add");
        });
        return;
      case "move":
        if (this.fixture) this.preserveScroll(() => this.beginPlacement("move"));
        return;
      case "furniture-kind":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginPlacement("add-furniture", button.dataset.kind);
        });
        return;
      case "opening-kind":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginOpeningPlacement(button.dataset.kind);
        });
        return;
      case "move-furniture":
        if (this.furniture) this.preserveScroll(() => this.beginPlacement("move-furniture", this.furniture.kind));
        return;
      case "toggle":
        if (this.fixture) {
          void this.request("set_fixture", {
            light_id: this.fixture.id,
            entity_id: this.fixture.entity_id,
            on: this.fixture.state !== "on",
          });
        }
        return;
      case "remove-space":
        if (window.confirm(this.copy.confirmRoom)) {
          void this.request("remove_space", { room_id: this.roomId });
        }
        return;
      case "remove-fixture":
        void this.removeObject(false);
        return;
      case "remove-furniture":
        void this.removeObject(true);
        return;
      case "remove-opening":
        void this.removeSelectedOpening();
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
          this.onHeadingChange?.();
        }
        return;
      case "cancel":
        this.preserveScroll(() => {
          this.cancelPlacement(false);
          this.cancelOpeningPlacement(false);
          this.mode = "";
          this.addKind = null;
          this.refresh();
        });
        return;
    }
    this.refresh();
  }

  updateSelectedRoomLabel() {
    const space = this.world?.spaces.find(({ id }) => id === this.roomId);
    this.selectedRoomLabel = space && this.copy ? this.roomName(space, this.world, this.copy) : "";
    if (this.roomBadgeEl && this.roomBadgeEl.textContent !== this.selectedRoomLabel) {
      this.roomBadgeEl.textContent = this.selectedRoomLabel;
    }
    if (this.roomBadgeEl && !this.selectedRoomLabel) this.roomBadgeEl.hidden = true;
  }

  updateBookReason() {
    const trace = this.room?.book?.trace;
    if (!this.bookReasonEl) return;
    if (!trace || !this.reasonOpen || !this.copy) {
      this.bookReasonEl.hidden = true;
      return;
    }
    this.bookReasonEl.textContent = this.copy[trace.reason] ?? "";
  }

  setText(selector, value) {
    const element = this.root.querySelector(selector);
    if (element && element.textContent !== value) element.textContent = value;
  }

  updateFloatingOverlays() {
    if (this.roomBadgeEl && this.renderer && this.selectedRoomLabel) {
      const pos = this.editing ? this.renderer.projectRoomLabel(this.roomId) : null;
      if (!this.editing || !pos?.visible) {
        this.roomBadgeEl.hidden = true;
      } else {
        this.roomBadgeEl.hidden = false;
        this.roomBadgeEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
    if (this.bookReasonEl && this.renderer && this.reasonOpen && this.room?.book?.trace) {
      const pos = this.renderer.projectBookLabel();
      if (!pos?.visible) {
        this.bookReasonEl.hidden = true;
      } else {
        this.bookReasonEl.hidden = false;
        this.bookReasonEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      }
    }
  }

  renderFrame(time) {
    this.frame = undefined;
    if (this.root.hidden || document.hidden || !this.root.isConnected || !this.renderer || this.contextLost) return;
    const dt = this.prevTime ? Math.min(0.05, (time - this.prevTime) / 1000) : 0.016;
    this.prevTime = time;
    this.renderer.render(time, dt, !this.reducedMotion.matches);
    this.updateFloatingOverlays();
    if (!this.reducedMotion.matches || this.renderer.isSettling()) {
      this.frame = requestAnimationFrame(this.renderFrame);
    } else {
      this.prevTime = undefined;
    }
  }
}
