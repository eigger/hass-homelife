import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";
import { structureSignature, liveStateSignature } from "./scene/state-signature.js";
import { messages } from "./strings.js";

// This card deliberately exposes only the existing admin-only subscription.
export class HomeLifeCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<style>
      ha-card{display:block;overflow:hidden;color:var(--primary-text-color,#253329);font-family:var(--paper-font-body1_-_font-family,system-ui)}
      .toolbar select,.toolbar button{min-height:36px;min-width:36px;border:1px solid var(--divider-color,#8e9a8d66);border-radius:10px;color:inherit;background:var(--secondary-background-color,#eef3ea);cursor:pointer}
      .toolbar select{flex:1;padding:0 6px}.toolbar button{flex:none}.toolbar{flex-wrap:wrap}
      .residents span{padding:5px 9px;border-radius:12px;background:var(--secondary-background-color,#eef3ea)}
      .residents{margin-top:10px} .stage{height:var(--homelife-card-height,320px);min-height:180px;position:relative;touch-action:none}
      canvas{width:100%;height:100%;display:block} .status{padding:8px 12px} .residents{display:flex;gap:8px;flex-wrap:wrap;padding:0 12px 12px;font-size:.85em}
      .toolbar{display:flex;gap:8px;align-items:center;padding:8px 12px} select,button{font:inherit} [hidden]{display:none!important}
      :host([mini]) .stage{height:var(--homelife-card-height,220px)}
    </style><ha-card><div class="toolbar"><label for="room"></label><select id="room"></select><button type="button" class="zoom-in" aria-label="+">+</button><button type="button" class="zoom-out" aria-label="−">−</button><button type="button" class="reset"></button></div><div class="stage"><canvas aria-hidden="true"></canvas></div><p class="status" role="status"></p><div class="residents" aria-live="polite"></div></ha-card>`;
    this.canvas = this.shadowRoot.querySelector("canvas");
    this.select = this.shadowRoot.querySelector("select");
    this.select.addEventListener("change", () => { this.focus = this.select.value; this.applyFocus(); });
    this.shadowRoot.querySelector(".reset").addEventListener("click", () => { this.renderer?.resetCamera(); this.wake(); });
    this.shadowRoot.querySelector(".zoom-in").addEventListener("click", () => { this.renderer?.zoom(-120); this.wake(); });
    this.shadowRoot.querySelector(".zoom-out").addEventListener("click", () => { this.renderer?.zoom(120); this.wake(); });
    this.visibility = () => this.syncVisibility();
    this.motionChanged = () => this.wake();
    this.ready = () => this.subscribe();
    this.disconnected = () => { this.endSubscription(); this.room = undefined; this.showLive(false); this.status("reconnecting"); };
    this.resize = new ResizeObserver(() => { this.renderer?.resize(); this.wake(); });
    this.intersection = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => { this.visible = entries[0]?.isIntersecting ?? true; this.syncVisibility(); });
    this.visible = true;
    this.motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.pointers = new Map();
    this.pinchDistance = 0;
    this.contextLost = false;
    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault(); this.contextLost = true; this.pointers.clear(); this.pinchDistance = 0; this.stop(); this.status("contextLost");
    });
    this.canvas.addEventListener("webglcontextrestored", () => {
      queueMicrotask(() => {
        if (!this.contextLost) return;
        this.contextLost = false;
        this.signature = undefined; this.liveSignature = undefined; this.weatherSet = false;
        if (this.isConnected && this.active() && this.room?.apartment) { this.status(""); this.renderer?.rebuildEnvironment?.(); this.drawRoom(); }
      });
    });
    const distance = () => { const [a, b] = [...this.pointers.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0; };
    this.canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || this.contextLost) return;
      this.pointers.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (this.pointers.size === 2) this.pinchDistance = distance();
      try { this.canvas.setPointerCapture(e.pointerId); } catch { /* Synthetic or released pointer. */ }
    });
    this.canvas.addEventListener("pointermove", (e) => {
      const point = this.pointers.get(e.pointerId); if (!point) return;
      const dx = e.clientX - point.x, dy = e.clientY - point.y;
      point.x = e.clientX; point.y = e.clientY;
      if (this.pointers.size === 1) this.renderer?.orbit(dx, dy);
      else { const next = distance(); if (next && this.pinchDistance) this.renderer?.zoom((this.pinchDistance - next) * 4.5); this.pinchDistance = next; }
      this.wake();
    });
    const release = (e) => { this.pointers.delete(e.pointerId); if (this.pointers.size < 2) this.pinchDistance = 0; };
    this.canvas.addEventListener("pointerup", release); this.canvas.addEventListener("pointercancel", release); this.canvas.addEventListener("lostpointercapture", release);
    this.canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.renderer?.zoom(e.deltaY); this.wake(); }, { passive: false });
    this.showLive(false);
    this.frame = (time) => { this.raf = undefined; if (!this.active() || !this.renderer) return; if (!this.lastFrame || time - this.lastFrame >= 1000 / 30) { const dt = this.lastFrame ? Math.min((time - this.lastFrame) / 1000, 0.1) : 0; this.lastFrame = time; const gl = this.renderer.renderer.getContext(); if (gl.isContextLost()) return; try { this.renderer.render(time, dt, !this.motion.matches); } catch (error) { if (gl.isContextLost()) return; throw error; } } if (!this.motion.matches || this.renderer.isSettling()) this.wake(); };
  }
  setConfig(config) {
    if (!config || (config.room != null && typeof config.room !== "string") || (config.mini != null && typeof config.mini !== "boolean") || (config.quality != null && !["low", "balanced", "high"].includes(config.quality))) throw new Error("Invalid HomeLife card configuration");
    this.config = config; this.renderer?.setQuality(config.quality ?? "balanced"); this.focus = config.room || ""; this.toggleAttribute("mini", Boolean(config.mini));
    if (this.room) { this.drawRoom(); this.applyFocus(); }
  }
  getCardSize() { return this.config?.mini ? 3 : 5; }
  set hass(value) {
    const changed = this._hass?.connection !== value?.connection;
    this._hass = value;
    this.copy = messages[(value?.locale?.language ?? value?.language ?? "en").startsWith("ko") ? "ko" : "en"];
    this.translate();
    if (changed && this.isConnected) { this.endSubscription(); this.room = undefined; this.showLive(false); this.unwatch(); this.watch(); }
    if (this.room) this.drawWeather();
  }
  connectedCallback() { this.resize.observe(this.canvas); this.intersection?.observe(this); document.addEventListener("visibilitychange", this.visibility); this.motion.addEventListener("change", this.motionChanged); this.translate(); this.watch(); }
  disconnectedCallback() { this.endSubscription(); this.unwatch(); document.removeEventListener("visibilitychange", this.visibility); this.motion.removeEventListener("change", this.motionChanged); this.resize.disconnect(); this.intersection?.disconnect(); this.stop(); this.renderer?.dispose(); this.renderer = undefined; this.room = undefined; this.signature = undefined; this.liveSignature = undefined; this.weatherSet = false; this.contextLost = false; this.pointers.clear(); this.pinchDistance = 0; }
  active() { return this.isConnected && !document.hidden && this.visible; }
  syncVisibility() { if (this.active()) { if (!this.subscription) this.subscribe(); if (!this.contextLost && this.room?.apartment && !this.renderer) this.drawRoom(); this.wake(); } else { this.pointers.clear(); this.pinchDistance = 0; this.endSubscription(); this.stop(); } }
  watch() { if (!this._hass?.connection) return; this.connection = this._hass.connection; this.connection.addEventListener("ready", this.ready); this.connection.addEventListener("disconnected", this.disconnected); this.syncVisibility(); }
  unwatch() { this.connection?.removeEventListener("ready", this.ready); this.connection?.removeEventListener("disconnected", this.disconnected); this.connection = null; }
  endSubscription() { this.subscription = null; if (this.unsubscribe) Promise.resolve(this.unsubscribe()).catch(() => {}); this.unsubscribe = null; }
  async subscribe() {
    if (!this.connection || !this.active()) return;
    this.endSubscription(); const token = Symbol(); this.subscription = token; this.status("");
    try {
      const unsubscribe = await this.connection.subscribeMessage((room) => { if (this.subscription !== token) return; this.room = room; this.showLive(Boolean(room?.apartment)); if (room?.apartment) { if (!this.contextLost) this.status(""); this.drawRoom(); } else this.status("room_unavailable"); }, { type: "homelife/subscribe" }, { resubscribe: false });
      if (this.subscription === token) this.unsubscribe = unsubscribe; else await unsubscribe();
    } catch (error) { if (this.subscription === token) { this.subscription = null; this.room = undefined; this.showLive(false); this.status(error?.code === "unauthorized" ? "unauthorized" : "failed"); } }
  }
  translate() { if (!this.copy) return; this.shadowRoot.querySelector("label").textContent = this.copy.dioramaRoom; this.shadowRoot.querySelector(".reset").textContent = this.copy.frontView; this.shadowRoot.querySelector(".zoom-in").setAttribute("aria-label", this.copy.zoomIn); this.shadowRoot.querySelector(".zoom-out").setAttribute("aria-label", this.copy.zoomOut); if (this.error) this.status(this.error); if (this.room) this.renderInfo(); }
  showLive(live) { this.shadowRoot.querySelector(".stage").hidden = !live; this.shadowRoot.querySelector(".residents").hidden = !live; this.shadowRoot.querySelector(".toolbar").hidden = !live; if (!live) this.stop(); }
  status(key) { this.error = key; const node = this.shadowRoot.querySelector(".status"); node.textContent = key ? (this.copy?.[key] ?? key) : ""; node.hidden = !key; }
  drawRoom() {
    if (!this.active() || this.contextLost || !this.room?.apartment) return;
    if (!this.renderer) { try { this.renderer = new Diorama3DRenderer(this.canvas); this.renderer.onAssetUpgrade = () => this.wake(); this.renderer.setQuality(this.config?.quality ?? "balanced"); } catch { this.status("dioramaUnavailable"); return; } }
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
    this.renderer.setSeason(room.season); this.drawWeather(); this.renderInfo(); this.renderer.resize(); this.wake();
  }
  drawWeather() { if (!this.renderer) return; const states = this._hass?.states ?? {}; const id = this.room?.weather_entity_id || Object.keys(states).find((key) => key.startsWith("weather.")); const condition = states[id]?.state; if (condition !== this.condition || !this.weatherSet) { this.condition = condition; this.weatherSet = true; this.renderer.setWeather(weatherScene(condition)); this.wake(); } let heading = "south"; try { const saved = localStorage.getItem("homelife.skyHeading"); if (["south", "north", "east", "west"].includes(saved)) heading = saved; } catch { /* default south */ } const sunState = states["sun.sun"]; const lat = this._hass?.config?.latitude; const lon = this._hass?.config?.longitude; const key = `${lat ?? ""},${lon ?? ""},${sunState?.attributes?.elevation ?? ""},${sunState?.attributes?.azimuth ?? ""},${heading}`; const now = Date.now(); if (key !== this._celestialKey || !this._celestialAt || now - this._celestialAt > 60000) { this._celestialKey = key; this._celestialAt = now; this.renderer.setCelestial({ lat, lon, sunState, heading }); } }
  renderInfo() {
    if (!this.room?.apartment || !this.copy) return;
    const world = this.room.apartment, previous = this.focus || "";
    this.select.replaceChildren();
    const add = (value, label) => { const option = document.createElement("option"); option.value = value; option.textContent = label; this.select.append(option); };
    add("", this.copy.wholeHome);
    for (const space of world.spaces) add(space.id, space.name || this.copy[space.kind] || space.id);
    if (previous && !world.spaces.some((space) => space.id === previous)) add(previous, `${previous} (${this.copy.liveResidentUnknown})`);
    this.select.value = previous;
    const list = this.shadowRoot.querySelector(".residents"); list.replaceChildren();
    const members = [{ name: this.copy.residentName, activity: this.room.resident?.activity, mori: true }, ...(world.residents ?? [])];
    for (const member of members) { const item = document.createElement("span"); const activity = member.mori ? this.copy[`${member.activity ?? "rest"}Activity`] : this.copy[`act_${member.activity}`]; item.textContent = member.mori && activity ? activity : `${member.name}: ${activity || this.copy.liveResidentUnknown}`; list.append(item); }
  }
  applyFocus() { if (!this.renderer) return; if (this.focus && this.room?.apartment?.spaces.some((space) => space.id === this.focus)) this.renderer.focusRoom(this.focus); else this.renderer.showWholeHome(); this.wake(); }
  stop() { if (this.raf !== undefined) cancelAnimationFrame(this.raf); this.raf = undefined; this.lastFrame = undefined; }
  wake() { if (this.active() && !this.contextLost && this.renderer && this.raf === undefined) this.raf = requestAnimationFrame(this.frame); }
}

if (!customElements.get("homelife-card")) customElements.define("homelife-card", HomeLifeCard);
window.customCards = window.customCards || [];
if (!window.customCards.some((card) => card.type === "homelife-card")) window.customCards.push({ type: "homelife-card", name: "HomeLife", description: "Read-only HomeLife diorama" });
