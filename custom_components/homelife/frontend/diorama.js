import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";

export const dioramaLayout = `
  <section class="diorama" hidden>
    <div class="diorama-stage">
      <canvas aria-hidden="true"></canvas>
      <div class="diorama-weather">
        <span class="weather-indicator" aria-hidden="true"></span>
        <div>
          <strong class="weather-current"></strong>
          <span class="weather-place"></span>
        </div>
      </div>
      <span class="diorama-room-badge" hidden></span>
      <span class="diorama-hint" data-text="dioramaOrbitHint"></span>
      <button type="button" class="diorama-reset" data-text="dioramaResetView"></button>
      <p class="diorama-fallback" data-text="dioramaUnavailable" hidden></p>
    </div>
    <div class="diorama-controls">
      <div class="diorama-room">
        <label for="diorama-room" data-text="dioramaRoom"></label>
        <select id="diorama-room"></select>
        <button type="button" data-text="openRoom" class="diorama-open"></button>
      </div>
      <div class="diorama-source">
        <label for="diorama-source" data-text="weatherSource"></label>
        <select id="diorama-source"></select>
      </div>
    </div>
  </section>
`;

const hasWeather = (state) => state && !["unknown", "unavailable", ""].includes(state.state);

export function chooseWeather(states, preference) {
  const entities = Object.keys(states ?? {}).filter((id) => id.startsWith("weather.")).sort();
  const id = preference ?? entities.find((candidate) => hasWeather(states[candidate])) ?? entities[0];
  return { entities, id, state: states?.[id] };
}

function options(select, values, current) {
  const signature = JSON.stringify(values);
  if (select.dataset.options !== signature) {
    select.dataset.options = signature;
    select.replaceChildren(...values.map(([id, text]) => new Option(text, id)));
  }
  if (select.value !== (current ?? "")) select.value = current ?? "";
}

export class DioramaView {
  constructor(root, chooseSource, openRoom, roomName) {
    this.root = root;
    this.canvas = root.querySelector("canvas");
    this.roomName = roomName;
    this.openRoom = openRoom;
    this.selectedRoom = null;
    this.roomSelect = root.querySelector("#diorama-room");
    this.source = root.querySelector("#diorama-source");
    this.open = root.querySelector(".diorama-open");
    this.resetBtn = root.querySelector(".diorama-reset");
    this.hintEl = root.querySelector(".diorama-hint");
    this.roomBadgeEl = root.querySelector(".diorama-room-badge");
    this.fallbackEl = root.querySelector(".diorama-fallback");

    this.source.addEventListener("change", () => chooseSource(this.source.value || null));
    this.roomSelect.addEventListener("change", () => this.selectRoom(this.roomSelect.value));
    this.open.addEventListener("click", () => {
      if (this.selectedRoom) this.openRoom(this.selectedRoom);
    });
    this.resetBtn.addEventListener("click", () => {
      this.renderer?.resetCamera();
      this.wake();
    });

    const pointers = new Map();
    let pinchDist = 0;
    let hadPinch = false;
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
        this.renderer.orbit(dx, dy);
        this.wake();
        if (movedDist > 12) fadeHint();
      } else if (pointers.size >= 2) {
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
        if (!cancelled && existed && !hadPinch && movedDist < 6 && this.renderer) {
          const id = this.renderer.roomAt(event.clientX, event.clientY);
          if (id) this.selectRoom(id);
        }
        hadPinch = false;
      }
    };
    this.canvas.addEventListener("pointerup", (event) => endDrag(event, false));
    this.canvas.addEventListener("pointercancel", (event) => endDrag(event, true));

    this.canvas.addEventListener("dblclick", (event) => {
      const id = this.renderer?.roomAt(event.clientX, event.clientY);
      if (id) {
        this.selectRoom(id);
        this.openRoom(id);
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
        renderer.setRoom(this.room, this.selectedRoom);
        renderer.setWeather(this.weather);
        this.wake();
      }
    });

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

  ensureRenderer() {
    if (this.renderer || this.rendererFailed || this.root.hidden || this.contextLost) return this.renderer;
    try {
      this.renderer = new Diorama3DRenderer(this.canvas);
      this.renderer.resize();
      if (this.fallbackEl) this.fallbackEl.hidden = true;
    } catch {
      this.rendererFailed = true;
      if (this.fallbackEl) this.fallbackEl.hidden = false;
      if (this.roomBadgeEl) this.roomBadgeEl.hidden = true;
    }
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
    this.signature = undefined;
    this.condition = undefined;
    this.rendererFailed = false;
    this.contextLost = false;
  }

  wake() {
    if (
      this.root.hidden || document.hidden || this.contextLost
      || !this.renderer || this.frame !== undefined
    ) return;
    this.frame = requestAnimationFrame(this.renderFrame);
  }

  stop() {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.prevTime = undefined;
  }

  update(room, hass, copy, visible, live, pending, initialRoom) {
    const wasHidden = this.root.hidden;
    this.root.hidden = !visible;
    if (!visible) {
      this.stop();
      return;
    }

    this.copy = copy;
    const renderer = this.ensureRenderer();
    const world = room?.apartment;

    if (wasHidden || !world?.spaces.some(({ id }) => id === this.selectedRoom)) {
      this.selectRoom(world?.spaces.some(({ id }) => id === initialRoom) ? initialRoom : world?.spaces[0]?.id);
    }

    if (room !== this.room) {
      this.room = room;
      const signature = world
        ? JSON.stringify([
            world.spaces, world.doors, world.furniture, world.furniture_sizes,
            world.lights, room.lamp.state, room.resident.position, room.resident.activity,
            room.resident.visit?.phase, room.resident.visit?.room_id,
          ])
        : "";
      if (signature !== this.signature) {
        this.signature = signature;
        if (world && renderer) renderer.setRoom(room, this.selectedRoom);
      }
    }
    this.updateSelectedRoomLabel();

    options(
      this.roomSelect,
      world?.spaces.map((space) => [space.id, this.roomName(space, world, copy)]) ?? [],
      this.selectedRoom,
    );
    this.roomSelect.disabled = !world;
    this.open.disabled = !world || !live || pending;
    if (this.resetBtn) this.resetBtn.disabled = !world || !renderer;

    const preference = room?.weather_entity_id;
    const { entities, id, state } = chooseWeather(hass?.states, preference);
    const condition = live && hasWeather(state) ? state.state : undefined;
    const temperature = condition ? state.attributes?.temperature : undefined;
    const unit = state?.attributes?.temperature_unit ?? hass?.config?.unit_system?.temperature ?? "";
    const weather = weatherScene(condition);
    if (condition !== this.condition || wasHidden) {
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

    if (renderer) {
      renderer.resize();
      this.wake();
    }
  }

  updateSelectedRoomLabel() {
    const world = this.room?.apartment;
    const space = world?.spaces.find(({ id }) => id === this.selectedRoom);
    this.selectedRoomLabel = space && this.copy ? this.roomName(space, world, this.copy) : "";
    if (this.roomBadgeEl && this.roomBadgeEl.textContent !== this.selectedRoomLabel) {
      this.roomBadgeEl.textContent = this.selectedRoomLabel;
    }
    if (this.roomBadgeEl && !this.selectedRoomLabel) this.roomBadgeEl.hidden = true;
  }

  setText(selector, value) {
    const element = this.root.querySelector(selector);
    if (element && element.textContent !== value) element.textContent = value;
  }

  selectRoom(id) {
    this.selectedRoom = id;
    if (id) this.roomSelect.value = id;
    this.updateSelectedRoomLabel();
    this.renderer?.setSelectedRoom(id);
    this.wake();
  }

  updateRoomBadge() {
    if (!this.roomBadgeEl || !this.renderer || !this.selectedRoomLabel) return;
    const pos = this.renderer.projectRoomLabel(this.selectedRoom);
    if (!pos?.visible) {
      this.roomBadgeEl.hidden = true;
      return;
    }
    this.roomBadgeEl.hidden = false;
    this.roomBadgeEl.style.transform = `translate3d(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
  }

  renderFrame(time) {
    this.frame = undefined;
    if (this.root.hidden || document.hidden || !this.root.isConnected || !this.renderer || this.contextLost) return;
    const dt = this.prevTime ? Math.min(0.05, (time - this.prevTime) / 1000) : 0.016;
    this.prevTime = time;
    this.renderer.render(time, dt, !this.reducedMotion.matches);
    this.updateRoomBadge();
    if (!this.reducedMotion.matches || this.renderer.isSettling()) {
      this.frame = requestAnimationFrame(this.renderFrame);
    } else {
      this.prevTime = undefined;
    }
  }
}
