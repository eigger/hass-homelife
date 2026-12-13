import { messages } from "./strings.js";
import { cameras, drawSprite, scenePositions } from "./room-art.js";
import { FloorPlanView, planLayout } from "./floor-plan.js";
import { themeFor } from "./themes.js";

const WALK_TIME = 1250;

const layout = `
  <link rel="stylesheet" href="${new URL("./room.css", import.meta.url)}">
  <link rel="stylesheet" href="${new URL("./floor-plan.css", import.meta.url)}">
  <header class="bar">
    <ha-menu-button></ha-menu-button>
    <div class="brand"><span class="brand-icon" aria-hidden="true">⌂</span> HomeLife</div>
  </header>
  <main>
    <div class="heading">
      <h1 data-text="myRoom"></h1>
      <button class="connection" type="button" data-action="lights">
        <i aria-hidden="true"></i><span></span>
      </button>
    </div>
    <div class="stage">
      <div class="scene" data-camera="close" data-light="unavailable">
        <div class="tiles">
          <button class="prop lamp" type="button" data-action="lamp"><canvas class="sprite" aria-hidden="true"></canvas></button>
          <button class="prop chair" type="button" data-action="move"><canvas class="sprite" aria-hidden="true"></canvas></button>
          <div class="resident" role="img" data-activity="rest">
            <canvas class="sprite" aria-hidden="true"></canvas>
          </div>
          <button class="prop book" type="button" data-action="book" aria-expanded="false"><canvas class="sprite" aria-hidden="true"></canvas></button>
          <div class="reason" role="status" hidden></div>
          <div class="targets" hidden></div>
        </div>
      </div>
    </div>
    ${planLayout}
    <div class="controls">
      <div class="cameras" role="group">
        <button type="button" data-action="close" data-text="close" aria-pressed="true"></button>
        <button type="button" data-action="overview" data-text="overview" aria-pressed="false"></button>
        <button type="button" data-action="plan" data-text="apartment" aria-pressed="false"></button>
      </div>
      <button type="button" class="move" data-action="move" data-text="move" aria-pressed="false"></button>
    </div>
    <p class="hint" aria-live="polite"></p>
    <p class="error" role="alert" hidden></p>
  </main>
  <dialog aria-labelledby="light-title">
    <form method="dialog">
      <h2 id="light-title" data-text="connect"></h2>
      <label for="light-choice" data-text="choose"></label>
      <select id="light-choice" required></select>
      <p class="dialog-status" aria-live="polite"></p>
      <div class="dialog-actions">
        <button type="button" data-action="cancel" data-text="cancel"></button>
        <button type="submit" data-text="link"></button>
      </div>
    </form>
  </dialog>`;

class HomeLifePanel extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = layout;
    this.find = (selector) => this.shadowRoot.querySelector(selector);
    this.camera = "close";
    this.floorPlan = new FloorPlanView(
      this.find(".floor-plan"),
      (command, payload) => this.request(command, payload),
      () => this._hass.callWS({ type: "homelife/lights" }),
    );
    this.language = "en";
    this.connectRoom = () => this.subscribe();
    this.disconnectRoom = () => {
      this.endSubscription();
      this.loadError = "reconnecting";
      this.render();
    };
    this.shadowRoot.addEventListener("click", (event) => this.clicked(event));
    this.find("dialog form").addEventListener("submit", (event) => {
      event.preventDefault();
      this.request(
        "bind",
        { entity_id: this.find("dialog select").value },
        "dialog",
      ).then((ok) => {
        if (ok) this.find("dialog").close();
      });
    });
  }

  set hass(hass) {
    const connectionChanged = this._hass?.connection !== hass?.connection;
    this._hass = hass;
    if (!hass) {
      this.endSubscription();
      this.unwatchConnection();
      return;
    }
    const language = (
      hass.locale?.language ??
      hass.language ??
      "en"
    ).startsWith("ko")
      ? "ko"
      : "en";
    const languageChanged = this.language !== language;
    this.find("ha-menu-button").hass = hass;
    if (languageChanged) this.translate(language);
    if (connectionChanged && this.isConnected) this.watchConnection();
  }

  set narrow(value) {
    this.find("ha-menu-button").narrow = value;
  }

  connectedCallback() {
    this.translate(this.language);
    if (this._hass) this.watchConnection();
  }

  disconnectedCallback() {
    this.endSubscription();
    this.unwatchConnection();
  }

  watchConnection() {
    this.unwatchConnection();
    this.connection = this._hass.connection;
    this.connection.addEventListener("ready", this.connectRoom);
    this.connection.addEventListener("disconnected", this.disconnectRoom);
    this.subscribe();
  }

  unwatchConnection() {
    this.connection?.removeEventListener("ready", this.connectRoom);
    this.connection?.removeEventListener("disconnected", this.disconnectRoom);
    this.connection = null;
  }

  endSubscription() {
    this.subscription = null;
    if (this.unsubscribe) void this.unsubscribe().catch(() => {});
    this.unsubscribe = null;
    this.live = false;
    clearTimeout(this.retry);
  }

  translate(language) {
    this.language = language;
    this.setAttribute("lang", language);
    this.copy = messages[language];
    this.shadowRoot.querySelectorAll("[data-text]").forEach((node) => {
      node.textContent = this.copy[node.dataset.text];
    });
    this.find(".cameras").setAttribute("aria-label", this.copy.view);
    this.render();
  }

  async subscribe() {
    this.endSubscription();
    const subscription = Symbol();
    this.subscription = subscription;
    this.loadError = "";
    this.render();
    try {
      const unsubscribe = await this.connection.subscribeMessage(
        (room) => {
          if (this.subscription !== subscription) return;
          const previous = this.room;
          const animate = this.live && previous && room;
          if (room?.book.trace?.at !== previous?.book.trace?.at)
            this.reasonOpen = false;
          this.room = room;
          this.live = Boolean(room);
          this.loadError = room ? "" : "room_unavailable";
          this.render();
          if (animate && this.camera !== "plan")
            this.animateRoomChange(previous, room);
        },
        { type: "homelife/subscribe" },
        { resubscribe: false },
      );
      if (this.subscription === subscription) this.unsubscribe = unsubscribe;
      else await unsubscribe();
    } catch (error) {
      if (this.subscription !== subscription) return;
      this.loadError = this.errorKey(error);
      this.render();
      if (error?.code === "unknown_command") {
        this.retry = setTimeout(this.connectRoom, 2000);
      }
    }
  }

  animateRoomChange(previous, room) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = scenePositions(this.camera, previous);
    const end = scenePositions(this.camera, room);
    const [fromX, fromY] = start.resident;
    const [toX, toY] = end.resident;
    if (fromX !== toX || fromY !== toY) {
      this.playWalk(".resident", [
        { left: `${fromX}%`, top: `${fromY}%` },
        { left: `${toX}%`, top: `${toY}%` },
      ]);
      this.find(".resident .sprite").animate(
        [{ translate: "0 0" }, { translate: "0 -9%" }, { translate: "0 0" }],
        { duration: WALK_TIME / 5, iterations: 5 },
      );
    }
    if (
      room.book.trace?.location !== "chair" ||
      previous.book.trace?.at === room.book.trace.at
    )
      return;
    const [bookX, bookY] = start.book;
    const [targetX, targetY] = end.book;
    const book = this.find(".book");
    book.dataset.carrying = "true";
    const carrying = this.playWalk(".book", [
      { left: `${bookX}%`, top: `${bookY}%` },
      { left: `${fromX + 3}%`, top: `${fromY - 3}%`, offset: 0.12 },
      { left: `${toX + 3}%`, top: `${toY - 3}%`, offset: 0.87 },
      { left: `${targetX}%`, top: `${targetY}%` },
    ]);
    const setDownBook = () => {
      delete book.dataset.carrying;
    };
    void carrying.finished.then(setDownBook, setDownBook);
  }

  playWalk(selector, keyframes) {
    const node = this.find(selector);
    for (const animation of node.getAnimations()) animation.cancel();
    return node.animate(keyframes, {
      duration: WALK_TIME,
      easing: "ease-in-out",
    });
  }

  errorKey(error) {
    if (error?.code === "unauthorized") return "unauthorized";
    const key = error?.message;
    return Object.hasOwn(this.copy, key) ? key : "failed";
  }

  async request(command, data = {}, destination = "room") {
    if (this.pending || !this.live) return false;
    const status = this.find(
      destination === "dialog" ? ".dialog-status" : ".error",
    );
    status.textContent = "";
    if (destination === "room") status.hidden = true;
    this.pending = true;
    this.render();
    try {
      const response = await this._hass.callWS({
        type: `homelife/${command}`,
        ...data,
      });
      return response ?? true;
    } catch (error) {
      status.textContent = this.copy[this.errorKey(error)];
      status.hidden = false;
      return false;
    } finally {
      this.pending = false;
      this.render();
    }
  }

  async chooseLight() {
    const dialog = this.find("dialog");
    const status = this.find(".dialog-status");
    const select = this.find("dialog select");
    select.replaceChildren();
    select.disabled = true;
    this.find("dialog [type=submit]").disabled = true;
    dialog.showModal();
    status.textContent = this.copy.loading;
    try {
      const lights = await this._hass.callWS({ type: "homelife/lights" });
      for (const light of lights) {
        const label =
          light.name === light.entity_id
            ? light.name
            : `${light.name} · ${light.entity_id}`;
        select.add(new Option(label, light.entity_id));
      }
      if (
        lights.some((light) => light.entity_id === this.room?.lamp.entity_id)
      ) {
        select.value = this.room.lamp.entity_id;
      }
      select.disabled = lights.length === 0;
      status.textContent = lights.length ? "" : this.copy.noLights;
    } catch (error) {
      status.textContent = this.copy[this.errorKey(error)];
    }
    this.render();
  }

  async clicked(event) {
    const { action, spot } = event.target.closest("button")?.dataset ?? {};
    if (!action) return;
    if (action === "cancel") {
      this.find("dialog").close();
    } else if (action === "lights") {
      await this.chooseLight();
    } else if (action === "lamp") {
      if (!this.room?.lamp.entity_id) await this.chooseLight();
      else
        await this.request("light", {
          entity_id: this.room.lamp.entity_id,
          on: this.room.lamp.state === "off",
        });
    } else if (action === "book") {
      this.reasonOpen = !this.reasonOpen;
    } else if (
      action === "close" ||
      action === "overview" ||
      action === "plan"
    ) {
      this.changeCamera(action);
      this.placing = false;
    } else if (action === "move") {
      this.placing = !this.placing;
      if (this.placing) this.changeCamera("overview");
    } else if (action === "spot") {
      if (await this.request("chair", { spot })) {
        this.placing = false;
        this.find(".move").focus();
      }
    }
    this.render();
  }

  changeCamera(camera) {
    if (camera === this.camera) return;
    for (const node of [this.find(".resident"), this.find(".book")]) {
      for (const animation of node.getAnimations()) animation.cancel();
    }
    this.camera = camera;
  }

  place(selector, [x, y]) {
    const style = this.find(selector).style;
    style.setProperty("--x", `${x}%`);
    style.setProperty("--y", `${y}%`);
  }

  render() {
    const { room, copy } = this;
    if (!copy) return;
    const scene = this.find(".scene");
    const plan = this.camera === "plan";
    this.find("main").dataset.mode = this.camera;
    this.find("h1").textContent = plan ? copy.apartment : copy.myRoom;
    this.find(".stage").hidden = plan;
    this.floorPlan.update(room, copy, this.pending || !this.live, plan);
    const connected = Boolean(room?.lamp.entity_id);
    const done = room?.bedroom_ready ?? room?.tutorial === "done";
    const lamp = this.find(".lamp");
    const book = this.find(".book");
    const targets = this.find(".targets");
    const move = this.find(".move");
    const connection = this.find(".connection");
    const activity = room?.resident.activity ?? "rest";
    scene.inert = !this.live;
    this.find(".stage").setAttribute(
      "aria-busy",
      String(!room && !this.loadError),
    );
    scene.dataset.camera = plan ? "overview" : this.camera;
    scene.dataset.roomLit = String(
      room?.apartment?.spaces.find(({ id }) => id === "home")?.lit ??
        room?.lamp.state === "on",
    );
    const theme = themeFor(room?.apartment?.theme);
    scene.style.setProperty(
      "--scene-art",
      `url("${theme.bedroomViews[scene.dataset.camera]}")`,
    );
    scene.dataset.light = room?.lamp.state ?? "unavailable";
    this.find(".resident").dataset.activity = activity;
    this.find(".resident").dataset.sleepy = String(
      Boolean(room?.resident.sleepy),
    );
    this.find(".resident").setAttribute(
      "aria-label",
      copy[activity + "Activity"],
    );
    connection.hidden = plan;
    connection.disabled = !this.live || this.pending;
    connection.dataset.light = scene.dataset.light;
    connection.querySelector("span").textContent = connected
      ? `${room.lamp.name} · ${copy[room.lamp.state]}`
      : copy.connect;
    connection.setAttribute(
      "aria-label",
      connected
        ? `${connection.textContent.trim()}. ${copy.changeLight}`
        : copy.connect,
    );
    lamp.disabled =
      !room ||
      this.pending ||
      (connected &&
        (room.lamp.state === "unavailable" ||
          room.tutorial === "external_off"));
    lamp.setAttribute(
      "aria-label",
      !connected
        ? copy.connect
        : copy[room.lamp.state === "on" ? "lampOff" : "lampOn"],
    );
    move.hidden = plan;
    move.disabled = !this.live || !done || this.pending;
    this.find(".chair").disabled = move.disabled;
    this.find(".chair").setAttribute("aria-label", copy.move);
    move.setAttribute("aria-pressed", String(Boolean(this.placing)));
    this.find("[data-action=plan]").disabled = !room?.apartment;
    for (const camera of ["close", "overview", "plan"]) {
      this.find(`[data-action=${camera}]`).setAttribute(
        "aria-pressed",
        String(this.camera === camera),
      );
    }
    this.find("dialog [type=submit]").disabled =
      !this.live || this.find("dialog select").disabled || this.pending;
    const trace = room?.book.trace;
    book.disabled = !trace;
    book.setAttribute("aria-label", trace ? copy.discover : copy.book);
    book.setAttribute(
      "aria-expanded",
      String(Boolean(trace && this.reasonOpen)),
    );
    const reason = this.find(".reason");
    reason.hidden = !(trace && this.reasonOpen);
    reason.textContent = trace ? copy[trace.reason] : "";
    if (!plan) this.renderRoomArt(room, activity);
    targets.hidden = !(done && this.placing);
    if (!targets.hidden) this.renderTargets(room.chair);
    const hint = this.loadError
      ? copy[this.loadError]
      : plan
        ? ""
        : !room
          ? copy.loading
          : !done
            ? copy[
                room.tutorial === "connect"
                  ? "connectHint"
                  : room.tutorial === "game_on" && room.lamp.state === "on"
                    ? "startOff"
                    : room.tutorial
              ]
            : this.placing
              ? copy.place
              : !trace && activity === "desk"
                ? copy.tryLeaving
                : "";
    this.find(".hint").textContent = hint;
  }

  renderRoomArt(room, activity) {
    const positions = scenePositions(this.camera, room);
    this.place(".resident", positions.resident);
    this.place(".chair", positions.chair);
    this.place(".book", positions.book);
    this.place(".reason", positions.book);
    this.find(".book").dataset.location = room?.book.trace?.location ?? "desk";
    const reason = this.find(".reason");
    reason.dataset.edge = positions.book[0] > 78 ? "right" : "";
    reason.dataset.side = positions.book[1] > 75 ? "above" : "below";
    const expression =
      activity === "sleep"
        ? "sleep"
        : this.camera === "close" && room?.resident.sleepy
          ? "sleepy"
          : "resident";
    const lamp = room?.lamp.state === "on" ? "lampOn" : "lamp";
    for (const [prop, frame] of Object.entries({
      resident: expression,
      chair: "chair",
      book: "book",
      lamp,
    })) {
      void drawSprite(this.find(`.${prop} .sprite`), this.camera, frame);
    }
  }

  renderTargets(chair) {
    const targets = this.find(".targets");
    for (const spot of Object.keys(chair.spots)) {
      const position = cameras[this.camera].chair[spot];
      let button = [...targets.children].find(
        (child) => child.dataset.spot === spot,
      );
      if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.dataset.action = "spot";
        button.dataset.spot = spot;
        targets.append(button);
      }
      button.hidden = spot === chair.spot;
      button.style.setProperty("--x", `${position[0]}%`);
      button.style.setProperty("--y", `${position[1]}%`);
      button.textContent = this.copy[spot];
      button.disabled = this.pending || !this.live;
    }
  }
}

if (!customElements.get("homelife-panel")) {
  customElements.define("homelife-panel", HomeLifePanel);
}
