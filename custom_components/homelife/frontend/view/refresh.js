import { isWallMounted } from "../scene/wall-mount.js";
import { MAX_ROOM_SIZE, OPEN_WALL, joinedRooms, isYard, ownDoors, roomMoveStart, yardOnly, movedRooms, wallSegment } from "../scene/shared.js";
import { wallMoveData } from "./wall-drag.js";
import { linkedEntityForHit } from "../ha-area.js";
import { sides, options, chosenKind, INDOOR_KINDS } from "./catalog.js";
import { residentActivityText } from "../resident-thought.js";
import { OBJECT_CATEGORIES, USE_HINTS, furnitureIcon } from "./furniture-catalog.js";

const kinds = ["living", "bathroom", "bedroom", "kitchen", "hallway", "entrance", "utility", "study", "yard"];

export class ViewRefreshMethods {
  refreshStatusLine() {
    const { copy, world, room } = this;
    if (!this.liveStatusEl || !copy || !world || !room) return;
    if (this.editing || this.rendererFailed) {
      this.liveStatusEl.hidden = true;
      return;
    }
    const litCount = world.spaces.filter((space) => space.lit).length;
    const step = room.onboarding?.state ?? "done";
    const mori = world.residents?.find((member) => member.id === "mori");
    const statusHint = step !== "done"
      ? copy[
          step === "connect"
            ? "connectHint"
            : step === "game_on" && room.lamp.state === "on"
              ? "startOff"
              : step
        ]
      : mori && !room.traces?.length && mori.activity === "read" ? copy.tryLeaving : "";
    const statusActivity = mori ? `${this.residentName(mori)}: ${residentActivityText(copy, mori, { renderer: this.renderer, world, roomName: (s) => this.roomName(s) }) ?? mori.activity}` : "";
    this.liveStatusEl.textContent = statusHint || `${statusActivity} · ${copy.litRooms} ${litCount}`;
    this.liveStatusEl.hidden = false;
  }

  refresh() {
    if (!this.copy) return;
    const { copy, world, room } = this;
    if (this.draft && this.mode !== this.draft.mode) {
      this.draft = null;
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
    }

    if (this._lastCopy !== copy) {
      this._lastCopy = copy;
      this.root.querySelectorAll("[data-diorama-text]").forEach((node) => {
        node.textContent = copy[node.dataset.dioramaText];
      });
      this.find('[data-diorama-action="ambient-sound"]').textContent = copy[this.ambient.enabled ? "ambientMute" : "ambientEnable"];
      this.find(".quality-select").setAttribute("aria-label", copy.graphicsQuality);
      this.find(".frame-rate-select").setAttribute("aria-label", copy.frameRate);
      this.find(".orientation-select").setAttribute("aria-label", copy.skyHeading);
      this.root.querySelectorAll("[data-diorama-title]").forEach((node) => {
        node.title = copy[node.dataset.dioramaTitle];
      });
      this.root.querySelectorAll("[data-diorama-label]").forEach((node) => {
        node.setAttribute("aria-label", copy[node.dataset.dioramaLabel]);
      });
    }

    if (!world || !room) {
      this.roomSelect.disabled = true;
      return;
    }

    if (world.spaces.some(({ id }) => id === this.nextRoomId)) {
      this.roomId = this.nextRoomId;
      this.nextRoomId = null;
    }
    if (world.lights.some(({ id }) => id === this.nextLightId)) {
      this.lightId = this.nextLightId;
      this.nextLightId = null;
    }
    const selected = world.spaces.find((space) => space.id === this.roomId) ?? world.spaces[0];
    this.roomId = selected.id;
    const fixtures = world.lights.filter((light) => light.room_id === selected.id);
    if (!fixtures.some(({ id }) => id === this.lightId) && (!this.draft || this.draft.objectId !== this.lightId)) {
      this.lightId = undefined;
    }
    if (world.furniture?.some(({ id }) => id === this.nextItemId)) {
      this.itemId = this.nextItemId;
      this.nextItemId = null;
    }
    if (this.furniture?.room_id !== selected.id && (!this.draft || this.draft.objectId !== this.itemId)) {
      this.itemId = undefined;
    }
    if (!world.openings?.some(({ id }) => id === this.openingId)) this.openingId = undefined;
    if (this.doorSelection && !world.doors?.some((d) => d.axis === this.doorSelection.axis && Math.abs(d.x - this.doorSelection.x) < 0.05 && Math.abs(d.y - this.doorSelection.y) < 0.05)) {
      this.doorSelection = null;
    }
    if (this.lampSelected && (room.lamp?.hidden || ((room.lamp?.room_id || room.id) !== selected.id && (!this.draft || this.draft.targetType !== "lamp")))) {
      this.lampSelected = false;
    }

    if (this.draft && !this.draftTargetIsCurrent()) {
      this.draft = null;
      this.mode = "";
      this.renderer?.setDraft(null);
      this.renderer?.exitPlacementCamera();
    }
    if (this.openingDraftKind && !["add-opening", "move-opening"].includes(this.mode)) {
      this.openingDraftKind = null;
      this.movingOpening = null;
      this.renderer?.setOpeningDraft(null);
    }
    if (["bind", "connect-existing", "bind-object", "bind-lamp"].includes(this.mode) && !this.bindingTargetIsCurrent()) {
      this.bindingToken = (this.bindingToken ?? 0) + 1;
      this.loadingBindings = false;
      this.bindingLights = null;
      this.bindingTarget = null;
      this.mode = "";
    }

    // Top-level room controls
    options(
      this.roomSelect,
      world.spaces.map((space) => [space.id, this.roomName(space, world, copy)]),
      this.roomId,
    );
    this.roomSelect.disabled = false;
    this.updateSelectedRoomLabel();
    this.renderer?.setSelection({
      roomId: this.roomId,
      lightId: this.lightId,
      itemId: this.itemId,
      openingId: this.openingId,
      doorKey: this.doorSelection?.key ?? null,
      lampSelected: this.lampSelected,
    });

    const focusBtn = this.find('[data-diorama-action="focus-room"]');
    focusBtn.textContent = copy[this.focused ? "wholeHome" : "focusRoom"];
    focusBtn.disabled = false;
    focusBtn.setAttribute("aria-pressed", String(this.focused));

    const topBtn = this.find('[data-diorama-action="top-view"]');
    topBtn.textContent = copy[this.topView ? "frontView" : "topView"];
    topBtn.setAttribute("aria-pressed", String(this.topView));
    topBtn.disabled = !this.renderer;
    const wholeBtn = this.find('[data-diorama-action="whole-home"]');
    wholeBtn.hidden = !this.focused;
    wholeBtn.disabled = !this.renderer;
    this.find('[data-diorama-action="reset-view"]').disabled = !this.renderer;

    // Room lighting switches
    if (this.hintEl) {
      this.hintEl.hidden = !this.editing;
      if (this.editing) this.hintEl.textContent = copy.dioramaEditHint;
    }
    const switches = this.find(".fixture-switches");
    this.find(".no-fixtures").hidden = fixtures.length > 0;
    const switchSig = JSON.stringify([
      this.editing,
      this.editing ? (this.lightId ?? null) : null,
      copy.ceilingLight,
      fixtures.map((l, i) => [l.id, l.name ?? `${copy.ceilingLight} ${i + 1}`, l.state]),
    ]);
    if (switches.dataset.sig !== switchSig) {
      switches.dataset.sig = switchSig;
      switches.replaceChildren(
        ...fixtures.map((light, index) => {
          const name = light.name ?? `${copy.ceilingLight} ${index + 1}`;
          const status = copy[light.state];
          const btn = document.createElement("button");
          btn.type = "button";
          btn.dataset.dioramaAction = "toggle-fixture";
          btn.dataset.lightId = light.id;
          btn.dataset.state = light.state;
          btn.disabled = !this.editing && light.state === "unavailable";
          btn.setAttribute("aria-pressed", String(light.state === "on"));
          if (this.editing && light.id === this.lightId) btn.setAttribute("aria-current", "true");
          btn.textContent = `${name} · ${status}`;
          return btn;
        }),
      );
    }

    // Summary line
    const litCount = world.spaces.filter((space) => space.lit).length;
    const linkedRooms = new Set(world.lights.filter((l) => l.entity_id).map((l) => l.room_id));
    if (room.lamp.entity_id) linkedRooms.add(room.lamp.room_id || room.id);
    const disconnected = new Set(
      world.lights.filter((l) => l.entity_id && l.state === "unavailable").map((l) => l.entity_id),
    );
    if (room.lamp.entity_id && room.lamp.state === "unavailable") disconnected.add(room.lamp.entity_id);
    this.find(".plan-summary").textContent = [
      `${copy.litRooms} ${litCount}`,
      `${copy.linkedRooms} ${linkedRooms.size}`,
      ...(disconnected.size ? [`${copy.unavailable} ${disconnected.size}`] : []),
    ].join("   ·   ");

    // Sidebar tabs, summary bar, and Live-mode chrome declutter
    const showChrome = this.editing || this.rendererFailed;
    this.find(".diorama-sidebar").hidden = !showChrome;
    this.find(".diorama-summary-bar").hidden = !showChrome;
    this.root.toggleAttribute("data-editing", this.editing);
    this.root.toggleAttribute("data-viewing", this.viewingMode);
    const autoCamera = this.find(".auto-camera");
    autoCamera.hidden = !this.viewingMode || this.editing || this.rendererFailed;
    autoCamera.setAttribute("aria-pressed", String(Boolean(this.director)));
    const play = this.find(".throw-ball");
    play.hidden = this.editing || this.viewingMode || !this.live || !this.renderer
      || !world?.furniture?.some(item => item.kind === "pet_ball");
    play.disabled = this.pending || Boolean(world?.throw);
    if (play.hidden || play.disabled) this.cancelThrow?.();
    const viewingToggle = this.find(".viewing-toggle");
    viewingToggle.hidden = this.editing || this.rendererFailed;
    viewingToggle.textContent = copy[this.viewingMode ? "exitViewingMode" : "viewingMode"];
    viewingToggle.setAttribute("aria-pressed", String(this.viewingMode));
    if (this.renderer) this.renderer.viewingMode = this.viewingMode;
    this.renderer?.setEditMode(this.editing);
    for (const tabBtn of this.root.querySelectorAll("[data-edit-tab]")) {
      tabBtn.setAttribute("aria-selected", String(tabBtn.dataset.editTab === this.editTab));
    }
    for (const panel of this.root.querySelectorAll("[data-edit-panel]")) {
      const name = panel.dataset.editPanel;
      panel.hidden = this.editing ? name !== this.editTab : name !== "objects";
    }
    this.refreshStatusLine();
    const protectedRoom = selected.id === room.id;
    const yard = world.spaces.find(isYard);
    const doorCount = ownDoors(world, selected.id).length;
    // The yard may always go: nothing is reached through it.
    const held = !isYard(selected) && (doorCount > 1 || joinedRooms(world, selected.id).size > 1);
    this.find(".remove-room-reason").textContent = protectedRoom
      ? copy.protectedRoom
      : held ? copy.room_connects_spaces : "";
    this.find(".remove-room").disabled = this.pending || protectedRoom || held;
    // The first room may move like any other; only removing it is barred.
    const cut = roomMoveStart(world, selected.id)?.cutOff ?? [];
    this.find(".move-room-reason").textContent = cut.length
      ? copy.moveCutsOff.replace("{rooms}", this.roomNames(cut))
      : "";
    this.find("[data-diorama-action=move-space]").disabled = this.pending || !this.movableRoom(selected.id);
    const resizeForm = this.find(".plan-resize-room");
    const resizeDims = `${selected.width}x${selected.height}`;
    const activeEl = this.root.getRootNode().activeElement;
    if (this.resizeRoomId !== selected.id || (this.resizeDims !== resizeDims && activeEl !== resizeForm.elements.width && activeEl !== resizeForm.elements.height)) {
      resizeForm.elements.width.value = selected.width;
      resizeForm.elements.height.value = selected.height;
      if (this.resizeRoomId !== selected.id) {
        resizeForm.elements.sideX.value = "east";
        resizeForm.elements.sideY.value = "south";
      }
      if (this.resizeRoomId !== selected.id) resizeForm.elements.neighbors.checked = false;
      this.resizeRoomId = selected.id;
      this.resizeDims = resizeDims;
    }
    const { width, height, sideX, sideY } = resizeForm.elements;
    for (const input of [width, height, sideX, sideY, resizeForm.elements.neighbors]) input.disabled = this.pending;
    const nameInput = this.find("[name=roomName]");
    // Compared as shown: an unnamed room is called by its kind, which can change.
    const shownName = this.roomName(selected);
    if (this.nameRoomId !== selected.id || (this.nameValue !== shownName && activeEl !== nameInput)) {
      nameInput.value = shownName;
      this.nameRoomId = selected.id;
      this.nameValue = shownName;
    }
    nameInput.disabled = this.pending;
    // The yard is not a kind a room can turn into, nor the other way round.
    this.find(".plan-room-kind").hidden = isYard(selected);
    const spaceKind = this.find(".plan-room-kind [name=spaceKind]");
    options(spaceKind, INDOOR_KINDS.map((k) => [k, copy[k]]));
    const shownKind = `${selected.id}:${selected.kind}:${chosenKind(selected)}`;
    if (this.kindShown !== shownKind) {
      spaceKind.value = chosenKind(selected);
      this.kindShown = shownKind;
    }
    spaceKind.disabled = this.pending;
    this.find(".plan-room-kind [type=submit]").disabled = this.pending || !spaceKind.value;
    this.find("[data-diorama-action=create-room]").disabled = this.pending;
    // One yard to a home.
    options(this.find(".plan-add-room [name=kind]"), kinds.filter((k) => k !== "yard" || !yard).map((k) => [k, copy[k]]));
    options(this.find(".plan-add-room [name=side]"), sides.map((s) => [s, copy[s]]));

    // Objects tab (placement / unified inspector / inline picker / room lighting)
    const placing = Boolean(this.draft);
    const placingOpening = Boolean(this.openingDraftKind);
    this.root.toggleAttribute("data-placing", placing || placingOpening);
    this.find(".plan-placement").hidden = !placing;
    this.find(".opening-placement").hidden = !placingOpening;
    if (placingOpening) this.refreshOpeningPlacement();
    const targetRoomLabel = this.find(".placement-room");
    const canMoveCrossRoom = Boolean(this.draft && world.spaces.length > 1);
    targetRoomLabel.hidden = !canMoveCrossRoom;
    if (canMoveCrossRoom) {
      options(
        this.find(".plan-placement [name=targetRoom]"),
        world.spaces.map((s) => [s.id, this.roomName(s)]),
        this.draft.roomId,
      );
    }
    this.refreshPlacementValidity();
    this.find(".placement-snap").hidden = isWallMounted(this.draft?.kind);
    const rotateDraftBtn = this.find("[data-diorama-action=rotate-draft]");
    if (rotateDraftBtn) {
      rotateDraftBtn.hidden = !this.draft?.kind;
      rotateDraftBtn.disabled = this.pending;
    }
    for (const input of this.find(".plan-placement").querySelectorAll("input, select")) input.disabled = this.pending;

    const info = this.selectedObjectInfo();
    const bindingOpen = ["bind", "connect-existing", "bind-object", "bind-lamp"].includes(this.mode)
      && (this.mode === "connect-existing" || Boolean(info));
    const roomPlacement = this.isPlacingRoom();
    const objectPlacement = placing || placingOpening || bindingOpen;
    const showObjectEdit = this.editing && !this.objectCatalogOpen && !objectPlacement;
    this.find(".edit-tabs").hidden = !this.editing || roomPlacement || objectPlacement;
    this.find(".sidebar-room-bar").hidden = roomPlacement || objectPlacement;
    this.find(".object-add-entry").hidden = !showObjectEdit;
    this.find(".object-add-back").hidden = !this.editing || !this.objectCatalogOpen || objectPlacement;
    const hasSelection = Boolean(info);
    // A window's glass and curtain layers are parts of one selection.
    const selectionKey = !info ? "" : ["opening", "shade"].includes(info.targetType) && this.opening
      ? `opening:${this.opening.id}` : `${info.targetType}:${info.id}`;
    if (selectionKey !== this.inspectorSelectionKey) {
      this.inspectorSelectionKey = selectionKey;
      this.find(".object-details").open = false;
      this.find(".object-destructive-status").textContent = "";
    }
    this.find(".object-inspector").hidden = !showObjectEdit || !hasSelection;
    this.find(".inspector-empty").hidden = !showObjectEdit || hasSelection;
    const renameForm = this.find(".object-rename-form");
    if (info) {
      const iconHost = this.find(".object-icon");
      if (iconHost.dataset.kind !== info.iconKind) {
        iconHost.dataset.kind = info.iconKind;
        iconHost.replaceChildren(furnitureIcon(info.iconKind));
      }
      this.find(".object-name").textContent = info.label;
      this.find(".object-meta").textContent = info.meta;
      this.find("[data-diorama-action=move-object]").disabled = this.pending;
      const duplicateBtn = this.find("[data-diorama-action=duplicate-object]");
      duplicateBtn.hidden = info.targetType !== "furniture";
      duplicateBtn.disabled = this.pending;
      const rotateBtn = this.find("[data-diorama-action=rotate-object]");
      rotateBtn.hidden = !info.canRotate;
      rotateBtn.disabled = this.pending;
      this.find("[data-diorama-action=delete-object]").disabled = this.pending;

      renameForm.hidden = bindingOpen || !info.canRename;
      const renameInput = renameForm.elements.objectName;
      renameInput.placeholder = copy.objectNamePlaceholder;
      renameInput.disabled = this.pending;
      if (this.renameTargetKey !== selectionKey || (this.renameSavedValue !== (info.customName ?? "") && activeEl !== renameInput)) {
        renameInput.value = info.customName ?? "";
        this.renameTargetKey = selectionKey;
        this.renameSavedValue = info.customName ?? "";
      }

      const domainBadge = this.find(".ha-domain-badge");
      domainBadge.hidden = !info.domainLabel;
      domainBadge.textContent = info.domainLabel ?? "";
      this.find(".inspector-ha-slot").textContent = info.haText;
      const moreInfo = this.find('[data-diorama-action="open-more-info"]');
      moreInfo.hidden = !linkedEntityForHit({ type: info.targetType, id: info.id }, this.room, this.world);
      const linkBtn = this.find("[data-diorama-action=link-entity]");
      linkBtn.hidden = !info.canLink;
      linkBtn.textContent = copy[info.hasLink ? "haLinkChange" : "haLinkAdd"];
      linkBtn.disabled = this.pending || this.loadingBindings;
      const unlinkBtn = this.find("[data-diorama-action=unlink-entity]");
      unlinkBtn.hidden = !info.canUnlink;
      unlinkBtn.disabled = this.pending;
      const toggleBtn = this.find("[data-diorama-action=toggle-linked]");
      toggleBtn.hidden = !info.canToggle;
      toggleBtn.textContent = info.toggleLabel ?? "";
      toggleBtn.disabled = this.pending || Boolean(info.toggleDisabled);
      for (const control of this.root.querySelectorAll("[data-diorama-action=control-vacuum]")) {
        const usable = info.vacuumActions?.[control.dataset.vacuumAction];
        control.hidden = usable === undefined;
        control.disabled = this.pending || !usable;
      }
    } else {
      renameForm.hidden = true;
    }
    // Controls not on screen are dropped with whatever was being chosen on them.
    this.objectControls?.update(showObjectEdit && !bindingOpen ? info : null, copy, this.pending);

    const soilForm = this.find(".soil-threshold-form");
    soilForm.hidden = bindingOpen || info?.soilThreshold == null;
    if (!soilForm.hidden) {
      const input = soilForm.elements.threshold;
      const saved = `${info.id}:${info.soilThreshold}`;
      // What the person is typing is kept until the stored value or the selection changes.
      if (soilForm.dataset.saved !== saved) {
        soilForm.dataset.saved = saved;
        input.value = info.soilThreshold;
      }
      input.disabled = this.pending;
    }
    this.refreshRequestable(bindingOpen ? null : info);
    this.refreshRequestSettings();
    this.refreshFamilyLinks();
    this.find('[data-diorama-action="reset-world"]').disabled = this.pending;
    this.find(".world-reset-preset").disabled = this.pending;
    this.refreshFinishForms(selected, info, bindingOpen);
    this.find(".plan-binding").hidden = !bindingOpen;
    // Nothing hangs over the yard.
    this.find(".room-lighting").hidden = (this.editing && !showObjectEdit)
      || Boolean(this.world?.spaces?.some((space) => space.id === this.roomId && isYard(space)));
    this.refreshFurniturePicker(objectPlacement);
    for (const button of this.root.querySelectorAll(
      "form button[type=submit]:not(.plan-resize-room button, .opening-placement button, .plan-placement button), [data-diorama-action=connect-existing]",
    )) {
      button.disabled = this.pending || Boolean(button.closest(".plan-binding") && this.loadingBindings);
    }
    if (this.editing && this.editTab === "rooms") this.refreshRoomAreas();
    if (bindingOpen) {
      if (this.bindingLights) this.updateBindingStatus();
      else this.find(".plan-binding button[type=submit]").disabled = true;
    }

    this.refreshLiveResident();
    this.refreshJournalDrawer();
    this.refreshPhotoShutter();
    this.syncStageButtons();
    if (this.editing || this.rendererFailed) {
      this.find(".object-history").hidden = !showObjectEdit || !["objects", "rooms"].includes(this.editTab)
        || (!this.undoMoves.length && !this.redoMoves.length);
      // Not while something is being placed: the plan under it would change.
      const placing = this.pending || Boolean(this.draft || this.openingDraftKind || this.movingOpening)
        || ["create-room", "move-space"].includes(this.mode);
      this.find('[data-diorama-action="undo-move"]').disabled = placing || !this.undoMoves.length;
      this.find('[data-diorama-action="redo-move"]').disabled = placing || !this.redoMoves.length;
      this.refreshResidentsPanel();
      this.refreshRoomPlacement(selected);
    } else {
      this.preview = null;
    }
    this.find(".plan-navigation").hidden = roomPlacement;
    for (const selector of [".remove-room", ".remove-room-reason", ".move-room-reason"]) {
      this.find(selector).hidden = roomPlacement;
    }
    this.refreshResizePreview(selected, roomPlacement);
    this.refreshSplitPanel(selected, roomPlacement);
    this.refreshWallPanel(selected, roomPlacement);
    this.refreshWallDrag();
    const activePreview = this.roomDragInvalid ? null : this.wallDragPreview ?? this.preview ?? this.resizeOutline ?? this.splitPreview ?? this.wallPreview;
    const previewSig = activePreview ? JSON.stringify(activePreview) : "";
    if (previewSig !== this._lastPreviewSig) {
      this._lastPreviewSig = previewSig;
      if (this.renderer) {
        this.renderer.setRoomPreview(activePreview);
        this.wake();
      }
    }
    this.updateBookReason();
    this.updateEntityBadge();
  }

  async loadAreas() {
    if (this.areaLoading || !this.listAreas) return;
    const token = ++this.areaToken;
    this.areaLoading = true;
    this.areaError = false;
    this.refresh();
    try {
      const areas = await this.listAreas();
      if (token === this.areaToken) this.areas = areas;
    } catch {
      if (token === this.areaToken) { this.areas = []; this.areaError = true; }
    } finally {
      if (token === this.areaToken) { this.areaLoading = false; this.refresh(); }
    }
  }

  refreshRoomAreas() {
    const { copy, world } = this;
    if (!copy || !world) return;
    const list = this.find(".room-area-list");
    const template = this.find(".room-area-row-template");
    const areaNames = new Map((this.areas ?? []).map(({ id, name }) => [id, name]));
    const choices = [["", copy.selectArea], ...areaNames];
    const busy = this.pending || this.areaLoading;
    // The yard is linked to no area.
    const rooms = world.spaces.filter((space) => !isYard(space));
    const roomIds = new Set(rooms.map(({ id }) => id));
    for (const [id, row] of this.roomAreaRows) {
      if (!roomIds.has(id)) {
        row.remove();
        this.roomAreaRows.delete(id);
      }
    }

    let next = list.firstElementChild;
    let hasUnlinked = false;
    for (const room of rooms) {
      let row = this.roomAreaRows.get(room.id);
      if (!row) {
        row = template.content.firstElementChild.cloneNode(true);
        row.dataset.roomId = room.id;
        this.roomAreaRows.set(room.id, row);
      }
      if (row !== next) list.insertBefore(row, next);
      next = row.nextElementSibling;
      const roomName = this.roomName(room);
      const linked = Boolean(room.area_id && room.area_name !== null);
      const areaName = room.area_name ?? areaNames.get(room.area_id);
      const status = row.querySelector(".room-area-status");
      row.toggleAttribute("data-linked", linked);
      row.querySelector(".room-area-name").textContent = roomName;
      const label = linked ? (areaName ?? room.area_id) : room.area_id ? copy.areaMissing : copy.noArea;
      if (status.textContent !== label) status.textContent = label;

      const form = row.querySelector("form");
      form.hidden = linked;
      if (!linked) {
        hasUnlinked = true;
        const select = form.elements.area;
        options(select, choices);
        select.setAttribute("aria-label", copy.chooseAreaForRoom.replace("{room}", () => roomName));
        select.disabled = busy || !areaNames.size;
        const submit = form.querySelector('[type="submit"]');
        submit.textContent = copy.saveArea;
        submit.disabled = select.disabled || !areaNames.has(select.value);
      }
      const useName = row.querySelector(".room-area-import");
      useName.hidden = !linked || !areaName || areaName === roomName;
      useName.disabled = this.pending;
      useName.textContent = copy.importAreaName;
      useName.setAttribute("aria-label", copy.importAreaNameForRoom.replace("{room}", () => roomName));
      this.refreshAreaSensorDetails(row, linked ? room.area_id : null);
    }

    const refresh = this.find('[data-diorama-action="refresh-areas"]');
    refresh.hidden = !hasUnlinked;
    refresh.disabled = busy;
    const feedback = !hasUnlinked ? "" : this.areaLoading ? copy.loading
      : this.areaError ? copy.areaUnavailable : areaNames.size ? "" : copy.noAreasAvailable;
    this.setText(".room-area-feedback", feedback);
  }

  refreshAreaSensorDetails(row, areaId) {
    const details = row.querySelector(".room-area-sensors");
    details.hidden = !areaId;
    if (!areaId) {
      details.open = false;
      return;
    }

    const sensors = this.room?.area_sensors?.[areaId] ?? [];
    const summary = details.querySelector("summary");
    const count = this.copy.areaSensorCount.replace("{count}", () => String(sensors.length));
    if (summary.textContent !== count) summary.textContent = count;
    if (!details.open) return;

    const values = this.live
      ? sensors.map((sensor) => [sensor.name, this.formatEntityState(sensor)])
      : [];
    const empty = details.querySelector(".room-area-sensors-empty");
    empty.hidden = Boolean(values.length);
    empty.textContent = this.live ? this.copy.areaSensorsEmpty : this.copy.unavailable;
    const list = details.querySelector(".room-area-readings");
    const signature = JSON.stringify(values);
    if (list.dataset.values === signature) return;
    list.dataset.values = signature;
    list.replaceChildren(...values.map(([name, value]) => {
      const reading = document.createElement("div");
      const label = document.createElement("dt");
      label.textContent = name;
      const state = document.createElement("dd");
      state.textContent = value;
      reading.append(label, state);
      return reading;
    }));
  }

  refreshFinishForms(room, info, bindingOpen) {
    const copy = this.copy;
    const setup = (form, target, fields) => {
      const sig = JSON.stringify([target.id, ...fields.map(([key]) => target[key] ?? "default")]);
      for (const [key, values] of fields) {
        const select = form.elements[key];
        options(select, values.map((value) => [value, copy[`finish_${value}`]]));
        select.disabled = this.pending;
      }
      if (form.dataset.saved !== sig) {
        for (const [key] of fields) form.elements[key].value = target[key] ?? "default";
        form.dataset.saved = sig;
      }
    };
    // The yard has no wallpaper or floor to choose.
    this.find(".room-finish-form").hidden = isYard(room);
    setup(this.find(".room-finish-form"), room, [["wallpaper", ["default", "cream", "sage", "blue", ...["blush", "lavender", "gold"].filter((finish) => this.room?.unlocks?.includes(finish))]], ["floor", ["default", "oak", "tile", "dark"]]]);
    const furnitureForm = this.find(".furniture-finish-form");
    furnitureForm.hidden = bindingOpen || info?.targetType !== "furniture";
    if (!furnitureForm.hidden && this.furniture) {
      setup(furnitureForm, this.furniture, [["color", ["default", "cream", "sage", "navy", "clay"]], ["material", ["default", "matte", "satin"]]]);
    }
    const openingForm = this.find(".opening-finish-form");
    const liveDoor = info?.targetType === "door" && this.doorSelection
      ? this.world?.doors?.find(
          (d) =>
            d.axis === this.doorSelection.axis &&
            Math.abs(d.x - this.doorSelection.x) < 0.05 &&
            Math.abs(d.y - this.doorSelection.y) < 0.05
        )
      : null;
    const openingTarget = ["opening", "shade"].includes(info?.targetType) && this.opening
      ? this.opening
      : liveDoor
        ? { id: this.doorSelection.key, color: liveDoor.color ?? "default" }
        : null;
    openingForm.hidden = bindingOpen || !openingTarget;
    this.refreshShadeForm(openingForm.hidden);
    if (!openingForm.hidden && openingTarget) {
      setup(openingForm, openingTarget, [["color", ["default", "white", "charcoal", "oak", "walnut", "sage", "navy"]]]);
    }
  }

  refreshShadeForm(hidden) {
    const form = this.find(".window-shade-form");
    const op = this.opening;
    form.hidden = hidden || op?.kind !== "window";
    if (form.hidden) return;
    const { type, part } = form.elements;
    const saved = op.shade?.type ?? "plain";
    const sig = `${op.id}:${saved}`;
    // A choice not yet applied survives a refresh.
    options(type, ["plain", "none", "curtain", "blinds", "double"].map((value) => [value, this.copy[`shade_${value}`]]),
      form.dataset.saved === sig ? type.value : saved);
    form.dataset.saved = sig;
    type.disabled = this.pending;
    const layers = Object.keys(op.shade?.layers ?? {});
    form.querySelector(".window-shade-part").hidden = !layers.length;
    options(part, [["", this.copy.part_glass], ...layers.map((layer) => [layer, this.copy[`layer_${layer}`]])],
      this.selectedShadeLayer() ?? "");
    part.disabled = this.pending;
  }

  refreshRoomPlacement(selected) {
    const form = this.find(".plan-add-room");
    const moving = this.mode === "move-space";
    const visible = this.editTab === "rooms" && (moving || this.mode === "create-room");
    form.hidden = !visible;
    this.find(".room-details").hidden = visible;
    this.preview = null;
    if (!visible) return;

    const { anchor, kind, side, offset, roomWidth, roomHeight } = form.elements;
    this.find(".room-kind").hidden = moving;
    form.querySelector(".room-size-inputs").hidden = moving;
    this.find(".room-anchor").hidden = false;
    this.find(".room-offset").hidden = false;
    offset.disabled = false;
    roomWidth.disabled = moving;
    roomHeight.disabled = moving;
    if (!moving && this.addKind !== kind.value && this.world.room_sizes?.[kind.value]) {
      const [dw, dh] = this.world.room_sizes[kind.value];
      roomWidth.value = dw;
      roomHeight.value = dh;
      this.addKind = kind.value;
    }
    // Nothing hangs off the yard.
    const targets = this.world.spaces.filter((space) => !isYard(space) && (!moving || space.id !== selected.id));
    options(
      anchor,
      targets.map((space) => [space.id, this.roomName(space)]),
      targets.some(({ id }) => id === this.moveAnchor) ? this.moveAnchor : targets[0]?.id,
    );
    const origin = targets.find(({ id }) => id === anchor.value);
    if (origin) {
      const vertical = side.value === "east" || side.value === "west";
      const [defW, defH] = this.world.room_sizes[kind.value] ?? [3, 3];
      const clampDim = (el, fallback) => {
        const val = Math.trunc(el.valueAsNumber);
        return Number.isFinite(val) ? Math.max(1, Math.min(MAX_ROOM_SIZE, val)) : fallback;
      };
      const [width, height] = moving
        ? [selected.width, selected.height]
        : [clampDim(roomWidth, defW), clampDim(roomHeight, defH)];
      const min = 1 - (vertical ? height : width);
      const max = (vertical ? origin.height : origin.width) - 1;
      offset.min = min;
      offset.max = max;
      if (Number.isFinite(offset.valueAsNumber) && !offset.validity.valid) {
        offset.value = Math.max(min, Math.min(max, offset.valueAsNumber));
      }
      if (offset.validity.valid) {
        this.preview = this.roomPreview(
          origin,
          side.value,
          offset.valueAsNumber,
          width,
          height,
          moving ? selected.kind : kind.value,
          moving ? selected.id : null,
        );
      }
      this.find("[data-offset='-1']").disabled = this.pending || offset.valueAsNumber <= min;
      this.find("[data-offset='1']").disabled = this.pending || offset.valueAsNumber >= max;
    }
    const checked = this.checkMovePreview(moving ? selected : null, anchor.value, side.value, offset.valueAsNumber);
    const error = checked?.result?.error;
    const lost = [...(checked?.result?.lost_openings ?? []), ...(checked?.result?.lost_doors ?? [])];
    if (checked && this.preview) {
      this.preview.occupied ||= Boolean(error);
      this.preview.lost = lost;
    }
    let status = this.copy[this.preview?.occupied ? "room_overlap" : "dragRoomPreview"];
    if (this.roomDragInvalid) status = this.copy.dragRoomToWall;
    else if (checked?.result?.cut_off?.length) status = this.copy.moveCutsOff.replace("{rooms}", this.roomNames(checked.result.cut_off));
    else if (error) status = this.copy[error] ?? this.copy.failed;
    else if (lost.length) status = this.copy.resizeLoses.replace("{items}", this.lostNames(checked.result));
    const node = this.find(".room-preview-status");
    if (node.textContent !== status) node.textContent = status;
    const submit = form.querySelector("[type=submit]");
    // Nothing is moved before the server has said what it would take away.
    const unanswered = checked && this.previewMove && !checked.result;
    submit.disabled = this.pending || this.roomDragInvalid || !this.preview || this.preview.occupied || Boolean(unanswered);
  }

  roomNames(ids) {
    return ids.map((id) => {
      const space = this.world.spaces.find((room) => room.id === id);
      return space ? this.roomName(space) : id;
    }).join(", ");
  }

  lostNames({ lost_openings: openings = [], lost_doors: doors = [] }) {
    const names = openings.map(({ id }) => this.placedOpeningName(id));
    for (const { rooms } of doors) names.push(this.copy.moveLostDoor.replace("{rooms}", this.roomNames(rooms)));
    return [...new Set(names)].join(", ");
  }

  /** The move the form asks for and what the server says of it; null while not moving. */
  checkMovePreview(selected, anchor, side, offset) {
    const data = selected && this.preview && !this.roomDragInvalid && !this.preview.occupied ? {
      room_id: selected.id,
      anchor,
      side,
      offset,
      expected_x: this.moveOrigin.x,
      expected_y: this.moveOrigin.y,
      target_x: this.preview.x,
      target_y: this.preview.y,
    } : null;
    // The answer goes stale with anything it was worked out from.
    const key = data ? JSON.stringify([data, this.world.spaces, this.world.openings, this.world.doors]) : "";
    if (key !== this.moveCheck.key) {
      this.moveCheck = { key, data, result: null };
      if (data && this.previewMove) void this.askMove(this.moveCheck);
    }
    return data ? this.moveCheck : null;
  }

  async askMove(check) {
    try {
      check.result = await this.previewMove(check.data);
    } catch (error) {
      check.result = { error: error?.message ?? "failed" };
    }
    if (check === this.moveCheck) this.refresh();
  }

  roomPreview(anchor, side, offset, width, height, kind, roomId) {
    const vertical = side === "east" || side === "west";
    const x = anchor.x + (side === "east" ? anchor.width : side === "west" ? -width : 0) + (vertical ? 0 : offset);
    const y = anchor.y + (side === "south" ? anchor.height : side === "north" ? -height : 0) + (vertical ? offset : 0);
    const occupied = this.world.spaces.some(
      (room) =>
        room.id !== roomId
        && x < room.x + room.width && room.x < x + width
        && y < room.y + room.height && room.y < y + height,
    );
    const door = vertical
      ? { x: Math.max(anchor.x, x), y: (Math.max(anchor.y, y) + Math.min(anchor.y + anchor.height, y + height)) / 2, axis: "vertical" }
      : { x: (Math.max(anchor.x, x) + Math.min(anchor.x + anchor.width, x + width)) / 2, y: Math.max(anchor.y, y), axis: "horizontal" };
    return { x, y, width, height, occupied, kind, door, roomId };
  }

  async addRoom(event) {
    event.preventDefault();
    if (this.pending || this.roomDragInvalid || !this.preview || this.preview.occupied || !["create-room", "move-space"].includes(this.mode)) return;
    const { anchor, kind, side, offset, roomWidth, roomHeight } = event.currentTarget.elements;
    const moving = this.mode === "move-space";
    if (moving) {
      const result = await this.request("move_space", {
        room_id: this.roomId,
        anchor: anchor.value,
        side: side.value,
        offset: offset.valueAsNumber,
        expected_x: this.moveOrigin.x,
        expected_y: this.moveOrigin.y,
        target_x: this.preview.x,
        target_y: this.preview.y,
      });
      if (!result) return;
    } else {
      const result = await this.request("add_space", {
        anchor: anchor.value,
        offset: offset.valueAsNumber,
        kind: kind.value,
        side: side.value,
        width: Math.max(1, Math.min(MAX_ROOM_SIZE, Math.trunc(roomWidth.valueAsNumber))),
        height: Math.max(1, Math.min(MAX_ROOM_SIZE, Math.trunc(roomHeight.valueAsNumber))),
      });
      if (!result) return;
      this.nextRoomId = result.room_id;
      this.lightId = null;
      this.addKind = null;
    }
    this.mode = "";
    this.refresh();
  }

  /** What the resize form asks for, or null while it asks for nothing new. */
  resizeRequest(selected) {
    const form = this.find(".plan-resize-room");
    if (!selected) return null;
    const { width, height, sideX, sideY } = form.elements;
    const w = Math.trunc(width.valueAsNumber);
    const h = Math.trunc(height.valueAsNumber);
    const valid = width.validity.valid && height.validity.valid && w >= 1 && w <= MAX_ROOM_SIZE && h >= 1 && h <= MAX_ROOM_SIZE;
    if (!valid || (w === selected.width && h === selected.height)) return null;
    return { room_id: selected.id, width: w, height: h, sides: [sideX.value, sideY.value] };
  }

  /** Whether a room beside this one stands on a wall the form would move; shows the choice. */
  refreshWallNeighbors(selected) {
    const { sideX, sideY, neighbors } = this.find(".plan-resize-room").elements;
    const shared = Boolean(this.previewWallMove) && [sideX.value, sideY.value]
      .some((side) => Object.keys(wallSegment(this.world.spaces, selected.id, side)).length > 1);
    neighbors.closest("label").hidden = !shared;
  }

  /** The resize form's command: this room alone, or its wall with the rooms beside it. */
  resizeCommand(selected) {
    const data = this.resizeRequest(selected);
    const { neighbors } = this.find(".plan-resize-room").elements;
    if (!data || !neighbors.checked || neighbors.closest("label").hidden) {
      return data ? { command: "resize_space", data } : null;
    }
    const across = data.width !== selected.width;
    // One wall a time, so that it is all done or not at all.
    if (across && data.height !== selected.height) return { command: "move_wall", data, error: "wallMoveOneAxis" };
    const side = data.sides[across ? 0 : 1];
    const grown = across ? data.width - selected.width : data.height - selected.height;
    const delta = side === "east" || side === "south" ? grown : -grown;
    return {
      command: "move_wall",
      data: wallMoveData(this.world.spaces, selected.id, side, delta),
      rooms: movedRooms(this.world.spaces, selected.id, side, delta).rooms,
    };
  }

  /** Ask the server what the new size would do, then outline it in the answer's colour. */
  refreshResizePreview(selected, roomPlacement) {
    const shown = this.editing && this.editTab === "rooms" && !roomPlacement && this.find(".room-details").open;
    if (selected) this.refreshWallNeighbors(selected);
    const asked = shown ? this.resizeCommand(selected) : null;
    // The answer goes stale with anything it was worked out from.
    const key = asked ? JSON.stringify([asked, this.world.spaces, this.world.furniture, this.world.openings, this.world.doors, this.room.lamp]) : "";
    if (key !== this.resizeCheck.key) {
      this.resizeCheck = { key, asked, result: asked?.error ? { error: asked.error } : null };
      if (asked && !asked.error && this.previewResizeCommand(asked.command)) void this.checkResize(this.resizeCheck);
    }
    const { result } = this.resizeCheck;
    const blocked = result?.blocked ?? [];
    const lost = result?.lost_openings ?? [];
    let status = "";
    if (result?.error) status = this.copy[result.error] ?? this.copy.failed;
    else if (blocked.length) status = this.copy.resizeBlocked.replace("{items}", blocked.map((id) => this.placedName(id)).join(", "));
    else if (lost.length) status = this.copy.resizeLoses.replace("{items}", lost.map((id) => this.placedOpeningName(id)).join(", "));
    else if (result) status = this.copy.resizeReady;
    if (asked?.rooms) status = [this.roomSizes(asked.rooms), status].filter(Boolean).join("\n");
    const node = this.find(".resize-status");
    if (node.textContent !== status) node.textContent = status;
    const occupied = Boolean(result?.error) || blocked.length > 0;
    this.resizeOutline = !asked || !result ? null
      : asked.command === "resize_space" ? this.resizedRect(selected, asked.data, occupied)
      : asked.rooms ? { walls: asked.rooms, occupied } : null;
    this.syncResizeButton(selected);
  }

  previewResizeCommand(command) {
    return command === "move_wall" ? this.previewWallMove : this.previewResize;
  }

  async checkResize(check) {
    try {
      check.result = await this.previewResizeCommand(check.asked.command)(check.asked.data);
    } catch (error) {
      check.result = { error: error?.message ?? "failed" };
    }
    if (check === this.resizeCheck) this.refresh();
  }

  resizedRect(selected, { width, height, sides }, occupied) {
    const x = width !== selected.width && sides.includes("west") ? selected.x + selected.width - width : selected.x;
    const y = height !== selected.height && sides.includes("north") ? selected.y + selected.height - height : selected.y;
    return { x, y, width, height, occupied };
  }

  placedName(id) {
    const item = this.world.furniture?.find((piece) => piece.id === id);
    if (!item) return id === "lamp" ? this.copy.lamp : id;
    return this.world.labels?.[`furniture:${id}`] || this.furnitureName(item.kind);
  }

  placedOpeningName(id) {
    const opening = this.world.openings?.find((item) => item.id === id);
    if (opening?.kind === OPEN_WALL) return this.copy.wallOpenName;
    return this.world.labels?.[`opening:${id}`] || (opening ? this.openingName(opening.kind) : id);
  }

  syncResizeButton(selected = this.world?.spaces.find(({ id }) => id === this.roomId)) {
    const submit = this.find(".plan-resize-room").querySelector("[type=submit]");
    const { result } = this.resizeCheck;
    // Nothing is applied before the server has said what it would do.
    const refused = this.previewResize && (!result || result.error || result.blocked?.length > 0);
    submit.disabled = this.pending || !this.resizeRequest(selected) || Boolean(refused);
  }

  async resizeRoom(event) {
    event.preventDefault();
    if (this.pending) return;
    const selected = this.world?.spaces.find(({ id }) => id === this.roomId);
    const asked = selected && this.resizeCommand(selected);
    if (asked && !asked.error && await this.request(asked.command, asked.data)) this.refresh();
  }

  refreshFurniturePicker(placing = false) {
    const open = this.editing && this.objectCatalogOpen && !placing && Boolean(this.world?.furniture_sizes);
    this.find(".furniture-picker").hidden = !open;
    if (!open || !this.world?.furniture_sizes) return;

    const filter = this.find(".furniture-category");
    const categories = Object.entries({
      lighting: this.copy.catLighting,
      furniture: this.copy.catFurniture,
      appliances: this.copy.catAppliances,
      props: this.copy.catProps,
      openings: this.copy.catOpenings,
    }).map(([category, label]) => {
      const kinds = category === "openings"
        ? (this.world.opening_kinds ?? [])
        : OBJECT_CATEGORIES[category].filter((kind) =>
          kind === "ceiling_light" || Boolean(this.world.furniture_sizes[kind]))
          // Only what can stand outdoors is offered in the yard.
          .filter((kind) => !isYard(this.world.spaces.find(({ id }) => id === this.roomId))
            || Boolean(this.world.yard_furniture?.includes(kind)));
      return { category, label, kinds };
    }).filter(({ kinds }) => kinds.length);
    options(filter, [["", this.copy.allObjectCategories], ...categories.map(({ category, label }) => [category, label])]);
    const visibleCategories = filter.value ? categories.filter(({ category }) => category === filter.value) : categories;
    const items = visibleCategories.flatMap(({ category, kinds }) => kinds.map((kind) => {
      const action = kind === "ceiling_light" ? "add-fixture" : category === "openings" ? "opening-kind" : "furniture-kind";
      const label = kind === "ceiling_light" ? this.copy.ceilingLight
        : category === "openings" ? this.openingName(kind) : this.furnitureName(kind);
      // A yard piece stays listed indoors, and says why it cannot be picked there.
      const blocked = action === "furniture-kind"
        && yardOnly(this.world, kind, this.world.spaces.find(({ id }) => id === this.roomId));
      const hint = blocked ? this.copy[this.world.spaces.some(isYard) ? "yardOnlyHere" : "yardNeeded"]
        : USE_HINTS[kind] ? this.copy[USE_HINTS[kind]] : null;
      return { kind, action, label, hint, blocked };
    }));
    const list = this.find(".furniture-options");
    const sig = JSON.stringify(items);
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    list.replaceChildren(
      ...items.map(({ kind, action, label, hint, blocked }) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "furniture-option";
        button.dataset.dioramaAction = action;
        button.dataset.kind = kind;
        button.disabled = blocked;
        button.append(furnitureIcon(kind), document.createTextNode(label));
        if (hint) {
          const note = document.createElement("small");
          note.textContent = hint;
          button.append(note);
        }
        return button;
      }),
    );
  }
}
