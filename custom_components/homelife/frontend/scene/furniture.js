import * as THREE from "../vendor/three.module.min.js";
import { rgbToHex } from "./shared.js";
import { addDoorLoad, buildBathtub, buildFurnitureModel } from "./furniture-models.js";
import { getFurnitureGlbModel, getPropGlbModel, mountGlbToFurnitureGroup } from "./model-contract.js";
import { syncPlanterPlants } from "./projects.js";
import { applySoil } from "./plant-soil.js";

// An optional turn from the normal working direction, including floor targets
// (coffee machine, counter and fridge) that have no fixed resident anchor.
const SIDE_ON_WORK = new Set(["washbasin", "coffee_machine", "kitchen_counter", "fridge",
  "drying_rack", "induction", "oven", "microwave", "toaster", "rice_cooker"]);

function fitFurnitureFootprint(group, width, depth, breezeGroup) {
  group.updateWorldMatrix(true, true);
  const inverse = group.matrixWorld.clone().invert();
  const transform = new THREE.Matrix4();
  const bounds = new THREE.Box3();
  const part = new THREE.Box3();
  // A piece whose parts move about (the cat wand) states the room it takes.
  const stated = group.userData.footprint;
  if (stated) bounds.copy(stated);
  else group.traverse((node) => {
    if (!node.isMesh || node.userData.floorShadow || node.parent === breezeGroup) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    transform.multiplyMatrices(inverse, node.matrixWorld);
    bounds.union(part.copy(node.isInstancedMesh ? node.boundingBox : node.geometry.boundingBox).applyMatrix4(transform));
  });
  if (bounds.isEmpty()) return;
  const halfWidth = Math.max(Math.abs(bounds.min.x), Math.abs(bounds.max.x));
  const halfDepth = Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z));
  group.scale.x = Math.min(group.scale.x, width / (2 * halfWidth));
  group.scale.z = Math.min(group.scale.z, depth / (2 * halfDepth));
}

export function syncAirConditioner(target, binding, lit) {
  const on = Boolean(binding && !["off", "unavailable", "unknown"].includes(binding.state));
  const warm = binding?.hvac_action === "heating" || (binding?.state === "heat" && binding.hvac_action !== "cooling");
  const { ledMat, breezeGroup, breezeMats } = target;
  ledMat.color.set(on ? (warm ? "#ffaa70" : "#74e4ff") : lit ? "#74e4ff" : "#89949e");
  ledMat.emissive.set(on ? (warm ? "#ff8845" : "#5cd8ff") : lit ? "#5cd8ff" : "#000000");
  ledMat.emissiveIntensity = on ? 1.2 : lit ? 0.9 : 0;
  if (breezeGroup) {
    breezeGroup.visible = on && !["idle", "off"].includes(binding.hvac_action);
    for (const mat of breezeMats) mat.color.set(warm ? "#ffba82" : "#9ceeff");
  }
}

export function bindingIndicatorColor(binding) {
  const state = binding.state;
  const active = ["on", "open", "opening", "unlocked", "playing", "cool", "heat", "heat_cool", "auto", "fan_only", "dry"].includes(state);
  const unavailable = state === "unavailable" || state === "unknown";
  return unavailable
    ? "#889098"
    : active
      ? rgbToHex(binding.rgb_color, "#8ce874")
      : "#7cb7e8";
}

function addCounterDetails(ctx, g, finish) {
  const steel = ctx.kit.matStainless;
  const hardware = ctx.kit.matMetalDark;
  // Inset toe kick, paired drawers and two cupboard doors.
  ctx._addBox(g, 1.0, 0.055, 0.014, 0, 0.029, 0.237, hardware);
  for (const [x, y, width, height] of [
    [-0.255, 0.18, 0.49, 0.22], [-0.255, 0.415, 0.49, 0.22],
    [0.129, 0.297, 0.237, 0.455], [0.38, 0.297, 0.237, 0.455],
  ]) {
    ctx._addRoundedBox(g, width, height, 0.018, x, y, 0.246, finish, 0.006);
    ctx._addRoundedBox(g, width * 0.39, 0.015, 0.017, x, y + height / 2 - 0.048, 0.262, hardware, 0.005);
  }
  // Lower lip on the extractor hood above the hob.
  ctx._addRoundedBox(g, 0.425, 0.025, 0.305, -0.28, 1.082, -0.04, hardware, 0.006);
  // Dark basin inside the metal rim and a downturned tap.
  ctx._addRoundedBox(g, 0.226, 0.005, 0.217, 0.24, 0.603, 0.014, ctx._stdMat("#647178", 0.4), 0.005);
  ctx._addRoundedBox(g, 0.03, 0.026, 0.13, 0.24, 0.735, -0.065, steel, 0.009);
  ctx._addBox(g, 0.026, 0.04, 0.026, 0.24, 0.71, -0.012, steel);
  const ring = new THREE.RingGeometry(0.045, 0.051, 20);
  const rim = ctx._stdMat("#9ca8b0", 0.48);
  for (const side of [-1, 1]) {
    const zone = new THREE.Mesh(ring, rim);
    zone.rotation.x = -Math.PI / 2;
    zone.position.set(-0.28 + side * 0.053, 0.604, side * 0.057);
    g.add(zone);
  }
}

export class SceneFurnitureMethods {
  _buildFurnitureItem(parent, kind, x, z, targetW, targetD, lit = true, ghost = false, lightColor = "#ffbe6f", binding = null) {
    let g;
    let liveTarget = null;
    if (kind === "plant") {
      g = this._addPottedPlant(parent, x, z, Math.min(1.1, Math.max(0.65, targetW * 1.6)), 0, ghost, false);
      g.userData.contacts = { soil: [0, 0.21, 0], leaf: [0, 0.35, 0.06] };
      g.userData.liveTarget = { kind: "plant_soil", setStage: (stage) => applySoil(this, g, stage) };
      applySoil(this, g, binding?.soil_stage);
    } else {
      g = new THREE.Group();
      g.position.set(x, 0, z);

      if (SIDE_ON_WORK.has(kind)) g.userData.viewYaw = Math.PI / 6;
      const modelBuilt = buildFurnitureModel(this, g, kind, targetW, targetD, { lit, ghost, lightColor });
      if (modelBuilt) {
        liveTarget = modelBuilt.liveTarget;
        g.userData.residentAnchor = modelBuilt.residentAnchor;
        if (modelBuilt.setScreenMode) g.userData.setScreenMode = modelBuilt.setScreenMode;
        if (modelBuilt.setBrewing) g.userData.setBrewing = modelBuilt.setBrewing;
        if (modelBuilt.setToiletState) g.userData.setToiletState = modelBuilt.setToiletState;
        if (modelBuilt.setShowering) g.userData.setShowering = modelBuilt.setShowering;
        if (modelBuilt.showerApproach) g.userData.showerApproach = modelBuilt.showerApproach;
        if (modelBuilt.setRunning) g.userData.setRunning = modelBuilt.setRunning;
        // Points a resident's hand reaches for (MOT-03), in the model's own frame.
        if (modelBuilt.contacts) g.userData.contacts = modelBuilt.contacts;
        if (modelBuilt.setCharging) g.userData.setCharging = modelBuilt.setCharging;
        if (modelBuilt.setLevel) g.userData.setLevel = modelBuilt.setLevel;
        if (modelBuilt.residentSeats) g.userData.residentSeats = modelBuilt.residentSeats;
        if (modelBuilt.sideAnchor) g.userData.sideAnchor = modelBuilt.sideAnchor;
      } else if (kind === "rug" || kind === "runner_rug") {
        const rugMat = new THREE.MeshStandardMaterial({
          map: kind === "runner_rug" ? this.kit.texRunnerRug : this.kit.texCreamRug,
          bumpMap: this.kit.detailMapsEnabled === false ? null : (this.kit.texRugBump ?? null),
          bumpScale: 0.008,
          roughness: 0.95,
        });
        this.kit.syncDynamicMaterial?.(rugMat);
        this._addBox(
          g,
          targetW,
          0.016,
          targetD,
          0,
          0.008,
          0,
          rugMat,
          false,
          true
        );
      } else if (kind === "kitchen_counter") {
        if (!ghost) this._addShadowBlob(g, 1.12, 0.58, 0, 0, 0.62);
        g.userData.contacts = { drainer: [0, 0.61, 0.19], induction: [-0.227, 0.604, 0.057], sink: [0.24, 0.6, 0.1], front: 0.27 };
        const finish = this._stdMat("#9c9186", 0.8);
        this._addRoundedBox(g, 1.04, 0.54, 0.48, 0, 0.27, 0, finish, 0.026);
        this._addRoundedBox(g, 1.08, 0.05, 0.52, 0, 0.565, 0, this._stdMat("#f3efe8", 0.46), 0.018);
        this._addRoundedBox(g, 0.26, 0.015, 0.28, -0.28, 0.595, 0, this.kit.matMetalDark, 0.008);
        this._addRoundedBox(g, 0.26, 0.015, 0.28, 0.24, 0.595, 0, this.kit.matStainless, 0.008);
        this._addBox(g, 0.03, 0.15, 0.03, 0.24, 0.67, -0.11, this.kit.matStainless);
        this._addRoundedBox(g, 0.42, 0.16, 0.3, -0.28, 1.15, -0.04, this.kit.matStainless, 0.025);
        const detailed = this.quality !== "low";
        if (detailed) addCounterDetails(this, g, finish);
        if (!ghost) {
          const lamp = this._addPracticalLamp(g, detailed ? -0.28 : 0, detailed ? 1.065 : 1.0, -0.05, "#ffcf8c", 1.45, 3.6, 0.04, lit, 1);
          liveTarget = { kind: "practical_lamp", ...lamp, defaultColor: "#ffcf8c" };
        }
        g.scale.set(targetW / 1.1, 1, targetD / 0.54);
      } else if (kind === "fridge") {
        if (!ghost) this._addShadowBlob(g, 0.58, 0.54, 0, 0, 0.68);
        this._addRoundedBox(g, 0.52, 1.2, 0.48, 0, 0.6, 0, this.kit.matStainless, 0.045);
        this._addBox(g, 0.525, 0.02, 0.485, 0, 0.72, 0, this.kit.matMetalDark);
        this._addRoundedBox(g, 0.025, 0.32, 0.025, 0.19, 0.94, 0.248, this.kit.matMetalDark, 0.008);
        const door = new THREE.Group();
        door.position.set(-0.25, 0.25, 0.24);
        g.add(door);
        this._addRoundedBox(door, 0.51, 0.46, 0.034, 0.25, 0, 0, this.kit.matStainless, 0.016);
        this._addRoundedBox(door, 0.025, 0.24, 0.025, 0.44, 0.078, 0.032, this.kit.matMetalDark, 0.008);
        this._addBox(g, 0.45, 0.39, 0.009, 0, 0.25, 0.241, this._stdMat("#d4e6eb", 0.6));
        // A shallow door bin moves with the handle. The bound sensor still owns the glow.
        this._addBox(door, 0.29, 0.018, 0.095, 0.32, 0.044, -0.054, this.kit.matStainless);
        g.userData.contacts = { fridge: { door, handle: [0.44, 0.15, 0.032], inside: [0.415, 0.104, -0.074] } };
        // Beside the swing of the door, on the side it opens from. Mori and the robot, broader and
        // shorter, stand farther out and face in past the door's edge.
        g.userData.sideAnchor = { x: 0.27, y: 0, z: 0.55, yaw: -1.4, small: { x: 0.32, y: 0, z: 0.6, yaw: -3 } };
        if (this.quality !== "low") {
          this._addRoundedBox(g, 0.135, 0.052, 0.012, -0.115, 1.085, 0.24, this.kit.matMetalDark, 0.006);
          this._addBox(g, 0.068, 0.009, 0.004, -0.132, 1.085, 0.247, this.kit.matStainless, false);
          this._addBox(g, 0.44, 0.042, 0.012, 0, 0.034, 0.237, this.kit.matMetalDark);
        }
        // A warm light spills from the front while the bound door sensor says it is open.
        const glowMat = new THREE.MeshBasicMaterial({ color: "#fff1c4", transparent: true, opacity: 0.55, depthWrite: false });
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.9), glowMat);
        glow.position.set(0, 0.62, 0.26);
        glow.visible = false;
        g.add(glow);
        liveTarget = { kind: "fridge", glow };
        g.scale.set(targetW / 0.56, 1, targetD / 0.52);
      } else if (kind === "bathtub") {
        g.userData.residentAnchor = { x: 0, y: 0.13, z: -0.06, yaw: Math.PI / 2 };
        buildBathtub(this, g, ghost);
        g.scale.set(targetW / 0.98, 1, targetD / 0.8);
      } else if (kind === "tv") {
        if (!ghost) this._addShadowBlob(g, 1.02, 0.44, 0, 0, 0.6);
        this._addRoundedBox(g, 0.96, 0.34, 0.34, 0, 0.17, 0, this.kit.matWoodLight, 0.028);
        this._addBox(g, 0.06, 0.1, 0.06, 0, 0.39, -0.04, this.kit.matMetalDark);
        this._addRoundedBox(g, 0.86, 0.48, 0.035, 0, 0.64, -0.04, this.kit.matMetalDark, 0.014);
        g.userData.tvCenter = [0, 0.64, -0.018];
        const tvActive = Boolean(binding && ["on", "playing", "paused"].includes(binding.state));
        const screenMat = new THREE.MeshStandardMaterial({
          color: tvActive ? "#356c9c" : "#1c2430",
          emissive: tvActive ? "#5aa4e6" : lit ? "#2c4664" : "#000000",
          emissiveIntensity: tvActive ? 1.1 : lit ? 0.55 : 0,
          roughness: 0.25,
        });
        this._addBox(g, 0.8, 0.42, 0.01, 0, 0.64, -0.018, screenMat, false, false);
        // A virtual game overlay never changes the linked screen material or HA state.
        const game = new THREE.Group();
        this._addBox(game, 0.8, 0.42, 0.006, 0, 0.64, -0.008, this._stdMat("#224364", 0.8));
        for (const side of [-1, 1]) {
          this._addBox(game, 0.023, 0.13, 0.008, side * 0.33, 0.64, 0, this._stdMat(side < 0 ? "#63e4e2" : "#ff9566", 0.6));
        }
        this._addBox(game, 0.04, 0.04, 0.008, 0, 0.64, 0, this._stdMat("#ffdf83", 0.6));
        game.visible = false;
        g.add(game);
        g.userData.game = game;
        liveTarget = { kind: "tv", screenMat };
        g.scale.set(targetW / 1.0, 1, targetD / 0.4);
      } else if (kind === "air_conditioner" || kind === "wall_air_conditioner") {
        const wall = kind === "wall_air_conditioner";
        if (wall) {
          const bodyMat = this._stdMat("#f7f8f8", 0.42);
          this._addRoundedBox(g, 0.94, 0.29, 0.22, 0, 1.32, -0.05, bodyMat, 0.045);
          this._addRoundedBox(g, 0.83, 0.065, 0.025, 0, 1.235, 0.054, this.kit.matMetalDark, 0.012);
          this._addRoundedBox(g, 0.8, 0.018, 0.05, 0, 1.217, 0.07, bodyMat, 0.007);
          for (let i = 0; i < 3; i++) {
            this._addBox(g, 0.72, 0.006, 0.011, 0, 1.465, -0.09 + i * 0.03, this.kit.matStainless);
          }
        } else {
          if (!ghost) this._addShadowBlob(g, 0.44, 0.4, 0, 0, 0.58);
          const bodyMat = this._stdMat("#f4f6f8", 0.42);
          this._addRoundedBox(g, 0.34, 1.24, 0.28, 0, 0.62, 0, bodyMat, 0.045);
          this._addRoundedBox(g, 0.24, 0.44, 0.02, 0, 0.9, 0.14, this._stdMat("#36404a", 0.5), 0.012);
        }
        const ledMat = new THREE.MeshStandardMaterial();
        this._addBox(g, 0.05, 0.02, 0.01, wall ? 0.35 : 0.08, wall ? 1.32 : 0.56, wall ? 0.061 : 0.145, ledMat, false, false);
        let breezeGroup = null;
        const breezeMats = [];
        if (!ghost) {
          breezeGroup = new THREE.Group();
          const ribbonGeo = this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(0.2, 0.03);
          for (let i = 0; i < 3; i++) {
            const bMat = new THREE.MeshBasicMaterial({
              transparent: true,
              opacity: 0.55,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const ribbon = new THREE.Mesh(ribbonGeo, bMat);
            if (this.pool) ribbon.scale.set(0.2, 0.03, 1);
            if (wall) ribbon.position.set((i - 1) * 0.25, 1.16 - i * 0.045, 0.2 + i * 0.08);
            else ribbon.position.set(0, 0.85 + i * 0.09, 0.2 + i * 0.08);
            breezeGroup.add(ribbon);
            breezeMats.push(bMat);
            this.breezeFX.push({ mesh: ribbon, mat: bMat, baseZ: 0.2 + i * 0.08, phase: i * 1.3 });
          }
          g.add(breezeGroup);
        }
        liveTarget = { kind: "air_conditioner", ledMat, breezeGroup, breezeMats };
        syncAirConditioner(liveTarget, binding, lit);
        if (wall) g.scale.set(targetW / 0.96, 1, targetD / 0.32);
        else g.scale.set(targetW / 0.38, 1, targetD / 0.32);
      } else if (kind === "air_purifier") {
        if (!ghost) this._addShadowBlob(g, 0.42, 0.42, 0, 0, 0.55);
        const cyl = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.17, 0.56, 18),
          this._stdMat("#f3f5f6", 0.48)
        );
        cyl.position.y = 0.28;
        cyl.castShadow = true;
        g.add(cyl);
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.166, 0.172, 0.18, 18),
          this._stdMat("#4e565e", 0.72)
        );
        band.position.y = 0.16;
        g.add(band);
        const purOn = Boolean(binding && ["on", "auto", "fan_only"].includes(binding.state));
        const topRingMat = new THREE.MeshStandardMaterial({
          color: purOn ? "#8ff2be" : "#2d333b",
          emissive: purOn ? "#55db98" : "#000000",
          emissiveIntensity: purOn ? 0.9 : 0,
          roughness: 0.45,
        });
        const topRing = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.02, 16), topRingMat);
        topRing.position.y = 0.565;
        g.add(topRing);
        let breezeGroup = null;
        if (!ghost) {
          breezeGroup = new THREE.Group();
          breezeGroup.visible = purOn;
          const bMat = new THREE.MeshBasicMaterial({
            color: "#b4ffe0",
            transparent: true,
            opacity: 0.5,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const ring = new THREE.Mesh(new THREE.RingGeometry(0.08, 0.12, 18), bMat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.63;
          breezeGroup.add(ring);
          g.add(breezeGroup);
          this.breezeFX.push({ mesh: ring, mat: bMat, baseY: 0.63, vertical: true, phase: 0.4 });
        }
        liveTarget = { kind: "air_purifier", topRingMat, breezeGroup };
        g.scale.set(targetW / 0.38, 1, targetD / 0.38);
      } else if (kind === "washer") {
        g.userData.residentAnchor = { x: 0, y: 0, z: 0.54, yaw: Math.PI };
        if (!ghost) this._addShadowBlob(g, 0.62, 0.58, 0, 0, 0.62);
        this._addRoundedBox(g, 0.54, 0.68, 0.52, 0, 0.34, 0, this._stdMat("#f2f4f5", 0.45), 0.045);
        const rim = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.16, 0.04, 18),
          this.kit.matStainless
        );
        rim.rotation.x = Math.PI / 2;
        rim.position.set(-0.16, 0, 0);
        // The door swings on its right edge. Behind it is the dark drum and what was put in (ACT-25).
        const door = new THREE.Group();
        door.position.set(0.16, 0.31, 0.26);
        door.add(rim);
        g.add(door);
        const drum = new THREE.Mesh(new THREE.CircleGeometry(0.13, 20), this._stdMat("#26303a", 0.9));
        drum.position.set(0, 0.31, 0.2615);
        g.add(drum);
        const pile = addDoorLoad(this, g, 0.29, 0.262, 0.11);
        for (const cloth of pile.children) cloth.scale.z = 0.25;
        g.userData.contacts = { glass: [0, 0.31, 0.29], washer: { model: g, door, pile, drum: [0, 0.31, 0.27], knob: [-0.29, 0, 0.03] } };
        // The door glass tints, a status light glows and a load shows while a bound cycle runs.
        const glassMat = new THREE.MeshStandardMaterial({ color: "#283542", emissive: "#000000", emissiveIntensity: 0, roughness: 0.2 });
        const glassDoor = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.05, 16), glassMat);
        glassDoor.rotation.x = Math.PI / 2;
        glassDoor.position.set(-0.16, 0, 0.005);
        door.add(glassDoor);
        this._addBox(g, 0.46, 0.08, 0.02, 0, 0.59, 0.265, this.kit.matMetalDark);
        const ledMat = new THREE.MeshStandardMaterial({ color: "#89949e", emissive: "#000000", emissiveIntensity: 0, roughness: 0.4 });
        this._addBox(g, 0.05, 0.016, 0.01, 0.17, 0.59, 0.277, ledMat, false, false);
        const load = addDoorLoad(this, g, 0.31, 0.294, 0.11);
        g.userData.contacts.washer.load = load;
        liveTarget = { kind: "appliance", ledMat, glassMat, load, rotatingLoad: true };
        g.scale.set(targetW / 0.58, 1, targetD / 0.56);
      }
      parent.add(g);
    }

    fitFurnitureFootprint(g, targetW, targetD, liveTarget?.breezeGroup);
    if (ghost) {
      g.traverse((obj) => {
        if (!obj.isMesh) return;
        const oldMats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of oldMats) {
          if (!this.sharedMaterials.has(m)) m.dispose();
        }
        obj.material = new THREE.MeshStandardMaterial({
          color: "#b6eb7a",
          emissive: "#7ec84b",
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.72,
          roughness: 0.5,
          depthWrite: false,
        });
        obj.castShadow = false;
        obj.receiveShadow = false;
      });
    } else if (liveTarget) {
      g.userData.liveTarget = liveTarget;
    }
    const glbConfig = this._getFurnitureGlbConfig(kind);
    if (glbConfig) {
      this._attachGlbModel(g, glbConfig, { targetW, targetD, ghost });
    }
    return g;
  }

  _getFurnitureGlbConfig(kind) {
    if (this._glbModelOverrides?.has(kind)) {
      return this._glbModelOverrides.get(kind);
    }
    return getFurnitureGlbModel(kind) ?? getPropGlbModel(kind);
  }

  _attachGlbModel(group, config, { targetW, targetD, ghost }) {
    if (!config?.path || !this.assets?.loadModel) return;
    let mounted = false;
    const mount = (record) => {
      if (mounted || this._disposed || !group.parent) return;
      mounted = true;
      mountGlbToFurnitureGroup(this, group, record, {
        ...config,
        targetW,
        targetD,
        ghost,
      });
      syncPlanterPlants(group);
      if (group.userData.soilStage) applySoil(this, group, group.userData.soilStage);
    };
    const fail = () => {
      if (this._disposed) return;
      group.userData.glbFallback = true;
    };
    const cached = this.assets.loadModel(config.path, {
      onLoad: mount,
      onError: fail,
    });
    if (cached && !mounted) mount(cached);
  }

  _addBindingIndicator(parent, x, y, z, binding, key = null) {
    if (!binding) return null;
    const color = bindingIndicatorColor(binding);
    const mat = new THREE.MeshBasicMaterial({ color });
    const orb = new THREE.Mesh(
      this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(0.038, 10, 8),
      mat
    );
    if (this.pool) orb.scale.setScalar(0.038);
    orb.position.set(x, y, z);
    orb.userData.preserveOnGlbSwap = true;
    parent.add(orb);
    const entry = { orb, mat, parent, x, y, z };
    if (key) this.bindingIndicators?.set(key, entry);
    return entry;
  }

  _buildBedroomSimProps(world, room, home, byId, cx, cz) {
    if (!home) return;
    const ox = home.x - cx;
    const oz = home.y - cz;
    const desk = (world.furniture ?? []).find((item) => item.room_id === home.id && item.kind === "desk");
    const lampOn = room.lamp?.state === "on";
    const hasCustomPos = Array.isArray(room.lamp?.position) && room.lamp.position.length === 2;
    // A lamp nobody has placed stands by the desk of its room, which a split may change.
    const lampSpace = byId.get(room.lamp?.room_id) || home;
    const lampDesk = lampSpace === home ? desk : (world.furniture ?? []).find((item) => item.room_id === lampSpace.id && item.kind === "desk");

    if (!room.lamp?.hidden && (hasCustomPos || lampDesk || room.lamp?.entity_id || room.onboarding?.state !== "done")) {
      const onDesk = !hasCustomPos && Boolean(lampDesk);
      const lx = hasCustomPos
        ? lampSpace.x - cx + (lampSpace.width * room.lamp.position[0]) / 100
        : lampSpace.x - cx + (lampDesk ? (lampSpace.width * lampDesk.x) / 100 - 0.24 : lampSpace.width * 0.24);
      const lz = hasCustomPos
        ? lampSpace.y - cz + (lampSpace.height * room.lamp.position[1]) / 100
        : lampSpace.y - cz + (lampDesk ? (lampSpace.height * lampDesk.y) / 100 : lampSpace.height * 0.2);
      const lampGroup = new THREE.Group();
      lampGroup.position.set(lx, onDesk ? 0.5 : 0, lz);
      if (!onDesk) this._addShadowBlob(lampGroup, 0.28, 0.28, 0, 0, 0.5);
      this._addBox(lampGroup, 0.08, onDesk ? 0.1 : 0.48, 0.08, 0, onDesk ? 0.05 : 0.24, 0, this.kit.matWoodMid);
      const lamp = this._addPracticalLamp(lampGroup, 0, onDesk ? 0.13 : 0.52, 0, "#ffbe6f", 2.0, 4.4, 0.105, lampOn, 2);
      if (!room.lamp?.entity_id || room.onboarding?.state !== "done") {
        this.lampPulseMat = new THREE.MeshBasicMaterial({
          color: "#ffd875", transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false,
        });
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.145, 22), this.lampPulseMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.008;
        lampGroup.add(ring);
      }
      const lampHit = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 8, 8),
        this._hitMat()
      );
      lampHit.position.y = onDesk ? 0.13 : 0.45;
      lampGroup.add(lampHit);
      this.houseRoot.add(lampGroup);
      this.lampGroup = lampGroup;
      this.lampLiveTarget = lamp;
      this.pickPropTargets.push(this._tagPick(lampGroup, { type: "lamp", roomId: lampSpace.id }));
    }

    // One book per trace, where its resident left it; a plain book stays on the desk otherwise.
    const furniture = world.furniture ?? [];
    const books = (room.traces ?? []).map((trace) => ({ trace, piece: furniture.find((item) => item.id === trace.furniture_id) ?? desk }));
    if (desk && !books.some(({ piece }) => piece?.id === desk.id)) books.push({ trace: null, piece: desk });
    for (const { trace, piece } of books) {
      const space = piece && byId.get(piece.room_id);
      if (!space) continue;
      const seat = piece.kind === "chair" || piece.kind === "sofa";
      const bx = space.x - cx + (space.width * piece.x) / 100 + (seat ? 0.18 : 0.02);
      const bz = space.y - cz + (space.height * piece.y) / 100 + 0.06;
      const by = seat ? 0.26 : piece.kind === "desk" ? 0.505 : 0.02;
      const bookGroup = new THREE.Group();
      bookGroup.position.set(bx, by, bz);
      this._addRoundedBox(bookGroup, 0.19, 0.026, 0.14, 0, 0.013, 0, this._stdMat("#b66439", 0.78), 0.008);
      this._addRoundedBox(bookGroup, 0.165, 0.028, 0.115, 0, 0.018, 0, this._stdMat("#faf4e5", 0.9), 0.006);
      this._addBox(bookGroup, 0.012, 0.032, 0.125, 0, 0.02, 0, this._stdMat("#d65848", 0.65));
      if (trace) {
        const bookGlow = new THREE.Mesh(
          new THREE.RingGeometry(0.11, 0.15, 20),
          new THREE.MeshBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false })
        );
        bookGlow.rotation.x = -Math.PI / 2;
        bookGlow.position.y = 0.004;
        bookGroup.add(bookGlow);
      }
      this._addBox(bookGroup, 0.32, 0.26, 0.28, 0, 0.08, 0, this._hitMat(), false, false);
      this.houseRoot.add(bookGroup);
      if (!trace) this.furnitureGroups?.get(piece.id)?.group.userData.deskItems?.push(bookGroup);
      this.pickPropTargets.push(this._tagPick(bookGroup, { type: "book", residentId: trace?.resident_id ?? null, roomId: space.id }));
      if (trace) this.bookWorldPos.set(trace.resident_id, new THREE.Vector3(bx, by + 0.16, bz));
    }
  }
}
