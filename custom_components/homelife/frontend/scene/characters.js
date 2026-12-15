import * as THREE from "../vendor/three.module.min.js";
import { planResidentUpdates } from "../resident-diff.js";
import { residentRoute } from "../resident-routing.js";
import { applyCharacterMotion } from "../character-motion.js";
import { buildCharacterModel } from "./character-models.js";
import { disposeObjectTree } from "./shared.js";

const PET_KINDS = new Set(["cat", "dog", "dog_shiba", "dog_husky", "fox"]);
const HUMAN_SCALE = 1.55;
const COMPANION_SCALE = 1.25;
const SEAT_KINDS = new Set(["chair", "sofa", "dining_table"]);
const READING_KINDS = new Set(["desk", "bookcase"]);
const DEFAULT_ACCENTS = {
  mori: "#98bd5e",
  cat: "#e5a365",
  dog: "#c98b55",
  dog_shiba: "#d89252",
  dog_husky: "#7c8996",
  fox: "#d97343",
  robot: "#6bb7d8",
};

export class SceneCharacterMethods {
  _buildCharacterGroup(kind, color, x, z, sitting = false, sleeping = false, readingBook = false, parent = this.houseRoot) {
    const g = new THREE.Group();
    const isPet = PET_KINDS.has(kind);
    const sleepTilt = sleeping && !isPet ? -Math.PI / 2 : 0;
    const baseScale = isPet || kind === "mori" ? COMPANION_SCALE : HUMAN_SCALE;
    g.scale.setScalar(baseScale);
    g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: isPet };
    g.rotation.order = "YXZ";
    g.rotation.x = sleepTilt;
    if (!sitting && !sleeping) {
      this._addShadowBlob(g, isPet ? 0.28 : 0.34, isPet ? 0.28 : 0.34, 0, 0, 0.56, -0.016);
    }

    const accentColor = color || DEFAULT_ACCENTS[kind] || "#6c92b8";
    buildCharacterModel(this, g, kind, accentColor, { readingBook, x, z });

    // A book stays visible in the static pose when motion is reduced.
    if (readingBook && kind !== "mori" && !isPet) {
      const book = new THREE.Group();
      book.position.set(0, kind === "robot" ? 0.16 : 0.15, 0.14);
      book.rotation.x = 0.4;
      this._addBox(book, 0.18, 0.02, 0.12, 0, 0, 0, new THREE.MeshStandardMaterial({ color: "#4e779a", roughness: 0.7 }));
      this._addBox(book, 0.16, 0.012, 0.10, 0, 0.015, 0, new THREE.MeshStandardMaterial({ color: "#f7f1e3", roughness: 0.9 }));
      g.add(book);
      g.userData.rig.book = book;
    }
    applyCharacterMotion(g.userData.rig, { sitting, sleeping, motion: false });

    // Measure the posed model before adding the invisible interaction target.
    let baseY = 0.02;
    let centeredSleepZ = 0;
    if (sleeping) {
      const bounds = new THREE.Box3();
      const part = new THREE.Box3();
      g.updateWorldMatrix(true, true);
      g.traverseVisible((node) => {
        if (node.isMesh) bounds.union(part.setFromObject(node, true));
      });
      baseY -= bounds.min.y;
      centeredSleepZ = -(bounds.min.z + bounds.max.z) / 2;
    } else if (sitting && !isPet) {
      baseY -= (g.userData.rig.legs[0]?.position.y ?? 0) * baseScale;
    }
    g.position.set(x, baseY, z);

    const hitPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.44, 10),
      this._hitMat()
    );
    hitPad.position.y = 0.2;
    g.add(hitPad);
    parent.add(g);
    const labelHeight = (sleeping ? (isPet ? 0.27 : 0.24) : isPet ? 0.34 : 0.48) * baseScale;
    return { group: g, baseY, baseScale, poseBaseY: baseY, centeredSleepZ, sleeping, sleepTilt, labelHeight };
  }

  setResidents(room, previousResidents = new Map()) {
    const world = room?.apartment;
    if (!world || !this.worldOrigin) return;
    for (const member of world.residents ?? []) {
      const existing = this.residentGroups.get(member.id);
      if (existing) existing.reaction = member.player?.reaction ?? null;
    }
    const { next, changes } = planResidentUpdates(this.residentVisuals, world.residents ?? []);
    if (!changes.length) return;
    const members = new Map((world.residents ?? []).map((member) => [member.id, member]));
    const { cx, cz } = this.worldOrigin;
    for (const change of changes) {
      const existing = this.residentGroups.get(change.id);
      const oldPosition = existing ? {
        x: existing.group.position.x + cx, y: existing.group.position.z + cz,
        roomId: existing.currentRoomId, furnitureId: existing.walk ? undefined : existing.furnitureId,
      } : previousResidents.get(change.id);
      if (change.kind === "remove") {
        if (existing) this._disposeResident(existing);
        this.residentGroups.delete(change.id);
        continue;
      }
      const member = members.get(change.id);
      const space = this.spacesById.get(member.current_room_id) ?? this.spacesById.get(room.id);
      if (!space) {
        next.delete(change.id);
        continue;
      }
      const furniture = (world.furniture ?? []).find((item) => item.id === member.furniture_id && item.room_id === space.id);
      const sitting = ["sit", "tv"].includes(member.activity) || (member.activity === "read" && SEAT_KINDS.has(furniture?.kind));
      const sleeping = ["sleep", "nap"].includes(member.activity);
      const rx = space.x + (space.width * member.x) / 100 - cx;
      const rz = space.y + (space.height * member.y) / 100 - cz;
      let built = change.kind === "move" ? existing
        : this._buildCharacterGroup(member.kind, member.color, rx, rz, sitting, sleeping, member.activity === "read", this.residentRoot);
      if (!built) { next.delete(change.id); continue; }
      const model = this.furnitureGroups?.get(furniture?.id)?.group;
      const usesFurniturePose = (sleeping && furniture?.kind === "bed")
        || (sitting && SEAT_KINDS.has(furniture?.kind))
        || (member.activity === "read" && READING_KINDS.has(furniture?.kind));
      const anchor = usesFurniturePose ? model?.userData.residentAnchor : null;
      const furnitureYaw = -(world.rotations?.[furniture?.id] ?? 0) * Math.PI / 180;
      const target = new THREE.Vector3(rx, 0, rz);
      let yaw = 0;
      if (anchor) {
        target.set(anchor.x, anchor.y, anchor.z).multiply(model.scale);
        if (sleeping) target.z += built.centeredSleepZ;
        target.applyEuler(model.rotation).add(model.position);
        yaw = furnitureYaw + anchor.yaw;
      } else if (furniture) {
        const dx = space.x + (space.width * furniture.x) / 100 - cx - rx;
        const dz = space.y + (space.height * furniture.y) / 100 - cz - rz;
        yaw = !sleeping && Math.hypot(dx, dz) > 0.01 ? Math.atan2(dx, dz) : furnitureYaw;
      }
      let goal = { x: target.x + cx, y: target.z + cz, roomId: space.id };
      const radius = member.kind === "fox" ? 0.25 : PET_KINDS.has(member.kind) ? 0.24 : member.kind === "mori" ? 0.20 : 0.22;
      const start = this.spacesById.has(oldPosition?.roomId) ? oldPosition : null;
      const wantedFurniture = anchor ? furniture.id : undefined;
      const atSamePose = wantedFurniture && start?.furnitureId === wantedFurniture
        && Math.hypot(start.x - goal.x, start.y - goal.y) < 0.02;
      const route = atSamePose ? [goal] : residentRoute(world, start, goal, { radius, goalFurnitureId: wantedFurniture, lamp: room.lamp });
      let furnitureId = wantedFurniture;
      let seated = sitting;
      if (!route) {
        if (built !== existing) this._disposeResident(built);
        if (existing) {
          next.set(change.id, this.residentVisuals.get(change.id) ?? {});
          continue;
        }
        next.delete(change.id);
        const fallback = residentRoute(world, null, start ?? goal, { radius, lamp: room.lamp });
        if (!fallback) continue;
        next.set(change.id, {});
        goal = fallback[0];
        target.y = 0;
        furnitureId = undefined;
        seated = false;
        built = this._buildCharacterGroup(member.kind, member.color, goal.x - cx, goal.y - cz, false, false, false, this.residentRoot);
      } else if (!anchor) {
        goal = route.at(-1);
      }
      if (existing && built !== existing) this._disposeResident(existing);
      built.activity = member.activity;
      built.reaction = member.player?.reaction ?? null;
      built.sitting = seated;
      built.furnitureId = furnitureId;
      built.baseY = target.y + (built.poseBaseY ?? built.baseY);
      built.walk = start && route?.length > 1 ? { points: route, index: 0, goal } : null;
      const initial = built.walk ? (start.furnitureId ? route[0] : start) : goal;
      built.currentRoomId = initial.roomId;
      built.group.position.set(initial.x - cx, built.walk ? 0.02 : built.baseY, initial.y - cz);
      built.finalRotation = yaw;
      built.group.rotation.set(built.walk ? 0 : built.sleepTilt, yaw, 0, "YXZ");
      built.group.scale.setScalar(built.baseScale);
      applyCharacterMotion(built.group.userData.rig, { walking: Boolean(built.walk), sitting: seated, sleeping: built.sleeping, activity: member.activity, motion: false });
      this._tagPick(built.group, { type: "resident", id: member.id, roomId: built.currentRoomId });
      this.residentGroups.set(member.id, built);
    }
    this.residentVisuals = next;
    this.pickResidentTargets = [...this.residentRoot.children];
    this.renderer.shadowMap.needsUpdate = true;
  }

  _disposeResident(info) {
    this.residentRoot.remove(info.group);
    disposeObjectTree(info.group, this.sharedMaterials, this.sharedGeometries);
    this.animatedTails = this.animatedTails.filter((tail) => tail.owner !== info.group);
  }

  advanceResidentWalk(info, dt, animateMotion) {
    const walk = info.walk;
    if (!walk) return false;
    const { cx, cz } = this.worldOrigin;
    let remaining = animateMotion ? dt * 0.85 : Infinity;
    while (walk.index < walk.points.length) {
      const point = walk.points[walk.index];
      const dx = point.x - cx - info.group.position.x;
      const dz = point.y - cz - info.group.position.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 0.001) {
        const targetYaw = Math.atan2(dx, dz);
        if (animateMotion) {
          let diff = ((targetYaw - info.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
          if (diff < -Math.PI) diff += Math.PI * 2;
          info.group.rotation.y += diff * Math.min(1, dt * 10);
        } else {
          info.group.rotation.y = targetYaw;
        }
      }
      if (distance > remaining) {
        info.group.position.x += dx * remaining / distance;
        info.group.position.z += dz * remaining / distance;
        return true;
      }
      info.group.position.x = point.x - cx;
      info.group.position.z = point.y - cz;
      remaining -= distance;
      if (info.currentRoomId !== point.roomId) {
        info.currentRoomId = point.roomId;
        const pick = info.group.userData.pick;
        if (pick) this._tagPick(info.group, { ...pick, roomId: point.roomId });
      }
      walk.index++;
    }
    info.walk = null;
    info.group.rotation.x = info.sleepTilt;
    info.group.rotation.y = info.finalRotation;
    info.group.position.set(walk.goal.x - cx, info.baseY, walk.goal.y - cz);
    applyCharacterMotion(info.group.userData.rig, { sitting: info.sitting, sleeping: info.sleeping, activity: info.activity, motion: false });
    this.renderer.shadowMap.needsUpdate = true;
    return false;
  }
}
