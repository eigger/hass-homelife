import * as THREE from "../vendor/three.module.min.js";
import { planResidentUpdates } from "../resident-diff.js";
import { residentRoute } from "../resident-routing.js";
import { applyCharacterMotion } from "../character-motion.js";
import { buildCharacterModel } from "./character-models.js";
import { disposeObjectTree } from "./shared.js";

const PET_KINDS = new Set(["cat", "dog", "dog_shiba", "dog_husky", "fox"]);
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
  _buildCharacterGroup(kind, color, x, z, sitting = false, sleeping = false, readingBook = false, parent = this.houseRoot, floorSleeping = false) {
    const g = new THREE.Group();
    const isPet = PET_KINDS.has(kind);
    const baseY = sleeping ? (floorSleeping ? 0.1 : 0.28) : sitting ? (isPet ? 0.22 : 0.17) : 0.02;
    g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: isPet };
    g.position.set(x, baseY, z);
    if (sleeping) g.rotation.x = -Math.PI / 2;
    if (!sitting && !sleeping) {
      this._addShadowBlob(g, isPet ? 0.28 : 0.34, isPet ? 0.28 : 0.34, 0, 0, 0.56, -baseY + 0.004);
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

    const hitPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.44, 10),
      this._hitMat()
    );
    hitPad.position.y = 0.2;
    g.add(hitPad);
    parent.add(g);
    return { group: g, baseY, sleeping, worldPos: new THREE.Vector3(x, baseY + (isPet ? 0.34 : 0.48), z) };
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
      const oldPosition = existing ? { x: existing.group.position.x + cx, y: existing.group.position.z + cz, roomId: existing.currentRoomId } : previousResidents.get(change.id);
      if (existing && change.kind !== "move") {
        this.residentRoot.remove(existing.group);
        disposeObjectTree(existing.group, this.sharedMaterials, this.sharedGeometries);
        this.animatedTails = this.animatedTails.filter((tail) => tail.owner !== existing.group);
        this.residentGroups.delete(change.id);
      }
      if (change.kind === "remove") continue;
      const member = members.get(change.id);
      const space = this.spacesById.get(member.current_room_id) ?? this.spacesById.get(room.id);
      if (!space) {
        next.delete(change.id);
        continue;
      }
      const rx = space.x + (space.width * member.x) / 100 - cx;
      const rz = space.y + (space.height * member.y) / 100 - cz;
      const furniture = (world.furniture ?? []).find((item) => item.id === member.furniture_id && item.room_id === space.id);
      const sitting = ["sit", "tv", "read"].includes(member.activity);
      const sleeping = ["sleep", "nap"].includes(member.activity);
      const built = change.kind === "move" ? existing
        : this._buildCharacterGroup(member.kind, member.color, rx, rz, sitting, sleeping, member.activity === "read", this.residentRoot, member.activity === "nap");
      if (!built) { next.delete(change.id); continue; }
      built.activity = member.activity;
      built.reaction = member.player?.reaction ?? null;
      built.sitting = sitting;
      const goal = { x: rx + cx, y: rz + cz, roomId: space.id };
      const changedPosition = oldPosition && (oldPosition.roomId !== goal.roomId || Math.hypot(oldPosition.x - goal.x, oldPosition.y - goal.y) > 0.02);
      const route = changedPosition ? residentRoute(world, oldPosition, goal) : null;
      const start = oldPosition ?? goal;
      built.currentRoomId = start.roomId;
      built.walk = route?.length ? { points: route, index: 0, goalRoomId: space.id } : null;
      const initial = changedPosition ? start : goal;
      built.group.position.set(initial.x - cx, built.baseY, initial.y - cz);
      built.worldPos.set(initial.x - cx, built.baseY + (PET_KINDS.has(member.kind) ? 0.34 : 0.48), initial.y - cz);
      built.group.rotation.y = 0;
      if (furniture) {
        const fx = space.x + (space.width * furniture.x) / 100 - cx;
        const fz = space.y + (space.height * furniture.y) / 100 - cz;
        const dx = fx - rx;
        const dz = fz - rz;
        built.group.rotation.y = !sitting && !sleeping && Math.hypot(dx, dz) > 0.01
          ? Math.atan2(dx, dz) : -(world.rotations?.[furniture.id] ?? 0) * Math.PI / 180;
      }
      built.finalRotation = built.group.rotation.y;
      if (built.walk) {
        built.group.rotation.x = 0;
        built.group.scale.setScalar(1);
      }
      applyCharacterMotion(built.group.userData.rig, { walking: Boolean(built.walk), sitting, sleeping, activity: member.activity, motion: false });
      this._tagPick(built.group, { type: "resident", id: member.id, roomId: built.currentRoomId });
      this.residentGroups.set(member.id, built);
    }
    this.residentVisuals = next;
    this.pickResidentTargets = [...this.residentRoot.children];
    this.renderer.shadowMap.needsUpdate = true;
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
    info.group.rotation.x = info.sleeping ? -Math.PI / 2 : 0;
    info.group.rotation.y = info.finalRotation;
    info.group.position.y = info.baseY;
    applyCharacterMotion(info.group.userData.rig, { sitting: info.sitting, sleeping: info.sleeping, activity: info.activity, motion: false });
    this.renderer.shadowMap.needsUpdate = true;
    return false;
  }
}
