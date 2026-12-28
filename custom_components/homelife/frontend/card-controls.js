// Opt-in device control for the dashboard card (`controls: true`). It sends only the
// panel's admin-only commands for devices that are really linked, never virtual state.
import { entityStateText } from "./entity-state-text.js";
import { createLongPress, linkedEntityForHit } from "./ha-area.js";
import { TOGGLEABLE_DOMAINS, roomNameKind } from "./view/catalog.js";

export const CONFIRM_WAIT_MS = 5000;
export const TOAST_MS = 4000;
// The answer that changes the house is not accepted right as the dialog appears.
export const CONFIRM_GUARD_MS = 500;
const TAP_DISTANCE = 6;
const RISKY_COVERS = new Set(["garage", "gate", "door"]);
const DOOR_OPENINGS = new Set(["entry_door", "door", "patio_door"]);
const DEAD = new Set(["unavailable", "unknown"]);
const MEDIA_ACTIVE = ["on", "playing", "paused", "idle", "buffering"];

// The snapshot states that confirm a request, each with the message it earns.
function expectation(domain, state) {
  if (domain === "cover") {
    return ["open", "opening"].includes(state)
      ? { closed: "cardClosed", closing: "cardClosing" }
      : { open: "cardOpened", opening: "cardOpening" };
  }
  if (domain === "lock") return state === "locked" ? { unlocked: "cardUnlocked" } : { locked: "cardLocked" };
  if (domain === "media_player") {
    return MEDIA_ACTIVE.includes(state)
      ? { off: "cardOff", standby: "cardOff" }
      : { on: "cardOn", playing: "cardOn", paused: "cardOn", idle: "cardOn", buffering: "cardOn" };
  }
  return state === "on" ? { off: "cardOff" } : { on: "cardOn" };
}

export class CardControls {
  constructor(card) {
    this.card = card;
    this.enabled = false;
    this.stale = true;
    this.epoch = 0;
    this.pointers = new Set();
    this.gesture = null;
    this.armed = null;
    this.pending = new Map();
    this.asking = null;
    this.press = createLongPress((target) => this.longPress(target),
      (fire, delay) => setTimeout(fire, delay), (timer) => clearTimeout(timer));
    const root = card.shadowRoot;
    this.list = root.querySelector(".devices ul");
    this.toastNode = root.querySelector(".toast");
    this.dialog = root.querySelector(".control-confirm");
    const canvas = card.canvas;
    canvas.addEventListener("pointerdown", (event) => this.pointerDown(event));
    canvas.addEventListener("pointermove", (event) => this.pointerMove(event));
    canvas.addEventListener("pointerup", (event) => this.pointerUp(event));
    canvas.addEventListener("pointercancel", (event) => this.pointerCancel(event));
    canvas.addEventListener("lostpointercapture", (event) => this.pointerCancel(event));
    canvas.addEventListener("click", () => this.click());
    // A held key must not answer, or repeat a command.
    this.dialog.addEventListener("keydown", (event) => { if (event.repeat) event.preventDefault(); });
    // A disabled button can receive a press, become enabled, then submit on
    // release. Require a fresh press on this dialog after the guard expired.
    const ok = this.dialog.querySelector(".ok");
    ok.addEventListener("pointerdown", (event) => {
      if (this.asking) this.asking.press = ok.disabled ? null : event.pointerId;
    });
    ok.addEventListener("pointercancel", () => {
      if (this.asking) this.asking.press = null;
    });
    ok.addEventListener("click", (event) => {
      const press = this.asking?.press;
      if (this.asking) this.asking.press = null;
      // Keyboard and assistive activation do not have a pointer press.
      if (!event.pointerType && !event.detail) return;
      if (press == null || (event.pointerId != null && press !== event.pointerId)) event.preventDefault();
    });
    canvas.addEventListener("pointerleave", () => this.cursor(false));
    canvas.addEventListener("wheel", () => this.spoil(), { passive: true });
    // A touch long press must open the details, not the browser's own menu.
    canvas.addEventListener("contextmenu", (event) => { if (this.enabled) event.preventDefault(); });
  }

  configure(enabled) {
    this.enabled = enabled;
    this.cancelInteraction();
    if (!enabled) this.clearResults();
    this.render();
  }

  // Hidden card, lost connection or context, or no room: nothing started before may fire.
  invalidate() {
    this.stale = true;
    this.cancelInteraction();
    this.clearResults();
    this.render();
  }

  // A fresh room snapshot arrived.
  update() {
    this.stale = !this.card.room?.apartment;
    if (this.asking && !this.asking.stillValid()) this.closeDialog();
    for (const [entityId, request] of this.pending) this.settle(entityId, request);
    this.render();
  }

  cancelInteraction() {
    this.epoch++;
    this.press.cancel();
    this.gesture = null;
    this.armed = null;
    this.pointers.clear();
    this.cursor(false);
    this.closeDialog();
  }

  clearResults() {
    for (const request of this.pending.values()) clearTimeout(request.timer);
    this.pending.clear();
    this.toast("");
  }

  ready() {
    const card = this.card;
    return Boolean(this.enabled && !this.stale && card.isConnected && card.active() && !card.contextLost
      && !card.rendererFailed && card.renderer && card.room?.apartment && card.copy
      && card._hass?.callWS && card._hass.connected !== false);
  }

  // The linked device behind a picked hit, or null for anything else.
  device(hit) {
    const room = this.card.room, world = room?.apartment;
    const entityId = world && linkedEntityForHit(hit, room, world);
    if (!entityId) return null;
    const domain = entityId.split(".")[0];
    const key = hit.type === "lamp" ? "lamp" : `${hit.type}:${hit.id}`;
    const device = { key, hit: { type: hit.type, id: hit.id }, entityId, domain, toggleable: true };
    if (hit.type === "lamp") {
      return { ...device, state: room.lamp.state, name: room.lamp.name, roomId: room.lamp.room_id || room.id,
        label: this.card.copy.deskLamp };
    }
    if (hit.type === "fixture") {
      const light = world.lights.find(({ id }) => id === hit.id);
      return { ...device, state: light.state, name: light.name, roomId: light.room_id,
        label: world.labels?.[key] || light.name || this.card.copy.ceilingLight };
    }
    const list = hit.type === "furniture" ? world.furniture : world.openings;
    const item = list?.find(({ id }) => id === hit.id);
    if (!item) return null;
    const binding = world.bindings[key];
    const prefix = hit.type === "furniture" ? "furniture" : "opening";
    return { ...device, domain: binding.domain, state: binding.state, name: binding.name, binding, item,
      roomId: item.room_id, label: world.labels?.[key] || this.card.copy[`${prefix}_${item.kind}`] || item.kind,
      toggleable: !binding.energy && !binding.pet && TOGGLEABLE_DOMAINS.has(binding.domain) };
  }

  devices() {
    const room = this.card.room, world = room?.apartment;
    if (!world) return [];
    const hits = [
      ...(room.lamp && !room.lamp.hidden ? [{ type: "lamp", id: "lamp" }] : []),
      ...(world.lights ?? []).map(({ id }) => ({ type: "fixture", id })),
      ...(world.furniture ?? []).map(({ id }) => ({ type: "furniture", id })),
      ...(world.openings ?? []).map(({ id }) => ({ type: "opening", id })),
    ];
    return hits.map((hit) => this.device(hit)).filter(Boolean);
  }

  roomName(roomId) {
    const space = this.card.room.apartment.spaces.find(({ id }) => id === roomId);
    return space ? space.name || this.card.copy[roomNameKind(space)] || space.id : "";
  }

  subject(device) {
    const room = this.roomName(device.roomId);
    return !room || device.label.includes(room) ? device.label : `${room} ${device.label}`;
  }

  pick(event) {
    const hit = this.card.renderer?.pickAt(event.clientX, event.clientY);
    return hit ? this.device(hit) : null;
  }

  // The same device, still linked to the same entity, or null.
  current(target) {
    const device = this.device(target.hit);
    return device?.entityId === target.entityId ? device : null;
  }

  cursor(on) {
    const style = this.card.canvas.style;
    if (style) style.cursor = on ? "pointer" : "";
  }

  spoil() {
    this.press.cancel();
    if (this.gesture) this.gesture.spoiled = true;
  }

  pointerDown(event) {
    this.armed = null;
    // Ctrl+click is the macOS secondary click.
    if (!this.enabled || event.button !== 0 || event.ctrlKey) return;
    this.cursor(false);
    this.pointers.add(event.pointerId);
    if (this.pointers.size > 1) { this.spoil(); return; }
    this.press.cancel();
    this.gesture = null;
    if (!this.ready()) return;
    const target = this.pick(event);
    this.gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: 0, target, epoch: this.epoch };
    this.press.start(target && { target, epoch: this.epoch });
  }

  pointerMove(event) {
    const gesture = this.gesture;
    if (gesture?.id === event.pointerId) {
      gesture.moved += Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y);
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      this.press.move(gesture.moved);
    } else if (event.pointerType === "mouse" && !event.buttons && !this.pointers.size) {
      this.cursor(this.ready() && Boolean(this.pick(event)));
    }
  }

  pointerUp(event) {
    if (!this.pointers.delete(event.pointerId)) return;
    const gesture = this.gesture;
    if (gesture?.id !== event.pointerId) return;
    this.gesture = null;
    const held = this.press.finish();
    gesture.moved += Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y);
    if (held || gesture.spoiled || gesture.moved >= TAP_DISTANCE || gesture.epoch !== this.epoch
        || !gesture.target || !this.ready()) return;
    const target = this.pick(event);
    if (target?.key === gesture.target.key && target.entityId === gesture.target.entityId) {
      this.armed = { target: gesture.target, epoch: this.epoch };
    }
  }

  // Act on the click that ends an accepted tap: a dialog opened any earlier would
  // receive that click itself, and answer before the user saw it.
  click() {
    const armed = this.armed;
    this.armed = null;
    if (armed?.epoch === this.epoch) void this.activate(armed.target);
  }

  pointerCancel(event) {
    if (!this.pointers.delete(event.pointerId) || this.gesture?.id !== event.pointerId) return;
    this.press.cancel();
    this.gesture = null;
  }

  longPress({ target, epoch }) {
    if (epoch === this.epoch && this.ready() && this.current(target)) this.moreInfo(target.entityId);
  }

  moreInfo(entityId) {
    this.card.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId }, bubbles: true, composed: true }));
  }

  // The one path for a tap and for a button of the accessible list.
  async activate(target) {
    if (!this.ready() || this.asking) return;
    const device = this.current(target);
    if (!device) return;
    if (!device.toggleable) return this.moreInfo(device.entityId);
    if (DEAD.has(device.state)) return this.toast(this.message("cardUnavailable", device));
    if (this.pending.has(device.entityId)) return;
    // The command follows what the user saw; if that is already old, do not guess.
    if (device.state !== target.state || this.outdated(device)) return this.toast(this.message("cardStateChanged", device));
    const { hit, entityId, domain, state } = device;
    if (hit.type === "lamp") return this.send(device, "light", { entity_id: entityId, on: state !== "on" });
    if (hit.type === "fixture") {
      return this.send(device, "set_fixture", { light_id: hit.id, entity_id: entityId, on: state !== "on" });
    }
    const data = { target_type: hit.type, target_id: hit.id, expected_state: state };
    if (domain === "lock") {
      if (device.binding.code_required || !["locked", "unlocked"].includes(state)) return this.moreInfo(entityId);
      if (state === "locked") {
        const unlockable = (now) => !now.binding.code_required;
        if (!(await this.confirm(device, "confirmUnlock", "lockUnlock", unlockable))) return;
        data.confirmed_unlock = entityId;
      }
    } else if (domain === "cover" && this.risky(device)) {
      if (!(await this.confirm(device, "cardConfirmOpen", "coverOpen"))) return;
    }
    return this.send(device, "toggle_object", data);
  }

  // Home Assistant already reports something else than the snapshot on screen.
  outdated(device) {
    const live = this.card._hass.states?.[device.entityId]?.state;
    return live !== undefined && live !== device.state;
  }

  // Opening a garage, gate or door from a dashboard needs a second, deliberate step.
  risky(device) {
    if (["open", "opening"].includes(device.state)) return false;
    const classes = [device.binding.device_class, this.card._hass.states?.[device.entityId]?.attributes?.device_class]
      .filter((value) => value != null);
    if (classes.some((value) => typeof value !== "string" || RISKY_COVERS.has(value))) return true;
    // A cover on a door that does not say what it is counts as that door.
    return !classes.length && device.hit.type === "opening" && DOOR_OPENINGS.has(device.item.kind);
  }

  // Resolves true only if the user agreed and nothing relevant changed meanwhile.
  async confirm(device, question, action, holds = () => true) {
    const dialog = this.dialog;
    if (typeof dialog?.showModal !== "function") { this.moreInfo(device.entityId); return false; }
    const epoch = this.epoch;
    const stillValid = () => {
      const now = epoch === this.epoch && this.ready() ? this.current(device) : null;
      return Boolean(now && now.state === device.state && !this.outdated(now) && holds(now));
    };
    const copy = this.card.copy;
    dialog.querySelector("p").textContent = copy[question].replace("{name}", () => device.name || device.entityId);
    const ok = dialog.querySelector(".ok");
    ok.textContent = copy[action];
    ok.disabled = true;
    dialog.querySelector(".cancel").textContent = copy.cancel;
    dialog.returnValue = "";
    const focused = this.card.shadowRoot.activeElement;
    const asking = this.asking = { stillValid };
    const answered = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
    dialog.showModal();
    const guard = setTimeout(() => { ok.disabled = false; }, CONFIRM_GUARD_MS);
    await answered;
    clearTimeout(guard);
    if (this.asking === asking) this.asking = null;
    focused?.focus?.();
    return dialog.returnValue === "confirm" && stillValid() && !this.pending.has(device.entityId);
  }

  closeDialog() {
    if (this.dialog?.open) this.dialog.close("cancel");
  }

  message(key, device) {
    return this.card.copy[key].replace("{name}", () => this.subject(device));
  }

  async send(device, command, data) {
    const request = { device, expected: expectation(device.domain, device.state), sent: false };
    this.pending.set(device.entityId, request);
    try {
      await this.card._hass.callWS({ type: `homelife/${command}`, ...data });
    } catch (error) {
      if (this.pending.get(device.entityId) !== request) return;
      this.pending.delete(device.entityId);
      const copy = this.card.copy;
      const key = error?.code === "unauthorized" ? "unauthorized"
        : Object.hasOwn(copy, error?.message) ? error.message : "failed";
      this.toast(`${this.subject(device)}: ${copy[key]}`);
      return;
    }
    if (this.pending.get(device.entityId) !== request) return;
    request.sent = true;
    request.timer = setTimeout(() => {
      this.pending.delete(device.entityId);
      this.toast(this.message("cardSent", device));
    }, CONFIRM_WAIT_MS);
    this.settle(device.entityId, request);
  }

  settle(entityId, request) {
    if (!request.sent) return;
    const now = this.current(request.device);
    const key = now && request.expected[now.state];
    if (!key) return;
    clearTimeout(request.timer);
    this.pending.delete(entityId);
    this.toast(this.message(key, now));
  }

  toast(text) {
    clearTimeout(this.toastTimer);
    if (!this.toastNode) return;
    this.toastNode.textContent = text;
    if (text) this.toastTimer = setTimeout(() => { this.toastNode.textContent = ""; }, TOAST_MS);
  }

  // Buttons are kept and relabelled, so a snapshot never takes the focus away.
  render() {
    const list = this.list;
    if (!list) return;
    const copy = this.card.copy;
    const devices = this.enabled && !this.stale && copy ? this.devices() : [];
    list.hidden = !devices.length;
    if (copy) list.setAttribute("aria-label", copy.cardDevices);
    const items = new Map([...list.children].map((item) => [item.dataset.key, item]));
    const labels = devices.map((device) => {
      const state = device.binding ? entityStateText(copy, device.binding) : copy[device.state] ?? device.state;
      return `${device.label}, ${this.roomName(device.roomId)}: ${state}`;
    });
    devices.forEach((device, index) => {
      let item = items.get(device.key);
      items.delete(device.key);
      if (!item) {
        item = document.createElement("li");
        item.dataset.key = device.key;
        const button = document.createElement("button");
        button.type = "button";
        button.addEventListener("click", () => { if (item.target) void this.activate(item.target); });
        button.addEventListener("keydown", (event) => { if (event.repeat) event.preventDefault(); });
        // The keyboard's menu key stands in for the long press.
        button.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          if (item.target && this.ready() && this.current(item.target)) this.moreInfo(item.target.entityId);
        });
        item.append(button);
      }
      item.target = device;
      // Two lights of one kind in a room are told apart by their entity names.
      const twin = labels.indexOf(labels[index]) !== labels.lastIndexOf(labels[index]);
      const text = twin ? `${labels[index]} (${device.name || device.entityId})` : labels[index];
      const button = item.firstChild;
      if (button.textContent !== text) button.textContent = text;
      if (list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null);
    });
    for (const item of items.values()) item.remove();
  }
}
