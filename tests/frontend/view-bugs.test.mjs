import assert from "node:assert/strict";
import { test } from "node:test";

const registry = new Map();
globalThis.HTMLElement ??= class {};
globalThis.window ??= {};
globalThis.customElements ??= { get: (n) => registry.get(n), define: (n, c) => registry.set(n, c) };
globalThis.document ??= {
  hidden: false,
  createElement: (tag) => makeElement(tag),
  createElementNS: (_, tag) => makeElement(tag),
};

function makeElement(tag = "div") {
  const children = [];
  const attributes = new Map();
  const classList = { add() {}, remove() {}, toggle() {} };
  const matches = (node, sel) => {
    if (sel.startsWith(".")) return String(node.className ?? "").split(/\s+/).includes(sel.slice(1));
    const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
    if (attrMatch) return node.getAttribute(attrMatch[1]) === attrMatch[2] || node.dataset?.[attrMatch[1].replace(/^data-/, "")] === attrMatch[2];
    return node.tagName === sel.toUpperCase();
  };
  const el = {
    tagName: tag.toUpperCase(),
    className: "",
    dataset: {},
    style: { setProperty() {} },
    hidden: false,
    disabled: false,
    value: "",
    textContent: "",
    innerHTML: "",
    checked: false,
    options: children,
    elements: {},
    children,
    classList,
    get childElementCount() { return children.length; },
    append(...nodes) { children.push(...nodes); },
    replaceChildren(...nodes) { children.splice(0, children.length, ...nodes); },
    add(opt) { children.push(opt); },
    close() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { attributes.set(k, String(v)); },
    getAttribute(k) { return attributes.get(k) ?? null; },
    toggleAttribute(k, force) {
      if (force === undefined) {
        if (attributes.has(k)) { attributes.delete(k); return false; }
        attributes.set(k, ""); return true;
      }
      if (force) attributes.set(k, "");
      else attributes.delete(k);
      return Boolean(force);
    },
    removeAttribute(k) { attributes.delete(k); },
    querySelector(sel) {
      for (const child of children) {
        if (matches(child, sel)) return child;
        const nested = child.querySelector?.(sel);
        if (nested) return nested;
      }
      return null;
    },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains(other) { return other === el || children.some((c) => c === other || c.contains?.(other)); },
    focus() {},
  };
  return el;
}

globalThis.Option ??= class {
  constructor(text, value) {
    this.textContent = text;
    this.value = value;
  }
};

const { DioramaView } = await import("../../custom_components/homelife/frontend/diorama.js");
const { HomeLifeCard } = await import("../../custom_components/homelife/frontend/lovelace-card.js");
await import("../../custom_components/homelife/frontend/panel.js");
const HomeLifePanel = customElements.get("homelife-panel");
const { ViewRequestMethods } = await import("../../custom_components/homelife/frontend/view/requests.js");
const { ViewPlacementMethods } = await import("../../custom_components/homelife/frontend/view/placement.js");
const { ViewRefreshMethods } = await import("../../custom_components/homelife/frontend/view/refresh.js");
const { ViewJournalMethods } = await import("../../custom_components/homelife/frontend/view/journal.js");
const { ViewResidentMethods } = await import("../../custom_components/homelife/frontend/view/residents.js");
const { ViewObjectMethods } = await import("../../custom_components/homelife/frontend/view/object-info.js");
const { journalParticipants } = await import("../../custom_components/homelife/frontend/journal-filter.js");
const { messages } = await import("../../custom_components/homelife/frontend/strings.js");
const { savePhoto } = await import("../../custom_components/homelife/frontend/memory-album.js");

function makeFormElements(names) {
  const el = makeElement("form");
  for (const name of names) {
    const input = makeElement("input");
    el.elements[name] = input;
    el.append(input);
  }
  return el;
}

test("refreshRequestSettings does not loop when pending or failing, and detects Shadow DOM focus", async () => {
  const form = makeFormElements(["quietFrom", "quietTo", "dailyLimit", "presenceEntity", "outdoorPm25Entity", "lawnMowerEntity", "eventProps", "roomOccupancy", "welcomeHome", "climateMin", "climateMax"]);
  let requestCalls = 0;
  let rootActive = null;
  const view = Object.create(DioramaView.prototype);
  view.copy = messages.en;
  view.editing = true;
  view.editTab = "settings";
  view.live = true;
  view.pending = true;
  view.room = {
    request_settings: { quiet_hours: ["23:00", "07:00"], daily_limit: 3, climate_min: 18, climate_max: 28, presence_entity: "" },
  };
  view.root = {
    getRootNode: () => ({ activeElement: rootActive }),
  };
  view.find = (sel) => (sel === ".request-settings-form" ? form : makeElement());
  view.request = async () => {
    requestCalls++;
    return false;
  };

  // Should not fetch while pending === true
  view.refreshRequestSettings();
  await Promise.resolve();
  assert.equal(requestCalls, 0);

  // When not pending and request fails (returns false), should call once and set requestSettingsFailed
  view.pending = false;
  view.refreshRequestSettings();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(requestCalls, 1);
  assert.equal(view.requestSettingsFailed, true);

  // Subsequent refreshes do not retry while requestSettingsFailed === true
  view.refreshRequestSettings();
  await Promise.resolve();
  assert.equal(requestCalls, 1);

  // Shadow DOM focus guard preserves unsaved input edits
  rootActive = form.elements.dailyLimit;
  form.elements.dailyLimit.value = "9";
  view.room.request_settings.daily_limit = 5;
  view.refreshRequestSettings();
  assert.equal(form.elements.dailyLimit.value, "9");
});

test("draftTargetIsCurrent and refresh preserve ceiling light across cross-room move", () => {
  const ctx = Object.create(DioramaView.prototype);
  Object.assign(ctx, ViewPlacementMethods.prototype, ViewRefreshMethods.prototype);
  const light = { id: "light_1", room_id: "home", x: 50, y: 50, state: "on" };
  ctx.copy = messages.en;
  ctx.language = "en";
  ctx.editing = true;
  ctx.mode = "move";
  ctx.roomId = "kitchen";
  ctx.lightId = "light_1";
  ctx.draft = {
    mode: "move",
    targetType: "fixture",
    objectId: "light_1",
    roomId: "kitchen",
    originalRoomId: "home",
    originalX: 50,
    originalY: 50,
    x: 40,
    y: 40,
  };
  ctx.room = {
    id: "home",
    lamp: { entity_id: null, room_id: "home", state: "off" },
    onboarding: { state: "done" },
    request_settings: { quiet_hours: ["23:00", "07:00"], daily_limit: 3, climate_min: 18, climate_max: 28, presence_entity: "" },
    apartment: {
      spaces: [
        { id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 },
        { id: "kitchen", kind: "kitchen", x: 3, y: 0, width: 3, height: 3 },
      ],
      doors: [],
      openings: [],
      furniture: [],
      lights: [light],
      residents: [],
      bindings: {},
    },
  };
  ctx.world = ctx.room.apartment;
  ctx.undoMoves = [];
  ctx.redoMoves = [];
  ctx.ambient = { enabled: false };
  ctx.root = {
    querySelectorAll: () => [],
    toggleAttribute() {},
    getRootNode: () => ({ activeElement: null }),
  };
  const resizeForm = makeFormElements(["width", "height", "sideX", "sideY", "neighbors"]);
  const renameForm = makeFormElements(["objectName"]);
  const placementForm = makeFormElements(["x", "y", "snap", "targetRoom"]);
  const map = new Map([
    [".plan-resize-room", resizeForm],
    [".object-rename-form", renameForm],
    [".plan-placement", placementForm],
    [".request-settings-form", makeFormElements(["quietFrom", "quietTo", "dailyLimit", "presenceEntity", "outdoorPm25Entity", "lawnMowerEntity", "eventProps", "roomOccupancy", "welcomeHome", "climateMin", "climateMax"])],
  ]);
  ctx.find = (sel) => {
    if (!map.has(sel)) map.set(sel, makeElement());
    return map.get(sel);
  };
  ctx.roomSelect = makeElement("select");
  ctx.updateSelectedRoomLabel = () => {};
  ctx.refreshRequestable = () => {};
  ctx.refreshRequestSettings = () => {};
  ctx.refreshFinishForms = () => {};
  ctx.refreshFurniturePicker = () => {};
  ctx.refreshLiveResident = () => {};
  ctx.refreshJournalDrawer = () => {};
  ctx.syncStageButtons = () => {};
  ctx.refreshResidentsPanel = () => {};
  ctx.refreshRoomPlacement = () => {};
  ctx.updateBookReason = () => {};
  ctx.updateEntityBadge = () => {};
  ctx.refreshResizePreview = () => {};
  ctx.refreshSplitPanel = () => {};
  ctx.refreshWallPanel = () => {};
  ctx.refreshWallDrag = () => {};

  assert.equal(ctx.draftTargetIsCurrent(), true);
  ctx.refresh();
  assert.equal(ctx.lightId, "light_1");
  assert.ok(ctx.draft);
});

test("refreshAlbum re-renders on albumVersion bump and expands {habit}/{friend} placeholders", () => {
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.document = { hidden: false, createElement: (tag) => makeElement(tag) };

  try {
    savePhoto(globalThis.localStorage, "data:image/jpeg;base64,YQ==", 1000, "mem_habit");
    savePhoto(globalThis.localStorage, "data:image/jpeg;base64,YQ==", 2000, "mem_friend");

    const view = Object.create(DioramaView.prototype);
    Object.assign(view, ViewJournalMethods.prototype);
    view.copy = messages.ko;
    view.language = "ko";
    view.renderer = {};
    view.contextLost = false;
    view.albumVersion = 1;
    view.room = {
      memories: [
        { id: "mem_habit", event: "habit_memory", detail: "sleep" },
        { id: "mem_friend", event: "friend_memory", peer_id: "mori", peer_name: "Mori", detail: "Mori" },
      ],
      unlocks: [],
    };
    view.world = { residents: [] };
    const nodes = new Map();
    view.find = (sel) => {
      if (!nodes.has(sel)) nodes.set(sel, makeElement());
      return nodes.get(sel);
    };

    view.refreshAlbum();
    const container = view.find(".album-photos");
    assert.equal(container.children.length, 2);
    const caption0 = container.children[0].children[1].textContent;
    const caption1 = container.children[1].children[1].textContent;
    assert.ok(!caption0.includes("{habit}"), `unexpected {habit} in ${caption0}`);
    assert.ok(!caption1.includes("{friend}"), `unexpected {friend} in ${caption1}`);
    assert.ok(caption1.includes(messages.ko.residentName), `expected localized Mori in ${caption1}`);

    // Simulate deletePhoto + albumVersion increment
    store.set("homelife.album.v1", JSON.stringify([JSON.parse(store.get("homelife.album.v1"))[1]]));
    view.albumVersion++;
    view.refreshAlbum();
    assert.equal(container.children.length, 1);
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
  }
});

test("loadAwaySummary handles initial undefined worldId and discards across actual world reset", async () => {
  const view = Object.create(DioramaView.prototype);
  Object.assign(view, ViewRequestMethods.prototype);
  view.root = { isConnected: true };
  view.awaySummary = async () => ({ items: [{ id: "a1", resident_id: "mori", kind: "heat", resolution: "verified", at: 1 }] });
  let refreshed = 0;
  view.refreshAway = () => { refreshed++; };

  // Starts while room is undefined; room arrives while in flight
  view.room = undefined;
  const p1 = view.loadAwaySummary();
  view.room = { world_id: "w1" };
  await p1;
  assert.equal(view.awayItems.length, 1);
  assert.equal(refreshed, 1);

  // Reset to world w2 while fetching for w1 discards result
  view.awayItems = [];
  const p2 = view.loadAwaySummary("w1");
  view.room = { world_id: "w2" };
  await p2;
  assert.equal(view.awayItems.length, 0);
  assert.equal(refreshed, 1);
});

test("refreshRequests schedules requestNoticeTimer for earliest expiry and resetWorldView clears transient state", () => {
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realDateNow = Date.now;
  const scheduled = [];
  const cleared = [];
  globalThis.setTimeout = (fn, delay) => {
    const id = scheduled.length + 1;
    scheduled.push({ id, delay });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (id !== undefined) cleared.push(id);
  };
  let nowMs = 100_000;
  Date.now = () => nowMs;

  try {
    const view = Object.create(DioramaView.prototype);
    Object.assign(view, ViewRequestMethods.prototype);
    view.copy = messages.en;
    view.language = "en";
    view.live = true;
    view.editing = false;
    view.viewingMode = false;
    view.pending = false;
    view.requestsPrimed = true;
    view.formatRoomTemp = (v) => `${v}°C`;
    view.residentName = (m) => m.name;
    view.roomName = (s) => s.name;
    view.wake = () => {};
    const host = makeElement();
    view.find = () => host;
    view.world = { spaces: [{ id: "home", name: "Home" }], residents: [{ id: "mori", name: "Mori" }] };
    view.room = {
      requests: [{ id: "r1", resident_id: "mori", room_id: "home", kind: "heat", state: "resolved", resolution: "verified", updated_at: 100 }],
    };

    view.refreshRequests();
    assert.equal(scheduled[0].delay, 15050);

    // 5s later, second notice arrives; timer must target r1's remaining 10s, not full 15s
    nowMs += 5000;
    view.room.requests.push({ id: "r2", resident_id: "mori", room_id: "home", kind: "cool", state: "declined", updated_at: 105 });
    view.refreshRequests();
    assert.equal(scheduled[1].delay, 10050);

    // resetWorldView clears timer and transient state
    view.homeQuestionResident = "mori";
    view.homeConditionsRoom = "home";
    view.reasonResidentId = "mori";
    view.requestSettingsFailed = true;
    view.requestCandidates = [];
    view.setEditing = () => {};
    view.selectRoom = () => {};
    view.showWholeHomeView = () => {};
    view.resetWorldView("home");
    assert.ok(cleared.includes(scheduled[1].id));
    assert.equal(view.requestNoticeTimer, undefined);
    assert.equal(view.requestNotices.size, 0);
    assert.equal(view.requestsPrimed, false);
    assert.equal(view.homeQuestionResident, null);
    assert.equal(view.homeConditionsRoom, null);
    assert.equal(view.reasonResidentId, null);
    assert.equal(view.requestSettingsFailed, false);
    assert.equal(view.requestCandidates, undefined);
  } finally {
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
    Date.now = realDateNow;
  }
});

test("HomeLifeCard fixes: deferred time, F temp, rendererFailed, reduced-motion wake, and needsEnvRebuild", () => {
  const card = Object.create(HomeLifeCard.prototype);
  card.copy = messages.en;
  card._lang = "en";
  card._hass = { config: { unit_system: { temperature: "°F" } } };
  const requestsHost = makeElement();
  card.shadowRoot = { querySelector: (sel) => (sel === ".requests" ? requestsHost : makeElement()) };
  card.room = {
    apartment: {
      spaces: [{ id: "home", name: "Living room", kind: "living" }],
      residents: [{ id: "mori", name: "Mori" }],
    },
    requests: [
      { id: "req1", resident_id: "mori", room_id: "home", kind: "heat", state: "deferred", defer_until: 1700000000 },
      { id: "req2", resident_id: "mori", room_id: "home", kind: "heat", state: "pending", message: { params: { temperature: 20 } } },
    ],
  };
  card.renderRequests();
  assert.equal(requestsHost.children.length, 2);
  assert.ok(!requestsHost.children[0].textContent.includes("around ."), "deferred request missing formatted time");
  assert.ok(requestsHost.children[1].textContent.includes("68.0°F"), "expected Fahrenheit temperature");

  // rendererFailed prevents repeated WebGL init attempts
  const card2 = Object.create(HomeLifeCard.prototype);
  let statusCalls = [];
  card2.active = () => true;
  card2.contextLost = false;
  card2.rendererFailed = false;
  card2.status = (k) => statusCalls.push(k);
  card2.canvas = null;
  card2.room = { apartment: { spaces: [] } };
  // Force Diorama3DRenderer constructor to throw via invalid canvas
  card2.drawRoom();
  assert.equal(card2.rendererFailed, true);
  assert.deepEqual(statusCalls, ["dioramaUnavailable"]);
  card2.drawRoom();
  assert.deepEqual(statusCalls, ["dioramaUnavailable"]);

  // Throttled frame under prefers-reduced-motion reschedules via wake()
  let wakes = 0;
  let renders = 0;
  const origDoc = globalThis.document;
  const origMatchMedia = globalThis.window.matchMedia;
  const origResizeObserver = globalThis.ResizeObserver;
  const origIntersectionObserver = globalThis.IntersectionObserver;
  const hasAttach = Object.hasOwn(HTMLElement.prototype, "attachShadow");
  const protoAttach = HTMLElement.prototype.attachShadow;
  const hasToggle = Object.hasOwn(HTMLElement.prototype, "toggleAttribute");
  const protoToggle = HTMLElement.prototype.toggleAttribute;
  try {
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    globalThis.IntersectionObserver = undefined;
    globalThis.window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    HTMLElement.prototype.attachShadow = function () {
      const root = makeElement();
      const canvas = makeElement("canvas");
      canvas.addEventListener = () => {};
      const sel = makeElement("select");
      sel.addEventListener = () => {};
      const btn = makeElement("button");
      btn.addEventListener = () => {};
      const dialog = makeElement("dialog");
      dialog.addEventListener = () => {};
      dialog.querySelector = (s) => s === ".ok" ? btn : null;
      root.querySelector = (s) => (s === "canvas" ? canvas : s === "select" ? sel : s === ".control-confirm" ? dialog : btn);
      this.shadowRoot = root;
      return root;
    };
    HTMLElement.prototype.toggleAttribute = () => {};
    const realCard = new HomeLifeCard();

    realCard.active = () => true;
    realCard.lastFrame = 1000;
    realCard.lastRenderTime = 1000;
    realCard.wake = () => { wakes++; };
    realCard.renderer = {
      renderer: { getContext: () => ({ isContextLost: () => false }) },
      render: () => { renders++; },
      isSettling: () => false,
    };
    realCard.frame(1010);
    assert.equal(renders, 0);
    assert.equal(wakes, 1);

    // needsEnvRebuild triggers rebuildEnvironment on drawRoom
    let rebuilt = 0;
    realCard.needsEnvRebuild = true;
    realCard.renderer.rebuildEnvironment = () => { rebuilt++; };
    realCard.renderer.setRoom = () => {};
    realCard.renderer.setSeason = () => {};
    realCard.renderer.resize = () => {};
    realCard.applyFocus = () => {};
    realCard.drawWeather = () => {};
    realCard.renderInfo = () => {};
    realCard.room = { id: "home", season: "spring", apartment: { spaces: [{ id: "home", x: 0, y: 0, width: 2, height: 2 }] } };
    realCard.drawRoom();
    assert.equal(rebuilt, 1);
    assert.equal(realCard.needsEnvRebuild, false);

    // syncVisibility resets rendererFailed when card becomes inactive so returning retries WebGL
    realCard.rendererFailed = true;
    realCard.active = () => false;
    realCard.syncVisibility();
    assert.equal(realCard.rendererFailed, false);
  } finally {
    if (hasAttach) HTMLElement.prototype.attachShadow = protoAttach;
    else delete HTMLElement.prototype.attachShadow;
    if (hasToggle) HTMLElement.prototype.toggleAttribute = protoToggle;
    else delete HTMLElement.prototype.toggleAttribute;
    globalThis.document = origDoc;
    globalThis.window.matchMedia = origMatchMedia;
    globalThis.ResizeObserver = origResizeObserver;
    globalThis.IntersectionObserver = origIntersectionObserver;
  }
});

test("journalParticipants localizes Mori peer and strings include invalid_notice", () => {
  const entry = { resident_id: "a", resident_name: "Sam", peer_id: "mori", peer_name: "Mori", event: "friend_memory" };
  const participants = journalParticipants([], [entry], "모리");
  assert.deepEqual(Object.fromEntries(participants), { a: "Sam", mori: "모리" });
  assert.ok(messages.en.invalid_notice);
  assert.ok(messages.ko.invalid_notice);
});

test("view/residents closes card when residents list becomes empty and localizes Mori affinity", () => {
  const view = Object.create(DioramaView.prototype);
  Object.assign(view, ViewResidentMethods.prototype);
  view.copy = messages.ko;
  view.editing = false;
  view.pending = false;
  view.live = true;
  view.residentCardOpen = true;
  view.selectedResidentId = "a";
  view.portraitButtons = new Map();
  view.residentName = (m) => (m.id === "mori" && m.name === "Mori" ? view.copy.residentName : m.name);
  view.roomName = (s) => s.name;
  view.formatRoomTemp = (t) => `${t}°C`;
  view.refreshHomeConditions = () => {};
  view.refreshHomeNotices = () => {};
  view.refreshRequests = () => {};
  view.refreshAway = () => {};
  const map = new Map();
  const needsEl = makeElement();
  for (const key of ["energy", "hunger", "fun"]) {
    const bar = makeElement("progress");
    bar.className = `need-${key}`;
    const val = makeElement("span");
    val.className = `need-${key}-value`;
    needsEl.append(bar, val);
  }
  map.set(".live-resident-needs", needsEl);
  view.find = (sel) => {
    if (!map.has(sel)) map.set(sel, makeElement());
    return map.get(sel);
  };
  view.root = { querySelectorAll: () => [] };
  view.setText = (sel, text) => { view.find(sel).textContent = text; };

  // With Mori as best friend, affinity uses localized Mori name
  view.room = { id: "home", environment: { room_temperatures: {} } };
  view.world = {
    spaces: [{ id: "home", name: "Home" }],
    residents: [
      { id: "a", name: "Sam", kind: "person_casual", current_room_id: "home", activity: "hot_rest", coping: { kind: "hot_rest" }, habits: { window: 5 }, affinity: { mori: 120 } },
      { id: "mori", name: "Mori", kind: "mori", current_room_id: "home", activity: "rest", affinity: {} },
    ],
  };
  view.refreshLiveResident();
  assert.equal(view.find(".live-resident-activity").textContent, "현재 활동: 더위를 식히며 쉬는 중");
  // Until the body reaches the planned room the card says so, and the label changes on arrival.
  const walker = { currentRoomId: "hall" };
  view.renderer = { residentGroups: new Map([["a", walker]]) };
  view.wake = () => {};
  view.refreshTravelling();
  assert.equal(view.find(".live-resident-activity").textContent, "현재 활동: Home 쪽으로 이동 중");
  walker.currentRoomId = "home";
  view.refreshTravelling();
  assert.equal(view.find(".live-resident-activity").textContent, "현재 활동: 더위를 식히며 쉬는 중");
  // With reduced motion a walk drawn as under way is over before the first frame looks at it.
  view.renderer.worldOrigin = { cx: 0, cz: 0 };
  walker.group = { position: { x: 0, y: 0, z: 0 } };
  walker.walk = { goal: { x: 3, y: 0 } };
  view.refreshLiveResident();
  assert.equal(view.find(".live-resident-activity").textContent, "현재 활동: 자리를 옮기는 중");
  walker.walk = null;
  view.refreshTravelling();
  assert.equal(view.find(".live-resident-activity").textContent, "현재 활동: 더위를 식히며 쉬는 중");
  view.renderer = null;
  assert.equal(view.find(".live-resident-habit").textContent, "습관: 창밖 구경하기");
  assert.ok(view.find(".live-resident-affinity").textContent.includes("모리"));

  // Removing all residents closes residentCardOpen
  view.world.residents = [];
  view.refreshLiveResident();
  assert.equal(view.residentCardOpen, false);
  assert.equal(view.find(".live-resident-card").hidden, true);
});

test("view/object-info uses room.lamp.room_id for Connected in room label", () => {
  const view = Object.create(DioramaView.prototype);
  Object.assign(view, ViewObjectMethods.prototype);
  view.copy = messages.en;
  view.mode = "bind";
  view.lightId = "l1";
  view.pending = false;
  view.loadingBindings = false;
  view.roomId = "kitchen";
  view.roomName = (s) => s.name;
  view.room = { id: "home", lamp: { entity_id: "light.lamp", room_id: "kitchen" } };
  view.world = {
    spaces: [{ id: "home", name: "Living room" }, { id: "kitchen", name: "Kitchen" }],
    lights: [{ id: "l1", room_id: "home", entity_id: null }],
  };
  view.bindingLights = [{ entity_id: "light.lamp", name: "Lamp", state: "on" }];
  const map = new Map();
  const select = makeElement("select");
  select.value = "light.lamp";
  map.set(".plan-binding [name=entity]", select);
  view.find = (sel) => {
    if (!map.has(sel)) map.set(sel, makeElement());
    return map.get(sel);
  };
  view.updateBindingStatus();
  assert.ok(view.find(".binding-details").textContent.includes("Kitchen (Lamp)"));
  assert.ok(!view.find(".binding-details").textContent.includes("Living room"));
});

test("HomeLifePanel guards disconnected render and chooseLight races/null lamp", async () => {
  const panel = Object.create(HomeLifePanel.prototype);
  panel.copy = messages.en;
  panel.isConnected = false;
  let updates = 0;
  panel.diorama = { setLoadError() {}, update() { updates++; } };
  panel.render();
  assert.equal(updates, 0);

  // chooseLight skips when dialog already open, handles null lamp, and clears duplicate options
  const dialog = makeElement("dialog");
  const dialogStatus = makeElement("p");
  dialogStatus.className = "dialog-status";
  dialog.append(dialogStatus);
  dialog.open = true;
  dialog.showModal = () => { throw new Error("InvalidStateError"); };
  panel.lightDialog = dialog;
  await panel.chooseLight(); // Must not throw

  dialog.open = false;
  dialog.showModal = () => { dialog.open = true; };
  panel.isConnected = true;
  panel.room = { id: "home", lamp: null, apartment: { spaces: [{ id: "home", area_id: null }] } };
  panel.lightChoice = makeElement("select");
  panel.lightSubmit = makeElement("button");
  const panelMap = new Map();
  const onboardingEl = makeElement("section");
  const connectBtn = makeElement("button");
  connectBtn.setAttribute("data-action", "onboarding-connect");
  onboardingEl.append(connectBtn);
  panelMap.set(".onboarding", onboardingEl);
  panel.find = (sel) => {
    if (!panelMap.has(sel)) panelMap.set(sel, makeElement());
    return panelMap.get(sel);
  };
  panel.diorama = {
    setLoadError() {},
    update() {},
    headingTitle: () => "Home",
    focused: false,
    editing: false,
  };
  panel._hass = {
    callWS: async () => [{ entity_id: "light.a", name: "Light A", area: null, area_id: null }],
  };
  await panel.chooseLight();
  assert.equal(panel.lightChoice.options.length, 1);
});

test("late request_settings responses are ignored on reset/disconnect and reconnect clears requestSettingsFailed", async () => {
  const form = makeFormElements(["quietFrom", "quietTo", "dailyLimit", "presenceEntity", "outdoorPm25Entity", "lawnMowerEntity", "eventProps", "roomOccupancy", "welcomeHome", "climateMin", "climateMax"]);
  const view = Object.create(DioramaView.prototype);
  let resolveReq;
  view.copy = messages.en;
  view.language = "en";
  view.editing = true;
  view.editTab = "settings";
  view.live = true;
  view.pending = false;
  view.room = {
    request_settings: { quiet_hours: ["23:00", "07:00"], daily_limit: 3, climate_min: 18, climate_max: 28, presence_entity: "" },
  };
  view.root = {
    isConnected: true,
    dataset: {},
    getRootNode: () => ({ activeElement: null }),
  };
  view.find = (sel) => (sel === ".request-settings-form" ? form : makeElement());
  view.request = () => new Promise((r) => { resolveReq = r; });
  view.setEditing = () => {};
  view.selectRoom = () => {};
  view.showWholeHomeView = () => {};

  view.refreshRequestSettings();
  assert.equal(view.requestSettingsLoading, true);
  view.resetWorldView("home");
  resolveReq({ presence_candidates: [{ entity_id: "person.late", name: "Late" }] });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(view.requestCandidates, undefined);

  // Live reconnect (false -> true) clears requestSettingsFailed
  view.requestSettingsFailed = true;
  view.live = false;
  view.rendererFailed = true;
  view.root.hidden = false;
  view.syncResidentForecast = () => {};
  view.source = makeElement("select");
  view.refresh = () => {};
  view.setText = () => {};
  view.updateLoadingProgress = () => {};
  view.update(undefined, null, messages.en, true, false);
  assert.equal(view.requestSettingsFailed, false);
});

test("hidden-restored WebGL context recovers immediately when visibility returns", () => {
  const prevResize = globalThis.ResizeObserver;
  const prevMatchMedia = globalThis.matchMedia;
  const prevIntersection = globalThis.IntersectionObserver;
  const prevDoc = globalThis.document;
  try {
    globalThis.ResizeObserver = class { observe() {} disconnect() {} };
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    globalThis.IntersectionObserver = undefined;
    const root = makeElement("section");
    root.isConnected = true;
    root.querySelector = () => makeElement();
    globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {}, createElement: (t) => makeElement(t) };

    const view = new DioramaView(root, {});
    let rebuilt = 0;
    let setRoomCalls = 0;
    let wakes = 0;
    view.needsEnvRebuild = true;
    view.contextLost = false;
    view.rendererFailed = false;
    view.stageVisible = true;
    view.fallbackEl = makeElement();
    view.fallbackEl.hidden = false;
    view.wake = () => { wakes++; };
    view.room = { id: "home", season: "spring", apartment: { spaces: [{ id: "home", x: 0, y: 0, width: 2, height: 2 }] } };
    view.renderer = {
      rebuildEnvironment: () => { rebuilt++; },
      setRoom: () => { setRoomCalls++; },
      setSeason: () => {},
      setEditMode: () => {},
      setDraft: () => {},
      setOpeningDraft: () => {},
      setRoomPreview: () => {},
      setWeather: () => {},
    };

    view.onVisibilityChange();
    assert.equal(rebuilt, 1);
    assert.equal(setRoomCalls, 1);
    assert.equal(view.needsEnvRebuild, false);
    assert.equal(view.fallbackEl.hidden, true);
    assert.equal(wakes, 1);
  } finally {
    globalThis.ResizeObserver = prevResize;
    globalThis.matchMedia = prevMatchMedia;
    globalThis.IntersectionObserver = prevIntersection;
    globalThis.document = prevDoc;
  }
});

test("journal preserves renamed Mori subject and album omits untranslated event IDs from captions", () => {
  const prevStorage = globalThis.localStorage;
  const prevDoc = globalThis.document;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.document = { hidden: false, createElement: (tag) => makeElement(tag) };

  try {
    savePhoto(globalThis.localStorage, "data:image/jpeg;base64,YQ==", 1000, "mem_unknown");

    const view = Object.create(DioramaView.prototype);
    Object.assign(view, ViewJournalMethods.prototype);
    view.copy = messages.ko;
    view.language = "ko";
    view.editing = false;
    view.journalOpen = true;
    view.viewingMode = false;
    view.journalFilter = "all";
    view.journalDate = "";
    view.journalResident = "";
    view.renderer = {};
    view.contextLost = false;
    view.albumVersion = 1;
    view.journalDrawerEl = makeElement();
    view.room = {
      journal: [{ at: 100, resident_id: "mori", resident_name: "새싹", event: "habit_memory", detail: "sleep" }],
      memories: [{ id: "mem_unknown", at: 200, resident_id: "mori", resident_name: "새싹", event: "future_unknown_event" }],
      unlocks: [],
    };
    view.world = { residents: [] };
    const nodes = new Map();
    view.find = (sel) => {
      if (!nodes.has(sel)) nodes.set(sel, makeElement());
      return nodes.get(sel);
    };

    view.refreshJournalDrawer();
    const list = view.find(".journal-list");
    assert.equal(list.children.length, 1);
    assert.ok(list.children[0].children[1].textContent.startsWith("새싹"));

    const caption = view.find(".album-photos").children[0].children[1].textContent;
    assert.ok(!caption.includes("future_unknown_event"));
  } finally {
    globalThis.localStorage = prevStorage;
    globalThis.document = prevDoc;
  }
});
