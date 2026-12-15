import * as THREE from "../vendor/three.module.min.js";
import { planResidentUpdates } from "../resident-diff.js";
import { residentRoute } from "../resident-routing.js";
import { applyCharacterMotion } from "../character-motion.js";
import { CHARACTER_ASSETS } from "./asset-library.js";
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
  _disposeCharacterRig(group) {
    const mixer = group?.userData?.rig?.mixer;
    if (mixer) {
      mixer.stopAllAction();
      mixer.uncacheRoot(mixer.getRoot());
    }
  }

  _buildCharacterGroup(kind, color, x, z, sitting = false, sleeping = false, readingBook = false, parent = this.houseRoot, floorSleeping = false) {
    const g = new THREE.Group();
    const isPet = PET_KINDS.has(kind);
    const isHuman = kind.startsWith("person_");
    const baseY = sleeping ? (floorSleeping ? 0.1 : 0.28) : sitting ? (isPet ? 0.22 : 0.17) : 0.02;
    g.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet: isPet };
    g.position.set(x, baseY, z);
    if (sleeping) g.rotation.x = -Math.PI / 2;
    if (!sitting && !sleeping) {
      this._addShadowBlob(g, isPet ? 0.28 : 0.34, isPet ? 0.28 : 0.34, 0, 0, 0.56, -baseY + 0.004);
    }

    const accentColor = color || DEFAULT_ACCENTS[kind] || "#6c92b8";
    const assetChar = CHARACTER_ASSETS[kind]
      ? this.assets?.instantiateCharacter?.(kind, accentColor)
      : null;

    if (assetChar) {
      g.add(assetChar.meshGroup);
      g.userData.rig.mixer = assetChar.mixer;
      g.userData.rig.actions = assetChar.actions;
      g.userData.rig.family = assetChar.family;
    } else {
      if (CHARACTER_ASSETS[kind]) {
        g.userData.pendingCharacterAsset = { kind, color, sitting, sleeping, readingBook, floorSleeping };
      }
      const darkMat = kind === "robot" ? null : this._stdMat("#2d3b27", 0.35);
      const cheekMat = kind === "mori" || isHuman ? this._stdMat("#f39d89", 0.78) : null;

      if (kind === "mori") {
        const moriMat = this._stdMat(accentColor, 0.76);
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 16), moriMat);
        body.scale.set(1.0, 1.08, 0.95);
        body.position.y = 0.14;
        body.castShadow = true;
        g.add(body);
        for (const ex of [-0.045, 0.045]) {
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), darkMat);
          eye.position.set(ex, 0.16, 0.132);
          g.add(eye);
          g.userData.rig.eyes.push({ mesh: eye, x: ex });
          const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.019, 8, 8), cheekMat);
          cheek.scale.set(1.2, 0.7, 0.5);
          cheek.position.set(ex * 1.6, 0.13, 0.128);
          g.add(cheek);
        }
        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.01, 0.012, 0.085, 8),
          new THREE.MeshStandardMaterial({ color: "#5e8744", roughness: 0.7 })
        );
        stem.position.set(0, 0.31, 0);
        g.add(stem);
        for (const [lx, rot] of [[-0.042, 0.45], [0.042, -0.45]]) {
          const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), moriMat);
          leaf.scale.set(1.3, 0.38, 0.75);
          leaf.position.set(lx, 0.35, 0);
          leaf.rotation.z = rot;
          g.add(leaf);
          g.userData.rig.leaves.push({ mesh: leaf, baseRotZ: rot });
        }
        if (readingBook) {
          const cover = this._addBox(g, 0.17, 0.018, 0.12, 0, 0.1, 0.155, new THREE.MeshStandardMaterial({ color: "#4e779a", roughness: 0.7 }));
          cover.rotation.x = 0.48;
          const pages = this._addBox(g, 0.15, 0.016, 0.1, 0, 0.11, 0.16, new THREE.MeshStandardMaterial({ color: "#f7f1e3", roughness: 0.9 }));
          pages.rotation.x = 0.48;
        }
      } else if (isHuman) {
        const skinMat = this._stdMat("#f6d2b5", 0.8);
        const outfitMat = this._stdMat(accentColor, 0.84);
        const pantMat = this._stdMat(kind === "person_cozy" || kind === "person_relaxed" ? "#504b48" : "#3a4d66", 0.86);
        const hairMat = this._stdMat(kind === "person_cozy" ? "#5b3b2c" : "#2f2a28", 0.85);

        const legH = 0.15;
        for (const lx of [-0.04, 0.04]) {
          const hip = new THREE.Group();
          hip.position.set(lx, legH, 0);
          this._addBox(hip, 0.055, legH, 0.06, 0, -legH / 2, 0, pantMat);
          this._addBox(hip, 0.06, 0.03, 0.085, 0, -legH + 0.015, 0.012, this.kit.matMetalDark);
          g.add(hip);
          g.userData.rig.legs.push(hip);
        }
        const torsoY = legH + 0.095;
        const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.075, kind === "person_cozy" ? 0.095 : 0.082, 0.19, 14), outfitMat);
        torso.position.y = torsoY;
        torso.castShadow = true;
        g.add(torso);
        for (const ax of [-0.098, 0.098]) {
          const shoulder = new THREE.Group();
          shoulder.position.set(ax, torsoY + 0.08, 0);
          shoulder.rotation.z = ax < 0 ? 0.18 : -0.18;
          this._addBox(shoulder, 0.04, 0.14, 0.045, 0, -0.07, 0, outfitMat);
          g.add(shoulder);
          g.userData.rig.arms.push(shoulder);
        }
        const headY = torsoY + 0.175;
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.092, 16, 14), skinMat);
        head.position.y = headY;
        head.castShadow = true;
        g.add(head);
        const hair = new THREE.Mesh(new THREE.SphereGeometry(0.096, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat);
        hair.position.set(0, headY + 0.012, -0.008);
        g.add(hair);
        for (const ex of [-0.032, 0.032]) {
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), darkMat);
          eye.position.set(ex, headY - 0.005, 0.084);
          g.add(eye);
          g.userData.rig.eyes.push({ mesh: eye, x: ex });
          const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), cheekMat);
          cheek.scale.set(1.2, 0.65, 0.5);
          cheek.position.set(ex * 1.5, headY - 0.024, 0.08);
          g.add(cheek);
        }
      } else if (isPet) {
        const isCat = kind === "cat";
        const furMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.78 });
        const bellyMat = isCat ? null : new THREE.MeshStandardMaterial({ color: "#f6efe4", roughness: 0.85 });
        const body = new THREE.Mesh(new THREE.SphereGeometry(0.09, 14, 12), furMat);
        body.scale.set(0.88, 0.82, 1.28);
        body.position.set(0, 0.09, -0.015);
        body.castShadow = true;
        g.add(body);
        for (const [lx, lz] of [[-0.045, 0.055], [0.045, 0.055], [-0.045, -0.065], [0.045, -0.065]]) {
          const joint = new THREE.Group();
          joint.position.set(lx, 0.065, lz);
          this._addBox(joint, 0.032, 0.065, 0.032, 0, -0.032, 0, furMat);
          g.add(joint);
          g.userData.rig.legs.push(joint);
        }
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 12), furMat);
        head.position.set(0, 0.175, 0.082);
        head.castShadow = true;
        g.add(head);
        if (isCat || kind === "fox") {
          for (const ex of [-0.042, 0.042]) {
            const ear = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.052, 4), furMat);
            ear.position.set(ex, 0.245, 0.078);
            ear.rotation.z = ex < 0 ? 0.24 : -0.24;
            g.add(ear);
          }
        } else {
          const snout = new THREE.Mesh(new THREE.SphereGeometry(0.034, 10, 8), bellyMat);
          snout.scale.set(1.1, 0.82, 1.0);
          snout.position.set(0, 0.16, 0.142);
          g.add(snout);
          for (const ex of [-0.068, 0.068]) {
            const ear = this._addBox(g, 0.025, 0.072, 0.04, ex, 0.175, 0.078, new THREE.MeshStandardMaterial({ color: "#7a5338", roughness: 0.85 }));
            ear.rotation.z = ex < 0 ? 0.25 : -0.25;
          }
        }
        for (const ex of [-0.026, 0.026]) {
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.01, 8, 8), darkMat);
          eye.position.set(ex, 0.184, 0.146);
          g.add(eye);
          g.userData.rig.eyes.push({ mesh: eye, x: ex });
        }
        const nose = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), darkMat);
        nose.position.set(0, 0.16, isCat ? 0.151 : 0.175);
        g.add(nose);
        const tailPivot = new THREE.Group();
        tailPivot.position.set(0, 0.11, -0.115);
        const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.13, 8), furMat);
        tail.position.set(0, 0.055, -0.02);
        tail.rotation.x = isCat ? -0.45 : -0.65;
        tailPivot.add(tail);
        g.add(tailPivot);
        this.animatedTails.push({ pivot: tailPivot, phase: x * 1.7 + z, owner: g });
      } else {
        // robot
        const shellMat = new THREE.MeshStandardMaterial({ color: "#eff4f8", roughness: 0.32, metalness: 0.15 });
        const panelMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.45 });
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.21, 16), shellMat);
        base.position.y = 0.11;
        base.castShadow = true;
        g.add(base);
        const chest = this._addBox(g, 0.11, 0.08, 0.02, 0, 0.11, 0.095, panelMat);
        chest.castShadow = false;
        const head = this._addBox(g, 0.18, 0.13, 0.14, 0, 0.28, 0, shellMat);
        head.castShadow = true;
        this._addBox(g, 0.145, 0.075, 0.018, 0, 0.28, 0.07, new THREE.MeshStandardMaterial({ color: "#1d2733", roughness: 0.2 }), false, false);
        const eyeMat = new THREE.MeshBasicMaterial({ color: "#6ef0ff" });
        for (const ex of [-0.036, 0.036]) {
          const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), eyeMat);
          eye.position.set(ex, 0.282, 0.08);
          g.add(eye);
          g.userData.rig.eyes.push({ mesh: eye, x: ex });
        }
        this._addBox(g, 0.014, 0.06, 0.014, 0, 0.37, 0, this.kit.matMetalDark);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), new THREE.MeshBasicMaterial({ color: "#8ff2be" }));
        tip.position.set(0, 0.41, 0);
        g.add(tip);
      }
    }

    // A book stays visible in the static pose when motion is reduced.
    if (readingBook && kind !== "mori" && !isPet) {
      const book = new THREE.Group();
      book.position.set(0, assetChar ? 0.18 : kind === "robot" ? 0.16 : 0.14, assetChar ? 0.15 : 0.14);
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

  _onCharacterAssetReady(kind) {
    if (this._disposed) return;
    let upgraded = false;
    for (const [id, info] of this.residentGroups ?? []) {
      if (id === "mori") continue;
      const pending = info.group?.userData?.pendingCharacterAsset;
      if (!pending || pending.kind !== kind) continue;
      const pos = info.group.position.clone();
      const rotY = info.group.rotation.y;
      const rotX = info.group.rotation.x;
      const pick = info.group.userData.pick;
      const walk = info.walk;
      const currentRoomId = info.currentRoomId;
      const activity = info.activity;
      const reaction = info.reaction;
      const sitting = info.sitting;
      const finalRotation = info.finalRotation;
      const worldPos = info.worldPos.clone();

      this.residentRoot.remove(info.group);
      this._disposeCharacterRig(info.group);
      disposeObjectTree(info.group, this.sharedMaterials, this.sharedGeometries);
      this.animatedTails = this.animatedTails.filter((tail) => tail.owner !== info.group);

      const built = this._buildCharacterGroup(
        pending.kind,
        pending.color,
        pos.x,
        pos.z,
        pending.sitting,
        pending.sleeping,
        pending.readingBook,
        this.residentRoot,
        pending.floorSleeping
      );
      built.group.position.copy(pos);
      built.group.rotation.y = rotY;
      built.group.rotation.x = walk ? 0 : rotX;
      built.walk = walk;
      built.currentRoomId = currentRoomId;
      built.activity = activity;
      built.reaction = reaction;
      built.sitting = sitting;
      built.finalRotation = finalRotation;
      built.worldPos.copy(worldPos);
      applyCharacterMotion(built.group.userData.rig, {
        walking: Boolean(walk),
        sitting,
        sleeping: built.sleeping,
        activity,
        reaction,
        motion: false,
      });
      if (pick) this._tagPick(built.group, pick);
      this.residentGroups.set(id, built);
      upgraded = true;
    }
    if (upgraded) {
      this.pickResidentTargets = [...this.residentRoot.children];
      this.renderer.shadowMap.needsUpdate = true;
      this.onAssetUpgrade?.();
    }
  }

  _buildMori(x, z, sitting, sleeping = false, roomId = null) {
    const built = this._buildCharacterGroup("mori", "#98bd5e", x, z, sitting, sleeping, sitting);
    this.moriGroup = built.group;
    this.moriSleeping = sleeping;
    this.moriBaseY = built.baseY;
    this._tagPick(built.group, { type: "resident", id: "mori", isMori: true, roomId });
    this.pickPropTargets.push(built.group);
    this.residentGroups.set("mori", built);
  }

  setResidents(room, previousResidents = new Map()) {
    const world = room?.apartment;
    if (!world || !this.worldOrigin) return;
    this.moriReaction = room.resident?.player?.reaction ?? null;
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
        this._disposeCharacterRig(existing.group);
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
      this._tagPick(built.group, { type: "resident", id: member.id, isMori: false, roomId: built.currentRoomId });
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
