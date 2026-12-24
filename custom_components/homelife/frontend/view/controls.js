// The fine controls of the selected device. The server says which exist and within what
// limits; a slider sends once, when the hand lets go, and then follows what HA reports.

const KEY_DELAY = 700; // Arrow keys are gathered into one command.
const HOLD = 3000; // How long a sent value waits for HA to report before the old one returns.
const RETRY = 200;
const RELEASE = 100;
const SLIDER_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
const BUTTONS = new Set(["stop", "play", "pause"]);
const ORDER = ["brightness", "color_temp", "temperature", "position", "stop", "play", "pause", "volume", "fan_speed", "humidity"];
// Play and pause are one button that changes its name, so it keeps the focus.
const slot = (id) => (id === "play" || id === "pause" ? "playback" : id);
const UNITS = { brightness: "%", color_temp: " K", position: "%", volume: "%", fan_speed: "%", humidity: "%" };

export function controlText(id, value, spec) {
  if (value == null) return "—";
  return `${value}${id === "temperature" ? spec.unit ?? "" : UNITS[id] ?? ""}`;
}

// A fan's few speeds are a slider over their places; everything else is the value itself.
export function sliderPosition(spec, value) {
  if (!spec.values) return value ?? spec.min;
  if (value == null) return 0;
  return spec.values.reduce((best, item, index) => (Math.abs(item - value) < Math.abs(spec.values[best] - value) ? index : best), 0);
}

export function sliderValue(spec, position) {
  return spec.values ? spec.values[Number(position)] : Number(position);
}

export class ObjectControls {
  constructor(host, send) {
    this.host = host;
    this.send = send;
    this.rows = [];
    this.signature = "";
    this.pending = false;
  }

  drop(row) {
    row.dead = true;
    clearTimeout(row.timer);
    clearTimeout(row.releaseTimer);
    clearTimeout(row.holdTimer);
    row.element.remove();
  }

  cancel() {
    for (const row of this.rows) this.drop(row);
    this.rows = [];
    this.signature = "";
    this.host.replaceChildren();
    this.host.hidden = true;
  }

  update(info, copy, pending) {
    this.pending = pending;
    const specs = info?.controls;
    const ids = specs ? ORDER.filter((id) => id in specs) : [];
    if (!ids.length) {
      if (this.rows.length) this.cancel();
      this.host.hidden = true;
      return;
    }
    const target = { target_type: info.targetType, target_id: info.id, link: info.link };
    // Another object, device or language starts afresh.
    const signature = JSON.stringify([target, copy.controlBrightness]);
    if (signature !== this.signature) {
      this.cancel();
      this.signature = signature;
    }
    this.reconcile(ids, target);
    this.host.hidden = false;
    for (const row of this.rows) {
      this.name(row, copy, info.label);
      row.spec = specs[row.id];
      this.sync(row);
    }
  }

  // Rows that stay keep their nodes, so a drag or the focus survives a change beside them.
  reconcile(ids, target) {
    const kept = new Map(this.rows.map((row) => [row.slot, row]));
    const slots = new Set(ids.map(slot));
    for (const row of this.rows) if (!slots.has(row.slot)) this.drop(row);
    this.rows = ids.map((id) => {
      const row = kept.get(slot(id)) ?? this.build(id, target);
      row.id = id;
      return row;
    });
    let next = null;
    for (const row of [...this.rows].reverse()) {
      if (!row.element.parentNode) this.host.insertBefore(row.element, next);
      next = row.element;
    }
  }

  name(row, copy, label) {
    const name = copy[`control${row.id.replace(/(^|_)(\w)/g, (_, __, letter) => letter.toUpperCase())}`];
    const control = row.input ?? row.element;
    control.dataset.control = row.id;
    control.setAttribute("aria-label", `${label} ${name}`);
    (row.title ?? row.element).textContent = name;
  }

  build(id, target) {
    const row = { id, slot: slot(id), target, draft: null, held: null, dead: false };
    const doc = this.host.ownerDocument;
    if (BUTTONS.has(id)) {
      const button = doc.createElement("button");
      button.type = "button";
      button.addEventListener("click", () => {
        if (!this.pending && !row.dead) void this.send({ ...row.target, control: row.id });
      });
      row.element = button;
      return row;
    }
    const element = doc.createElement("label");
    element.className = "object-control";
    row.title = doc.createElement("span");
    row.output = doc.createElement("output");
    row.input = doc.createElement("input");
    row.input.type = "range";
    element.append(row.title, row.output, row.input);
    row.element = element;
    this.listen(row);
    return row;
  }

  listen(row) {
    const { input } = row;
    const restart = () => {
      row.cancelled = false;
      row.queued = false;
      clearTimeout(row.timer);
      clearTimeout(row.releaseTimer);
    };
    input.addEventListener("pointerdown", () => {
      restart();
      row.keyboard = false;
    });
    input.addEventListener("keydown", (event) => {
      if (SLIDER_KEYS.has(event.key)) {
        restart();
        row.keyboard = true;
      } else if (event.key === "Escape" && row.draft != null) {
        event.preventDefault();
        event.stopPropagation();
        this.revert(row);
      } else if (event.key === "Enter" && row.draft != null) {
        event.preventDefault();
        clearTimeout(row.timer);
        void this.commit(row);
      }
    });
    input.addEventListener("input", () => {
      if (row.cancelled || row.dead) return;
      clearTimeout(row.timer);
      row.draft = sliderValue(row.spec, input.value);
      this.show(row, row.draft);
    });
    input.addEventListener("change", () => {
      if (row.draft == null) return;
      clearTimeout(row.timer);
      clearTimeout(row.releaseTimer);
      if (row.keyboard) row.timer = setTimeout(() => this.commit(row), KEY_DELAY);
      else void this.commit(row);
    });
    input.addEventListener("pointercancel", () => {
      // The browser took the gesture for scrolling: nothing was chosen.
      row.cancelled = true;
      this.revert(row);
    });
    // A drag that ends where it began fires no change; let the slider follow HA again.
    input.addEventListener("pointerup", () => {
      // The change event may follow the release; a value waiting its turn is kept.
      row.releaseTimer = setTimeout(() => !row.queued && this.revert(row), RELEASE);
    });
  }

  revert(row) {
    clearTimeout(row.timer);
    row.queued = false;
    row.draft = null;
    if (!row.dead) this.sync(row);
  }

  async commit(row, tries = 0) {
    if (row.dead || row.draft == null) return;
    row.queued = this.pending;
    if (this.pending) {
      // One command at a time; a value chosen meanwhile goes right after.
      if (tries < 50) row.timer = setTimeout(() => this.commit(row, tries + 1), RETRY);
      else this.revert(row);
      return;
    }
    const value = row.draft;
    const base = row.spec.value;
    row.draft = null;
    if (value === (row.held ? row.held.value : base)) return this.sync(row);
    const held = (row.held = { value, base, until: Infinity });
    this.sync(row);
    const sent = await this.send({ ...row.target, control: row.id, value });
    if (row.dead || row.held !== held) return;
    if (sent === false) row.held = null;
    else {
      held.until = Date.now() + HOLD;
      row.holdTimer = setTimeout(() => !row.dead && this.sync(row), HOLD);
    }
    this.sync(row);
  }

  sync(row) {
    if (!row.input) {
      // Not ``disabled``: that would take the focus from a button just pressed.
      row.element.setAttribute("aria-disabled", String(this.pending));
      return;
    }
    // What the person is moving is left alone until they let go.
    if (row.draft != null) return;
    const { spec } = row;
    if (row.held && (spec.value !== row.held.base || Date.now() >= row.held.until)) row.held = null;
    const value = row.held ? row.held.value : spec.value;
    row.input.min = spec.values ? 0 : spec.min;
    row.input.max = spec.values ? spec.values.length - 1 : spec.max;
    row.input.step = spec.values ? 1 : spec.step;
    row.input.value = sliderPosition(spec, value);
    this.show(row, value);
  }

  show(row, value) {
    const text = controlText(row.id, value, row.spec);
    row.output.textContent = text;
    row.input.setAttribute("aria-valuetext", text);
  }
}
