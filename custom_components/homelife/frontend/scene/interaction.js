import { isWallMounted, wallPosition } from "./wall-mount.js";
import * as THREE from "../vendor/three.module.min.js";
import { shouldCutWall } from "../camera-walls.js";
import { WALL_H, WALL_T, disposeObjectTree, makeEdgesGeometry, wallCellOf, doorKeyOf, furnitureFootprint, cellTakes, isYard, sharesDoorway } from "./shared.js";

function isObjectVisible(obj) {
  for (let cur = obj; cur; cur = cur.parent) {
    if (!cur.visible) return false;
  }
  return true;
}

export class SceneInteractionMethods {
  setSelection({ roomId, lightId = null, itemId = null, openingId = null, doorKey = null, lampSelected = false } = {}) {
    this.selectedRoomId = roomId ?? this.selectedRoomId;
    this.selectedLightId = lightId;
    this.selectedItemId = itemId;
    this.selectedOpeningId = openingId;
    this.selectedDoorKey = doorKey;
    this.selectedLamp = Boolean(lampSelected);
    this.setSelectedRoom(this.selectedRoomId);
    if (this.objectSelectionMesh) {
      if (itemId && this.furnitureGroups.has(itemId)) {
        const info = this.furnitureGroups.get(itemId);
        this.objectSelectionMesh.position.set(info.group.position.x, 0.022, info.group.position.z);
        this.objectSelectionMesh.scale.set(info.width + 0.14, info.depth + 0.14, 1);
        this.objectSelectionMesh.visible = true;
      } else if (lightId && this.fixtureGroups.has(lightId)) {
        const fg = this.fixtureGroups.get(lightId);
        this.objectSelectionMesh.position.set(fg.position.x, 0.024, fg.position.z);
        this.objectSelectionMesh.scale.set(0.68, 0.68, 1);
        this.objectSelectionMesh.visible = true;
      } else if (this.selectedLamp && this.lampGroup) {
        this.objectSelectionMesh.position.set(this.lampGroup.position.x, 0.024, this.lampGroup.position.z);
        this.objectSelectionMesh.scale.set(0.56, 0.56, 1);
        this.objectSelectionMesh.visible = true;
      } else {
        this.objectSelectionMesh.visible = false;
      }
    }
    if (this.openingSelectionMesh) {
      const target = (openingId && this.openingGroups.get(openingId))
        || (doorKey && this.doorGroups.get(doorKey));
      if (target) {
        const h = Math.max(0.6, target.height);
        this.openingSelectionMesh.position.set(target.group.position.x, h / 2, target.group.position.z);
        this.openingSelectionMesh.rotation.y = target.axis === "vertical" ? -Math.PI / 2 : 0;
        this.openingSelectionMesh.scale.set(target.length + 0.06, h + 0.06, WALL_T + 0.14);
        this.openingSelectionMesh.visible = true;
      } else {
        this.openingSelectionMesh.visible = false;
      }
    }
  }

  setAutoCutaway(enabled) {
    this.autoCutaway = Boolean(enabled);
  }

  updateWallCutaways(dt = 0, animateMotion = false) {
    const floor = this.interactiveFloors?.find((item) => item.userData.roomId === this.focusedRoomId);
    const space = floor?.userData.space;
    let changed = false;
    let animating = false;
    const ease = animateMotion && dt > 0 ? 1 - Math.exp(-12 * dt) : 1;
    for (const wall of this.cutawayWalls ?? []) {
      const room = space ? {
        x: this.lookTarget?.x ?? floor.position.x, z: this.lookTarget?.z ?? floor.position.z,
        halfAlong: (wall.edge.axis === "horizontal" ? space.width : space.height) / 2,
      } : null;
      // Nothing is in the way from straight above, so the floor plan keeps every wall.
      const cut = shouldCutWall(wall.edge, this.camera.position, room, this.autoCutaway && !this.isTopView, this.editMode);
      const targetScale = cut ? 0.15 : 1;
      for (const fixture of wall.fixtures ?? []) {
        const visible = !cut && fixture.group !== this.hiddenDraftTarget;
        if (fixture.group.visible !== visible || fixture.hitPad.visible !== visible) {
          fixture.group.visible = fixture.hitPad.visible = visible;
          changed = true;
        }
      }
      if (wall.prints && wall.prints.visible !== (!cut && !this.editMode)) {
        wall.prints.visible = !cut && !this.editMode;
        changed = true;
      }
      const curScale = wall.group.scale.y;
      if (Math.abs(targetScale - curScale) > 0.004) {
        const nextScale = ease >= 1 ? targetScale : curScale + (targetScale - curScale) * ease;
        wall.group.scale.y = Math.abs(targetScale - nextScale) <= 0.004 ? targetScale : nextScale;
        if (wall.group.scale.y !== targetScale) animating = true;
        changed = true;
        if (wall.snow) wall.snow.visible = wall.group.scale.y > 0.5;
      }
    }
    this._cutawayAnimating = animating;
    if (changed) this.renderer.shadowMap.needsUpdate = true;
  }

  setEditMode(enabled) {
    if (this.editMode !== Boolean(enabled)) {
      this.hoverHit = null;
      this.liveLightHit = null;
    }
    this.editMode = Boolean(enabled);
    if (this.selectionMesh) {
      this.selectionMesh.visible = this.editMode && Boolean(this.interactiveFloors.length);
    }
  }

  setSelectedRoom(roomId) {
    this.selectedRoomId = roomId;
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId) ?? this.interactiveFloors[0];
    if (!floor || !this.selectionMesh) return;
    const s = floor.userData.space;
    this.selectionMesh.position.set(floor.position.x, 0.014, floor.position.z);
    this.selectionMesh.scale.set(s.width - 0.14, s.height - 0.14, 1);
    this.selectionMesh.visible = this.editMode && Boolean(this.interactiveFloors.length);
  }

  setDraft(draft) {
    if (this.hiddenDraftTarget) {
      this.hiddenDraftTarget.visible = true;
      this.hiddenDraftTarget = null;
    }
    disposeObjectTree(this.draftGroup, this.sharedMaterials, this.sharedGeometries);
    this.draftGroup.clear();
    this.pickDraftTargets = [];
    this.draftOutline = null;
    this.activeDraft = draft ? { ...draft } : null;

    const space = draft ? this.spacesById.get(draft.roomId) : null;
    if (!draft || !space) {
      this.renderer.shadowMap.needsUpdate = true;
      return;
    }

    if (draft.targetType === "lamp") {
      if (this.lampGroup) {
        this.lampGroup.visible = false;
        this.hiddenDraftTarget = this.lampGroup;
      }
    } else if (draft.objectId) {
      const existing = draft.kind
        ? this.furnitureGroups.get(draft.objectId)?.group
        : this.fixtureGroups.get(draft.objectId);
      if (existing) {
        existing.visible = false;
        this.hiddenDraftTarget = existing;
      }
    }

    if (draft.kind && draft.size) {
      const [targetW, targetD] = furnitureFootprint(draft.size, space);
      const rotDeg = draft.rotation ?? 0;
      const swapped = rotDeg % 180 === 90;
      const effW = swapped ? targetD : targetW;
      const effD = swapped ? targetW : targetD;
      const ghostMesh = this._buildFurnitureItem(this.draftGroup, draft.kind, 0, 0, targetW, targetD, true, true);
      ghostMesh.rotation.y = -(rotDeg * Math.PI) / 180;
      const boxBorder = new THREE.LineSegments(
        makeEdgesGeometry(new THREE.PlaneGeometry(effW + 0.08, effD + 0.08)),
        new THREE.LineBasicMaterial({ color: "#b6eb7a", transparent: true, opacity: 0.95 })
      );
      boxBorder.rotation.x = -Math.PI / 2;
      boxBorder.position.y = 0.025;
      this.draftGroup.add(boxBorder);
      this.draftOutline = boxBorder;
      const grabPad = this._addBox(
        this.draftGroup,
        Math.max(0.55, effW + 0.16),
        0.45,
        Math.max(0.55, effD + 0.16),
        0,
        0.22,
        0,
        this._hitMat(),
        false,
        false
      );
      this._tagPick(ghostMesh, { type: "draft" });
      this._tagPick(grabPad, { type: "draft" });
      this.pickDraftTargets.push(ghostMesh, grabPad);
    } else {
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 14, 12),
        new THREE.MeshBasicMaterial({ color: "#ffe796", transparent: true, opacity: 0.92 })
      );
      bulb.position.y = 1.18;
      this.draftGroup.add(bulb);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, 1.16, 8),
        new THREE.MeshBasicMaterial({ color: "#ffe796", transparent: true, opacity: 0.45 })
      );
      stem.position.y = 0.59;
      this.draftGroup.add(stem);
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.18, 0.28, 22),
        new THREE.MeshBasicMaterial({ color: "#ffe796", transparent: true, opacity: 0.85, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.025;
      this.draftGroup.add(ring);
      this.draftOutline = ring;
      const grabDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 1.25, 14),
        this._hitMat()
      );
      grabDisc.position.y = 0.62;
      this.draftGroup.add(grabDisc);
      this._tagPick(this.draftGroup, { type: "draft" });
      this.pickDraftTargets.push(this.draftGroup);
    }

    this.updateDraftPosition(draft.x, draft.y);
    this.renderer.shadowMap.needsUpdate = true;
  }

  updateDraftPosition(x, y) {
    if (!this.activeDraft) return;
    const space = this.spacesById.get(this.activeDraft.roomId);
    if (!space) return;
    this.activeDraft.x = x;
    this.activeDraft.y = y;
    if (isWallMounted(this.activeDraft.kind) && this.activeDraft.size) {
      const [, depth] = furnitureFootprint(this.activeDraft.size, space);
      const pos = wallPosition(space, this.activeDraft, depth, this.worldOrigin.cx, this.worldOrigin.cz);
      this.draftGroup.position.set(pos.x, 0, pos.z);
      return;
    }
    const fx = space.x + (space.width * x) / 100 - this.worldOrigin.cx;
    const fz = space.y + (space.height * y) / 100 - this.worldOrigin.cz;
    this.draftGroup.position.set(fx, 0, fz);
  }

  setDraftValidity(valid) {
    this.draftOutline?.material.color.set(valid ? "#b6eb7a" : "#ff715e");
  }

  setRoomPreview(preview) {
    disposeObjectTree(this.previewGroup, this.sharedMaterials, this.sharedGeometries);
    this.previewGroup.clear();
    this.activePreview = preview;
    if (!preview || !this.spacesById.size) return;

    const { cx, cz } = this.worldOrigin;
    if (preview.cells) {
      // The wall cells chosen to be taken away or stood up, and the doors that would follow.
      for (const [list, color, height] of [[preview.cells, "#a4eb82", 0.62], [preview.doors, "#ffe58f", 1.08]]) {
        for (const item of list) {
          const flat = item.axis === "horizontal";
          const length = list === preview.cells ? 0.9 : 0.68;
          const mark = new THREE.Mesh(
            new THREE.BoxGeometry(flat ? length : 0.2, height, flat ? 0.2 : length),
            new THREE.MeshBasicMaterial({ color: preview.occupied ? "#ff7668" : color, transparent: true, opacity: 0.55, depthWrite: false, depthTest: false })
          );
          // Seen through the wall it stands for.
          mark.renderOrder = 2;
          mark.position.set(item.x - cx, height / 2, item.y - cz);
          this.previewGroup.add(mark);
        }
      }
      return;
    }
    if (preview.walls) {
      // Every room a pushed wall changes, as it would be.
      for (const room of preview.walls) {
        if (room.width < 1 || room.height < 1) continue;
        // The new wall lines are seen through what still stands there.
        this._addRoomOutline(room, preview.occupied ? "#ff7668" : "#a4eb82", true);
      }
      return;
    }
    if (preview.split) {
      // The half that would be a new room, the wall line between, and the pieces concerned.
      const { room, line, marks, blocked } = preview.split;
      const add = (geometry, color, opacity, x, y, z) => {
        const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: false }));
        mesh.renderOrder = 2;
        mesh.position.set(x - cx, y, z - cz);
        this.previewGroup.add(mesh);
      };
      add(new THREE.BoxGeometry(room.width, 0.03, room.height), blocked ? "#ff7668" : "#a4eb82", 0.3,
        room.x + room.width / 2, 0.03, room.y + room.height / 2);
      for (const item of line) {
        const flat = item.axis === "horizontal";
        add(new THREE.BoxGeometry(flat ? 0.9 : 0.12, 0.3, flat ? 0.12 : 0.9), blocked ? "#ff7668" : "#ffe58f", 0.75, item.x, 0.15, item.y);
      }
      for (const mark of marks) add(new THREE.ConeGeometry(0.16, 0.36, 4).rotateX(Math.PI), blocked ? "#ff4d3d" : "#ffb020", 0.95, mark.x, 1.25, mark.y);
      return;
    }
    this._addRoomOutline(preview, preview.occupied ? "#ff7668" : "#a4eb82");

    // The doors and windows a move would take away, seen through what stands there.
    for (const item of preview.lost ?? []) {
      const flat = item.axis === "horizontal";
      const mark = new THREE.Mesh(
        new THREE.BoxGeometry(flat ? 0.8 : 0.22, 1.2, flat ? 0.22 : 0.8),
        new THREE.MeshBasicMaterial({ color: "#ff4d3d", transparent: true, opacity: 0.7, depthWrite: false, depthTest: false })
      );
      mark.renderOrder = 2;
      mark.position.set(item.x - cx, 0.6, item.y - cz);
      this.previewGroup.add(mark);
    }

    if (preview.door) {
      const dx = preview.door.x - cx;
      const dz = preview.door.y - cz;
      const dw = preview.door.axis === "horizontal" ? 0.68 : 0.16;
      const dd = preview.door.axis === "horizontal" ? 0.16 : 0.68;
      const doorMarker = new THREE.Mesh(
        new THREE.BoxGeometry(dw, 1.08, dd),
        new THREE.MeshBasicMaterial({ color: "#ffe58f", transparent: true, opacity: 0.85 })
      );
      doorMarker.position.set(dx, 0.54, dz);
      this.previewGroup.add(doorMarker);
    }
  }

  _addRoomOutline(preview, color, seenThrough = false) {
    const { cx, cz } = this.worldOrigin;
    const px = preview.x - cx + preview.width / 2;
    const pz = preview.y - cz + preview.height / 2;
    const h = 1.05;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(preview.width, preview.height),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(px, 0.02, pz);
    this.previewGroup.add(floor);

    const wallMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
    const box = new THREE.Mesh(new THREE.BoxGeometry(preview.width, h, preview.height), wallMat);
    box.position.set(px, h / 2, pz);
    this.previewGroup.add(box);

    const wire = new THREE.LineSegments(
      makeEdgesGeometry(new THREE.BoxGeometry(preview.width, h, preview.height)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92, depthTest: !seenThrough })
    );
    if (seenThrough) wire.renderOrder = 2;
    wire.position.set(px, h / 2, pz);
    this.previewGroup.add(wire);
  }

  _setRay(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return true;
  }

  _isCellOccupied(cell, ignoreTarget = null, kind = null) {
    for (const d of this.allDoorsList) {
      if (ignoreTarget?.doorKey && doorKeyOf(d) === ignoreTarget.doorKey) continue;
      if (d.axis !== cell.axis || sharesDoorway([...this.spacesById.values()], kind, d)) continue;
      const dFixed = cell.axis === "horizontal" ? d.y : d.x;
      const dAlong = cell.axis === "horizontal" ? d.x : d.y;
      if (Math.abs(dFixed - cell.fixed) < 0.05 && dAlong > cell.along - 0.01 && dAlong < cell.along + 1.01) {
        return true;
      }
    }
    for (const op of this.allOpeningsList) {
      if (ignoreTarget?.openingId && op.id === ignoreTarget.openingId) continue;
      const sp = this.spacesById.get(op.room_id);
      if (!sp) continue;
      const other = wallCellOf(sp, op.side, op.offset);
      if (other.axis === cell.axis && other.fixed === cell.fixed && other.along === cell.along) return true;
    }
    return false;
  }

  setOpeningDraft(kind, ignoreTarget = null) {
    if (this.hiddenOpeningTarget) {
      const { group, snow } = this.hiddenOpeningTarget;
      group.visible = true;
      if (snow) snow.visible = true;
      this.hiddenOpeningTarget = null;
    }
    disposeObjectTree(this.openingSlotsGroup, this.sharedMaterials, this.sharedGeometries);
    this.openingSlotsGroup.clear();
    this.pickWallSlotTargets = [];
    this.activeOpeningKind = kind || null;
    this.activeOpeningIgnore = ignoreTarget || null;
    if (!kind || !this.spacesById.size) return;

    const target = ignoreTarget?.openingId ? this.openingGroups.get(ignoreTarget.openingId)
      : ignoreTarget?.doorKey ? this.doorGroups.get(ignoreTarget.doorKey) : null;
    if (target) {
      target.group.visible = false;
      if (target.snow) target.snow.visible = false;
      this.hiddenOpeningTarget = target;
    }

    const { cx, cz } = this.worldOrigin;
    const seen = new Set();
    let slotWireMat = null;
    const slotGeos = new Map();

    for (const sp of this.spacesById.values()) {
      if (isYard(sp)) continue;
      for (const side of ["north", "east", "south", "west"]) {
        const limit = side === "east" || side === "west" ? sp.height : sp.width;
        for (let offset = 0; offset < limit; offset++) {
          const cell = wallCellOf(sp, side, offset);
          const key = `${cell.axis},${cell.fixed},${cell.along}`;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!cellTakes([...this.spacesById.values()], kind, cell) || this._isCellOccupied(cell, ignoreTarget, kind)) continue;

          if (!slotWireMat) {
            slotWireMat = new THREE.LineBasicMaterial({ color: "#d5ffbf", transparent: true, opacity: 0.95 });
          }

          const horizontal = cell.axis === "horizontal";
          const wx = (horizontal ? cell.along + 0.5 : cell.fixed) - cx;
          const wz = (horizontal ? cell.fixed : cell.along + 0.5) - cz;
          const h = kind === "entry_door" ? WALL_H : kind === "door" || kind === "patio_door" ? 1.24 : 1.05;
          const sg = new THREE.Group();
          sg.position.set(wx, h / 2 + 0.04, wz);
          if (!horizontal) sg.rotation.y = -Math.PI / 2;

          let pair = slotGeos.get(h);
          if (!pair) {
            const boxGeo = new THREE.BoxGeometry(0.92, h, WALL_T + 0.14);
            const wireGeo = new THREE.EdgesGeometry(boxGeo);
            pair = { boxGeo, wireGeo };
            slotGeos.set(h, pair);
          }
          const box = new THREE.Mesh(pair.boxGeo, new THREE.MeshBasicMaterial({
            color: "#8ce874", transparent: true, opacity: 0.44, depthWrite: false, side: THREE.DoubleSide,
          }));
          const wire = new THREE.LineSegments(pair.wireGeo, slotWireMat);
          sg.add(box, wire);
          this._tagPick(sg, { type: "wall_slot", roomId: sp.id, side, offset, kind });
          // The outline is decorative. Three.js line picking uses a wide world-space
          // threshold and otherwise selects a neighbouring slot.
          delete wire.userData.pick;
          this.openingSlotsGroup.add(sg);
          this.pickWallSlotTargets.push(sg);
        }
      }
    }
  }

  selectOpeningSlot(roomId, side, offset) {
    for (const slot of this.pickWallSlotTargets) {
      const pick = slot.userData.pick;
      const selected = pick.roomId === roomId && pick.side === side && pick.offset === offset;
      const box = slot.children.find((child) => child.isMesh);
      if (box) {
        box.material.color.set(selected ? "#ffd458" : "#8ce874");
        box.material.opacity = selected ? 0.8 : 0.44;
      }
    }
  }

  setAvailableOpeningSlots(slots) {
    const available = new Set(slots.map(({ room_id, side, offset }) => `${room_id}/${side}/${offset}`));
    for (const slot of this.pickWallSlotTargets) {
      const { roomId, side, offset } = slot.userData.pick;
      slot.visible = available.has(`${roomId}/${side}/${offset}`);
    }
  }

  updateDraftRoom(roomId, size) {
    if (!this.activeDraft) return;
    this.activeDraft.roomId = roomId;
    if (size) this.activeDraft.size = size;
  }

  pickAt(clientX, clientY) {
    if (!this._setRay(clientX, clientY)) return null;
    for (const list of [
      this.pickWallSlotTargets,
      this.pickDraftTargets,
      [
        ...this.pickFixtureTargets,
        ...this.pickPropTargets,
        ...(this.paper && !this.editMode ? [this.paper.group] : []),
        ...(this.parcel && !this.editMode ? [this.parcel.group] : []),
        ...this.pickResidentTargets,
        ...this.pickOpeningTargets,
        ...this.pickFurnitureTargets,
      ],
    ]) {
      if (!list.length) continue;
      const hits = this.raycaster.intersectObjects(list, true);
      let opening = null;
      for (const { object } of hits) {
        const pick = object.userData.pick;
        if (!pick || !isObjectVisible(object)) continue;
        // An enlarged device target can enclose the whole desk frame.
        if (!this.editMode && ["lamp", "fixture", "furniture", "opening"].includes(pick.type)) {
          const frame = hits.find(hit => hit.object.userData.pick?.type === "work" && isObjectVisible(hit.object));
          if (frame) return frame.object.userData.pick;
        }
        // Only look through the hit pad of the event's own window.
        if (opening) {
          if (pick.type === "opening" && pick.id === opening.id) continue;
          return pick.openingId === opening.id ? pick : opening;
        }
        if (pick.type === "opening" && this.windowEvents?.size && !this.editMode) {
          opening = pick;
        } else if (this.editMode && ["bird", "feather", "work", "nest"].includes(pick.type)) {
          continue;
        } else return pick;
      }
      if (opening) return opening;
    }
    if (this.interactiveFloors.length) {
      const hits = this.raycaster.intersectObjects(this.interactiveFloors, false);
      if (hits[0]?.object.userData.roomId) {
        return { type: "room", roomId: hits[0].object.userData.roomId };
      }
    }
    return null;
  }

  floorPointAtAny(clientX, clientY) {
    if (!this.interactiveFloors.length || !this._setRay(clientX, clientY)) return null;
    const hits = this.raycaster.intersectObjects(this.interactiveFloors, false);
    const hitFloor = hits[0]?.object;
    const hitPoint = hits[0]?.point;
    if (!hitFloor || !hitPoint) return null;
    const space = hitFloor.userData.space;
    const worldX = hitPoint.x + this.worldOrigin.cx;
    const worldZ = hitPoint.z + this.worldOrigin.cz;
    return {
      roomId: space.id,
      x: ((worldX - space.x) / space.width) * 100,
      y: ((worldZ - space.y) / space.height) * 100,
    };
  }

  floorPointAt(clientX, clientY, roomId) {
    const space = this.spacesById.get(roomId);
    if (!space || !this._setRay(clientX, clientY)) return null;
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.floorPlane, hit)) return null;
    const worldX = hit.x + this.worldOrigin.cx;
    const worldZ = hit.z + this.worldOrigin.cz;
    return {
      x: ((worldX - space.x) / space.width) * 100,
      y: ((worldZ - space.y) / space.height) * 100,
    };
  }

  roomAt(clientX, clientY) {
    if (!this.interactiveFloors.length || !this._setRay(clientX, clientY)) return undefined;
    const hits = this.raycaster.intersectObjects(this.interactiveFloors, false);
    return hits[0]?.object.userData.roomId;
  }
}
