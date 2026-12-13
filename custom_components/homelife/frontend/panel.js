import { messages } from "./strings.js";
import { cameras, drawSprite, scenePositions } from "./room-art.js";
import { FloorPlanView, planLayout } from "./floor-plan.js";
import { lightPool } from "./lighting.js";
import { themeFor } from "./themes.js";

const WALK_TIME = 1250;
const moduleVersion = import.meta.url.match(
  /\/homelife_frontend\/([^/]+)\//,
)?.[1];

const layout = `
  <link rel="stylesheet" href="${new URL("./room.css", import.meta.url)}">
  <link rel="stylesheet" href="${new URL("./floor-plan.css", import.meta.url)}">
  <header class="bar">
    <ha-menu-button></ha-menu-button>
    <div class="bar-title">
      <span class="brand">HomeLife</span>
      <span class="version" hidden></span>
    </div>
  </header>
  <div class="room-content">
    <main>
      <div class="heading">
        <h1 data-text="houseOverview" tabindex="-1"></h1>
        <div class="view-switch" role="group">
          <button type="button" data-action="plan" data-text="houseOverview" hidden></button>
          <button type="button" data-action="edit-plan" data-text="editPlan"></button>
        </div>
      </div>
      <p class="error" role="alert" hidden></p>
      <p class="panel-status" role="status" hidden></p>
      <div class="room-workspace" hidden>
        <div class="stage">
          <div class="scene" data-camera="close" data-light="unavailable">
            <img class="scene-art" alt="">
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
            <div class="scene-light-pools" aria-hidden="true"></div>
            <div class="scene-fixtures"></div>
          </div>
        </div>
        <aside class="room-tools">
          <div class="bedroom-controls">
            <div class="cameras" role="group">
              <button type="button" data-action="close" data-text="close" aria-pressed="true"></button>
              <button type="button" data-action="overview" data-text="overview" aria-pressed="false"></button>
            </div>
            <div class="lamp-controls">
              <div class="device">
                <i aria-hidden="true"></i>
                <div><strong data-text="lamp"></strong><span class="lamp-state"></span></div>
              </div>
              <button class="connection" type="button" data-action="lights"></button>
              <button class="lamp-toggle" type="button" data-action="lamp" hidden></button>
            </div>
            <button type="button" class="move" data-action="move" data-text="move" aria-pressed="false"></button>
            <p class="resident-status"></p>
          </div>
          <section class="room-lighting">
            <h2 data-text="ceilingLights"></h2>
            <div class="fixture-switches"></div>
            <p class="no-fixtures" data-text="noFixtures"></p>
          </section>
          <p class="hint" aria-live="polite"></p>
        </aside>
      </div>
      ${planLayout}
    </main>
  </div>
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
    this.panel = undefined;
    this.camera = "plan";
    this.editingPlan = false;
    this.roomId = "home";
    this.bedroomCamera = "close";
    this.floorPlan = new FloorPlanView(
      this.find(".floor-plan"),
      (command, payload) => this.request(command, payload),
      () => this._hass.callWS({ type: "homelife/lights" }),
      (roomId) => this.openRoom(roomId),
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
    this.toggleAttribute("narrow", Boolean(value));
    this.find("ha-menu-button").narrow = value;
  }

  set panel(panel) {
    const version = panel?.config?.version || moduleVersion;
    const badge = this.find(".version");
    badge.textContent = version ? `v${version}` : "";
    badge.hidden = !version;
  }

  resizePanel = () => {
    const height = Math.max(
      0,
      window.innerHeight - this.getBoundingClientRect().top,
    );
    this.style.setProperty("--homelife-panel-height", `${height}px`);
  };

  connectedCallback() {
    // HA's custom panel wrapper can size itself to its content.
    this.panelObserver = new ResizeObserver(this.resizePanel);
    this.panelObserver.observe(this);
    window.addEventListener("resize", this.resizePanel);
    this.resizePanel();
    this.translate(this.language);
    if (this._hass) this.watchConnection();
  }

  disconnectedCallback() {
    this.panelObserver.disconnect();
    window.removeEventListener("resize", this.resizePanel);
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
    this.find(".view-switch").setAttribute("aria-label", this.copy.view);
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
          if (animate && this.camera !== "plan" && this.roomId === room.id)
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
      if (destination === "room") status.scrollIntoView({ block: "nearest" });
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
    const { action, spot, lightId } =
      event.target.closest("button")?.dataset ?? {};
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
    } else if (action === "plan") {
      this.floorPlan.roomId = this.roomId;
      this.changeCamera("plan");
      this.placing = false;
      this.render();
      this.find(".room-content").scrollTop = 0;
      this.floorPlan.focusRoom(this.roomId);
      return;
    } else if (action === "edit-plan") {
      if (!this.live || this.pending) return;
      this.editingPlan = !this.editingPlan;
    } else if (action === "close" || action === "overview") {
      this.changeCamera(action);
      this.placing = false;
    } else if (action === "fixture") {
      const light = this.room?.apartment?.lights.find(
        ({ id }) => id === lightId,
      );
      if (light && light.state !== "unavailable") {
        await this.request("set_fixture", {
          light_id: light.id,
          entity_id: light.entity_id,
          on: light.state === "off",
        });
      }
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
    if (action === "move" && this.placing)
      this.find(".stage").scrollIntoView({ block: "nearest" });
  }

  openRoom(roomId) {
    this.roomId = roomId;
    this.placing = false;
    this.editingPlan = false;
    this.changeCamera(this.bedroomCamera);
    this.render();
    this.find(".room-content").scrollTop = 0;
    this.find("h1").focus({ preventScroll: true });
  }

  changeCamera(camera) {
    if (camera === this.camera) return;
    for (const node of [this.find(".resident"), this.find(".book")]) {
      for (const animation of node.getAnimations()) animation.cancel();
    }
    this.camera = camera;
    if (camera !== "plan") this.bedroomCamera = camera;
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
    const world = room?.apartment;
    const homeId = room?.id ?? "home";
    const selected = world?.spaces.find(({ id }) => id === this.roomId);
    if (world && !selected && this.camera !== "plan") {
      this.changeCamera("plan");
      this.placing = false;
    }
    const plan = this.camera === "plan";
    const space = selected ?? world?.spaces.find(({ id }) => id === homeId);
    if (space) this.roomId = space.id;
    const bedroom = !space || space.id === homeId;
    this.find("h1").textContent = plan
      ? copy[this.editingPlan ? "apartment" : "houseOverview"]
      : bedroom
        ? space?.name || copy.myRoom
        : this.floorPlan.roomName(space, world, copy);
    this.find(".room-workspace").hidden = plan || !space;
    this.find("[data-action=plan]").hidden = plan;
    this.find("[data-action=plan]").disabled = !world;
    const editPlan = this.find("[data-action=edit-plan]");
    editPlan.hidden = !plan;
    editPlan.disabled = !this.live || this.pending;
    editPlan.textContent = copy[this.editingPlan ? "finishEditing" : "editPlan"];
    const status = this.find(".panel-status");
    const statusKey = this.loadError || (!room ? "loadingHome" : "");
    status.textContent = statusKey ? copy[statusKey] : "";
    status.hidden = !statusKey;
    this.floorPlan.update(
      room, copy, this.pending || !this.live, plan, this.editingPlan,
    );
    if (plan || !space) return;
    this.find(".bedroom-controls").hidden = !bedroom;
    this.find(".tiles").hidden = !bedroom;
    const connected = Boolean(room?.lamp.entity_id);
    const done = room?.bedroom_ready ?? room?.tutorial === "done";
    const lamp = this.find(".lamp");
    const book = this.find(".book");
    const targets = this.find(".targets");
    const move = this.find(".move");
    const connection = this.find(".connection");
    const activity = room?.resident.activity ?? "rest";
    scene.inert = !this.live;
    scene.dataset.bedroom = String(bedroom);
    scene.dataset.kind = space?.kind ?? "bedroom";
    this.find(".stage").setAttribute(
      "aria-busy",
      String(!room && !this.loadError),
    );
    scene.dataset.camera = bedroom ? this.bedroomCamera : "overview";
    scene.dataset.roomLit = String(space?.lit ?? room?.lamp.state === "on");
    const theme = themeFor(world?.theme);
    const art = bedroom
      ? theme.bedroomViews[scene.dataset.camera]
      : theme.rooms[space.kind];
    const image = this.find(".scene-art");
    if (art && image.src !== art) image.src = art;
    image.hidden = !art;
    const scale = bedroom ? 4 / 3 : space.width / space.height;
    this.find(".stage").style.setProperty("--art-scale", scale);
    scene.style.setProperty("--room-ratio", scale);
    scene.style.setProperty("--room-floor", theme.floor);
    scene.dataset.light = room?.lamp.state ?? "unavailable";
    this.find(".resident").dataset.activity = activity;
    this.find(".resident").dataset.sleepy = String(
      Boolean(room?.resident.sleepy),
    );
    this.find(".resident").setAttribute(
      "aria-label",
      copy[activity + "Activity"],
    );
    connection.disabled = !this.live || this.pending;
    connection.textContent = copy[connected ? "changeLight" : "connect"];
    const lampState = this.find(".lamp-state");
    lampState.textContent = connected
      ? `${room.lamp.name} · ${copy[room.lamp.state]}`
      : copy.notConnected;
    this.find(".device").dataset.light = scene.dataset.light;
    const lampLabel = !connected
      ? copy.connect
      : copy[room.lamp.state === "on" ? "lampOff" : "lampOn"];
    lamp.disabled =
      !this.live ||
      this.pending ||
      (connected && room.lamp.state === "unavailable");
    lamp.setAttribute("aria-label", lampLabel);
    const lampToggle = this.find(".lamp-toggle");
    lampToggle.hidden = !connected;
    lampToggle.disabled = lamp.disabled;
    lampToggle.textContent =
      copy[room?.lamp.state === "on" ? "turnOffCeiling" : "turnOnCeiling"];
    this.find(".resident-status").textContent = room
      ? copy[activity + "Activity"]
      : "";
    move.disabled = !this.live || !done || this.pending;
    this.find(".chair").disabled = move.disabled;
    this.find(".chair").setAttribute("aria-label", copy.move);
    move.setAttribute("aria-pressed", String(Boolean(this.placing)));
    for (const camera of ["close", "overview"]) {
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
    if (bedroom) this.renderRoomArt(room, activity);
    this.renderFixtures(world, bedroom);
    targets.hidden = !(bedroom && done && this.placing);
    if (!targets.hidden) this.renderTargets(room.chair);
    const hint =
      this.loadError || !bedroom
        ? ""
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
    this.find(".hint").hidden = !hint;
  }

  renderFixtures(world, bedroom) {
    const lights =
      world?.lights.filter(({ room_id }) => room_id === this.roomId) ?? [];
    const showMarkers = !bedroom || this.camera === "overview";
    const signature = JSON.stringify([
      lights,
      showMarkers,
      this.camera,
      this.live,
      this.pending,
      this.language,
    ]);
    if (this.fixtureSignature === signature) return;
    this.fixtureSignature = signature;
    const active = this.shadowRoot.activeElement;
    const markers = this.find(".scene-fixtures");
    const pools = this.find(".scene-light-pools");
    pools.replaceChildren(...lights.filter((light) => light.state === "on").map((light) => lightPool(light, bedroom && this.camera === "close")));
    const switches = this.find(".fixture-switches");
    markers.replaceChildren();
    switches.replaceChildren();
    this.find(".no-fixtures").hidden = lights.length > 0;
    lights.forEach((light, index) => {
      const name = light.name ?? `${this.copy.ceilingLight} ${index + 1}`;
      const status = this.copy[light.state];
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.dataset.action = "fixture";
      toggle.dataset.lightId = light.id;
      toggle.dataset.state = light.state;
      toggle.disabled = !this.live || light.state === "unavailable";
      toggle.setAttribute(
        "aria-disabled",
        String(this.pending || toggle.disabled),
      );
      toggle.setAttribute("aria-label", `${name} · ${status}`);
      toggle.setAttribute("aria-pressed", String(light.state === "on"));
      const marker = toggle.cloneNode();
      toggle.textContent = `${name} · ${status}`;
      switches.append(toggle);
      if (showMarkers) {
        marker.className = "ceiling-marker";
        marker.style.left = `${light.x}%`;
        marker.style.top = `${light.y}%`;
        markers.append(marker);
      }
      if (active?.dataset.lightId === light.id)
        (active.matches(".ceiling-marker") && showMarkers
          ? marker
          : toggle
        ).focus({ preventScroll: true });
    });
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
