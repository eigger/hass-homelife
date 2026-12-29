import { AutoCameraMethods } from "./view/auto-camera.js";
import { ViewerVisit } from "./viewer-visit.js";
import { AmbientSound } from "./ambient-sound.js";
import { Diorama3DRenderer, weatherScene } from "./diorama-scene.js";
import { structureSignature, liveStateSignature } from "./scene/state-signature.js";
import { clearActivityIcons, updateActivityIcons } from "./activity-icons.js";
import { clearSleepDreams, updateSleepDreams } from "./sleep-dream.js";
import { conversationText, residentThought } from "./resident-thought.js";
import { frameDue, advanceFrameTime, bubbleFits, overlayRect, thoughtPosition } from "./render-policy.js";
import { RESIDENT_COLORS, options, roomNameKind } from "./view/catalog.js";
import { ViewInputMethods } from "./view/input.js";
import { ViewRefreshMethods } from "./view/refresh.js";
import { ViewPlacementMethods } from "./view/placement.js";
import { ViewObjectMethods } from "./view/object-info.js";
import { ViewResidentMethods } from "./view/residents.js";
import { ViewHomeConditionMethods } from "./view/home-conditions.js";
import { ViewJournalMethods } from "./view/journal.js";
import { ViewBookMethods } from "./view/book.js";
import { ViewRequestMethods } from "./view/requests.js";
import { ViewActionMethods } from "./view/actions.js";
import { ViewSplitMethods } from "./view/split.js";
import { ViewWallMethods } from "./view/walls.js";
import { ViewWallDragMethods } from "./view/wall-drag.js";
import { MemoryPlayer } from "./memory-player.js";
import { installMixin } from "./class-mixin.js";
import { ObjectControls } from "./view/controls.js";
import { computeLoadingState, loadingStageLabel } from "./loading-progress.js";
export { dioramaLayout } from "./view/layout.js";

const hasWeather = (state) => state && !["unknown", "unavailable", ""].includes(state.state);

export function chooseWeather(states, preference) {
  const entities = Object.keys(states ?? {}).filter((id) => id.startsWith("weather.")).sort();
  const id = preference ?? entities.find((candidate) => hasWeather(states[candidate])) ?? entities[0];
  return { entities, id, state: states?.[id] };
}

export class DioramaView {
  constructor(root, { request, requestError, awaySummary, readMemoryScene, readPhoto, listLights, listEntities, listAreas, previewResize, previewMove, previewWall, previewWallMove, previewSplit, openLampDialog, onHeadingChange, onLoadingState }) {
    this.root = root;
    this.find = (selector) => root.querySelector(selector);
    this.canvas = this.find("canvas");
    // Every structure command answers with the record that undoes it.
    this.request = async (command, ...rest) => {
      const result = await request(command, ...rest);
      if (result && command === "remove_space") this.clearEditHistory();
      else if (result?.history_id) this.recordLayoutHistory(result.history_id);
      else return result;
      this.refresh();
      return result;
    };
    this.requestError = requestError;
    this.awaySummary = awaySummary;
    this.readMemoryScene = readMemoryScene;
    this.readPhoto = readPhoto;
    this.memoryPlayer = new MemoryPlayer(this);
    this.listLights = listLights;
    this.listEntities = listEntities;
    this.listAreas = listAreas;
    this.previewResize = previewResize;
    this.previewMove = previewMove;
    this.previewSplit = previewSplit;
    this.previewWall = previewWall;
    this.previewWallMove = previewWallMove;
    this.areas = null;
    this.areaLoading = false;
    this.areaError = false;
    this.areaToken = 0;
    this.roomAreaRows = new Map();
    this.openLampDialog = openLampDialog;
    this.onHeadingChange = onHeadingChange;
    // A host that shows its own loader returns true to keep the stage overlay hidden.
    this.onLoadingState = onLoadingState;

    this.objectControls = new ObjectControls(this.find(".inspector-ha-controls"), (data) => this.request("control_object", data));

    this.roomId = "home";
    this.lightId = undefined;
    this.itemId = undefined;
    this.openingId = undefined;
    this.doorSelection = null;
    this.lampSelected = false;
    this.editTab = "objects";
    this.addKind = null;
    this.resizeRoomId = null;
    this.resizeDims = "";
    this.resizeCheck = { key: "", asked: null, result: null };
    this.moveCheck = { key: "", data: null, result: null };
    this.resizeOutline = null;
    this.wallCheck = { key: "", results: {} };
    this.wallChoice = { key: "", offsets: new Set() };
    this.wallPreview = null;
    this.splitCheck = { key: "", data: null, result: null };
    this.splitPreview = null;
    this.splitRoomId = null;
    this.splitAxis = null;
    this.openingDraftKind = null;
    this.movingOpening = null;
    this.mode = "";
    this.editing = false;
    this.viewingMode = false;
    this.showThoughts = true;
    this.activityIcons = new Map();
    this.sleepDreams = new Map();
    this.focused = false;
    this.topView = false;
    this.autoCutaway = true;
    this.reasonResidentId = null;
    this.showSensors = false;
    this.journalOpen = false;
    this.frameRate = 30;
    try {
      const savedRate = Number(localStorage.getItem("homelife.frameRate"));
      if ([15, 30, 60].includes(savedRate)) this.frameRate = savedRate;
    } catch { /* The default still works when browser storage is unavailable. */ }
    this.quality = "balanced";
    try { const saved = localStorage.getItem("homelife.quality"); if (["low", "balanced", "high"].includes(saved)) this.quality = saved; } catch { /* Use the default. */ }
    this.tiltShift = false;
    try { this.tiltShift = localStorage.getItem("homelife.tiltShift") === "1"; } catch { /* Use the default. */ }
    this.skyHeading = "south";
    try { const saved = localStorage.getItem("homelife.skyHeading"); if (["south", "north", "east", "west"].includes(saved)) this.skyHeading = saved; } catch { /* Use the default. */ }
    this.lastCelestialAt = 0;
    this.lastCelestialKey = "";
    this.stageVisible = true;
    this.ambient = new AmbientSound();
    this.overlayCache = null;
    this.journalTab = "journal";
    this.journalFilter = "all";
    this.journalDate = "";
    this.journalResident = "";
    this.newsletterMonth = "";
    this.editingResidentId = null;
    this.residentColor = RESIDENT_COLORS[0];
    this.undoMoves = [];
    this.redoMoves = [];
    this.selectedResidentId = null;
    this.residentCardOpen = false;
    this.portraitButtons = new Map();
    this.draft = null;
    this.preview = null;
    this.liveEntityTarget = null;
    this.sensorPills = new Map();

    this.roomSelect = this.find("#diorama-room");
    this.source = this.find("#diorama-source");
    this.hintEl = this.find(".diorama-hint");
    this.roomBadgeEl = this.find(".diorama-room-badge");
    this.planLabelsEl = this.find(".diorama-plan-labels");
    this.planLabels = new Map();
    this.bookReasonEl = this.find(".diorama-book-reason");
    this.entityBadgeEl = this.find(".diorama-entity-badge");
    this.thoughtEl = this.find(".diorama-thought");
    this.sensorLayerEl = this.find(".diorama-sensor-layer");
    this.journalDrawerEl = this.find(".diorama-journal-drawer");
    this.liveStatusEl = this.find(".diorama-live-status");
    this.fallbackEl = this.find(".diorama-fallback");
    this.loadingEl = this.find(".diorama-loading");
    this.assetProgressEl = this.find(".diorama-asset-progress");
    this.firstFrameRendered = false;
    this.loadError = false;
    this.language = "en";
    this.tempUnit = "°C";

    this.source.addEventListener("change", () =>
      this.request("set_weather_source", { entity_id: this.source.value || null }),
    );
    this.roomSelect.addEventListener("change", () => this.selectRoom(this.roomSelect.value));
    this.find(".home-conditions-room").addEventListener("change", (event) => {
      this.homeConditionsRoom = event.target.value;
      this.refreshHomeConditions();
      this.overlayCache = null;
      this.wake();
    });
    const qualitySelect = this.find(".quality-select");
    const tiltShiftToggle = this.find(".tilt-shift-toggle");
    const syncTiltShiftControl = () => {
      if (!tiltShiftToggle) return;
      tiltShiftToggle.checked = this.tiltShift;
      tiltShiftToggle.disabled = this.quality !== "high";
    };
    qualitySelect.value = this.quality;
    qualitySelect.addEventListener("change", () => {
      this.quality = ["low", "balanced", "high"].includes(qualitySelect.value) ? qualitySelect.value : "balanced";
      try { localStorage.setItem("homelife.quality", this.quality); } catch { /* Keep session preference. */ }
      syncTiltShiftControl();
      this.renderer?.setQuality(this.quality, this.room);
      this.wake();
    });
    syncTiltShiftControl();
    tiltShiftToggle?.addEventListener("change", () => {
      this.tiltShift = Boolean(tiltShiftToggle.checked);
      try { localStorage.setItem("homelife.tiltShift", this.tiltShift ? "1" : "0"); } catch { /* Keep session preference. */ }
      this.renderer?.setTiltShift?.(this.tiltShift);
      this.wake();
    });
    const frameRateSelect = this.find(".frame-rate-select");
    frameRateSelect.value = String(this.frameRate);
    frameRateSelect.addEventListener("change", () => {
      this.frameRate = [15, 30, 60].includes(Number(frameRateSelect.value)) ? Number(frameRateSelect.value) : 30;
      try { localStorage.setItem("homelife.frameRate", String(this.frameRate)); } catch { /* Keep the session preference. */ }
      this.lastRenderTime = undefined;
      this.wake();
    });
    const orientationSelect = this.find(".orientation-select");
    orientationSelect.value = this.skyHeading;
    orientationSelect.addEventListener("change", () => {
      this.skyHeading = ["south", "north", "east", "west"].includes(orientationSelect.value) ? orientationSelect.value : "south";
      try { localStorage.setItem("homelife.skyHeading", this.skyHeading); } catch { /* Keep session preference. */ }
      this.renderer?.setSkyHeading(this.skyHeading);
      this.wake();
      void this.shareSkyHeading();
    });
    this.find(".journal-filter-select").addEventListener("change", (event) => {
      this.journalFilter = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".journal-resident-select").addEventListener("change", (event) => {
      this.journalResident = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".newsletter-month").addEventListener("change", (event) => {
      this.newsletterMonth = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".journal-date").addEventListener("change", (event) => {
      this.journalDate = event.target.value;
      this.refreshJournalDrawer();
    });
    this.find(".furniture-category").addEventListener("change", () => this.refreshFurniturePicker());
    this.find(".plan-add-room").addEventListener("submit", (event) => void this.addRoom(event));
    this.find(".plan-add-room").addEventListener("change", (event) => {
      this.roomDragInvalid = false;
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
    this.find(".plan-add-room").addEventListener("input", (event) => {
      this.roomDragInvalid = false;
      if (event.target.name === "anchor") this.moveAnchor = event.target.value;
      this.refresh();
    });
    this.find(".plan-resize-room").addEventListener("submit", (event) => void this.resizeRoom(event));
    this.find(".plan-resize-room").addEventListener("input", () => this.refresh());
    this.find(".room-details").addEventListener("toggle", () => this.refresh());
    this.bindWallPanel();
    this.bindWallDrag();
    this.bindSplitPanel();
    this.find(".plan-rename-room").addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = event.currentTarget.elements.roomName.value.trim();
      if (name && (await this.request("rename_space", { room_id: this.roomId, name }))) this.refresh();
    });
    this.find(".plan-room-kind").addEventListener("submit", async (event) => {
      event.preventDefault();
      const kind = event.currentTarget.elements.spaceKind.value;
      if (!kind || this.pending) return;
      // The first room made a bedroom takes that word as its name, in this user's language.
      const name = this.roomId === "home" && kind === "bedroom" ? { name: this.copy.bedroom } : {};
      if (await this.request("set_space_kind", { room_id: this.roomId, kind, ...name })) this.refresh();
    });
    this.find(".room-area-list").addEventListener("change", () => this.refreshRoomAreas());
    this.find(".room-area-list").addEventListener("toggle", (event) => {
      if (event.target.open) this.refreshRoomAreas();
    }, true);
    this.find(".room-area-list").addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.target;
      const roomId = form.closest(".room-area-row")?.dataset.roomId;
      const room = this.world?.spaces.find(({ id }) => id === roomId);
      const areaId = form.elements.area.value;
      if (!room || form.hidden || form.querySelector('[type="submit"]').disabled || !areaId) return;
      await this.request("set_room_area", {
        room_id: roomId,
        area_id: areaId,
        expected_area_id: room.area_id ?? null,
      });
    });
    this.find(".room-finish-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const { wallpaper, floor } = event.currentTarget.elements;
      await this.request("set_room_finishes", { room_id: this.roomId, wallpaper: wallpaper.value, floor: floor.value });
    });
    this.find(".soil-threshold-form").addEventListener("submit", (event) => void this.saveSoilThreshold(event));
    this.find(".furniture-finish-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const item = this.furniture;
      if (!item) return;
      const { color, material } = event.currentTarget.elements;
      await this.request("set_furniture_finish", { item_id: item.id, color: color.value, material: material.value });
    });
    this.find(".window-shade-form").addEventListener("submit", (event) => {
      event.preventDefault();
      void this.saveWindowShade(event.currentTarget.elements.type.value);
    });
    this.find(".window-shade-form").addEventListener("change", (event) => {
      if (event.target.name !== "part") return;
      this.shadeChoice = { openingId: this.openingId, layer: event.target.value };
      this.refresh();
    });
    this.find(".opening-finish-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const { color } = event.currentTarget.elements;
      if (this.opening) {
        await this.request("set_opening_finish", { opening_id: this.opening.id, color: color.value });
      } else if (this.doorSelection) {
        await this.request("set_door_finish", {
          x: this.doorSelection.x,
          y: this.doorSelection.y,
          axis: this.doorSelection.axis,
          color: color.value,
        });
      }
    });
    const placement = this.find(".plan-placement");
    placement.addEventListener("change", (event) => {
      if (event.target.name === "targetRoom" && this.draft) {
        this.setDraftRoom(event.target.value);
      }
    });
    placement.addEventListener("input", () => {
      const { x, y } = placement.elements;
      if (x.validity.valid && y.validity.valid) this.setDraft(x.valueAsNumber, y.valueAsNumber, false);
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
    this.find(".plan-binding [name=domain]").addEventListener("change", () => this.updateBindingOptions());
    this.find(".plan-binding [name=search]").addEventListener("input", () => this.updateBindingOptions());
    this.find(".plan-binding [name=entity]").addEventListener("change", () => this.updateBindingStatus());
    this.find(".object-rename-form").addEventListener("submit", (event) => void this.renameSelectedObject(event));
    this.find(".plan-resident-form").addEventListener("submit", (event) => void this.saveResident(event));
    this.find(".object-requestable input").addEventListener("change", (event) => void this.toggleRequestable(event.target));
    this.find(".request-settings-form").addEventListener("submit", (event) => void this.saveRequestSettings(event));
    this.find(".family-link-rows").addEventListener("change", (event) => void this.saveFamilyLink(event.target));
    root.addEventListener("click", (event) => void this.clicked(event));
    this.bindCameraPad();
    root.addEventListener("keydown", (event) => {
      const tab = event.target.closest?.('[role="tab"]');
      if (tab && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
        const tablist = tab.closest('[role="tablist"]');
        const tabs = [...(tablist?.querySelectorAll('[role="tab"]:not([hidden])') ?? [])];
        const idx = tabs.indexOf(tab);
        if (idx >= 0 && tabs.length > 1) {
          const next = event.key === "Home"
            ? 0
            : event.key === "End"
              ? tabs.length - 1
              : (idx + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
          tabs[next].focus();
          tabs[next].click();
          event.preventDefault();
          return;
        }
      }
      if (event.key !== "Escape" || event.target.closest?.(".confirm-dialog, .replay-dialog")) return;
      if (this.throwing) { this.cancelThrow(); return; }
      const camera = this.find(".camera-settings");
      if (camera.open && camera.contains(event.target)) {
        camera.open = false;
        camera.querySelector("summary").focus();
        event.preventDefault();
      } else if (this.journalOpen) {
        this.journalOpen = false;
        this.refresh();
        this.find('[data-diorama-action="journal"]')?.focus();
        this.overlayCache = null;
        this.wake();
        event.preventDefault();
      } else if (this.residentCardOpen && this.find(".live-residents").contains(event.target)) {
        this.residentCardOpen = false;
        this.refreshLiveResident();
        this.portraitButtons.get(this.selectedResidentId)?.focus();
        this.overlayCache = null;
        this.wake();
        event.preventDefault();
      } else if (this.draft || this.openingDraftKind || this.mode) {
        const form = this.draft ? ".plan-placement"
          : this.openingDraftKind ? ".opening-placement"
            : this.isPlacingRoom() ? ".plan-add-room" : ".plan-binding";
        this.find(`${form} [data-diorama-action=cancel]`)?.click();
        event.preventDefault();
      } else if (this.objectCatalogOpen) {
        this.find(".object-add-back")?.click();
        event.preventDefault();
      }
    });

    this._initCanvasInput();
    this._initThrow();

    this.resize = new ResizeObserver(() => {
      this.renderer?.resize();
      this.measureViewInsets();
      this.overlayCache = null;
      this.wake();
    });
    this.visit = new ViewerVisit("panel", () => this.wake());
    this.stageObserver = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          for (const entry of entries) this.visit.observe(entry);
          this.stageVisible = entries.at(-1)?.isIntersecting ?? false;
          void this.ambient.setVisible(this.stageVisible && !document.hidden && !this.root.hidden).catch(() => {});
          if (this.stageVisible) {
            if (!document.hidden && !this.root.hidden) this.recoverWebGLContext();
            this.wake();
          } else this.stop();
        }, { threshold: [0, 0.5] })
      : null;
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    this.onMotionChange = () => {
      if (this.reducedMotion.matches) this.endDirection(false);
      this.wake();
    };
    this.renderFrame = this.renderFrame.bind(this);
    this.onVisibilityChange = () => {
      void this.ambient.setVisible(!document.hidden && this.stageVisible && !this.root.hidden).catch(() => {});
      if (document.hidden) { this.resetGesture?.(); this.stop(); }
      else if (!this.root.hidden) {
        this.recoverWebGLContext();
        this.wake();
      }
    };
    this.weather = weatherScene();
    this.rendererFailed = false;
    this.contextLost = false;
    this.copy = undefined;
    this.selectedRoomLabel = "";
  }

  ensureRenderer() {
    if (this.root?.isConnected === false || this.renderer || this.rendererFailed || this.root.hidden || this.contextLost) return this.renderer;
    try {
      this.renderer = new Diorama3DRenderer(this.canvas);
      this._unsubAssetProgress?.();
      this._unsubAssetProgress = this.renderer.onAssetProgress?.(() => {
        this.updateLoadingProgress();
        this.wake();
      }) ?? null;
      this.renderer.setSkyHeading(this.skyHeading);
      this.renderer.setQuality(this.quality);
      this.renderer.setTiltShift?.(this.tiltShift);
      this.renderer.setAutoCutaway(this.autoCutaway);
      this.renderer.resize();
      this.measureViewInsets();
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
      if (this.planLabelsEl) this.planLabelsEl.hidden = true;
      if (this.bookReasonEl) this.bookReasonEl.hidden = true;
      if (this.liveStatusEl) this.liveStatusEl.hidden = true;
    }
    this.root.toggleAttribute("data-fallback", this.rendererFailed);
    this.updateLoadingProgress();
    return this.renderer;
  }

  setLoadError(hasError) {
    this.loadError = Boolean(hasError);
    this.updateLoadingProgress();
  }

  updateLoadingProgress(hasRoom = Boolean(this.room?.apartment)) {
    const state = computeLoadingState({
      hasRoom,
      firstFrameRendered: this.firstFrameRendered,
      rendererFailed: this.rendererFailed,
      contextLost: this.contextLost,
      hasError: this.loadError,
      assetProgress: this.renderer?.getAssetProgress?.(),
    });
    const hostHandled = this.onLoadingState?.(state) === true;
    if (this.loadingEl) {
      this.loadingEl.hidden = hostHandled || !state.showOverlay;
      if (!this.loadingEl.hidden) {
        const title = this.loadingEl.querySelector(".loading-title");
        const bar = this.loadingEl.querySelector(".loading-bar");
        const label = this.loadingEl.querySelector(".loading-label");
        const copy = this.copy;
        if (title && copy?.loadingHome) title.textContent = copy.loadingHome;
        if (bar) bar.value = state.percent;
        if (label) label.textContent = loadingStageLabel(state.stage, copy);
      }
    }
    if (this.assetProgressEl) {
      this.assetProgressEl.hidden = !state.showAssetPill;
      if (state.showAssetPill) {
        const label = this.assetProgressEl.querySelector(".asset-progress-label");
        const bar = this.assetProgressEl.querySelector(".asset-progress-bar");
        if (label) {
          const template = this.copy?.loadingAssets ?? "Loading furniture models ({loaded}/{total})…";
          label.textContent = template
            .replace("{loaded}", String(state.loaded))
            .replace("{total}", String(state.total));
        }
        if (bar) bar.value = state.percent;
      }
    }
  }

  connect() {
    this.resize.observe(this.canvas);
    // The bar changes size as buttons come and go with the mode.
    this.resize.observe(this.find(".diorama-camera-bar"));
    this.resize.observe(this.find(".diorama-weather"));
    this.stageObserver?.observe(this.canvas);
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.reducedMotion.addEventListener("change", this.onMotionChange);
  }

  disconnect() {
    this.memoryPlayer?.close({ focus: false });
    this.objectControls.cancel();
    clearActivityIcons(this.activityIcons);
    clearSleepDreams(this.sleepDreams);
    this.endDirection?.();
    this.setCameraPadOpen(false);
    this.cancelScenePreparation();
    this.stopResidentForecast();
    clearTimeout(this.requestNoticeTimer);
    clearTimeout(this.photoStatusTimer);
    this.requestNoticeTimer = undefined;
    this.requestSettingsToken = (this.requestSettingsToken ?? 0) + 1;
    this.requestSettingsLoading = false;
    this.requestSettingsFailed = false;
    this.requestCandidates = undefined;
    this.needsEnvRebuild = false;
    this.resetGesture?.();
    void this.ambient.dispose().catch(() => {});
    const ambientButton = this.find('[data-diorama-action="ambient-sound"]');
    ambientButton?.setAttribute("aria-pressed", "false");
    if (ambientButton && this.copy) ambientButton.textContent = this.copy.ambientEnable;
    this.areaToken++;
    this.areaLoading = false;
    this.resize.disconnect();
    this.stageObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.reducedMotion.removeEventListener("change", this.onMotionChange);
    this.stop();
    this._unsubAssetProgress?.();
    this._unsubAssetProgress = null;
    this.renderer?.dispose();
    this.renderer = undefined;
    this.room = undefined;
    this.world = undefined;
    this.signature = undefined;
    this.liveSignature = undefined;
    this.condition = undefined;
    this.rendererFailed = false;
    this.contextLost = false;
    this.firstFrameRendered = false;
    this.lastCelestialKey = "";
    this.lastCelestialAt = 0;
    this._lastCelestialInput = null;
    this.overlayCache = null;
    this.season = undefined;
  }

  cancelViewerGreeting() {
    this.visit?.reset();
    if (this.renderer) {
      this.renderer.viewerGreeting = null;
      if (this.renderer.residentFocus) this.renderer.focusResident(null);
    }
  }

  stop() {
    this.stopCameraPad?.();
    this.pauseDirection?.();
    this.cancelViewerGreeting?.();
    this.visit?.hide();
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.prevTime = undefined;
    this.lastRenderTime = undefined;
  }

  wake() {
    if (
      this.root?.isConnected === false || this.root.hidden || document.hidden || !this.stageVisible || this.contextLost
      || !this.renderer || this.frame !== undefined || this.memoryPlayer?.isOpen
    ) return;
    this.frame = requestAnimationFrame(this.renderFrame);
    if (this.director?.paused) this.directCamera();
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

  residentName(member) {
    return member?.id === "mori" && member.name === "Mori" ? (this.copy?.residentName ?? member.name) : (member?.name ?? "");
  }

  openingName(kind) {
    return this.copy[`opening_${kind}`] ?? kind;
  }

  roomName(space, world = this.world, copy = this.copy) {
    if (!space) return copy?.homeLayout ?? "";
    if (space.name) return space.name;
    const kind = roomNameKind(space);
    const rooms = world?.spaces?.filter((room) => roomNameKind(room) === kind) ?? [];
    const index = rooms.findIndex((room) => room.id === space.id);
    // A home saved by a later version may hold a kind this one has no word for.
    const label = copy[kind] ?? copy.unknownRoom;
    return index > 0 ? `${label} ${index + 1}` : label;
  }

  furnitureName(kind) {
    return this.copy[`furniture_${kind}`] ?? kind;
  }

  headingTitle() {
    if (!this.copy) return "";
    if (this.focused && this.world) {
      const space = this.world.spaces.find(({ id }) => id === this.roomId);
      if (space) return this.roomName(space);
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
    if (this.editing !== Boolean(editing)) this.cancelViewerGreeting?.();
    this.editing = Boolean(editing);
    if (this.editing) void this.loadAreas();
    if (this.editing) {
      this.endDirection?.();
      this.viewingMode = false;
    }
    this.renderer?.setEditMode(this.editing);
    this.liveEntityTarget = null;
    if (this.editing) this.journalOpen = false;
    this.updateEntityBadge();
    if (!this.editing) {
      this.objectCatalogOpen = false;
      this.editTab = "objects";
      this.mode = "";
      this.lightId = undefined;
      this.itemId = undefined;
      this.openingId = undefined;
      this.doorSelection = null;
      this.lampSelected = false;
      this.movingOpening = null;
      this.editingResidentId = null;
      this.cancelPlacement(false);
      this.cancelOpeningPlacement(false);
    }
    this.preserveScroll(() => this.refresh());
    requestAnimationFrame(() => {
      if (this.root?.isConnected === false) return;
      this.renderer?.resize();
      this.wake();
    });
  }

  isPlacingRoom() {
    return this.mode === "create-room" || this.mode === "move-space";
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

  formatRoomTemp(tempC) {
    if (!Number.isFinite(tempC)) return "";
    if (this.tempUnit === "°F") {
      return `${(tempC * 9 / 5 + 32).toFixed(1)}°F`;
    }
    return `${tempC}°C`;
  }

  confirmAction(message, label = this.copy.deleteObject) {
    const dialog = this.find(".confirm-dialog");
    if (!dialog || typeof dialog.showModal !== "function") {
      return Promise.resolve(
        typeof window !== "undefined" && typeof window.confirm === "function" && window.confirm(message),
      );
    }
    if (dialog.open) return Promise.resolve(false);
    this.find(".confirm-dialog-message").textContent = message;
    this.find(".confirm-dialog-ok").textContent = label;
    dialog.returnValue = "";
    return new Promise((resolve) => {
      const onClose = () => {
        dialog.removeEventListener("close", onClose);
        resolve(dialog.returnValue === "confirm");
      };
      dialog.addEventListener("close", onClose);
      dialog.showModal();
    });
  }

  resetWorldView(roomId) {
    this.memoryPlayer?.close({ focus: false });
    clearTimeout(this.requestNoticeTimer);
    clearTimeout(this.photoStatusTimer);
    this.requestNoticeTimer = undefined;
    this.requestNotices?.clear();
    this.requestNoticesSeen?.clear();
    this.requestsPrimed = false;
    this.requestErrors?.clear();
    this.requestSettingsToken = (this.requestSettingsToken ?? 0) + 1;
    this.requestSettingsLoading = false;
    this.requestSettingsFailed = false;
    this.requestCandidates = undefined;
    this.homeQuestionResident = null;
    this.snackResident = null;
    this.homeConditionsRoom = null;
    this.reasonResidentId = null;
    this.undoMoves = [];
    this.redoMoves = [];
    this.awayItems = [];
    this.selectedResidentId = null;
    this.residentCardOpen = false;
    this.endDirection?.();
    this.viewingMode = false;
    this.journalOpen = false;
    this.journalTab = "journal";
    this.journalFilter = "all";
    this.journalDate = "";
    this.journalResident = "";
    this.newsletterMonth = "";
    this.find(".confirm-dialog")?.close("cancel");
    this.setEditing(false);
    this.selectRoom(roomId);
    this.showWholeHomeView();
  }

  cancelScenePreparation() {
    if (this.scenePreparationFrame !== undefined) cancelAnimationFrame(this.scenePreparationFrame);
    this.scenePreparationFrame = undefined;
    this.prepareScene = undefined;
  }

  recoverWebGLContext() {
    if (
      !this.needsEnvRebuild
      || this.contextLost
      || this.rendererFailed
      || this.root?.isConnected === false
      || this.root.hidden
    ) return false;
    const renderer = this.renderer ?? this.ensureRenderer();
    if (!renderer) return false;
    renderer.rebuildEnvironment?.();
    this.needsEnvRebuild = false;
    if (this.room?.apartment) {
      renderer.setRoom(this.room, {
        roomId: this.roomId,
        lightId: this.lightId,
        itemId: this.itemId,
        openingId: this.openingId,
        doorKey: this.doorSelection?.key ?? null,
        lampSelected: this.lampSelected,
      });
      this.signature = structureSignature(this.room);
      this.liveSignature = liveStateSignature(this.room);
      renderer.setSeason(this.room.season);
      this.season = this.room.season;
      renderer.setEditMode(this.editing);
      if (this.focused) renderer.focusRoom(this.roomId);
      if (this.topView) renderer.setTopView(true);
      this.restoreCamera = false;
      renderer.setDraft(this.draft ? { ...this.draft, size: this.draftSize(this.draft) } : null);
      renderer.setOpeningDraft(this.openingDraftKind, this.movingOpening);
      if (this.openingDraftKind) this.refreshOpeningPlacement();
      renderer.setRoomPreview(this.roomDragInvalid ? null : this.wallDragPreview ?? this.preview ?? this.resizeOutline ?? this.splitPreview ?? this.wallPreview);
      renderer.setWeather(this.weather);
      if (this._lastCelestialInput) {
        renderer.setCelestial({ ...this._lastCelestialInput, heading: this.skyHeading });
        this.lastCelestialAt = Date.now();
      }
    }
    if (this.fallbackEl) this.fallbackEl.hidden = true;
    this.updateLoadingProgress?.();
    return true;
  }

  // The home keeps one direction, so that the light a pet naps in is the same for every screen.
  async shareSkyHeading() {
    if (!this.live || !this.manageWorks) return false;
    return this.request("set_request_settings", { sky_heading: this.skyHeading }, "card");
  }

  adoptSkyHeading(room) {
    const shared = room?.request_settings?.sky_heading ?? null;
    if (shared === this.serverHeading) return;
    this.serverHeading = shared;
    if (!shared || shared === this.skyHeading) return;
    this.skyHeading = shared;
    const select = this.find(".orientation-select");
    if (select) select.value = shared;
    this.renderer?.setSkyHeading(shared);
  }

  update(room, hass, copy, live, pending, prepareNow = false) {
    const reconnected = Boolean(live) && !this.live;
    this.copy = copy;
    if (!live) this.cancelViewerGreeting?.();
    this.live = live;
    this.pending = pending || !live;
    this.manageWorks = hass?.user?.is_admin === true;
    if (reconnected) this.requestSettingsFailed = false;
    if (hass) {
      this.language = (hass.locale?.language ?? hass.language ?? "en").startsWith("ko") ? "ko" : "en";
      this.homeTimeZone = hass.config?.time_zone;
      this.tempUnit = hass.config?.unit_system?.temperature === "°F" ? "°F" : "°C";
    }

    this.adoptSkyHeading(room);
    // A direction chosen in this browser before the home kept one is handed over once.
    if (room?.request_settings && !this.serverHeading && this.skyHeading !== "south" && !this.headingShared && live && !this.pending && this.manageWorks) {
      this.headingShared = true;
      queueMicrotask(() => void this.shareSkyHeading());
    }

    const world = room?.apartment;
    if (world && !this.renderer && !this.rendererFailed && !this.contextLost && !this.loadError && !prepareNow && this.root?.isConnected !== false) {
      this.updateLoadingProgress(true);
      this.prepareScene = () => this.update(room, hass, copy, live, pending, true);
      // Let the browser paint the scene progress before synchronous WebGL setup.
      this.scenePreparationFrame ??= requestAnimationFrame(() => {
        this.scenePreparationFrame = requestAnimationFrame(() => {
          if (this.root?.isConnected !== false) this.prepareScene?.();
        });
      });
      return;
    }
    this.cancelScenePreparation();
    const hadRenderer = Boolean(this.renderer);
    const renderer = world && !this.loadError ? this.ensureRenderer() : this.renderer;
    if (renderer) this.recoverWebGLContext();
    const rendererCreated = !hadRenderer && Boolean(renderer);
    const roomChanged = room !== this.room || (Boolean(room?.apartment) && Boolean(renderer) && !this.signature);
    if (renderer && this.season !== room?.season) { this.season = room?.season; renderer.setSeason(this.season); }

    if (roomChanged) {
      this.room = room;
      this.world = world;
      if (world && !world.spaces.some(({ id }) => id === this.roomId)) {
        this.roomId = world.spaces[0]?.id ?? "home";
      }
      const signature = structureSignature(room);
      const liveSig = liveStateSignature(room);
      if (signature !== this.signature) {
        this.signature = signature;
        this.liveSignature = liveSig;
        if (world && renderer) {
          renderer.setRoom(room, {
            roomId: this.roomId,
            lightId: this.lightId,
            itemId: this.itemId,
            openingId: this.openingId,
            doorKey: this.doorSelection?.key ?? null,
            lampSelected: this.lampSelected,
          });
          if (this.restoreCamera) {
            if (this.focused) renderer.focusRoom(this.roomId);
            if (this.topView) renderer.setTopView(true);
            this.restoreCamera = false;
          }
        }
      } else if (liveSig !== this.liveSignature) {
        this.liveSignature = liveSig;
        if (world && renderer) renderer.updateLiveState(room);
      } else if (world && renderer) {
        renderer.setResidents(room);
      }
    }

    if (this.director && roomChanged) {
      if (world) this.directCamera();
      else this.endDirection();
    }
    const preference = room?.weather_entity_id;
    const { entities, id, state } = chooseWeather(hass?.states, preference);
    const condition = live && hasWeather(state) ? state.state : undefined;
    this.syncResidentForecast(hass, condition ? id : null);
    const temperature = condition ? state.attributes?.temperature : undefined;
    const unit = state?.attributes?.temperature_unit ?? hass?.config?.unit_system?.temperature ?? "";
    const weather = weatherScene(condition);
    const conditionChanged = condition !== this.condition;
    if (conditionChanged) {
      this.weather = weather;
      this.condition = condition;
      renderer?.setWeather(weather);
    }
    let celestialChanged = false;
    if (renderer) {
      const lat = hass?.config?.latitude;
      const lon = hass?.config?.longitude;
      const sunState = hass?.states?.["sun.sun"];
      this._lastCelestialInput = { lat, lon, sunState };
      const celestialKey = `${lat ?? ""},${lon ?? ""},${sunState?.attributes?.elevation ?? ""},${sunState?.attributes?.azimuth ?? ""},${this.skyHeading}`;
      const nowMs = Date.now();
      if (celestialKey !== this.lastCelestialKey || nowMs - this.lastCelestialAt > 60000) {
        this.lastCelestialKey = celestialKey;
        this.lastCelestialAt = nowMs;
        renderer.setCelestial({ lat, lon, sunState, heading: this.skyHeading });
        celestialChanged = true;
      }
    }
    if (this.root.dataset.sky !== weather.sky) this.root.dataset.sky = weather.sky;
    const nextCondAttr = condition ?? "unavailable";
    if (this.root.dataset.condition !== nextCondAttr) this.root.dataset.condition = nextCondAttr;

    const status = condition
      ? copy.weatherConditions[condition] ?? condition
      : entities.length || preference ? copy.weatherUnavailable : copy.weatherMissing;
    const summary = [status, Number.isFinite(temperature) ? `${temperature}${unit}` : ""].filter(Boolean).join(" · ");
    this.setText(".weather-current", condition ? summary : copy.weatherCompact);
    const weatherEl = this.find(".diorama-weather");
    if (weatherEl.getAttribute("aria-label") !== summary) weatherEl.setAttribute("aria-label", summary);
    this.setText(".weather-place", state?.attributes?.friendly_name ?? id ?? "");

    const choices = entities.map((key) => [key, hass.states[key].attributes?.friendly_name || key]);
    if (preference && !entities.includes(preference)) choices.push([preference, preference]);
    const weatherSig = JSON.stringify([copy.weatherAutomatic, preference ?? "", choices, !room || !live || pending || (!entities.length && !preference)]);
    if (this.source.dataset.sig !== weatherSig) {
      this.source.dataset.sig = weatherSig;
      options(this.source, [["", copy.weatherAutomatic], ...choices], preference);
      this.source.disabled = !room || !live || pending || (!entities.length && !preference);
    }

    this.refresh();
    this.updateLoadingProgress();

    if (renderer && (rendererCreated || roomChanged || conditionChanged || celestialChanged)) {
      if (rendererCreated) renderer.resize();
      this.wake();
    }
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
    const trace = this.room?.traces?.find((item) => item.resident_id === this.reasonResidentId);
    if (!this.bookReasonEl) return;
    if (!trace || !this.copy) {
      this.bookReasonEl.hidden = true;
      return;
    }
    this.bookReasonEl.textContent = this.copy[trace.reason] ?? "";
  }

  setText(selector, value) {
    const element = this.root.querySelector(selector);
    if (element && element.textContent !== value) element.textContent = value;
  }

  _setOverlayTransform(el, x, y) {
    const rx = (Math.round(x * 2) / 2).toFixed(1);
    const ry = (Math.round(y * 2) / 2).toFixed(1);
    const key = `${rx},${ry}`;
    if (el.dataset.lastPos !== key) {
      el.dataset.lastPos = key;
      el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -100%)`;
    }
  }

  // The floor plan names every room, and gives its size while editing. A room narrower on screen
  // than the text loses the size and then the name; the selected room keeps its name.
  updatePlanLabels() {
    const layer = this.planLabelsEl;
    if (!layer) return false;
    const spaces = this.renderer?.isTopView && !this.viewingMode && this.copy ? this.world?.spaces : null;
    layer.hidden = !spaces;
    if (!spaces) return false;
    const labels = spaces.map((space) => [space.id, this.roomName(space),
      this.copy.planRoomSize.replace("{width}", space.width).replace("{height}", space.height)]);
    const key = JSON.stringify(labels);
    if (key !== this.planLabelsKey) {
      this.planLabelsKey = key;
      this.planLabels.clear();
      layer.replaceChildren(...labels.map(([id, name, size]) => {
        const el = document.createElement("div");
        el.className = "diorama-plan-label";
        el.dataset.room = id;
        const box = document.createElement("span");
        const parts = [document.createElement("strong"), document.createElement("small")];
        parts[0].textContent = name;
        parts[1].textContent = size;
        box.append(...parts);
        el.append(box);
        this.planLabels.set(id, { el, name: parts[0], size: parts[1], widths: null });
        return el;
      }));
    }
    for (const [id, label] of this.planLabels) {
      const pos = this.renderer.projectRoomPlan(id);
      label.el.hidden = !pos?.visible;
      if (!pos?.visible) continue;
      // Measured once, while both lines are shown.
      if (!label.widths) {
        label.name.hidden = label.size.hidden = false;
        const widths = [label.name.offsetWidth, label.size.offsetWidth];
        if (widths[0]) label.widths = widths;
      }
      const [nameWidth, sizeWidth] = label.widths ?? [0, 0];
      const named = id === this.roomId || pos.width >= nameWidth;
      label.name.hidden = !named;
      label.size.hidden = !this.editing || !named || pos.width < sizeWidth;
      label.el.hidden = !named;
      this._setOverlayTransform(label.el, pos.x, pos.y);
    }
    return true;
  }

  updateFloatingOverlays(time) {
    if (!this.overlayCache || time - this.overlayCache.at > 1000) {
      const stage = this.find(".diorama-stage").getBoundingClientRect();
      const obstacles = [...this.root.querySelectorAll(".diorama-weather, .viewing-toggle, .camera-direction-pad, .live-residents, .diorama-camera-bar, .diorama-live-status, .resident-requests, .diorama-journal-drawer")]
        .filter((el) => !el.hidden && el.getClientRects().length)
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return { left: rect.left - stage.left, right: rect.right - stage.left, top: rect.top - stage.top, bottom: rect.bottom - stage.top };
        });
      this.overlayCache = { at: time, obstacles, width: stage.width, height: stage.height };
    }
    const cache = this.overlayCache;
    const obstacles = [...cache.obstacles];
    const plan = this.updatePlanLabels();
    this.updateWallHandles();
    if (this.roomBadgeEl && this.renderer && this.selectedRoomLabel) {
      const pos = this.editing && !plan ? this.renderer.projectRoomLabel(this.roomId) : null;
      if (!this.editing || !pos?.visible) {
        this.roomBadgeEl.hidden = true;
      } else {
        this.roomBadgeEl.hidden = false;
        this._setOverlayTransform(this.roomBadgeEl, pos.x, pos.y);
      }
    }
    if (this.bookReasonEl && this.renderer && this.reasonResidentId && this.room?.traces?.some((item) => item.resident_id === this.reasonResidentId)) {
      const pos = this.renderer.projectBookLabel(this.reasonResidentId);
      if (!pos?.visible) {
        this.bookReasonEl.hidden = true;
      } else {
        this.bookReasonEl.hidden = false;
        this._setOverlayTransform(this.bookReasonEl, pos.x, pos.y);
        obstacles.push(overlayRect(pos.x, pos.y, 170, 28));
      }
    }
    if (this.entityBadgeEl && this.renderer) {
      const valid = !this.editing && this.liveEntityTarget && (
        this.liveEntityTarget.type === "feather" || (this.liveEntityTarget.type === "resident" && !this.showThoughts) || this.world?.bindings?.[this.liveEntityTarget.key]
      );
      const pos = valid ? this.renderer.projectTargetLabel(this.liveEntityTarget) : null;
      if (!valid || !pos?.visible) {
        this.entityBadgeEl.hidden = true;
      } else {
        this.entityBadgeEl.hidden = false;
        this._setOverlayTransform(this.entityBadgeEl, pos.x, pos.y);
        obstacles.push(overlayRect(pos.x, pos.y, 170, 28));
      }
    }
    if (this.sensorLayerEl && this.renderer && this.copy) {
      const active = !this.editing && this.showSensors && this.world?.bindings;
      this.sensorLayerEl.hidden = !active;
      const seenKeys = new Set();
      if (active) {
        const projected = this.renderer.projectAllBindings(this.world.bindings);
        for (const item of projected) {
          seenKeys.add(item.key);
          let pill = this.sensorPills.get(item.key);
          if (!pill) {
            pill = document.createElement("span");
            pill.className = "diorama-sensor-pill";
            this.sensorPills.set(item.key, pill);
            this.sensorLayerEl.appendChild(pill);
          }
          const label = this.world.labels?.[item.key] || item.binding.name;
          const text = `${label}: ${this.formatEntityState(item.binding)}`;
          if (pill.textContent !== text) pill.textContent = text;
          const width = Math.min(170, cache.width);
          const x = Math.max(width / 2, Math.min(cache.width - width / 2, item.x));
          const y = Math.max(26, Math.min(cache.height, item.y));
          const fits = bubbleFits(x, y, width, 26, cache.width, cache.height, obstacles);
          pill.hidden = !fits;
          if (fits) {
            this._setOverlayTransform(pill, x, y);
            obstacles.push(overlayRect(x, y, width, 26));
          }
        }
      }
      for (const [key, pill] of this.sensorPills) {
        if (!seenKeys.has(key)) { pill.remove(); this.sensorPills.delete(key); }
      }
    }
    const thought = this.thoughtEl;
    if (thought && this.renderer && this.copy) {
      const member = this.world?.residents?.find((r) => r.id === this.selectedResidentId);
      const residents = this.world?.residents;
      const line = residents?.find(r => r.conversation)?.conversation;
      const sentence = conversationText(line, this.copy, this.renderer.expressionClock + time / 1000);
      const speaking = !this.residentCardOpen && residents?.find((resident) => {
        const peer = resident.social_peer_id;
        if (!peer || this.renderer.residentGroups?.get(resident.id)?.walk ||
          this.renderer.residentGroups?.get(peer)?.walk) return false;
        if (sentence) return resident.id === line.speaker && peer === line.listener;
        // Match the alternating nods. Reduced motion uses a stable speaker.
        const first = this.reducedMotion.matches || Math.sin(time * 0.0017) > 0;
        return first === (resident.id < peer);
      });
      // Dreams take their place first; a sleeper who shows one needs no "?" as well.
      const dreaming = updateSleepDreams(this.sleepDreams, this.renderer, time, thought.parentElement,
        this.reducedMotion.matches, { residents, copy: this.copy, obstacles,
          hidden: this.editing || this.viewingMode || !this.showThoughts });
      const key = speaking ? "social" : residentThought(member);
      const pos = key && key !== "resting" && !(!speaking && dreaming.has(member?.id)) && !this.editing && !this.viewingMode && this.showThoughts
        ? this.renderer.projectTargetLabel({ type: "resident", id: speaking?.id ?? this.selectedResidentId }) : null;
      if (!pos?.visible) {
        thought.hidden = true;
      } else {
        const attention = /^(story_|recall_|interaction_|coping_)/.test(key)
          || ["cold", "hot", "humid", "dry", "stuffy", "hungry", "unsettled"].includes(key);
        const speech = Boolean(speaking && sentence);
        thought.classList.toggle("speech", speech);
        const marker = speaking ? sentence || "···" : attention ? "!" : "?";
        if (thought.textContent !== marker) thought.textContent = marker;
        const placed = thoughtPosition(pos.x, pos.y, cache.width, cache.height, obstacles,
          speech ? 156 : 22, speech ? 46 : 22);
        thought.hidden = !placed;
        if (placed) {
          this._setOverlayTransform(thought, placed.x, placed.y);
          obstacles.push(overlayRect(placed.x, placed.y, speech ? 156 : 22, speech ? 46 : 22));
        }
      }
      updateActivityIcons(this.activityIcons, this.renderer, time, thought.parentElement, this.reducedMotion.matches, {
        obstacles, selectedResidentId: this.selectedResidentId,
        hidden: this.editing || this.viewingMode || !this.showThoughts || speaking || line,
      });
    }
  }

  renderFrame(time) {
    this.frame = undefined;
    if (this.root.hidden || document.hidden || !this.stageVisible || !this.root.isConnected || !this.renderer || this.contextLost) return;
    if (!frameDue(time, this.lastRenderTime, this.frameRate)) {
      this.frame = requestAnimationFrame(this.renderFrame);
      return;
    }
    const dt = this.prevTime != null ? Math.min(0.1, (time - this.prevTime) / 1000) : 0.016;
    this.prevTime = time;
    this.lastRenderTime = advanceFrameTime(time, this.lastRenderTime, this.frameRate);
    const gl = this.renderer.renderer.getContext();
    if (gl.isContextLost()) return;
    if (Date.now() - this.lastCelestialAt > 60000) {
      this.lastCelestialAt = Date.now();
      this.renderer.setCelestial({});
    }
    this.advanceCameraInput(time);
    try { this.renderer.render(time, dt, !this.reducedMotion.matches, this.frameRate); }
    catch (error) { if (gl.isContextLost()) return; throw error; }
    if (this.world && !this.firstFrameRendered) {
      this.firstFrameRendered = true;
      this.refreshPhotoShutter();
      this.updateLoadingProgress();
    }
    this.visit?.frame(this.renderer, this.firstFrameRendered && this.live && !this.editing && !this.viewingMode &&
      !this.cameraPointers?.size && !this.cameraInputs?.size && !this.residentCardOpen, this.reducedMotion.matches);
    this.refreshTravelling();
    this.updateFloatingOverlays(time);
    if (this.cameraInputs?.size || !this.reducedMotion.matches || this.renderer.viewerGreeting || this.renderer.expressionActive || this.renderer.isSettling()) {
      this.frame = requestAnimationFrame(this.renderFrame);
    } else {
      this.prevTime = undefined;
      this.lastRenderTime = undefined;
    }
  }
}

installMixin(DioramaView.prototype, AutoCameraMethods);
installMixin(DioramaView.prototype, ViewInputMethods);
installMixin(DioramaView.prototype, ViewRefreshMethods);
installMixin(DioramaView.prototype, ViewPlacementMethods);
installMixin(DioramaView.prototype, ViewObjectMethods);
installMixin(DioramaView.prototype, ViewResidentMethods);
installMixin(DioramaView.prototype, ViewHomeConditionMethods);
installMixin(DioramaView.prototype, ViewJournalMethods);
installMixin(DioramaView.prototype, ViewBookMethods);
installMixin(DioramaView.prototype, ViewRequestMethods);
installMixin(DioramaView.prototype, ViewActionMethods);
installMixin(DioramaView.prototype, ViewSplitMethods);
installMixin(DioramaView.prototype, ViewWallMethods);
installMixin(DioramaView.prototype, ViewWallDragMethods);
