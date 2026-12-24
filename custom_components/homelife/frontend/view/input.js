import { canStartFurnitureDrag } from "../editor-gestures.js";
import { linkedEntityForHit, createLongPress } from "../ha-area.js";
import { TOGGLEABLE_DOMAINS } from "./catalog.js";

export class ViewInputMethods {
  _initThrow() {
    const button = this.find(".throw-ball");
    const preview = this.find(".throw-preview");
    let timer;
    let start;
    this.cancelThrow = () => {
      if (!this.throwing) return;
      clearTimeout(timer);
      this.throwing = false;
      preview.hidden = true;
      button.setAttribute("aria-pressed", "false");
      const id = start?.pointerId;
      start = null;
      if (id != null && this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
    };
    button.addEventListener("click", () => {
      if (this.throwing) return this.cancelThrow();
      if (this.cameraPointers.size || this.pending || !this.live) return;
      this.throwing = true;
      button.setAttribute("aria-pressed", "true");
      timer = setTimeout(this.cancelThrow, 15000);
    });
    const move = (event) => {
      const bounds = this.canvas.parentElement.getBoundingClientRect();
      preview.hidden = false;
      preview.style.left = (event.clientX - bounds.left) + "px";
      preview.style.top = (event.clientY - bounds.top) + "px";
    };
    this.canvas.addEventListener("pointerdown", event => {
      if (!this.throwing) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (start || event.button !== 0) return this.cancelThrow();
      start = event;
      this.canvas.setPointerCapture(event.pointerId);
      move(event);
    }, true);
    this.canvas.addEventListener("pointermove", event => {
      if (start?.pointerId === event.pointerId) move(event);
    });
    this.canvas.addEventListener("pointerup", event => {
      if (start?.pointerId !== event.pointerId) return;
      const { clientX: x, clientY: y } = event;
      const dragged = Math.hypot(x - start.clientX, y - start.clientY) >= 6;
      this.cancelThrow();
      if (!dragged || !this.live || this.pending || this.editing || this.viewingMode
          || this.renderer?.pickAt(x, y)?.type !== "room") return;
      const pt = this.renderer.floorPointAtAny(x, y);
      if (pt) void this.request("throw_ball", { room_id: pt.roomId, x: Math.round(pt.x), y: Math.round(pt.y) });
    });
    for (const name of ["pointercancel", "lostpointercapture"]) {
      this.canvas.addEventListener(name, event => {
        if (start?.pointerId === event.pointerId) this.cancelThrow();
      });
    }
  }

  _initCanvasInput() {
    const pointers = new Map();
    this.cameraPointers = pointers;
    let pinchDist = 0;
    let hadPinch = false;
    let draggingDraft = false;
    let draggingRoom = false;
    let roomDragOrigin = null;
    let roomDragPreview = null;
    let roomDragMoved = false;
    let roomMoveCandidate = null;
    let dragCandidate = null;
    let movedDist = 0;
    let pressedEvent = null;
    let hintFaded = false;
    const press = createLongPress(({ hit, entityId }) => {
      if (!this.editing && !this.viewingMode && !this.pending && this.live
          && linkedEntityForHit(hit, this.room, this.world) === entityId) {
        this.openMoreInfo(entityId);
      }
    });
    const restoreRoomPlacement = () => {
      if (!draggingRoom || !roomDragOrigin || !roomDragMoved) return;
      const { anchor, side, offset } = this.find(".plan-add-room").elements;
      [anchor.value, side.value, offset.value] = roomDragOrigin.values;
      this.moveAnchor = anchor.value;
      this.roomDragInvalid = roomDragOrigin.invalid;
      this.refresh();
    };
    const startRoomPlacementDrag = () => {
      const { anchor, side, offset } = this.find(".plan-add-room").elements;
      roomDragOrigin = { values: [anchor.value, side.value, offset.value], invalid: this.roomDragInvalid };
      roomDragPreview = this.preview;
      roomDragMoved = false;
      draggingRoom = true;
    };
    this.cancelLongPress = () => press.cancel();
    this.resetGesture = () => {
      this.cancelThrow?.();
      press.cancel(); pointers.clear(); pinchDist = 0; hadPinch = false;
      draggingDraft = false; dragCandidate = null; movedDist = 0;
      restoreRoomPlacement();
      draggingRoom = false; roomDragOrigin = null; roomMoveCandidate = null;
      this.canvas.classList.remove("is-dragging");
    };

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

    const hover = hit => {
      if (!this.renderer) return;
      const old = this.renderer.hoverHit;
      if (old?.type === hit?.type && old?.id === hit?.id) return;
      this.renderer.hoverHit = hit;
      this.wake();
    };
    this.canvas.addEventListener("pointerleave", () => hover(null));
    this.canvas.addEventListener("pointerdown", (event) => {
      hover(null);
      if (!this.renderer || event.button !== 0) return;
      if (this.draft || this.openingDraftKind || this.isPlacingRoom()) event.preventDefault();
      if (pointers.size === 0) {
        movedDist = 0;
        pressedEvent = null;
        hadPinch = false;
        draggingDraft = false;
        if (!this.pending && this.isPlacingRoom()) startRoomPlacementDrag();
        dragCandidate = null;
        roomMoveCandidate = null;
        press.start(null);
        if (!this.pending) {
          const hit = this.renderer.pickAt(event.clientX, event.clientY);
          if (["paper", "parcel", "bird", "feather", "work", "stray", "nest"].includes(hit?.type)) pressedEvent = hit;
          if (!this.mode && this.editing && this.editTab === "rooms") {
            const roomId = this.renderer.roomAt(event.clientX, event.clientY);
            if (this.movableRoomDoor(roomId)) roomMoveCandidate = roomId;
          }
          const entityId = !this.editing && !this.viewingMode && this.live ? linkedEntityForHit(hit, this.room, this.world) : null;
          if (entityId) press.start({ hit, entityId });
          if (this.draft && hit?.type === "draft") draggingDraft = true;
          else if (canStartFurnitureDrag({ editing: this.editing, pending: this.pending, draft: this.draft, openingDraft: this.openingDraftKind, hit })) dragCandidate = hit;
        }
      } else {
        press.cancel();
        restoreRoomPlacement();
        draggingRoom = false;
        roomMoveCandidate = null;
        draggingDraft = false;
        dragCandidate = null;
      }
      this.visit?.reset();
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size === 2) {
        this.endDirection?.(false);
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
      if (this.renderer && !pointers.size && event.pointerType === "mouse" && !event.buttons) {
        const hit = this.renderer.pickAt(event.clientX, event.clientY);
        const eligible = this.editing
          ? ["fixture", "lamp", "furniture", "opening"].includes(hit?.type)
          : !this.viewingMode && (["resident", "fixture", "lamp"].includes(hit?.type)
            || this.world?.bindings?.[`${hit?.type}:${hit?.id}`]);
        hover(eligible ? hit : null);
      }
      const prev = pointers.get(event.pointerId);
      if (!prev || !this.renderer) return;
      const dx = event.clientX - prev.x;
      const dy = event.clientY - prev.y;
      prev.x = event.clientX;
      prev.y = event.clientY;
      if (pointers.size === 1 && !hadPinch) {
        movedDist += Math.hypot(dx, dy);
        press.move(movedDist);
        if (press.fired) return;
        if (roomMoveCandidate && movedDist >= 6) {
          const roomId = roomMoveCandidate;
          roomMoveCandidate = null;
          if (roomId !== this.roomId) this.selectRoom(roomId);
          if (this.beginRoomMove()) {
            this.refresh();
            startRoomPlacementDrag();
          }
        }
        if (draggingRoom) {
          if (movedDist < 6) return;
          roomDragMoved = true;
          const form = this.find(".plan-add-room");
          const selected = this.world.spaces.find(({ id }) => id === this.roomId);
          const pt = selected && this.renderer.floorPointAt(event.clientX, event.clientY, selected.id);
          if (pt && roomDragPreview) {
            const x = selected.x + pt.x * selected.width / 100;
            const y = selected.y + pt.y * selected.height / 100;
            const { width, height } = roomDragPreview;
            const candidates = [];
            for (const room of this.world.spaces) {
              if (this.mode === "move-space" && room.id === this.roomId) continue;
              for (const side of ["east", "west", "north", "south"]) {
                const vertical = side === "east" || side === "west";
                const raw = vertical ? y - height / 2 - room.y : x - width / 2 - room.x;
                const offset = Math.max(1 - (vertical ? height : width), Math.min((vertical ? room.height : room.width) - 1, Math.round(raw)));
                const preview = this.roomPreview(room, side, offset, width, height, roomDragPreview.kind, this.mode === "move-space" ? this.roomId : null);
                const distance = Math.hypot(x - (preview.x + width / 2), y - (preview.y + height / 2));
                candidates.push({ room, side, offset, distance });
              }
            }
            candidates.sort((a, b) => a.distance - b.distance);
            const best = candidates[0];
            if (best && best.distance <= 2) {
              this.roomDragInvalid = false;
              this.moveAnchor = best.room.id;
              form.elements.anchor.value = best.room.id;
              form.elements.side.value = best.side;
              form.elements.offset.value = best.offset;
              this.refresh();
            } else {
              this.roomDragInvalid = true;
              this.refresh();
            }
          } else {
            this.roomDragInvalid = true;
            this.refresh();
          }
          return;
        }
        if (dragCandidate && movedDist >= 6) {
          const item = this.world?.furniture?.find((entry) => entry.id === dragCandidate.id);
          if (item) {
            this.editTab = "objects";
            this.selectRoom(dragCandidate.roomId, undefined, item.id);
            this.beginPlacement("move-furniture", item.kind);
            draggingDraft = true;
          }
          dragCandidate = null;
        }
        if (draggingDraft && this.draft) {
          const ptAny = this.renderer.floorPointAtAny(event.clientX, event.clientY);
          if (ptAny) {
            if (ptAny.roomId !== this.draft.roomId) this.setDraftRoom(ptAny.roomId, false);
            this.setDraft(ptAny.x, ptAny.y);
            this.wake();
            return;
          }
          const pt = this.renderer.floorPointAt(event.clientX, event.clientY, this.draft.roomId);
          if (pt) {
            this.setDraft(pt.x, pt.y);
            this.wake();
          }
          return;
        }
        if (dx || dy) this.endDirection?.(false);
        this.renderer.orbit(dx, dy);
        this.syncCameraFlags();
        this.wake();
        if (movedDist > 12) fadeHint();
      } else if (pointers.size >= 2) {
        draggingDraft = false;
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
      if (existed) this.wake();
      const held = pointers.size === 0 ? press.finish() : false;
      if (cancelled) press.cancel();
      if (pointers.size === 2) pinchDist = pointerDistance();
      else if (pointers.size < 2) pinchDist = 0;
      if (pointers.size === 0) {
        this.canvas.classList.remove("is-dragging");
        const wasDraftDrag = draggingDraft || (draggingRoom && roomDragMoved);
        if (cancelled) restoreRoomPlacement();
        draggingRoom = false;
        roomDragOrigin = null;
        draggingDraft = false;
        dragCandidate = null;
        if (!cancelled && !held && existed && !hadPinch && !wasDraftDrag && movedDist < 6 && this.renderer) {
          this.handleCanvasTap(event.clientX, event.clientY, pressedEvent);
        }
        hadPinch = false;
      }
    };
    this.canvas.addEventListener("pointerup", (event) => endDrag(event, false));
    this.canvas.addEventListener("pointercancel", (event) => endDrag(event, true));
    this.canvas.addEventListener("lostpointercapture", (event) => { if (pointers.has(event.pointerId)) endDrag(event, true); });

    this.canvas.addEventListener("contextmenu", (event) => { if (!this.editing) event.preventDefault(); });
    this.canvas.addEventListener("dblclick", (event) => {
      if (this.viewingMode || this.draft || this.openingDraftKind || this.isPlacingRoom() || this.pending) return;
      const id = this.renderer?.roomAt(event.clientX, event.clientY);
      if (id) {
        this.selectRoom(id);
        this.focusRoomView(id);
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (event) => {
        if (!this.renderer) return;
        event.preventDefault();
        this.visit?.reset();
        this.endDirection?.(false);
        this.renderer.zoom(event.deltaY);
        this.wake();
      },
      { passive: false },
    );

    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      this.contextLost = true;
      this.needsEnvRebuild = true;
      this.firstFrameRendered = false;
      this.resetGesture();
      this.stop();
      if (this.fallbackEl) { this.fallbackEl.textContent = this.copy?.contextLost ?? ""; this.fallbackEl.hidden = false; }
      this.updateLoadingProgress?.();
    });

    this.canvas.addEventListener("webglcontextrestored", () => {
      queueMicrotask(() => {
        if (!this.contextLost) return;
        this.contextLost = false;
        this.signature = undefined;
        this.liveSignature = undefined;
        const savedCondition = this.condition;
        this.condition = undefined;
        this.season = undefined;
        this.lastCelestialKey = "";
        this.lastCelestialAt = 0;
        this.restoreCamera = true;
        if (!this.root.isConnected || this.root.hidden) return;
        if (this.room?.apartment && this.recoverWebGLContext()) {
          this.condition = savedCondition;
          this.wake();
        }
      });
    });
  }

  handleCanvasTap(clientX, clientY, pressedEvent = null) {
    if (!this.renderer || this.pending || this.viewingMode) return;
    if (this.isPlacingRoom()) {
      const roomId = this.renderer.roomAt(clientX, clientY);
      if (roomId && (this.mode === "create-room" || roomId !== this.roomId)) {
        this.roomDragInvalid = false;
        this.moveAnchor = roomId;
        this.refresh();
      }
      return;
    }
    if (this.openingDraftKind) {
      const hit = this.renderer.pickAt(clientX, clientY);
      if (hit?.type === "wall_slot") {
        this._pendingOpeningTarget = { roomId: hit.roomId, side: hit.side, offset: String(hit.offset) };
        this.refreshOpeningPlacement();
        this.wake();
      }
      return;
    }
    if (this.draft) {
      const ptAny = this.renderer.floorPointAtAny(clientX, clientY);
      if (ptAny) {
        if (ptAny.roomId !== this.draft.roomId) this.setDraftRoom(ptAny.roomId, false);
        this.setDraft(ptAny.x, ptAny.y);
        this.wake();
        return;
      }
      const pt = this.renderer.floorPointAt(clientX, clientY, this.draft.roomId);
      if (pt) {
        this.setDraft(pt.x, pt.y);
        this.wake();
      }
      return;
    }
    const hit = this.renderer.pickAt(clientX, clientY);
    // A moving or removed prop must never release onto a linked device.
    if (pressedEvent && (hit?.type !== pressedEvent.type || hit.id !== pressedEvent.id)) return;
    if (!this.editing) {
      const light = ["lamp", "fixture"].includes(hit?.type) ? hit : null;
      if (this.renderer.liveLightHit || light) {
        this.renderer.liveLightHit = light;
        this.wake();
      }
    }
    if (this.editing && hit && hit.type !== "book") this.objectCatalogOpen = false;
    if (!this.editing && this.residentCardOpen && hit?.type !== "resident") {
      this.residentCardOpen = false;
      this.refreshLiveResident();
      this.wake();
    }
    if (!hit) {
      if (!this.editing && this.liveEntityTarget) {
        this.liveEntityTarget = null;
        this.updateEntityBadge();
      }
      return;
    }
    if (hit.type === "paper" || hit.type === "parcel" || hit.type === "feather" || hit.type === "bird" || hit.type === "stray" || hit.type === "nest") {
      if (!this.editing) {
        this.liveEntityTarget = ["feather", "stray", "nest"].includes(hit.type) ? hit : null;
        this.updateEntityBadge();
        this.wake();
      }
      return;
    }
    if (hit.type === "work") {
      if (!this.editing && !this.viewingMode) this.openWork(hit.id);
      return;
    }
    if (hit.type === "book") {
      if (this.roomId !== this.room?.id) this.selectRoom(this.room.id);
      if (hit.residentId && this.room?.traces?.some((trace) => trace.resident_id === hit.residentId)) {
        this.reasonResidentId = this.reasonResidentId === hit.residentId ? null : hit.residentId;
        this.refresh();
      }
      return;
    }
    if (!this.editing) {
      if (hit.type === "lamp") {
        const lampRoomId = this.room?.lamp?.room_id || this.room?.id;
        if (lampRoomId && this.roomId !== lampRoomId) this.selectRoom(lampRoomId);
        this.liveEntityTarget = null;
        this.updateEntityBadge();
        void this.toggleLamp();
        return;
      }
      if (hit.type === "fixture") {
        const light = this.world?.lights.find(({ id }) => id === hit.id);
        this.selectRoom(hit.roomId);
        this.liveEntityTarget = null;
        this.updateEntityBadge();
        if (light && light.state !== "unavailable") {
          void this.request("set_fixture", {
            light_id: light.id,
            entity_id: light.entity_id,
            on: light.state !== "on",
          });
        }
        return;
      }
      if (hit.type === "opening" || hit.type === "furniture") {
        this.selectRoom(hit.roomId);
        const key = `${hit.type}:${hit.id}`;
        const binding = this.world?.bindings?.[key];
        if (binding) {
          this.liveEntityTarget = { type: hit.type, id: hit.id, key };
          this.updateEntityBadge();
          if (!binding.energy && !binding.pet && TOGGLEABLE_DOMAINS.has(binding.domain) && !["unavailable", "unknown"].includes(binding.state)) {
            void this.toggleBoundObject(hit.type, hit.id);
          }
        } else {
          this.liveEntityTarget = null;
          this.updateEntityBadge();
        }
        return;
      }
      this.liveEntityTarget = null;
      this.updateEntityBadge();
      if (hit.type === "resident") {
        if (hit.roomId) this.selectRoom(hit.roomId);
        this.selectedResidentId = hit.id;
        this.attendResident();
        this.renderer?.greetResident?.(hit.id, this.reducedMotion?.matches);
        this.residentCardOpen = true;
        this.refreshLiveResident();
        this.liveEntityTarget = { type: "resident", id: hit.id };
        this.updateEntityBadge();
        return;
      }
      if (hit.type === "door") {
        const targetRoom = hit.rooms.includes(this.roomId) ? this.roomId : hit.rooms[0];
        this.selectRoom(targetRoom);
        return;
      }
      if (hit.type === "room") {
        this.selectRoom(hit.roomId);
      }
      return;
    }
    const expandMobileInspector = () => {
      const sidebar = this.find(".diorama-sidebar");
      const toggle = this.find('[data-diorama-action="toggle-editor"]');
      if (sidebar?.hasAttribute("data-collapsed") && (this.root.clientWidth || window.innerWidth) < 820) {
        sidebar.removeAttribute("data-collapsed");
        toggle?.setAttribute("aria-expanded", "true");
      }
    };
    if (hit.type === "resident") {
      const member = this.world?.residents?.find((r) => r.id === hit.id);
      if (member) {
        this.preserveScroll(() => {
          this.editTab = "residents";
          this.selectRoom(hit.roomId || member.current_room_id || this.room?.id);
          this.openResidentForm(member);
        });
      }
      expandMobileInspector();
      return;
    }
    if (hit.type === "lamp") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId || this.room?.lamp?.room_id || this.room?.id, undefined, undefined, undefined, null, true);
      });
      expandMobileInspector();
      return;
    }
    if (hit.type === "opening") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, undefined, undefined, hit.id, null, false);
      });
      expandMobileInspector();
      return;
    }
    if (hit.type === "door") {
      const targetRoom = hit.rooms.includes(this.roomId) ? this.roomId : hit.rooms[0];
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(targetRoom, undefined, undefined, undefined, hit, false);
      });
      expandMobileInspector();
      return;
    }
    if (hit.type === "fixture") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, hit.id, undefined, undefined, null, false);
      });
      expandMobileInspector();
      return;
    }
    if (hit.type === "furniture") {
      this.preserveScroll(() => {
        this.editTab = "objects";
        this.selectRoom(hit.roomId, undefined, hit.id, undefined, null, false);
      });
      expandMobileInspector();
      return;
    }
    if (hit.type === "room") {
      this.editTab = "rooms";
      this.selectRoom(hit.roomId);
      expandMobileInspector();
    }
  }
}
