import { OPEN_WALL, connections, isYard, joinedRooms, ownDoors } from "../scene/shared.js";
import { isWallMounted } from "../scene/wall-mount.js";
import { deletePhoto } from "../memory-album.js";
import { linkedEntityForHit } from "../ha-area.js";

const CAMERA_TAP_SECONDS = 1 / 15;
const CAMERA_KEYS = {
  KeyW: "panForward", KeyA: "panLeft", KeyS: "panBack", KeyD: "panRight",
  KeyQ: "rotateLeft", KeyE: "rotateRight", ArrowLeft: "rotateLeft", ArrowRight: "rotateRight",
  ArrowUp: "tiltUp", ArrowDown: "tiltDown",
};

export class ViewActionMethods {
  syncStageButtons() {
    const hasBindings = Boolean(this.world?.bindings && Object.keys(this.world.bindings).length);
    const sensorBtn = this.find('[data-diorama-action="show-sensors"]');
    if (sensorBtn) {
      sensorBtn.hidden = this.editing || !hasBindings;
      sensorBtn.setAttribute("aria-pressed", String(this.showSensors));
    }
    const journalBtn = this.find('[data-diorama-action="journal"]');
    if (journalBtn) {
      journalBtn.hidden = this.editing;
      journalBtn.setAttribute("aria-pressed", String(this.journalOpen));
    }
  }

  async toggleLamp() {
    if (!this.room?.lamp.entity_id) await this.openLampDialog();
    else {
      await this.request("light", {
        entity_id: this.room.lamp.entity_id,
        on: this.room.lamp.state !== "on",
      });
    }
  }

  selectRoom(roomId, lightId, itemId, openingId, doorSelection = null, lampSelected = false) {
    this.bindingToken = (this.bindingToken ?? 0) + 1;
    this.loadingBindings = false;
    if (lightId || itemId || openingId || doorSelection || lampSelected) this.objectCatalogOpen = false;
    this.roomId = roomId;
    this.lightId = lightId;
    this.itemId = itemId;
    this.openingId = openingId;
    this.doorSelection = doorSelection;
    this.lampSelected = Boolean(lampSelected);
    this.nextRoomId = null;
    this.nextLightId = null;
    this.nextItemId = null;
    if (this.draft && this.draft.roomId !== roomId) this.cancelPlacement(false);
    this.cancelOpeningPlacement(false);
    this.mode = "";
    this.refresh();
    this.onHeadingChange?.();
  }

  movableRoomDoor(roomId) {
    if (roomId === this.room?.id) return null;
    if (!this.world) return null;
    const doors = ownDoors(this.world, roomId);
    const space = this.world.spaces.find(({ id }) => id === roomId);
    if (isYard(space) && doors.length) return doors[0];
    if (doors.length > 1 || joinedRooms(this.world, roomId).size !== 1) return null;
    // A room joined only by an open wall moves too; where the wall was says which side it is on.
    return doors[0] ?? connections(this.world, roomId).find((link) => link.via === OPEN_WALL) ?? null;
  }

  beginRoomMove() {
    const door = this.movableRoomDoor(this.roomId);
    const space = this.world.spaces.find(({ id }) => id === this.roomId);
    const anchorId = door?.rooms.find((id) => id !== this.roomId);
    const anchor = this.world.spaces.find(({ id }) => id === anchorId);
    if (!door || !space || !anchor) return false;
    this.roomDragInvalid = false;
    this.moveOrigin = space;
    this.moveAnchor = anchorId;
    this.mode = "move-space";
    queueMicrotask(() => this.find(".plan-add-room [data-diorama-action=cancel]")?.focus());
    const { side, offset } = this.find(".plan-add-room").elements;
    if (door.axis === "vertical") {
      side.value = space.x < anchor.x ? "west" : "east";
      offset.value = space.y - anchor.y;
    } else {
      side.value = space.y < anchor.y ? "north" : "south";
      offset.value = space.x - anchor.x;
    }
    return true;
  }

  moveCamera(directions, seconds) {
    const axis = (positive, negative) => Number(directions.has(positive)) - Number(directions.has(negative));
    const right = axis("panRight", "panLeft");
    const forward = axis("panForward", "panBack");
    const turn = axis("rotateRight", "rotateLeft");
    const tilt = axis("tiltUp", "tiltDown");
    if (right || forward) {
      const step = 4 * seconds / Math.hypot(right, forward);
      this.renderer.panCamera(right * step, forward * step);
    }
    if (turn) this.renderer.rotateCamera(turn * 3 * seconds);
    if (tilt) {
      this.renderer.orbit(0, tilt * 90 * seconds);
      this.syncCameraFlags();
    }
  }

  advanceCameraInput(time) {
    if (!this.cameraInputs?.size || time <= this.cameraInputTime) return;
    const seconds = Math.min(0.1, (time - this.cameraInputTime) / 1000);
    this.cameraInputTime = time;
    this.moveCamera(new Set(this.cameraInputs.values()), seconds);
  }

  // Only the folded pad looks at this; the desktop live view always shows its buttons.
  setCameraPadOpen(open) {
    this.find(".camera-direction-pad")?.toggleAttribute("data-open", open);
    this.find(".camera-pad-toggle")?.setAttribute("aria-expanded", String(open));
  }

  // How much of the canvas the fixed boxes cover, top and bottom, while the pad is folded. The pad
  // itself is left out, so opening it never moves the home. Read on size changes, never per frame.
  measureViewInsets() {
    // Before the stylesheet applies, as after the panel is put back, the boxes are stacked in the
    // page and measure nonsense. The observer calls again once the styles give them their sizes.
    const bar = this.find(".diorama-camera-bar");
    if (getComputedStyle(bar).position !== "absolute") return;
    let top = 0;
    let bottom = 0;
    if (this.find(".camera-pad-toggle")?.getClientRects().length) {
      const stage = this.canvas.getBoundingClientRect();
      bottom = stage.bottom - bar.getBoundingClientRect().top;
      for (const el of [this.find(".viewing-toggle"), this.find(".diorama-weather")]) {
        if (el.getClientRects().length) top = Math.max(top, el.getBoundingClientRect().bottom - stage.top);
      }
    }
    this.renderer?.setViewInsets(top, bottom);
  }

  bindCameraPad() {
    const pad = this.find(".camera-direction-pad");
    if (!pad) return;
    const inputs = this.cameraInputs = new Map();
    const stop = () => {
      inputs.clear();
      window.removeEventListener("blur", stop);
    };
    this.stopCameraPad = stop;
    const release = id => {
      inputs.delete(id);
      if (!inputs.size) stop();
    };
    const start = (id, direction) => {
      if (!this.renderer || inputs.has(id)) return;
      if (!inputs.size) {
        this.visit?.reset();
        this.endDirection(false);
        this.cameraInputTime = performance.now();
        window.addEventListener("blur", stop);
      }
      // Give even a tap between two frames a small, predictable nudge.
      if (![...inputs.values()].includes(direction)) this.moveCamera(new Set([direction]), CAMERA_TAP_SECONDS);
      inputs.set(id, direction);
      this.wake();
    };
    const onKey = (event) => {
      if (!this.renderer || event.defaultPrevented || event.isComposing || event.ctrlKey ||
          event.altKey || event.metaKey || event.shiftKey || this.cameraPointers?.size) return;
      // Physical keys keep WASD usable with a Korean keyboard layout.
      const direction = CAMERA_KEYS[event.code];
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) start(event.code, direction);
    };
    for (const target of [this.canvas, pad]) {
      target.addEventListener("keydown", onKey);
      target.addEventListener("keyup", event => release(event.code));
      target.addEventListener("blur", () => {
        for (const id of inputs.keys()) if (typeof id === "string") release(id);
      }, true);
    }
    pad.addEventListener("pointerdown", event => {
      const button = event.target.closest("button[data-direction]");
      if (!button || event.button !== 0) return;
      start(event.pointerId, button.dataset.direction);
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) {
      pad.addEventListener(type, event => release(event.pointerId));
    }
  }

  async clicked(event) {
    const button = event.target.closest("[data-diorama-action]");
    if (!button) return;
    const action = button.dataset.dioramaAction;
    if (action === "replay-card") { await this.memoryPlayer.open(button.dataset.replay); return; }
    if (action === "replay-photo") { await this.memoryPlayer.open(button.dataset.photoReplay, true); return; }
    if (action === "take-shared-photo") { await this.takeSharedPhoto(); return; }
    if (action === "remove-shared-photo") { await this.removeSharedPhoto(button.dataset.photoId); return; }
    if (action === "replay-again") { this.memoryPlayer.again(); return; }
    if (action === "close-replay") { this.memoryPlayer.close(); return; }
    if (action === "toggle-camera-pad") {
      this.setCameraPadOpen(button.getAttribute("aria-expanded") !== "true");
      return;
    }
    // Pointer presses already stepped the camera on pointerdown; keyboard clicks have no detail.
    if (action === "camera-direction") {
      if (event.detail === 0 && this.renderer) {
        this.visit?.reset();
        this.moveCamera(new Set([button.dataset.direction]), CAMERA_TAP_SECONDS);
        this.wake();
      }
      return;
    }

    if (action === "ambient-sound") {
      const status = this.find(".ambient-status");
      try {
        if (this.ambient.enabled) await this.ambient.mute();
        else await this.ambient.enable(!document.hidden && this.stageVisible && !this.root.hidden);
        status.textContent = "";
      } catch {
        void this.ambient.dispose().catch(() => {});
        status.textContent = this.copy.ambientUnavailable;
      }
      button.setAttribute("aria-pressed", String(this.ambient.enabled));
      button.textContent = this.copy[this.ambient.enabled ? "ambientMute" : "ambientEnable"];
      return;
    }
    if (action === "open-more-info") {
      const info = this.selectedObjectInfo();
      if (info) this.openMoreInfo(linkedEntityForHit({ type: info.targetType, id: info.id }, this.room, this.world));
      return;
    }
    if (action === "refresh-areas") { void this.loadAreas(); return; }
    if (action === "import-area-name") {
      const roomId = button.closest(".room-area-row")?.dataset.roomId;
      const room = this.world?.spaces.find(({ id }) => id === roomId);
      if (!room?.area_id || room.area_name === null || this.pending) return;
      const name = room.area_name ?? this.areas?.find(({ id }) => id === room.area_id)?.name;
      if (name) await this.request("rename_space", { room_id: roomId, name });
      return;
    }
    if (action === "interact-resident") {
      if (!this.editing && this.live && !this.pending) {
        this.attendResident();
        await this.request("interact_resident", { resident_id: this.selectedResidentId, interaction: button.dataset.interaction });
      }
      return;
    }
    if (action === "toggle-snacks") {
      this.attendResident();
      this.snackResident = this.snackResident === this.selectedResidentId ? null : this.selectedResidentId;
      this.refreshLiveResident();
      this.overlayCache = null;
      this.wake();
      return;
    }
    if (action === "give-snack") {
      if (!this.editing && this.live && !this.pending) {
        this.attendResident();
        await this.request("give_snack", { resident_id: this.selectedResidentId, snack: button.dataset.snack });
        this.snackResident = null;
        this.refreshLiveResident();
        this.overlayCache = null;
        this.wake();
      }
      return;
    }
    if (action === "ask-home-conditions") {
      this.attendResident();
      this.homeQuestionResident = this.homeQuestionResident === this.selectedResidentId
        ? null : this.selectedResidentId;
      this.homeConditionsRoom = undefined;
      this.refreshHomeConditions();
      this.overlayCache = null;
      this.wake();
      return;
    }
    if (action === "inspect-home-sensor") {
      if (this.live) this.openMoreInfo(button.dataset.entityId);
      return;
    }
    if (action === "request-accept") { await this.respondRequest(button.dataset.requestId, "accept"); return; }
    if (action === "request-apply") { await this.respondRequest(button.dataset.requestId, "accept_apply"); return; }
    if (action === "request-defer") {
      await this.respondRequest(button.dataset.requestId, "defer", { defer: button.dataset.defer });
      return;
    }
    if (action === "request-decline") {
      await this.respondRequest(button.dataset.requestId, "decline", button.dataset.reason ? { reason: button.dataset.reason } : {});
      return;
    }
    if (action === "dismiss-request-notice") { this.dismissRequestNotice(button.dataset.requestId); return; }
    if (action === "dismiss-home-notice") {
      if (this.live) await this.request("dismiss_notice", { notice_id: button.dataset.noticeId });
      return;
    }
    if (action === "dismiss-away") { this.dismissAway(button.dataset.awayId); return; }
    if (action === "select-live-resident") {
      const id = button.dataset.residentId;
      this.residentCardOpen = id !== this.selectedResidentId || !this.residentCardOpen;
      this.selectedResidentId = id;
      if (this.residentCardOpen) {
        this.attendResident();
        this.renderer?.greetResident?.(id, this.reducedMotion?.matches);
      }
      this.refreshLiveResident();
      this.overlayCache = null;
      this.wake();
      return;
    }
    if (action === "close-resident") {
      this.residentCardOpen = false;
      this.refreshLiveResident();
      this.portraitButtons.get(this.selectedResidentId)?.focus();
      this.overlayCache = null;
      this.wake();
      return;
    }
    if (action === "capture-photo") {
      this.capturePhoto();
      return;
    }
    if (action === "delete-photo") {
      try {
        deletePhoto(localStorage, Number(button.dataset.photoIndex));
        this.albumVersion = (this.albumVersion ?? 0) + 1;
        this.find(".album-status").textContent = "";
        this.refreshAlbum();
      } catch {
        this.find(".album-status").textContent = this.copy.albumError;
      }
      return;
    }
    if (action === "auto-cutaway") {
      this.autoCutaway = !this.autoCutaway;
      this.renderer?.setAutoCutaway(this.autoCutaway);
      button.setAttribute("aria-pressed", String(this.autoCutaway));
      this.wake();
      return;
    }
    if (action === "toggle-thought") {
      this.showThoughts = !this.showThoughts;
      button.setAttribute("aria-pressed", String(this.showThoughts));
      this.refresh();
      return;
    }
    if (action === "auto-camera") {
      if (this.director) this.endDirection();
      else this.startDirection();
      return;
    }
    if (action === "viewing-mode") {
      this.endDirection();
      this.viewingMode = !this.viewingMode;
      this.cancelViewerGreeting?.();
      this.wake();
      this.refresh();
      return;
    }
    if (action === "toggle-editor") {
      const sidebar = this.find(".diorama-sidebar");
      const collapsed = sidebar.toggleAttribute("data-collapsed");
      button.setAttribute("aria-expanded", String(!collapsed));
      return;
    }
    if (action === "zoom-in" || action === "zoom-out") {
      this.renderer?.zoom(action === "zoom-in" ? -100 : 100);
      this.wake();
      return;
    }

    if (action === "focus-resident") {
      const member = this.world?.residents?.find((r) => r.id === this.selectedResidentId);
      const roomId = member ? member.current_room_id : this.room?.id;
      if (roomId && this.world?.spaces.some((space) => space.id === roomId)) {
        this.selectRoom(roomId);
        this.focusRoomView(roomId);
      }
      return;
    }

    if (action === "journal-tab") {
      this.selectJournalTab(button.dataset.journalTab);
      return;
    }

    if (["top-view", "whole-home", "reset-view", "focus-room", "show-sensors", "journal", "close-journal"].includes(action)) {
      if (action === "top-view") {
        this.topView = !this.topView;
        this.renderer?.setTopView(this.topView);
      } else if (action === "whole-home") {
        this.showWholeHomeView();
        return;
      } else if (action === "reset-view") {
        this.topView = false;
        this.renderer?.resetCamera();
      } else if (action === "focus-room") {
        if (this.focused) this.showWholeHomeView();
        else this.focusRoomView(this.roomId);
        return;
      } else if (action === "show-sensors") {
        this.showSensors = !this.showSensors;
      } else if (action === "journal") {
        this.journalOpen = !this.journalOpen;
      } else if (action === "close-journal") {
        this.journalOpen = false;
      }
      this.refresh();
      this.wake();
      return;
    }

    if (action === "open-object-add" || action === "close-object-add") {
      this.objectCatalogOpen = action === "open-object-add";
      this.refresh();
      this.find(this.objectCatalogOpen ? ".furniture-category" : ".object-add-entry")?.focus();
      return;
    }

    if (action === "edit-tab") {
      if (this.pending || this.editTab === button.dataset.editTab) return;
      this.preserveScroll(() => {
        this.cancelPlacement(false);
        this.cancelOpeningPlacement(false);
        this.bindingToken = (this.bindingToken ?? 0) + 1;
        this.loadingBindings = false;
        this.mode = "";
        this.roomDragInvalid = false;
        this.editTab = button.dataset.editTab;
        this.objectCatalogOpen = false;
        if (this.editTab === "settings") {
          this.requestSettingsFailed = false;
          this.familyData = null;
          this.familyRequested = null;
        }
        this.refresh();
      });
      return;
    }

    if (action === "toggle-fixture") {
      const light = this.world?.lights.find(({ id }) => id === button.dataset.lightId);
      if (!light) return;
      if (this.editing) {
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.selectRoom(this.roomId, light.id, undefined, undefined, null, false);
        });
        return;
      }
      if (!this.pending && light.state !== "unavailable") {
        this.selectRoom(this.roomId, undefined, undefined);
        await this.request("set_fixture", {
          light_id: light.id,
          entity_id: light.entity_id,
          on: light.state !== "on",
        });
      }
      return;
    }

    if (this.pending) return;

    if ([
      "cancel", "create-room", "move-space", "add-fixture", "move-object",
      "furniture-kind", "opening-kind",
    ].includes(action)) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
    }

    switch (action) {
      case "create-room":
        this.mode = "create-room";
        this.addKind = null;
        this.moveAnchor = this.roomId;
        this.roomDragInvalid = false;
        this.find(".plan-add-room").elements.offset.value = 0;
        queueMicrotask(() => this.find(".plan-add-room [data-diorama-action=cancel]")?.focus());
        break;
      case "move-space":
        this.beginRoomMove();
        break;
      case "offset-down":
      case "offset-up": {
        const input = this.find(".plan-add-room [name=offset]");
        this.roomDragInvalid = false;
        input.stepUp(Number(button.dataset.offset));
        break;
      }
      case "add-fixture":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginPlacement("add");
        });
        return;
      case "furniture-kind":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginPlacement("add-furniture", button.dataset.kind);
        });
        return;
      case "opening-kind":
        this.preserveScroll(() => {
          this.editTab = "objects";
          this.beginOpeningPlacement(button.dataset.kind);
        });
        return;
      case "undo-move":
        void this.replayFurnitureMove(true);
        return;
      case "redo-move":
        void this.replayFurnitureMove(false);
        return;
      case "duplicate-object": {
        const item = this.furniture;
        if (item) {
          const rotation = this.world?.rotations?.[item.id] ?? 0;
          this.beginPlacement("add-furniture", item.kind);
          if (isWallMounted(item.kind)) this.snapWallDraft(item.x, item.y);
          else this.draft.rotation = rotation;
          this.updatePlacementLimits();
          this.renderer?.setDraft({ ...this.draft, size: this.draftSize(this.draft) });
          this.refreshPlacementValidity();
          this.wake();
        }
        return;
      }
      case "move-object":
        this.moveSelectedObject();
        return;
      case "rotate-object":
        if (this.furniture) {
          void this.rotateFurnitureWithHistory(this.furniture);
        }
        return;
      case "rotate-draft":
        this.rotateDraft();
        return;
      case "delete-object":
        this.deleteSelectedObject();
        return;
      case "new-resident":
        this.openResidentForm(null);
        return;
      case "edit-resident": {
        const member = this.world?.residents?.find((r) => r.id === button.dataset.residentId);
        if (member) this.openResidentForm(member);
        return;
      }
      case "remove-resident": {
        const id = button.dataset.residentId;
        if (id && (await this.confirmAction(this.copy.confirmResident))) {
          if (this.editingResidentId === id) this.editingResidentId = null;
          void this.request("remove_resident", { resident_id: id });
        }
        return;
      }
      case "cancel-resident":
        this.editingResidentId = null;
        this.refresh();
        return;
      case "pick-color":
        this.residentColor = button.dataset.color;
        this.refresh();
        return;
      case "remove-space":
        if (await this.confirmAction(this.copy.confirmRoom)) {
          void this.request("remove_space", { room_id: this.roomId });
        }
        return;
      case "reset-world": {
        const preset = this.find(".world-reset-preset").selectedOptions[0];
        const message = this.copy.confirmWorldReset.replace("{preset}", () => preset.textContent);
        if (await this.confirmAction(message, this.copy.resetWorld)) {
          await this.request("reset_world", { preset: preset.value });
        }
        return;
      }
      case "confirm-cancel":
        this.find(".confirm-dialog")?.close("cancel");
        return;
      case "connect-existing":
        void this.showBindings("connect-existing");
        return;
      case "link-entity":
        if (this.fixture) {
          void this.showBindings("bind");
        } else if (this.lampSelected) {
          void this.showBindings("bind-lamp");
        } else if (this.furniture || this.opening) {
          void this.showBindings("bind-object");
        }
        return;
      case "unlink-entity":
        void this.unlinkSelectedEntity();
        return;
      case "toggle-linked":
        void this.toggleLinkedEntity();
        return;
      case "control-vacuum":
        void this.controlVacuum(button.dataset.vacuumAction);
        return;
      case "cancel":
        this.preserveScroll(() => {
          const movingRoom = this.mode === "move-space";
          const movingObject = Boolean(this.draft?.objectId || this.movingOpening);
          if (this.draft?.objectId && this.draft.originalRoomId) this.roomId = this.draft.originalRoomId;
          this.cancelPlacement(false);
          this.cancelOpeningPlacement(false);
          this.mode = "";
          this.addKind = null;
          this.refresh();
          if (this.editTab === "rooms") {
            this.find(movingRoom ? "[data-diorama-action=move-space]" : "[data-diorama-action=create-room]")?.focus();
          } else {
            const control = this.objectCatalogOpen ? ".furniture-category"
              : movingObject ? "[data-diorama-action=move-object]" : ".object-add-entry";
            this.find(control)?.focus();
          }
        });
        return;
    }
    this.refresh();
  }
}
