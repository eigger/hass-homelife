import { clearActivityIcons, updateActivityIcons } from "./activity-icons.js";
import { clearSleepDreams, updateSleepDreams } from "./sleep-dream.js";
import { ViewerVisit } from "./viewer-visit.js";
import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";
import { structureSignature, liveStateSignature } from "./scene/state-signature.js";
import { computeLoadingState } from "./loading-progress.js";
import { messages } from "./strings.js";
import { activeRequests, noticeModel, requestCardModel } from "./request-card.js";
import { travellingResidents, residentActivityKey } from "./resident-thought.js";
import { roomNameKind } from "./view/catalog.js";
import { frameDue, advanceFrameTime } from "./render-policy.js";
import { CardControls } from "./card-controls.js";
import { climateView, formatValue, parseClimateConfig, placeRug, placementKey, resolveComfort, roomReadings } from "./climate-model.js";

// Read-only by default: it only uses the admin-only subscription unless `controls: true`.
export class HomeLifeCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<style>
      ha-card{display:block;overflow:hidden;color:var(--primary-text-color,#253329);font-family:var(--paper-font-body1_-_font-family,system-ui)}
      .toolbar select,.toolbar button{min-height:36px;min-width:36px;border:1px solid var(--divider-color,#8e9a8d66);border-radius:10px;color:inherit;background:var(--secondary-background-color,#eef3ea);cursor:pointer}
      .toolbar select:focus-visible,.toolbar button:focus-visible{outline:3px solid var(--accent-color,#4c8bf5);outline-offset:2px}
      .toolbar select{flex:1;padding:0 6px}.toolbar button{flex:none}.toolbar{flex-wrap:wrap}
      .residents span{padding:5px 9px;border-radius:12px;background:var(--secondary-background-color,#eef3ea)}
      .residents{margin-top:10px} .stage{height:var(--homelife-card-height,320px);min-height:180px;position:relative;touch-action:none}
      canvas{width:100%;height:100%;display:block} .status{padding:8px 12px} .residents{display:flex;gap:8px;flex-wrap:wrap;padding:0 12px 12px;font-size:.85em}
      .toolbar{display:flex;gap:8px;align-items:center;padding:8px 12px} select,button{font:inherit} [hidden]{display:none!important} .hazards p{margin:0 12px 8px;padding:8px 10px;border-radius:10px;background:#5c241c;color:#fff6e8;font-size:13px}
      .card-loading{display:grid;place-items:center;padding:18px 12px;pointer-events:none}
      .card-loading-box{display:grid;gap:6px;width:min(240px,100%);text-align:center;font-size:.9em}
      .card-loading-box progress{width:100%;height:7px;accent-color:var(--accent-color,#6f8f54)}
      .requests{display:grid;gap:6px;padding:0 12px 12px;font-size:.85em} .requests p{margin:0;padding:6px 10px;border-radius:10px;background:var(--secondary-background-color,#eef3ea)} .requests small{display:block;opacity:.7}
      :host([mini]) .stage{height:var(--homelife-card-height,220px)}
      .climate-list{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
      .devices{position:relative;height:0;z-index:2}.devices ul{margin:0;padding:0;list-style:none}
      .devices button{position:absolute;left:8px;top:8px;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
      .devices button:focus-visible{width:auto;height:auto;max-width:calc(100% - 16px);padding:8px 12px;clip:auto;white-space:normal;text-align:left;border-radius:10px;color:var(--primary-text-color,#253329);background:var(--card-background-color,#fff);outline:3px solid var(--accent-color,#4c8bf5)}
      .toast{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);box-sizing:border-box;width:max-content;max-width:calc(100% - 24px);margin:0;padding:8px 14px;border-radius:12px;background:#253329;color:#fff;font-size:.9em;text-align:center;word-break:keep-all;pointer-events:none}.toast:empty{padding:0;background:none}
      .control-confirm{box-sizing:border-box;width:min(320px,calc(100vw - 32px));padding:18px;border:0;border-radius:16px;color:var(--primary-text-color,#253329);background:var(--card-background-color,#fff);box-shadow:0 12px 40px #0006}.control-confirm::backdrop{background:#0007}
      .control-confirm p{margin:0 0 16px;overflow-wrap:anywhere;word-break:keep-all}.control-confirm form{display:flex;gap:8px;justify-content:flex-end}
      .control-confirm button{min-height:40px;padding:0 16px;border-radius:10px;border:1px solid var(--divider-color,#8e9a8d66);color:inherit;background:var(--secondary-background-color,#eef3ea);cursor:pointer}.control-confirm .ok{background:#a3432f;border-color:#a3432f;color:#fff}.control-confirm .ok:disabled{opacity:.45;cursor:default}
    </style><ha-card><div class="toolbar"><label for="room"></label><select id="room"></select><button type="button" class="zoom-in" aria-label="+">+</button><button type="button" class="zoom-out" aria-label="−">−</button><button type="button" class="reset"></button></div><div class="card-loading" role="status" aria-live="polite"><div class="card-loading-box"><strong class="loading-title"></strong><progress class="loading-bar" max="100" value="20"></progress><span class="loading-label"></span></div></div><div class="hazards" role="status" aria-live="polite" hidden></div><div class="devices"><ul hidden></ul></div><div class="stage"><canvas aria-hidden="true"></canvas><p class="toast" role="status" aria-live="polite"></p></div><ul class="climate-list" hidden></ul><p class="status" role="status"></p><div class="residents" aria-live="polite"></div><div class="requests" aria-live="polite" hidden></div><dialog class="control-confirm" aria-labelledby="control-question"><p id="control-question"></p><form method="dialog"><button class="cancel" value="cancel"></button><button class="ok" value="confirm"></button></form></dialog></ha-card>`;
    this.activityIcons = new Map();
    this.sleepDreams = new Map();
    this.canvas = this.shadowRoot.querySelector("canvas");
    this.controls = new CardControls(this);
    this.select = this.shadowRoot.querySelector("select");
    this.select.addEventListener("change", () => { this.focus = this.select.value; this.applyFocus(); });
    this.shadowRoot.querySelector(".reset").addEventListener("click", () => { this.renderer?.resetCamera(); if (this.options?.top) this.renderer?.frameTopView(); this.wake(); });
    this.shadowRoot.querySelector(".zoom-in").addEventListener("click", () => { this.renderer?.zoom(-120); this.wake(); });
    this.shadowRoot.querySelector(".zoom-out").addEventListener("click", () => { this.renderer?.zoom(120); this.wake(); });
    this.visibility = () => this.syncVisibility();
    this.motionChanged = () => this.wake();
    this.ready = () => this.subscribe();
    this.disconnected = () => { this.endSubscription(); this.room = undefined; this.showLive(false); this.status("reconnecting"); };
    this.resize = new ResizeObserver(() => { this.renderer?.resize(); if (this.options?.top) this.renderer?.frameTopView(true); this.wake(); });
    this.visit = new ViewerVisit("card", () => this.wake());
    this.intersection = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => {
      for (const entry of entries) {
        // The host controls subscriptions, even when the loading stage is hidden.
        if (entry.target === this.canvas) this.visit.observe(entry);
        else this.visible = entry.isIntersecting;
      }
      this.syncVisibility();
    }, { threshold: [0, 0.5] });
    this.visible = true;
    this.motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.pointers = new Map();
    this.pinchDistance = 0;
    this.contextLost = false;
    this.needsEnvRebuild = false;
    this.rendererFailed = false;
    this.firstFrameRendered = false;
    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault(); this.controls.invalidate(); this.contextLost = true; this.needsEnvRebuild = true; this.firstFrameRendered = false; this.pointers.clear(); this.pinchDistance = 0; this.stop(); this.status("contextLost");
    });
    this.canvas.addEventListener("webglcontextrestored", () => {
      queueMicrotask(() => {
        if (!this.contextLost) return;
        this.contextLost = false;
        this.signature = undefined; this.liveSignature = undefined; this.weatherSet = false; this.seasonSet = false; this.season = undefined;
        if (this.isConnected && this.active() && this.room?.apartment) {
          this.needsEnvRebuild = false;
          this.status("");
          this.renderer?.rebuildEnvironment?.();
          this.drawRoom();
          this.controls.update();
        }
      });
    });
    const distance = () => { const [a, b] = [...this.pointers.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
    this.canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || this.contextLost) return;
      this.visit.reset();
      this.pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (this.pointers.size === 2) this.pinchDistance = distance();
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* Synthetic or released pointer. */ }
    });
    this.canvas.addEventListener("pointermove", (e) => {
      const point = this.pointers.get(e.pointerId); if (!point) return;
      const dx = e.clientX - point.x, dy = e.clientY - point.y;
      point.x = e.clientX; point.y = e.clientY;
      if (this.pointers.size === 1) { if (!this.options?.top) this.renderer?.orbit(dx, dy); }
      else { const next = distance(); if (next && this.pinchDistance) this.renderer?.zoom((this.pinchDistance - next) * 4.5); this.pinchDistance = next; }
      this.wake();
    });
    const release = (e) => { if (this.pointers.delete(e.pointerId)) this.wake(); if (this.pointers.size === 2) this.pinchDistance = distance(); else if (this.pointers.size < 2) this.pinchDistance = 0; };
    this.canvas.addEventListener("pointerup", release); this.canvas.addEventListener("pointercancel", release); this.canvas.addEventListener("lostpointercapture", release);
    this.canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.visit.reset(); this.renderer?.zoom(e.deltaY); this.wake(); }, { passive: false });
    this.showLive(false);
    this.comfortMemory = new Map();
    this.frame = (time) => {
      this.raf = undefined;
      if (!this.active() || !this.renderer) return;
      if (!frameDue(time, this.lastRenderTime, 30)) { this.wake(); return; }
      const dt = this.lastFrame != null ? Math.min((time - this.lastFrame) / 1000, 0.1) : 0;
      this.lastFrame = time;
      this.lastRenderTime = advanceFrameTime(time, this.lastRenderTime, 30);
      const gl = this.renderer.renderer.getContext();
      if (gl.isContextLost()) return;
      try { this.renderer.render(time, dt, !this.motion.matches); } catch (error) { if (gl.isContextLost()) return; throw error; }
      if (!this.firstFrameRendered) { this.firstFrameRendered = true; this.updateLoadingProgress(); }
      this.visit.frame(this.renderer, this.room?.apartment && !this.pointers.size, this.motion.matches);
      updateSleepDreams(this.sleepDreams, this.renderer, time, this.canvas.parentElement, this.motion.matches,
        { residents: this.room?.apartment?.residents, copy: this.copy });
      this.updateActivityIcons(time);
      const travelling = [...travellingResidents(this.renderer, this.room?.apartment)].join();
      if (travelling !== (this.travellingKey ?? "")) { this.travellingKey = travelling; this.renderInfo(); }
      if (!this.motion.matches || this.renderer.viewerGreeting || this.renderer.expressionActive || this.renderer.isSettling()) this.wake();
      else { this.lastFrame = undefined; this.lastRenderTime = undefined; }
    };
  }
  setConfig(config) {
    if (!config || (config.room != null && typeof config.room !== "string") || (config.mini != null && typeof config.mini !== "boolean") || (config.controls != null && typeof config.controls !== "boolean") || (config.quality != null && !["low", "balanced", "high"].includes(config.quality))) throw new Error("Invalid HomeLife card configuration");
    const options = parseClimateConfig(config);
    this.options = options;
    this.comfortMemory = new Map();
    this.showResidents();
    this.config = config; this.renderer?.setQuality(config.quality ?? "balanced", this.room); this.focus = config.room || ""; this.toggleAttribute("mini", Boolean(config.mini));
    this.controls?.configure(config.controls === true);
    this.translate?.();
    if (this.room) { this.drawRoom(); this.updateClimate(); this.applyFocus(); }
  }
  getCardSize() { return this.config?.mini ? 3 : 5; }
  getGridOptions() { return { columns: 12, min_columns: 6, rows: this.config?.mini ? 4 : 6, min_rows: 3 }; }
  set hass(value) {
    const changed = this._hass?.connection !== value?.connection;
    this._hass = value;
    const lang = (value?.locale?.language ?? value?.language ?? "en").startsWith("ko") ? "ko" : "en";
    const langChanged = lang !== this._lang;
    this._lang = lang;
    this.copy = messages[lang];
    if (langChanged || !this._translatedOnce) {
      this._translatedOnce = true;
      this.translate();
    }
    if (changed && this.isConnected) { this.endSubscription(); this.room = undefined; this.showLive(false); this.unwatch(); this.watch(); }
    if (this.room) this.drawWeather();
    // Readings grow stale and the unit system can change without a new snapshot.
    if (this.room && this.options?.mode !== "off" && (Date.now() - (this._climateAt ?? 0) > 60000 || this._fahrenheit !== this.fahrenheit())) this.updateClimate();
  }
  fahrenheit() { return this._hass?.config?.unit_system?.temperature === "°F"; }
  showResidents() {
    const list = this.shadowRoot?.querySelector?.(".residents");
    if (list) list.hidden = !this.live || this.options?.showResidents === false;
  }
  clearClimateList() {
    const list = this.shadowRoot?.querySelector?.(".climate-list");
    if (!list) return;
    list.hidden = true;
    delete list.dataset.sig;
    list.replaceChildren();
  }
  updateClimate() {
    const options = this.options;
    const list = this.shadowRoot?.querySelector?.(".climate-list");
    if (!options || (options.mode === "off" && !this._climateShown)) return;
    const room = this.room, world = room?.apartment;
    const fahrenheit = this._fahrenheit = this.fahrenheit();
    this._climateAt = Date.now();
    const rooms = [];
    if (world && options.mode !== "off") {
      const key = placementKey(room);
      if (key !== this._placementKey) { this._placementKey = key; this._placements = new Map(); }
      const comfort = resolveComfort(options.comfort, fahrenheit);
      const readings = roomReadings(room);
      const memory = this.comfortMemory ??= new Map();
      for (const space of world.spaces) {
        const values = readings.get(space.id);
        const view = values && climateView(values, options.mode, comfort, fahrenheit, memory.get(space.id));
        if (!view) { memory.delete(space.id); continue; }
        memory.set(space.id, view.active);
        if (!this._placements.has(space.id)) this._placements.set(space.id, placeRug(room, space));
        rooms.push({ ...view, id: space.id, space, values, rug: this._placements.get(space.id) });
      }
    }
    this._climateShown = rooms.length > 0;
    this.renderer?.setClimate(rooms);
    // With reduced motion nothing else draws, so a change asks for its own frame.
    const drawn = JSON.stringify(rooms.map(({ id, lines, border, tint, effect, rug }) => [id, lines, border, tint, effect, rug]));
    if (drawn !== this._climateSig) { this._climateSig = drawn; this.wake(); }
    if (!list || !this.copy) return;
    const items = rooms.map(({ space, values, metrics, states }) => {
      const name = space.name || this.copy[roomNameKind(space)] || space.id;
      const shown = metrics.map((metric) => formatValue(metric, values[metric], fahrenheit, true)).join(", ");
      const words = states.map((state) => this.copy[`climate_${state}`]).join(", ") || this.copy.climate_comfortable;
      return `${name}: ${shown}. ${words}`;
    });
    list.hidden = !items.length;
    list.setAttribute("aria-label", this.copy.climateList);
    const sig = JSON.stringify(items);
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    list.replaceChildren(...items.map((text) => { const item = document.createElement("li"); item.textContent = text; return item; }));
  }
  connectedCallback() { this.resize.observe(this.canvas); this.intersection?.observe(this); this.intersection?.observe(this.canvas); document.addEventListener("visibilitychange", this.visibility); this.motion.addEventListener("change", this.motionChanged); this.translate(); this.watch(); }
  updateActivityIcons(time) {
    const hidden = this.room?.apartment?.residents?.some(r => r.conversation || r.social_peer_id);
    updateActivityIcons(this.activityIcons, this.renderer, time, this.canvas.parentElement, this.motion.matches, { hidden });
  }
  disconnectedCallback() { clearActivityIcons(this.activityIcons); clearSleepDreams(this.sleepDreams); this.endSubscription(); this.unwatch(); document.removeEventListener("visibilitychange", this.visibility); this.motion.removeEventListener("change", this.motionChanged); this.resize.disconnect(); this.intersection?.disconnect(); this.stop(); this._unsubAssetProgress?.(); this._unsubAssetProgress = null; this.renderer?.dispose(); this.renderer = undefined; this.room = undefined; this.signature = undefined; this.liveSignature = undefined; this.weatherSet = false; this.seasonSet = false; this.season = undefined; this.condition = undefined; this._celestialKey = ""; this._celestialAt = 0; this._skyHeadingAt = 0; this.firstFrameRendered = false; this.contextLost = false; this.needsEnvRebuild = false; this.rendererFailed = false; this.pointers.clear(); this.pinchDistance = 0; this.comfortMemory?.clear(); this._climateShown = false; this._climateSig = undefined; this.clearClimateList(); }
  active() { return this.isConnected && !document.hidden && this.visible; }
  syncVisibility() { if (this.active()) { if (!this.subscription) this.subscribe(); if (!this.contextLost && !this.rendererFailed && this.room?.apartment && (!this.renderer || this.needsEnvRebuild)) this.drawRoom(); this.wake(); } else { this.pointers.clear(); this.pinchDistance = 0; this.rendererFailed = false; this.endSubscription(); this.stop(); } }
  watch() { if (!this._hass?.connection) return; this.connection = this._hass.connection; this.connection.addEventListener("ready", this.ready); this.connection.addEventListener("disconnected", this.disconnected); this.syncVisibility(); }
  unwatch() { this.connection?.removeEventListener("ready", this.ready); this.connection?.removeEventListener("disconnected", this.disconnected); this.connection = null; }
  endSubscription() { this.controls?.invalidate(); this.subscription = null; clearTimeout(this.retry); this.retry = undefined; if (this.unsubscribe) Promise.resolve(this.unsubscribe()).catch(() => {}); this.unsubscribe = null; }
  async subscribe() {
    if (!this.connection || !this.active()) return;
    this.endSubscription(); const token = Symbol(); this.subscription = token; this.status("");
    try {
      const unsubscribe = await this.connection.subscribeMessage((room) => { if (this.subscription !== token) return; this.room = room; this.showLive(Boolean(room?.apartment)); if (room?.apartment) { if (!this.contextLost && !this.rendererFailed) this.status(""); this.drawRoom(); this.controls?.update(); } else { this.controls?.invalidate(); this.status("room_unavailable"); } }, { type: "homelife/subscribe" }, { resubscribe: false });
      if (this.subscription === token) this.unsubscribe = unsubscribe; else await unsubscribe();
    } catch (error) {
      if (this.subscription === token) {
        this.subscription = null; this.room = undefined; this.showLive(false);
        this.status(error?.code === "unauthorized" ? "unauthorized" : error?.code === "unknown_command" ? "reconnecting" : "failed");
        if (error?.code === "unknown_command") this.retry = setTimeout(() => { void this.subscribe(); }, 2000);
      }
    }
  }
  translate() { if (!this.copy) return; this.shadowRoot.querySelector("label").textContent = this.copy.dioramaRoom; this.shadowRoot.querySelector(".reset").textContent = this.options?.top ? this.copy.resetView : this.copy.frontView; this.shadowRoot.querySelector(".zoom-in").setAttribute("aria-label", this.copy.zoomIn); this.shadowRoot.querySelector(".zoom-out").setAttribute("aria-label", this.copy.zoomOut); if (this.error) this.status(this.error); this.updateLoadingProgress?.(); if (this.room) { this.renderInfo(); this.updateClimate(); } this.controls?.render(); }
  showLive(live) { if (!live) { this.shadowRoot.querySelector(".requests").hidden = true; this.shadowRoot.querySelector(".hazards").hidden = true; } this.shadowRoot.querySelector(".stage").hidden = !live; this.live = live; this.showResidents(); if (!live) { const list = this.shadowRoot.querySelector(".climate-list"); if (list) list.hidden = true; } this.shadowRoot.querySelector(".toolbar").hidden = !live; if (!live) this.stop(); this.updateLoadingProgress?.(); }
  status(key) { this.error = key; const node = this.shadowRoot.querySelector(".status"); node.textContent = key ? (this.copy?.[key] ?? key) : ""; node.hidden = !key; this.updateLoadingProgress?.(); }
  updateLoadingProgress() {
    const box = this.shadowRoot?.querySelector?.(".card-loading");
    if (!box) return;
    const state = computeLoadingState({
      hasRoom: Boolean(this.room?.apartment),
      firstFrameRendered: this.firstFrameRendered,
      rendererFailed: this.error === "dioramaUnavailable",
      contextLost: this.contextLost,
      hasError: Boolean(this.error),
      assetProgress: this.renderer?.getAssetProgress?.(),
    });
    box.hidden = !state.showOverlay;
    if (!state.showOverlay) return;
    const title = box.querySelector(".loading-title");
    const bar = box.querySelector(".loading-bar");
    const label = box.querySelector(".loading-label");
    if (title && this.copy?.loadingHome) title.textContent = this.copy.loadingHome;
    if (bar) bar.value = state.percent;
    if (label) {
      label.textContent = state.stage === "connecting"
        ? (this.copy?.loadingConnecting ?? "Connecting…")
        : (this.copy?.loadingScene ?? "Preparing 3D diorama…");
    }
  }
  drawRoom() {
    if (!this.active() || this.contextLost || this.rendererFailed || !this.room?.apartment) return;
    if (!this.renderer) {
      try {
        this.renderer = new Diorama3DRenderer(this.canvas);
        this._unsubAssetProgress?.();
        this._unsubAssetProgress = this.renderer.onAssetProgress?.(() => {
          this.updateLoadingProgress();
          this.wake();
        }) ?? null;
        this.renderer.setQuality(this.config?.quality ?? "balanced");
      } catch {
        this.rendererFailed = true;
        this.status("dioramaUnavailable");
        return;
      }
    }
    if (this.needsEnvRebuild) {
      this.needsEnvRebuild = false;
      this.status("");
      this.renderer.rebuildEnvironment?.();
    }
    const room = this.room;
    const signature = structureSignature(room);
    const liveSig = liveStateSignature(room);
    if (signature !== this.signature) {
      this.signature = signature; this.liveSignature = liveSig;
      this.renderer.setRoom(room, { roomId: this.focus || room.id }); this.applyFocus();
    } else if (liveSig !== this.liveSignature) {
      this.liveSignature = liveSig;
      this.renderer.updateLiveState(room);
    } else this.renderer.setResidents(room);
    if (room.season !== this.season || !this.seasonSet) { this.season = room.season; this.seasonSet = true; this.renderer.setSeason(room.season); }
    this.drawWeather(); this.renderInfo(); this.updateClimate(); this.renderer.resize(); this.wake();
  }
  drawWeather() { if (!this.renderer) return; const states = this._hass?.states ?? {}; const hasValid = (st) => st && !["unknown", "unavailable", ""].includes(st.state); let id = this.room?.weather_entity_id; if (!id) { const ids = Object.keys(states).filter((key) => key.startsWith("weather.")).sort(); id = ids.find((key) => hasValid(states[key])) ?? ids[0]; } const condition = hasValid(states[id]) ? states[id]?.state : undefined; if (condition !== this.condition || !this.weatherSet) { this.condition = condition; this.weatherSet = true; this.renderer.setWeather(weatherScene(condition)); this.wake(); } const now = Date.now(); if (!this._skyHeading || !this._skyHeadingAt || now - this._skyHeadingAt > 60000) { let heading = "south"; try { const saved = this.room?.request_settings?.sky_heading ?? localStorage.getItem("homelife.skyHeading"); if (["south", "north", "east", "west"].includes(saved)) heading = saved; } catch { /* default south */ } this._skyHeading = heading; this._skyHeadingAt = now; } const sunState = states["sun.sun"]; const lat = this._hass?.config?.latitude; const lon = this._hass?.config?.longitude; const key = `${lat ?? ""},${lon ?? ""},${sunState?.attributes?.elevation ?? ""},${sunState?.attributes?.azimuth ?? ""},${this._skyHeading}`; if (key !== this._celestialKey || !this._celestialAt || now - this._celestialAt > 60000) { this._celestialKey = key; this._celestialAt = now; this.renderer.setCelestial({ lat, lon, sunState, heading: this._skyHeading }); } }
  renderInfo() {
    if (!this.room?.apartment || !this.copy) return;
    const world = this.room.apartment, previous = this.focus || "";
    const selectSig = JSON.stringify([this.copy.wholeHome, this.copy.liveResidentUnknown, previous, world.spaces.map((s) => [s.id, s.name ?? "", s.kind])]);
    if (this.select.dataset.sig !== selectSig) {
      this.select.dataset.sig = selectSig;
      this.select.replaceChildren();
      const add = (value, label) => { const option = document.createElement("option"); option.value = value; option.textContent = label; this.select.append(option); };
      add("", this.copy.wholeHome);
      for (const space of world.spaces) add(space.id, space.name || this.copy[roomNameKind(space)] || space.id);
      if (previous && !world.spaces.some((space) => space.id === previous)) add(previous, `${previous} (${this.copy.liveResidentUnknown})`);
      this.select.value = previous;
    }
    const list = this.shadowRoot.querySelector(".residents");
    const travelling = travellingResidents(this.renderer, world);
    const items = (world.residents ?? []).map((member) => {
      const name = member.id === "mori" && member.name === "Mori" ? this.copy.residentName : member.name;
      if (travelling.has(member.id)) {
        const space = world.spaces.find(({ id }) => id === member.current_room_id);
        return `${name}: ${this.copy.residentTravelling.replace("{room}", space.name || this.copy[roomNameKind(space)] || space.id)}`;
      }
      const action = this.copy[residentActivityKey(member, this.renderer)] ?? this.copy[`act_${member.activity}`];
      return `${name}: ${action || this.copy.liveResidentUnknown}`;
    });
    const resSig = JSON.stringify(items);
    if (list.dataset.sig !== resSig) {
      list.dataset.sig = resSig;
      list.replaceChildren(...items.map((text) => { const item = document.createElement("span"); item.textContent = text; return item; }));
    }
    this.renderRequests();
    this.renderHazards();
  }
  renderHazards() {
    const host = this.shadowRoot.querySelector(".hazards");
    const world = this.room?.apartment;
    const roomName = (id) => { const space = world.spaces.find((item) => item.id === id); return space ? (space.name || this.copy[roomNameKind(space)] || "") : ""; };
    const lines = !world || !this.copy ? [] : (this.room.notices ?? []).filter(({ kind }) => kind === "hazard")
      .map((notice) => noticeModel(notice, this.copy, { roomName })?.text).filter(Boolean);
    host.hidden = !lines.length;
    const sig = JSON.stringify(lines);
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;
    host.replaceChildren(...lines.map((text) => { const line = document.createElement("p"); line.textContent = text; return line; }));
  }
  renderRequests() {
    const host = this.shadowRoot.querySelector(".requests");
    const world = this.room?.apartment;
    const open = world && this.copy ? activeRequests(this.room.requests) : [];
    host.hidden = !open.length;
    const locale = this._lang === "ko" ? "ko-KR" : "en-US";
    const isFahrenheit = this._hass?.config?.unit_system?.temperature === "°F";
    const formatTemperature = (value) => (
      !Number.isFinite(value) ? "" : isFahrenheit ? `${(value * 9 / 5 + 32).toFixed(1)}°F` : `${value}°C`
    );
    const formatTime = (at) => new Date(at * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    const lines = open.map((request) => {
      const member = world.residents?.find((item) => item.id === request.resident_id);
      const space = world.spaces.find((item) => item.id === request.room_id);
      const name = member?.id === "mori" && member.name === "Mori" ? this.copy.residentName : (member?.name ?? request.resident_name);
      const model = requestCardModel(request, this.copy, {
        residentName: name,
        roomName: space ? (space.name || this.copy[roomNameKind(space)] || "") : "",
        formatTemperature,
        formatTime,
      });
      return [`${name}: ${model.text}`, [model.status, this.copy.requestReadOnly].filter(Boolean).join(" ")];
    });
    const sig = JSON.stringify(lines);
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;
    host.replaceChildren(...lines.map(([text, note]) => { const line = document.createElement("p"); line.textContent = text; const small = document.createElement("small"); small.textContent = note; line.append(small); return line; }));
  }
  applyFocus() { if (!this.renderer) return; if (this.focus && this.room?.apartment?.spaces.some((space) => space.id === this.focus)) this.renderer.focusRoom(this.focus); else this.renderer.showWholeHome(); if (this.options?.top) { this.renderer.resize(); this.renderer.frameTopView(); if (!this.firstFrameRendered) this.renderer.snapCamera = true; } this.wake(); }
  stop() {
    this.visit?.hide();
    if (this.renderer) this.renderer.viewerGreeting = null;
    if (this.raf !== undefined) cancelAnimationFrame(this.raf);
    this.raf = undefined;
    this.lastFrame = this.lastRenderTime = undefined;
  }
  wake() { if (this.active() && !this.contextLost && this.renderer && this.raf === undefined) this.raf = requestAnimationFrame(this.frame); }
}

if (!customElements.get("homelife-card")) customElements.define("homelife-card", HomeLifeCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "homelife-card")) window.customCards.push({ type: "homelife-card", name: "HomeLife", description: "HomeLife diorama, read-only by default" });
