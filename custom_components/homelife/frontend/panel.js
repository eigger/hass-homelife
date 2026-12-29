import { messages } from "./strings.js";
import { DioramaView, dioramaLayout } from "./diorama.js";
import { lightingEntityType } from "./lighting.js";
import { rankAreaMatches } from "./ha-area.js";
import { loadingOverlayStyles, loadingStageLabel } from "./loading-progress.js";

const moduleVersion = import.meta.url.match(
  /\/homelife_frontend\/([^/]+)\//,
)?.[1];

const layout = `
  <link rel="stylesheet" href="${new URL("./room.css", import.meta.url)}">
  <link rel="stylesheet" href="${new URL("./diorama.css", import.meta.url)}">
  <style>
    :host { position: relative; }
    .bar { position: relative; z-index: 21; }
    ${loadingOverlayStyles}
  </style>
  <style class="panel-startup">
    :host {
      display: block;
      height: var(--homelife-panel-height, 100dvh);
      overflow: hidden;
      background: var(--primary-background-color, #242922);
    }
    .bar, .room-content { display: none; }
  </style>
  <div class="panel-loading" role="status" aria-live="polite">
    <div class="loading-card">
      <strong class="loading-title" data-text="loadingHome"></strong>
      <progress class="loading-bar" max="100" value="10"></progress>
      <span class="loading-label" data-text="loadingConnecting"></span>
    </div>
  </div>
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
        <h1 data-text="homeLayout" tabindex="-1"></h1>
        <div class="heading-actions">
          <button type="button" class="heading-whole" data-action="whole-home" data-text="wholeHome" hidden></button>
          <div class="view-switch" role="group">
            <button type="button" data-action="live-mode" data-text="liveMode" aria-pressed="true"></button>
            <button type="button" data-action="edit-mode" data-text="editMode" aria-pressed="false"></button>
          </div>
        </div>
      </div>
      <p class="error" role="alert" hidden></p>
      <p class="panel-status" role="status" hidden></p>
      <section class="onboarding" aria-labelledby="onboarding-title" hidden>
        <h2 id="onboarding-title" data-text="onboardingTitle"></h2>
        <p data-text="onboardingGuide"></p>
        <div><button type="button" data-action="onboarding-connect" data-text="onboardingConnect"></button>
        <button type="button" data-action="onboarding-dismiss" data-text="onboardingDismiss"></button></div>
      </section>
      ${dioramaLayout}
    </main>
  </div>
  <dialog class="light-dialog" aria-labelledby="light-title">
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
    // Shadow DOM stylesheets do not block paint. Hide the layout until both
    // settle, including failures so the panel cannot stay masked. The same
    // loader card then stays in place until the diorama's first frame.
    const startup = this.find(".panel-startup");
    this.startupLoader = this.find(".panel-loading");
    this.stylesReady = false;
    const styles = this.shadowRoot.querySelectorAll('link[rel="stylesheet"]');
    Promise.all(Array.from(styles, (link) => new Promise((resolve) => {
      link.onload = link.onerror = () => {
        link.onload = link.onerror = null;
        resolve();
      };
    }))).then(() => {
      startup.remove();
      this.stylesReady = true;
      this.diorama.updateLoadingProgress();
    });
    this.lightDialog = this.find(".light-dialog");
    this.lightChoice = this.lightDialog.querySelector("select");
    this.lightSubmit = this.lightDialog.querySelector("[type=submit]");
    this.panel = undefined;
    this.language = "en";
    this.onboardingDismissedFor = null;
    try { this.onboardingDismissedFor = localStorage.getItem("homelife.onboarding.dismissed"); } catch { /* Guidance remains available. */ }
    this.diorama = new DioramaView(this.find(".diorama-workspace"), {
      request: (command, payload, destination) => this.request(command, payload, destination),
      requestError: () => this.lastRequestError,
      awaySummary: () => this._hass.callWS({ type: "homelife/away_summary" }),
      readMemoryScene: (card) => this._hass.callWS({ type: "homelife/memory_scene", card }),
      readPhoto: (photo_id) => this._hass.callWS({ type: "homelife/read_photo", photo_id }),
      listLights: () => this._hass.callWS({ type: "homelife/lights" }),
      listAreas: () => this._hass.callWS({ type: "homelife/areas" }),
      previewResize: (data) => this._hass.callWS({ type: "homelife/resize_space", ...data, dry_run: true }),
      previewMove: (data) => this._hass.callWS({ type: "homelife/move_space", ...data, dry_run: true }),
      previewSplit: (data) => this._hass.callWS({ type: "homelife/split_space", ...data, dry_run: true }),
      previewWall: (data) => this._hass.callWS({ type: "homelife/set_wall_open", ...data, dry_run: true }),
      previewWallMove: (data) => this._hass.callWS({ type: "homelife/move_wall", ...data, dry_run: true }),
      listEntities: (domain) =>
        this._hass.callWS({
          type: "homelife/entities",
          ...(domain ? { domain } : {}),
        }),
      openLampDialog: () => this.chooseLight(),
      onHeadingChange: () => this.render(),
      onLoadingState: (state) => this.showStartupLoading(state),
    });
    this.connectRoom = () => this.subscribe();
    this.disconnectRoom = () => {
      this.endSubscription();
      this.loadError = "reconnecting";
      this.render();
    };
    this.shadowRoot.addEventListener("click", (event) => void this.clicked(event));
    this.lightDialog.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.request(
        "bind",
        { entity_id: this.lightChoice.value },
        "dialog",
      ).then((ok) => {
        if (ok) this.lightDialog.close();
      });
    });
  }

  // Returns true while the panel-wide startup loader owns the loading UI.
  showStartupLoading(state) {
    const loader = this.startupLoader;
    if (!loader) return false;
    // Hand off once the first frame is up or loading stops on an error.
    if (!state.showOverlay && this.stylesReady) {
      loader.remove();
      this.startupLoader = null;
      return false;
    }
    if (state.showOverlay) {
      loader.querySelector(".loading-bar").value = state.percent;
      if (this.copy) loader.querySelector(".loading-label").textContent = loadingStageLabel(state.stage, this.copy);
    }
    return true;
  }

  _hassVisualKey(hass) {
    if (!hass) return "";
    const states = hass.states ?? {};
    const sun = states["sun.sun"];
    const cfg = hass.config;
    const parts = [
      cfg?.latitude ?? "",
      cfg?.longitude ?? "",
      cfg?.unit_system?.temperature ?? "",
      sun?.state ?? "",
      sun?.attributes?.elevation ?? "",
      sun?.attributes?.azimuth ?? "",
    ];
    for (const key in states) {
      if (!key.startsWith("weather.")) continue;
      const st = states[key];
      parts.push(
        key,
        st?.state ?? "",
        st?.attributes?.temperature ?? "",
        st?.attributes?.temperature_unit ?? "",
        st?.attributes?.friendly_name ?? "",
      );
    }
    return parts.join("|");
  }

  set hass(hass) {
    const connectionChanged = this._hass?.connection !== hass?.connection;
    this._hass = hass;
    if (!hass) {
      this._lastHassKey = "";
      this.endSubscription();
      this.unwatchConnection();
      this.render();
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
    const visualKey = this._hassVisualKey(hass);
    const visualChanged = visualKey !== this._lastHassKey;
    this._lastHassKey = visualKey;
    this.find("ha-menu-button").hass = hass;
    if (languageChanged) this.translate(language, false);
    if (connectionChanged && this.isConnected) {
      this.watchConnection();
      this._renderedOnce = true;
      return;
    }
    if (!this._renderedOnce || languageChanged || visualChanged) {
      this._renderedOnce = true;
      this.render();
    }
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
    this.panelObserver = new ResizeObserver(this.resizePanel);
    this.panelObserver.observe(this);
    this.diorama.connect();
    window.addEventListener("resize", this.resizePanel);
    this.resizePanel();
    this.translate(this.language);
    if (this._hass) this.watchConnection();
  }

  disconnectedCallback() {
    this.panelObserver.disconnect();
    this.diorama.disconnect();
    window.removeEventListener("resize", this.resizePanel);
    this.endSubscription();
    this.unwatchConnection();
    this.room = undefined;
    this.lightDialogToken = (this.lightDialogToken ?? 0) + 1;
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

  translate(language, shouldRender = true) {
    this.language = language;
    this.diorama.language = language;
    this.setAttribute("lang", language);
    this.copy = messages[language];
    this.shadowRoot.querySelectorAll("[data-text]").forEach((node) => {
      node.textContent = this.copy[node.dataset.text];
    });
    this.find(".view-switch").setAttribute("aria-label", this.copy.view);
    this.diorama?.updateLoadingProgress();
    if (shouldRender) this.render();
  }

  async subscribe() {
    this.endSubscription();
    const subscription = Symbol();
    this.subscription = subscription;
    this.loadError = "";
    this.render();
    try {
      let awayLoaded = false;
      const unsubscribe = await this.connection.subscribeMessage(
        (room) => {
          if (this.subscription !== subscription) return;
          const reason = this.diorama.reasonResidentId;
          const traceAt = (source) => source?.traces?.find((item) => item.resident_id === reason)?.at;
          if (reason && traceAt(room) !== traceAt(this.room)) {
            this.diorama.reasonResidentId = null;
          }
          const worldReset = room && this.room && room.world_id !== this.room.world_id;
          this.room = room;
          this.live = Boolean(room);
          this.loadError = room ? "" : "room_unavailable";
          if (worldReset) {
            this.lightDialogToken = (this.lightDialogToken ?? 0) + 1;
            this.lightDialog.close();
            this.diorama.resetWorldView(room.id);
          }
          this.render();
          if (room && !awayLoaded) {
            awayLoaded = true;
            void this.diorama.loadAwaySummary(room.world_id);
          }
        },
        { type: "homelife/subscribe" },
        { resubscribe: false },
      );
      if (this.subscription === subscription) {
        this.unsubscribe = unsubscribe;
      } else await unsubscribe();
    } catch (error) {
      if (this.subscription !== subscription) return;
      this.loadError = this.errorKey(error);
      this.render();
      if (error?.code === "unknown_command") {
        this.retry = setTimeout(this.connectRoom, 2000);
      }
    }
  }

  errorKey(error) {
    if (error?.code === "unauthorized") return "unauthorized";
    const key = error?.message;
    return Object.hasOwn(this.copy, key) ? key : "failed";
  }

  async request(command, data = {}, destination = "room") {
    if (this.pending || !this.live) return false;
    const status = this.find(
      destination === "dialog" ? ".light-dialog .dialog-status" : ".error",
    );
    this.lastRequestError = "";
    if (destination !== "card") {
      status.textContent = "";
      if (destination === "room") status.hidden = true;
    }
    this.pending = true;
    this.render();
    try {
      const response = await this._hass.callWS({
        type: `homelife/${command}`,
        ...data,
      });
      return response ?? true;
    } catch (error) {
      if (destination === "card") {
        // The answer card shows its own error; the room-wide message stays quiet.
        this.lastRequestError = this.errorKey(error);
        return false;
      }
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
    const dialog = this.lightDialog;
    if (dialog.open) return;
    const token = (this.lightDialogToken = (this.lightDialogToken ?? 0) + 1);
    const status = dialog.querySelector(".dialog-status");
    const select = this.lightChoice;
    select.replaceChildren();
    select.disabled = true;
    this.lightSubmit.disabled = true;
    dialog.showModal();
    status.textContent = this.copy.loading;
    try {
      const areaId = this.room?.apartment?.spaces?.find((space) => space.id === (this.room?.lamp?.room_id || this.room?.id))?.area_id;
      const lights = rankAreaMatches(await this._hass.callWS({ type: "homelife/lights" }), areaId);
      if (token !== this.lightDialogToken || !dialog.open || this.isConnected === false) return;
      select.replaceChildren();
      for (const light of lights) {
        const label = [
          areaId && light.area_id === areaId ? this.copy.areaRecommended : null,
          lightingEntityType(light.entity_id, this.copy),
          light.name,
          light.area,
          light.name === light.entity_id ? null : light.entity_id,
        ]
          .filter(Boolean)
          .join(" · ");
        select.add(new Option(label, light.entity_id));
      }
      const currentLampEntity = this.room?.lamp?.entity_id;
      if (currentLampEntity && lights.some((light) => light.entity_id === currentLampEntity)) {
        select.value = currentLampEntity;
      }
      select.disabled = lights.length === 0;
      status.textContent = lights.length ? "" : this.copy.noLights;
    } catch (error) {
      if (token !== this.lightDialogToken || !dialog.open || this.isConnected === false) return;
      status.textContent = this.copy[this.errorKey(error)];
    }
    this.render();
  }

  async clicked(event) {
    const { action } = event.target.closest("button")?.dataset ?? {};
    if (!action) return;
    if (action === "onboarding-dismiss") {
      this.onboardingDismissedFor = this.room?.world_id ?? "1";
      try { localStorage.setItem("homelife.onboarding.dismissed", this.onboardingDismissedFor); } catch { /* Dismiss for this session. */ }
      this.render();
    } else if (action === "onboarding-connect") {
      if (this.live && !this.pending) await this.chooseLight();
    } else if (action === "cancel") {
      this.lightDialog.close();
    } else if (action === "whole-home") {
      this.diorama.showWholeHomeView();
    } else if (action === "live-mode") {
      this.diorama.setEditing(false);
      this.render();
    } else if (action === "edit-mode") {
      if (!this.live) return;
      this.diorama.setEditing(true);
      this.render();
    }
  }

  render() {
    if (this.isConnected === false) return;
    const { room, copy } = this;
    if (!copy) return;
    this.diorama.setLoadError(Boolean(this.loadError));
    this.diorama.update(room, this._hass, copy, this.live, this.pending);
    this.find("h1").textContent = this.diorama.headingTitle() || copy.homeLayout;
    const wholeHomeBtn = this.find("[data-action=whole-home]");
    wholeHomeBtn.hidden = !this.diorama.focused;
    const liveBtn = this.find("[data-action=live-mode]");
    const editBtn = this.find("[data-action=edit-mode]");
    liveBtn.disabled = !room?.apartment;
    editBtn.disabled = !room?.apartment || !this.live;
    liveBtn.setAttribute("aria-pressed", String(!this.diorama.editing));
    editBtn.setAttribute("aria-pressed", String(this.diorama.editing));
    this.lightSubmit.disabled = !this.live || this.lightChoice.disabled || this.pending;
    const onboarding = this.find(".onboarding");
    onboarding.hidden = this.onboardingDismissedFor === (room?.world_id ?? "1")
      || this.diorama.editing || !room || Boolean(room.lamp?.entity_id || room.lamp?.hidden);
    onboarding.querySelector('[data-action="onboarding-connect"]').disabled = !this.live || this.pending;
    const status = this.find(".panel-status");
    status.textContent = this.loadError ? copy[this.loadError] : "";
    status.hidden = !status.textContent;
  }
}

if (!customElements.get("homelife-panel")) {
  customElements.define("homelife-panel", HomeLifePanel);
}
