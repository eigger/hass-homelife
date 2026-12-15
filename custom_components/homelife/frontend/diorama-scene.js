import * as THREE from "./vendor/three.module.min.js";
import { createMaterialKit, makeRoundedPlateGeo, makeSkyTexture } from "./diorama-materials.js";
import { shouldCutWall } from "./camera-walls.js";
import { planResidentUpdates } from "./resident-diff.js";
import { residentRoute } from "./resident-routing.js";
import { shadowRefreshDue } from "./render-policy.js";
import { applyCharacterMotion } from "./character-motion.js";
import { WALL_COLORS, applyFurnitureFinish, sharedWallMaterials } from "./interior-finishes.js";

const WALL_T = 0.14;
const WALL_H = 1.54;
const MID_H = 0.54;
const CAP_H = 0.045;
const CURB_H = 0.14;
const YARD_Y = -0.13;

const WEATHER_THEMES = {
  day: {
    skyTop: "#6ca6d4",
    skyBottom: "#d6eaf6",
    hemiSky: "#e9f6ff",
    hemiGround: "#98846c",
    hemiInt: 1.08,
    dirColor: "#fff2d4",
    dirInt: 1.5,
    dirPos: [-6.5, 8.2, 4.5],
    turfColor: "#7bb553",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#dfd7c9",
    practicalScale: 0.9,
  },
  cloud: {
    skyTop: "#75889b",
    skyBottom: "#c1ced9",
    hemiSky: "#cedae5",
    hemiGround: "#7a7470",
    hemiInt: 1.06,
    dirColor: "#e6eef5",
    dirInt: 0.88,
    dirPos: [-4.5, 8.0, 5.2],
    turfColor: "#699750",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#d1cbc0",
    practicalScale: 0.92,
  },
  rain: {
    skyTop: "#4f647c",
    skyBottom: "#7b91a8",
    hemiSky: "#99b4cf",
    hemiGround: "#62616a",
    hemiInt: 0.98,
    dirColor: "#bed4ea",
    dirInt: 0.72,
    dirPos: [-4.5, 7.5, 5.0],
    turfColor: "#4b7447",
    turfRough: 0.28,
    turfMetal: 0.08,
    stoneColor: "#8b97a0",
    practicalScale: 1.12,
  },
  snow: {
    skyTop: "#7d96ae",
    skyBottom: "#d6e4f0",
    hemiSky: "#e8f2fc",
    hemiGround: "#838e99",
    hemiInt: 1.06,
    dirColor: "#f0f7ff",
    dirInt: 0.92,
    dirPos: [-5.0, 7.5, 5.0],
    turfColor: "#edf5fc",
    turfRough: 0.86,
    turfMetal: 0.0,
    stoneColor: "#e6eef6",
    practicalScale: 1.04,
  },
  fog: {
    skyTop: "#9aa9b4",
    skyBottom: "#dce3e8",
    hemiSky: "#d7e0e6",
    hemiGround: "#7b8288",
    hemiInt: 1.02,
    dirColor: "#e8eef2",
    dirInt: 0.76,
    dirPos: [-4.0, 7.8, 4.5],
    turfColor: "#6b8f5c",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#cbc8c0",
    practicalScale: 0.98,
  },
  night: {
    skyTop: "#152038",
    skyBottom: "#314464",
    hemiSky: "#445c88",
    hemiGround: "#292832",
    hemiInt: 0.6,
    dirColor: "#9ab4e8",
    dirInt: 0.42,
    dirPos: [5.5, 7.2, -4.0],
    turfColor: "#2a4541",
    turfRough: 0.82,
    turfMetal: 0.0,
    stoneColor: "#6f7782",
    practicalScale: 1.32,
  },
  neutral: {
    skyTop: "#778ba0",
    skyBottom: "#c1ccd6",
    hemiSky: "#cfdbe6",
    hemiGround: "#7b7773",
    hemiInt: 1.03,
    dirColor: "#eff4f8",
    dirInt: 0.95,
    dirPos: [-5.0, 8.0, 5.0],
    turfColor: "#6d9d52",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#d6cfc2",
    practicalScale: 0.95,
  },
};

export function weatherScene(condition) {
  if (["rainy", "pouring", "lightning-rainy", "hail", "snowy-rainy"].includes(condition)) {
    return { sky: "rain", motion: condition === "hail" ? "snow" : "rain", heavy: condition === "pouring" };
  }
  if (condition === "snowy") return { sky: "snow", motion: "snow" };
  if (condition === "clear-night") return { sky: "night", motion: "night" };
  if (condition === "fog") return { sky: "fog" };
  if (condition === "sunny") return { sky: "day", motion: "day" };
  if (["cloudy", "partlycloudy", "windy", "windy-variant", "lightning"].includes(condition)) {
    return { sky: "cloud", motion: "cloud" };
  }
  return { sky: "neutral" };
}

function rgbToHex(rgb, fallback = "#ffbe6f") {
  if (!Array.isArray(rgb) || rgb.length < 3) return fallback;
  return `#${rgb.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}

function disposeObjectTree(root, sharedMaterials) {
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (!sharedMaterials.has(mat)) mat.dispose();
      }
    }
  });
}

function edgesFor(spaces) {
  const edges = new Map();
  for (const room of spaces) {
    const { x, y, width, height } = room;
    for (const [axis, fixed, start, length, rear] of [
      ["horizontal", y, x, width, true],
      ["horizontal", y + height, x, width, false],
      ["vertical", x, y, height, true],
      ["vertical", x + width, y, height, false],
    ]) {
      for (let index = 0; index < length; index++) {
        const along = start + index;
        const key = `${axis},${fixed},${along}`;
        const existing = edges.get(key);
        if (existing) existing.shared = true;
        else edges.set(key, { axis, fixed, along, rear, index, room, shared: false });
      }
    }
  }
  for (const edge of edges.values()) {
    if (edge.shared) continue;
    if (edge.axis === "horizontal" && edge.rear) {
      edge.occluded = spaces.some((s) => s.y < edge.fixed && s.x + s.width > edge.along - 0.5);
    } else if (edge.axis === "vertical") {
      edge.occluded = spaces.some((s) =>
        edge.rear
          ? s.x < edge.fixed && s.y + s.height > edge.along - 0.5
          : s.x >= edge.fixed && s.y + s.height > edge.along - 0.5
      );
    }
  }
  return [...edges.values()];
}

function wallCellOf(space, side, offset) {
  if (side === "north") return { axis: "horizontal", fixed: space.y, along: space.x + offset, rear: true };
  if (side === "south") return { axis: "horizontal", fixed: space.y + space.height, along: space.x + offset, rear: false };
  if (side === "west") return { axis: "vertical", fixed: space.x, along: space.y + offset, rear: true };
  return { axis: "vertical", fixed: space.x + space.width, along: space.y + offset, rear: false };
}

function doorKeyOf(door) {
  return `${door.axis},${Number(door.x).toFixed(2)},${Number(door.y).toFixed(2)}`;
}

function findVisibleMoriSpot(room, apartment) {
  const byId = new Map(apartment.spaces.map((s) => [s.id, s]));
  const home = byId.get(room.id);
  const visit = room.resident.visit;
  const visiting = visit && visit.phase !== "out" ? byId.get(visit.room_id) : null;
  if (!visiting) {
    if (!home) return { x: 1.5, y: 1.5, sitting: false };
    const [rx, ry] = room.resident.position ?? [47, 67];
    return {
      x: home.x + (home.width * rx) / 100,
      y: home.y + (home.height * ry) / 100,
      sitting: room.resident.activity === "chair" || room.resident.activity === "desk",
      room: home,
    };
  }
  const obstacles = (apartment.furniture ?? []).filter(
    (f) => f.room_id === visiting.id && f.kind !== "rug" && apartment.furniture_sizes?.[f.kind]
  );
  const candidates = [[50, 76], [28, 72], [72, 72], [50, 50], [30, 48], [72, 48]];
  for (const [cx, cy] of candidates) {
    const blocked = obstacles.some((f) => {
      const [fw, fd] = apartment.furniture_sizes[f.kind];
      return Math.abs(cx - f.x) < fw * 0.52 + 8 && Math.abs(cy - f.y) < fd * 0.52 + 8;
    });
    if (!blocked) {
      return {
        x: visiting.x + (visiting.width * cx) / 100,
        y: visiting.y + (visiting.height * cy) / 100,
        sitting: false,
        room: visiting,
      };
    }
  }
  return { x: visiting.x + visiting.width * 0.5, y: visiting.y + visiting.height * 0.72, sitting: false, room: visiting };
}

export class Diorama3DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.autoCutaway = true;
    this.quality = "balanced";
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1.6, 0.1, 80);
    this.kit = createMaterialKit();
    this.finishMaterials = [];
    this.sharedMaterials = new Set([
      this.kit.matOakFloor, this.kit.matLivingFloor, this.kit.matHallFloor,
      this.kit.matKitchenFloor, this.kit.matBathFloor, this.kit.matBalconyFloor,
      this.kit.matPlaster, this.kit.matWallCap, this.kit.matCurb, this.kit.matSlab,
      this.kit.matTurf, this.kit.matPlinth, this.kit.matPlinthTrim,
      this.kit.matSteppingStone, this.kit.matWoodLight, this.kit.matWoodMid,
      this.kit.matMetalDark, this.kit.matStainless, this.kit.matSnow, this.kit.matGlass,
    ]);

    this.hemiLight = new THREE.HemisphereLight("#cfe0ee", "#6d747c", 1.0);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight("#eff4f8", 0.95);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(2048, 2048);
    this.dirLight.shadow.camera.near = 1;
    this.dirLight.shadow.camera.far = 28;
    this.dirLight.shadow.camera.left = -8.5;
    this.dirLight.shadow.camera.right = 8.5;
    this.dirLight.shadow.camera.top = 7.5;
    this.dirLight.shadow.camera.bottom = -7.5;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.02;
    this.scene.add(this.dirLight);

    this.studioGround = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.ShadowMaterial({ opacity: 0.22 })
    );
    this.studioGround.rotation.x = -Math.PI / 2;
    this.studioGround.position.y = -0.606;
    this.studioGround.receiveShadow = true;
    this.scene.add(this.studioGround);

    this.houseRoot = new THREE.Group();
    this.residentRoot = new THREE.Group();
    this.residentVisuals = new Map();
    this.pickResidentTargets = [];
    this.draftGroup = new THREE.Group();
    this.previewGroup = new THREE.Group();
    this.openingSlotsGroup = new THREE.Group();
    this.skyFxGroup = new THREE.Group();
    this.weatherFxGroup = new THREE.Group();
    this.scene.add(
      this.houseRoot,
      this.residentRoot,
      this.draftGroup,
      this.previewGroup,
      this.openingSlotsGroup,
      this.skyFxGroup,
      this.weatherFxGroup
    );

    this.interactiveFloors = [];
    this.pickWallSlotTargets = [];
    this.pickDraftTargets = [];
    this.pickFixtureTargets = [];
    this.pickPropTargets = [];
    this.pickOpeningTargets = [];
    this.pickFurnitureTargets = [];
    this.fixtureGroups = new Map();
    this.furnitureGroups = new Map();
    this.openingGroups = new Map();
    this.doorGroups = new Map();
    this.residentGroups = new Map();
    this.spacesById = new Map();
    this.allDoorsList = [];
    this.allOpeningsList = [];
    this.worldOrigin = { cx: 0, cz: 0 };
    this.practicalLights = [];
    this.emissiveBulbs = [];
    this.exteriorSconces = [];
    this.flowerMeshes = [];
    this.gardenBushes = [];
    this.splashInstances = [];
    this.sunbeams = [];
    this.breezeFX = [];
    this.animatedTails = [];
    this.cloudMeshes = [];
    this.cloudMats = [];
    this.fireflies = [];

    this.bounds = { width: 9.2, depth: 5.8, baseZ: -0.1 };
    this.layoutBoundsSignature = null;
    this.hasFramed = false;
    this.defaultRadius = 13.4;
    this.targetTheta = 0;
    this.targetPhi = 0.86;
    this.targetRadius = 13.4;
    this.theta = 0;
    this.phi = 0.86;
    this.radius = 13.4;
    this.lookTarget = new THREE.Vector3(0, 0.24, -0.08);
    this.targetLookTarget = new THREE.Vector3(0, 0.24, -0.08);
    this.focusedRoomId = null;
    this.isTopView = false;
    this.savedCamera = null;
    this.skyTexture = null;
    this.weather = weatherScene();
    this.season = "spring";
    this.selectedRoomId = null;
    this.selectedLightId = null;
    this.selectedLamp = false;
    this.editMode = false;
    this.selectedItemId = null;
    this.selectedOpeningId = null;
    this.selectedDoorKey = null;
    this.activeDraft = null;
    this.hiddenDraftTarget = null;
    this.hiddenOpeningTarget = null;
    this.activeOpeningIgnore = null;
    this.lampGroup = null;
    this.activePreview = null;
    this.activeOpeningKind = null;
    this.bookWorldPos = null;
    this.moriVisit = null;
    this.moriSleeping = false;
    this.lampPulseMat = null;

    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this._buildSkyAndWeatherFX();
  }

  _tagPick(root, pick) {
    root.userData.pick = pick;
    root.traverse((obj) => {
      if (obj.isMesh || obj.isLine) obj.userData.pick = pick;
    });
    return root;
  }

  _addBox(parent, w, h, d, x, y, z, mat, cast = true, receive = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    return mesh;
  }

  _addShadowBlob(parent, w, d, x, z, opacity = 0.65, y = 0.004) {
    const mat = new THREE.MeshBasicMaterial({ map: this.kit.texBlob, transparent: true, opacity, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }

  _addPracticalLamp(parent, x, y, z, color, intensity, distance, radius = 0.095, lit = true) {
    const shadeMat = new THREE.MeshStandardMaterial({
      color: lit ? "#fff4df" : "#d8d1c5",
      emissive: color,
      emissiveIntensity: lit ? 1.45 : 0,
      roughness: 0.45,
    });
    const shade = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), shadeMat);
    shade.position.set(x, y, z);
    parent.add(shade);

    const light = new THREE.PointLight(color, lit ? intensity : 0, distance, 1.55);
    light.position.set(x, y - 0.02, z);
    parent.add(light);
    this.practicalLights.push({ light, baseIntensity: lit ? intensity : 0 });
    this.emissiveBulbs.push({ mat: shadeMat, baseEmissive: lit ? 1.45 : 0 });
  }

  _addExteriorSconce(parent, x, y, z, color = "#ffbf70", intensity = 1.65, distance = 3.5, radius = 0.042) {
    const shadeMat = new THREE.MeshStandardMaterial({
      color: "#c8c2b8",
      emissive: color,
      emissiveIntensity: 0,
      roughness: 0.45,
    });
    const shade = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.6),
      shadeMat
    );
    shade.position.set(x, y, z);
    parent.add(shade);

    const light = new THREE.PointLight(color, 0, distance, 1.55);
    light.position.set(x, y - 0.02, z);
    parent.add(light);
    this.exteriorSconces.push({ light, shadeMat, baseIntensity: intensity });
  }

  _roomIsLit(world, room, space) {
    if (!space) return false;
    const fixtures = (world.lights ?? []).filter((l) => l.room_id === space.id);
    if (fixtures.length) return fixtures.some((l) => l.state === "on");
    if (typeof space.lit === "boolean") return space.lit;
    return room.lamp?.state === "on";
  }

  _addPottedPlant(parent, x, z, scale = 1, baseY = 0) {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.scale.setScalar(scale);
    this._addShadowBlob(g, 0.38, 0.38, 0, 0, 0.56, 0.004);

    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.085, 0.19, 14),
      new THREE.MeshStandardMaterial({ color: "#e8e3d9", roughness: 0.7 })
    );
    pot.position.y = 0.095;
    pot.castShadow = true;
    g.add(pot);

    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 0.02, 12),
      new THREE.MeshStandardMaterial({ color: "#4e3929", roughness: 0.9 })
    );
    soil.position.y = 0.185;
    g.add(soil);

    const leafColors = ["#5d8746", "#6c9952", "#4e753b", "#7ca85f"];
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const height = 0.27 + (i % 3) * 0.09;
      const r = 0.055 + (i % 2) * 0.045;
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 10, 8),
        new THREE.MeshStandardMaterial({ color: leafColors[i % leafColors.length], roughness: 0.72 })
      );
      leaf.scale.set(1.2, 0.55, 0.8);
      leaf.position.set(Math.cos(angle) * r, height, Math.sin(angle) * r);
      leaf.rotation.set(0.3, -angle, 0.25);
      leaf.castShadow = true;
      g.add(leaf);
    }
    parent.add(g);
    return g;
  }

  _addFramedArt(parent, x, y, z, rotY, w, h, accentColor) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this._addBox(g, w, h, 0.024, 0, 0, 0, this.kit.matWoodMid, true, false);
    this._addBox(g, w - 0.05, h - 0.05, 0.028, 0, 0, 0.002, new THREE.MeshStandardMaterial({ color: "#f6f0e4", roughness: 0.85 }), false, false);
    this._addBox(g, (w - 0.08) * 0.52, (h - 0.08) * 0.52, 0.03, -w * 0.08, h * 0.05, 0.004, new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.8 }), false, false);
    parent.add(g);
  }

  _addWindowSegment(parent, len, axis, wx, wz, sillH, winH, height = WALL_H, isOpen = false, wallMaterial = this.kit.matPlaster) {
    const group = new THREE.Group();
    group.position.set(wx, 0, wz);
    if (axis === "vertical") group.rotation.y = -Math.PI / 2;

    if (sillH > 0.01) this._addBox(group, len, sillH, WALL_T, 0, sillH / 2, 0, wallMaterial);
    const topH = Math.max(0.04, height - (sillH + winH));
    this._addBox(group, len, topH, WALL_T, 0, height - topH / 2, 0, wallMaterial);
    this._addBox(group, len + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap);

    const frameT = 0.04;
    const frameMat = isOpen
      ? new THREE.MeshStandardMaterial({ color: "#4e8ca3", roughness: 0.45 })
      : this.kit.matMetalDark;
    const panes = len > 0.85 ? 2 : 1;
    for (let i = 0; i <= panes; i++) {
      this._addBox(group, frameT, winH, WALL_T * 0.68, -len / 2 + (len * i) / panes, sillH + winH / 2, 0, frameMat);
    }
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + frameT / 2, 0, frameMat);
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + winH - frameT / 2, 0, frameMat);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(len - frameT, winH - frameT), this.kit.matGlass);
    if (isOpen) {
      glass.scale.x = 0.5;
      glass.position.set(len * 0.24, sillH + winH / 2, 0.015);
    } else {
      glass.position.set(0, sillH + winH / 2, 0);
    }
    group.add(glass);

    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(len, Math.max(winH + sillH, 1.0), 0.3),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(0, Math.max(sillH + winH / 2, 0.55), 0);
    group.add(hit);
    parent.add(group);
    return group;
  }

  _addSolidRun(parent, length, x, z, axis, height, wallMaterial = this.kit.matPlaster) {
    if (length < 0.02) return;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    this._addBox(g, length, height, WALL_T, 0, height / 2, 0, wallMaterial);
    if (height >= MID_H) {
      this._addBox(g, length + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap);
    }
    parent.add(g);
    return g;
  }

  _addDoorwayFrame(parent, doorW, doorH, x, z, axis, totalH, isOpen = false, wallMaterial = this.kit.matPlaster) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    if (totalH > doorH) {
      this._addBox(g, doorW, totalH - doorH, WALL_T, 0, doorH + (totalH - doorH) / 2, 0, wallMaterial);
      this._addBox(g, doorW + 0.01, CAP_H, WALL_T + 0.01, 0, totalH + CAP_H / 2, 0, this.kit.matWallCap);
    }
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, -doorW / 2 + 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, doorW / 2 - 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, doorW, 0.042, WALL_T + 0.02, 0, doorH - 0.021, 0, this.kit.matWoodMid);
    if (isOpen) {
      const leaf = new THREE.Group();
      leaf.position.set(-doorW / 2 + 0.04, 0, 0);
      leaf.rotation.y = 0.85;
      this._addBox(leaf, doorW - 0.08, doorH - 0.04, 0.036, (doorW - 0.08) / 2, (doorH - 0.04) / 2, 0, this.kit.matWoodLight);
      g.add(leaf);
    }
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(doorW, 0.56), doorH, 0.34),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(0, doorH / 2, 0);
    g.add(hit);
    parent.add(g);
    return g;
  }

  _addGardenTree(parent, x, z, scale = 1) {
    const g = new THREE.Group();
    g.position.set(x, YARD_Y, z);
    g.scale.setScalar(scale);
    this._addShadowBlob(parent, 0.85 * scale, 0.85 * scale, x, z, 0.5, YARD_Y + 0.005);

    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.105, 0.65, 12),
      new THREE.MeshStandardMaterial({ color: "#7d5438", roughness: 0.82 })
    );
    trunk.position.y = 0.325;
    trunk.castShadow = true;
    g.add(trunk);

    for (const [px, py, pz, r, col] of [
      [-0.17, 0.66, 0.07, 0.26, "#5d9644"],
      [0.17, 0.64, -0.05, 0.25, "#6aa64d"],
      [0.0, 0.89, 0.0, 0.32, "#79b859"],
    ]) {
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 12),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.78 })
      );
      leaf.scale.set(1.06, 0.88, 1.06);
      leaf.position.set(px, py, pz);
      leaf.castShadow = true;
      g.add(leaf);

      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(r * 0.98, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
        this.kit.matSnow
      );
      cap.scale.set(1.06 * scale, 0.86 * scale, 1.06 * scale);
      cap.position.set(x + px * scale, YARD_Y + (py + 0.03) * scale, z + pz * scale);
      cap.castShadow = true;
      this.snowGroup.add(cap);
    }
    parent.add(g);
  }

  _addGardenBush(parent, x, z, scale = 1, hasFlowers = true) {
    const g = new THREE.Group();
    g.position.set(x, YARD_Y, z);
    g.scale.setScalar(scale);
    this._addShadowBlob(parent, 0.52 * scale, 0.52 * scale, x, z, 0.44, YARD_Y + 0.005);

    for (const [px, py, pz, r, col] of [
      [-0.085, 0.095, 0.035, 0.13, "#5d9644"],
      [0.085, 0.095, -0.02, 0.125, "#68a34d"],
      [0.0, 0.16, 0.01, 0.15, "#76b457"],
    ]) {
      const bush = new THREE.Mesh(
        new THREE.SphereGeometry(r, 12, 10),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.82 })
      );
      bush.scale.set(1.08, 0.84, 1.08);
      bush.position.set(px, py, pz);
      bush.castShadow = true;
      g.add(bush);
      this.gardenBushes.push({ mesh: bush, color: col });

      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(r * 0.96, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.46),
        this.kit.matSnow
      );
      cap.scale.set(1.08 * scale, 0.82 * scale, 1.08 * scale);
      cap.position.set(x + px * scale, YARD_Y + (py + 0.02) * scale, z + pz * scale);
      this.snowGroup.add(cap);
    }

    if (hasFlowers) {
      const fCols = ["#fff4d6", "#f4978e", "#ffd966"];
      [[-0.075, 0.2, 0.075], [0.085, 0.19, 0.065], [0, 0.27, 0.045]].forEach(([fx, fy, fz], idx) => {
        const fl = new THREE.Mesh(
          new THREE.SphereGeometry(0.028, 8, 6),
          new THREE.MeshStandardMaterial({ color: fCols[idx], roughness: 0.6 })
        );
        fl.position.set(fx, fy, fz);
        g.add(fl);
        this.flowerMeshes.push(fl);
      });
    }
    parent.add(g);
  }

  _createRainSplash(x, y, z, phase) {
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const ringMat = new THREE.MeshBasicMaterial({
      color: "#d9eefc",
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.026, 0.044, 18), ringMat);
    ring.rotation.x = -Math.PI / 2;
    g.add(ring);

    const drops = [];
    const dropGeo = new THREE.SphereGeometry(0.011, 6, 5);
    for (let i = 0; i < 2; i++) {
      const angle = i * Math.PI + phase;
      const dMat = new THREE.MeshBasicMaterial({ color: "#e6f5ff", transparent: true, opacity: 0.45, depthWrite: false });
      const mesh = new THREE.Mesh(dropGeo, dMat);
      g.add(mesh);
      drops.push({ mesh, mat: dMat, angle });
    }
    this.puddleGroup.add(g);
    this.splashInstances.push({ ring, ringMat, drops, phase });
  }

  _buildDioramaBase(spaces, balcony, entrance, minX, maxX, minY, maxY, cx, cz) {
    let entranceOutDx = 0;
    let entranceOutDz = 0;
    if (entrance) {
      if (entrance.axis === "vertical") {
        entranceOutDx = spaces.some(
          (s) => entrance.x + 0.5 >= s.x && entrance.x + 0.5 < s.x + s.width && entrance.y >= s.y && entrance.y < s.y + s.height
        ) ? -1 : 1;
      } else {
        entranceOutDz = spaces.some(
          (s) => entrance.x >= s.x && entrance.x < s.x + s.width && entrance.y + 0.5 >= s.y && entrance.y + 0.5 < s.y + s.height
        ) ? -1 : 1;
      }
    }
    const minZ = minY - cz - Math.max(balcony ? balcony.depth : 0, entranceOutDz < 0 ? 0.55 : 0);
    const maxZ = maxY - cz + 0.5;
    const baseW = maxX - minX + (entranceOutDx ? 2.75 : 2.25);
    const baseD = maxZ - minZ + (entranceOutDz < 0 ? 2.25 : 1.85);
    const baseZ = (minZ + maxZ) / 2 + 0.08;

    const baseShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(baseW + 3.6, baseD + 3.6),
      new THREE.MeshBasicMaterial({ map: this.kit.texBlob, transparent: true, opacity: 0.52, depthWrite: false })
    );
    baseShadow.rotation.x = -Math.PI / 2;
    baseShadow.position.set(0, -0.602, baseZ);
    this.houseRoot.add(baseShadow);

    const collar = new THREE.Mesh(makeRoundedPlateGeo(baseW - 0.14, baseD - 0.14, 0.05, 0.48, 0.02), this.kit.matPlinthTrim);
    collar.rotation.x = -Math.PI / 2;
    collar.position.set(0, -0.58, baseZ);
    collar.castShadow = true;
    collar.receiveShadow = true;
    this.houseRoot.add(collar);

    const plinth = new THREE.Mesh(makeRoundedPlateGeo(baseW - 0.04, baseD - 0.04, 0.34, 0.52, 0.025), this.kit.matPlinth);
    plinth.rotation.x = -Math.PI / 2;
    plinth.position.set(0, -0.54, baseZ);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    this.houseRoot.add(plinth);

    const turf = new THREE.Mesh(makeRoundedPlateGeo(baseW + 0.08, baseD + 0.08, 0.055, 0.56, 0.02), this.kit.matTurf);
    turf.rotation.x = -Math.PI / 2;
    turf.position.set(0, -0.205, baseZ);
    turf.castShadow = true;
    turf.receiveShadow = true;
    this.houseRoot.add(turf);

    // Stepping stones + mailbox aligned to entrance
    const puddleSpots = [];
    if (entrance) {
      const ex = entrance.x - cx;
      const ez = entrance.y - cz;
      const stepDx = entranceOutDx;
      const stepDz = entranceOutDz;

      for (let i = 0; i < 3; i++) {
        const dist = 0.58 + i * 0.31;
        const sx = ex + stepDx * dist + (stepDz ? (i % 2 ? 0.05 : -0.05) : 0);
        const sz = ez + stepDz * dist + (stepDx ? (i % 2 ? 0.05 : -0.05) : 0);
        const st = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.03, 14), this.kit.matSteppingStone);
        st.scale.set(1.2, 1, 0.88);
        st.position.set(sx, YARD_Y + 0.015, sz);
        st.receiveShadow = true;
        this.houseRoot.add(st);

        const stSnow = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.024, 14), this.kit.matSnow);
        stSnow.scale.set(1.18, 1, 0.86);
        stSnow.position.set(sx, YARD_Y + 0.032, sz);
        this.snowGroup.add(stSnow);
      }

      const mbX = ex + stepDx * 0.68 + (stepDz ? 0.55 : 0);
      const mbZ = ez + stepDz * 0.68 + (stepDx ? 0.55 : 0);
      this._addShadowBlob(this.houseRoot, 0.28, 0.28, mbX, mbZ, 0.48, YARD_Y + 0.005);
      this._addBox(this.houseRoot, 0.06, 0.3, 0.06, mbX, YARD_Y + 0.15, mbZ, this.kit.matWoodMid);
      this._addBox(this.houseRoot, 0.17, 0.13, 0.22, mbX, YARD_Y + 0.34, mbZ, new THREE.MeshStandardMaterial({ color: "#d66857", roughness: 0.6 }));
      this._addBox(this.snowGroup, 0.16, 0.038, 0.21, mbX, YARD_Y + 0.415, mbZ, this.kit.matSnow);

      puddleSpots.push([ex + stepDx * 0.9 - (stepDz ? 0.48 : 0), ez + stepDz * 0.9 - (stepDx ? 0.48 : 0), 0.36, 0.24]);
    }

    this._addGardenTree(this.houseRoot, -baseW / 2 + 0.46, baseZ - 0.72, 1.0);
    this._addGardenTree(this.houseRoot, baseW / 2 - 0.46, baseZ - 0.72, 0.95);
    this._addGardenBush(this.houseRoot, -baseW / 2 + 0.54, baseZ + baseD / 2 - 0.54, 0.92, true);
    this._addGardenBush(this.houseRoot, baseW / 2 - 0.54, baseZ + baseD / 2 - 0.54, 0.88, true);

    // Snow drifts around yard
    for (const [dx, dz, rw, rd] of [
      [-baseW / 2 + 1.4, baseZ + baseD / 2 - 0.55, 0.9, 0.48],
      [baseW / 2 - 1.4, baseZ + baseD / 2 - 0.55, 0.95, 0.5],
      [-baseW / 2 + 0.48, baseZ + 0.12, 0.58, 0.8],
      [baseW / 2 - 0.48, baseZ + 0.12, 0.58, 0.8],
    ]) {
      const drift = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), this.kit.matSnow);
      drift.scale.set(rw, 0.2, rd);
      drift.position.set(dx, YARD_Y + 0.018, dz);
      drift.receiveShadow = true;
      this.snowGroup.add(drift);
    }

    // Subtle glossy rain puddles + calm splash emitters (only 3 yard puddles + optional balcony)
    const puddleMat = new THREE.MeshStandardMaterial({
      color: "#8ab0ce",
      roughness: 0.08,
      metalness: 0.28,
      transparent: true,
      opacity: 0.5,
    });
    puddleSpots.push(
      [-baseW * 0.26, baseZ + baseD * 0.33, 0.4, 0.26],
      [baseW * 0.26, baseZ + baseD * 0.33, 0.38, 0.24]
    );
    let idx = 0;
    for (const [px, pz, rx, rz] of puddleSpots) {
      const puddle = new THREE.Mesh(new THREE.CircleGeometry(1, 16), puddleMat);
      puddle.rotation.x = -Math.PI / 2;
      puddle.scale.set(rx, rz, 1);
      puddle.position.set(px, YARD_Y + 0.006, pz);
      this.puddleGroup.add(puddle);
      this._createRainSplash(px, YARD_Y + 0.012, pz, (idx++) * 0.31);
      this._createRainSplash(px + 0.12, YARD_Y + 0.012, pz - 0.06, (idx++) * 0.43);
    }
    if (balcony) {
      const bx = balcony.x - cx + balcony.width / 2;
      const bz = balcony.y - cz + balcony.depth / 2;
      this._createRainSplash(bx - 0.15, 0.012, bz, 0.55);
    }

    return { baseW, baseD, baseZ };
  }

  _buildFurnitureItem(parent, kind, x, z, targetW, targetD, lit = true, ghost = false, lightColor = "#ffbe6f", binding = null) {
    let g;
    if (kind === "plant") {
      g = this._addPottedPlant(parent, x, z, Math.min(1.1, Math.max(0.65, targetW * 1.6)));
    } else {
      g = new THREE.Group();
      g.position.set(x, 0, z);

      if (kind === "rug" || kind === "runner_rug") {
        this._addBox(
          g,
          targetW,
          0.016,
          targetD,
          0,
          0.008,
          0,
          new THREE.MeshStandardMaterial({
            map: kind === "runner_rug" ? this.kit.texRunnerRug : this.kit.texCreamRug,
            roughness: 0.95,
          }),
          false,
          true
        );
      } else if (kind === "chair") {
        if (!ghost) this._addShadowBlob(g, 0.58 * 1.15, 0.56 * 1.15, 0, 0, 0.62);
        const coral = new THREE.MeshStandardMaterial({ color: "#d57a62", roughness: 0.85 });
        const cushion = new THREE.MeshStandardMaterial({ color: "#e39179", roughness: 0.85 });
        this._addBox(g, 0.54, 0.18, 0.52, 0, 0.15, 0, coral);
        this._addBox(g, 0.54, 0.4, 0.13, 0, 0.38, -0.19, coral);
        this._addBox(g, 0.1, 0.24, 0.46, -0.23, 0.28, 0.02, coral);
        this._addBox(g, 0.1, 0.24, 0.46, 0.23, 0.28, 0.02, coral);
        this._addBox(g, 0.36, 0.08, 0.36, 0, 0.27, 0.04, cushion);
        g.scale.set(targetW / 0.58, 1, targetD / 0.56);
      } else if (kind === "sofa") {
        if (!ghost) this._addShadowBlob(g, 1.2 * 1.15, 0.62 * 1.15, 0, 0, 0.62);
        const olive = new THREE.MeshStandardMaterial({ color: "#768658", roughness: 0.88 });
        const seat = new THREE.MeshStandardMaterial({ color: "#879867", roughness: 0.88 });
        this._addBox(g, 1.18, 0.2, 0.58, 0, 0.16, 0, olive);
        this._addBox(g, 1.18, 0.4, 0.14, 0, 0.35, -0.22, olive);
        this._addBox(g, 0.12, 0.28, 0.52, -0.53, 0.28, 0.02, olive);
        this._addBox(g, 0.12, 0.28, 0.52, 0.53, 0.28, 0.02, olive);
        this._addBox(g, 0.92, 0.09, 0.4, 0, 0.28, 0.05, seat);
        this._addBox(g, 0.22, 0.18, 0.12, -0.32, 0.39, -0.07, new THREE.MeshStandardMaterial({ color: "#e9e0d2", roughness: 0.9 }));
        this._addBox(g, 0.28, 0.06, 0.34, 0.32, 0.32, 0.14, new THREE.MeshStandardMaterial({ color: "#ebe1d3", roughness: 0.92 }));
        g.scale.set(targetW / 1.2, 1, targetD / 0.62);
      } else if (kind === "bed") {
        if (!ghost) this._addShadowBlob(g, 1.04 * 1.15, 1.24 * 1.15, 0, 0, 0.62);
        this._addBox(g, 1.0, 0.6, 0.1, 0, 0.32, -0.56, new THREE.MeshStandardMaterial({ color: "#8c847c", roughness: 0.85 }));
        this._addBox(g, 0.98, 0.2, 1.16, 0, 0.12, 0.02, new THREE.MeshStandardMaterial({ color: "#f6f2eb", roughness: 0.85 }));
        this._addBox(g, 1.0, 0.13, 0.82, 0, 0.2, 0.19, new THREE.MeshStandardMaterial({ color: "#587385", roughness: 0.88 }));
        this._addBox(g, 1.02, 0.055, 0.28, 0, 0.27, 0.44, new THREE.MeshStandardMaterial({ color: "#e8dfd0", roughness: 0.9 }));
        this._addBox(g, 0.38, 0.11, 0.24, -0.22, 0.28, -0.37, new THREE.MeshStandardMaterial({ color: "#f5efe6", roughness: 0.9 }));
        this._addBox(g, 0.38, 0.11, 0.24, 0.22, 0.28, -0.37, new THREE.MeshStandardMaterial({ color: "#3d5566", roughness: 0.9 }));
        g.scale.set(targetW / 1.04, 1, targetD / 1.24);
      } else if (kind === "desk") {
        if (!ghost) this._addShadowBlob(g, 0.96, 0.55, 0, 0, 0.62);
        this._addBox(g, 0.88, 0.04, 0.46, 0, 0.48, 0, this.kit.matWoodLight);
        for (const [lx, lz] of [[-0.38, -0.18], [0.38, -0.18], [-0.38, 0.18], [0.38, 0.18]]) {
          this._addBox(g, 0.036, 0.48, 0.036, lx, 0.24, lz, this.kit.matMetalDark);
        }
        this._addBox(g, 0.24, 0.016, 0.18, 0.12, 0.51, 0, this.kit.matStainless);
        const scr = this._addBox(g, 0.24, 0.16, 0.014, 0.12, 0.58, -0.085, this.kit.matMetalDark);
        scr.rotation.x = -0.22;
        g.scale.set(targetW / 0.9, 1, targetD / 0.52);
      } else if (kind === "console") {
        if (!ghost) this._addShadowBlob(g, 0.36, 0.72, 0, 0, 0.55);
        this._addBox(g, 0.28, 0.48, 0.68, 0, 0.25, 0, this.kit.matWoodLight);
        this._addBox(g, 0.3, 0.03, 0.7, 0, 0.5, 0, this.kit.matWoodMid);
        if (lit && !ghost) this._addPracticalLamp(g, 0, 0.57, 0.16, "#ffc175", 1.25, 3.4, 0.075, lit);
        g.scale.set(targetW / 0.32, 1, targetD / 0.72);
      } else if (kind === "kitchen_counter") {
        if (!ghost) this._addShadowBlob(g, 1.12, 0.58, 0, 0, 0.62);
        this._addBox(g, 1.04, 0.54, 0.48, 0, 0.27, 0, new THREE.MeshStandardMaterial({ color: "#9c9186", roughness: 0.72 }));
        this._addBox(g, 1.08, 0.05, 0.52, 0, 0.565, 0, new THREE.MeshStandardMaterial({ color: "#f3efe8", roughness: 0.42 }));
        this._addBox(g, 0.26, 0.015, 0.28, -0.28, 0.595, 0, this.kit.matMetalDark);
        this._addBox(g, 0.26, 0.015, 0.28, 0.24, 0.595, 0, this.kit.matStainless);
        this._addBox(g, 0.03, 0.15, 0.03, 0.24, 0.67, -0.11, this.kit.matStainless);
        this._addBox(g, 0.42, 0.16, 0.3, -0.28, 1.15, -0.04, this.kit.matStainless);
        if (lit && !ghost) this._addPracticalLamp(g, 0, 1.0, -0.05, "#ffcf8c", 1.45, 3.6, 0.04, lit);
        g.scale.set(targetW / 1.1, 1, targetD / 0.54);
      } else if (kind === "fridge") {
        if (!ghost) this._addShadowBlob(g, 0.58, 0.54, 0, 0, 0.68);
        this._addBox(g, 0.52, 1.2, 0.48, 0, 0.6, 0, this.kit.matStainless);
        this._addBox(g, 0.53, 0.02, 0.49, 0, 0.72, 0, this.kit.matMetalDark);
        this._addBox(g, 0.025, 0.32, 0.025, 0.2, 0.94, 0.25, this.kit.matMetalDark);
        this._addBox(g, 0.025, 0.38, 0.025, 0.2, 0.46, 0.25, this.kit.matMetalDark);
        g.scale.set(targetW / 0.56, 1, targetD / 0.52);
      } else if (kind === "dining_table") {
        if (!ghost) this._addShadowBlob(g, 0.98, 0.72, 0, 0, 0.58);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.038, 22), this.kit.matWoodLight);
        top.position.y = 0.46;
        top.castShadow = true;
        g.add(top);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.08, 0.44, 12), this.kit.matWoodMid);
        leg.position.y = 0.22;
        g.add(leg);
        const teal = new THREE.MeshStandardMaterial({ color: "#5e8392", roughness: 0.82 });
        for (const offset of [-0.38, 0.38]) {
          this._addBox(g, 0.24, 0.055, 0.24, offset, 0.27, 0, teal);
          this._addBox(g, 0.045, 0.25, 0.24, offset + (offset < 0 ? -0.1 : 0.1), 0.4, 0, teal);
          this._addBox(g, 0.035, 0.24, 0.035, offset, 0.13, 0, this.kit.matMetalDark);
        }
        g.scale.set(targetW / 1.04, 1, targetD / 0.68);
      } else if (kind === "bathtub") {
        if (!ghost) this._addShadowBlob(g, 1.02, 0.78, 0, 0, 0.58);
        const whiteCer = new THREE.MeshStandardMaterial({ color: "#f6f8f8", roughness: 0.35 });
        this._addBox(g, 0.94, 0.4, 0.56, 0, 0.2, -0.06, whiteCer);
        this._addBox(g, 0.78, 0.08, 0.42, 0, 0.38, -0.06, new THREE.MeshStandardMaterial({ color: "#bee1ea", roughness: 0.25 }));
        this._addBox(g, 0.04, 0.12, 0.04, -0.4, 0.44, -0.06, this.kit.matStainless);
        this._addBox(g, 0.58, 0.018, 0.26, 0, 0.011, 0.38, new THREE.MeshStandardMaterial({ color: "#ecc1ac", roughness: 0.95 }));
        g.scale.set(targetW / 0.98, 1, targetD / 0.8);
      } else if (kind === "tv") {
        if (!ghost) this._addShadowBlob(g, 1.02, 0.44, 0, 0, 0.6);
        this._addBox(g, 0.96, 0.34, 0.34, 0, 0.17, 0, this.kit.matWoodLight);
        this._addBox(g, 0.06, 0.1, 0.06, 0, 0.39, -0.04, this.kit.matMetalDark);
        this._addBox(g, 0.86, 0.48, 0.035, 0, 0.64, -0.04, this.kit.matMetalDark);
        const tvActive = Boolean(binding && ["on", "playing", "paused"].includes(binding.state));
        this._addBox(
          g,
          0.8,
          0.42,
          0.01,
          0,
          0.64,
          -0.018,
          new THREE.MeshStandardMaterial({
            color: tvActive ? "#356c9c" : "#1c2430",
            emissive: tvActive ? "#5aa4e6" : lit ? "#2c4664" : "#000000",
            emissiveIntensity: tvActive ? 1.1 : lit ? 0.55 : 0,
            roughness: 0.25,
          }),
          false,
          false
        );
        g.scale.set(targetW / 1.0, 1, targetD / 0.4);
      } else if (kind === "air_conditioner") {
        if (!ghost) this._addShadowBlob(g, 0.44, 0.4, 0, 0, 0.58);
        const bodyMat = new THREE.MeshStandardMaterial({ color: "#f4f6f8", roughness: 0.38 });
        this._addBox(g, 0.34, 1.24, 0.28, 0, 0.62, 0, bodyMat);
        this._addBox(g, 0.24, 0.44, 0.02, 0, 0.9, 0.14, new THREE.MeshStandardMaterial({ color: "#36404a", roughness: 0.5 }));
        const acOn = Boolean(binding && !["off", "unavailable", "unknown"].includes(binding.state));
        const acWarm = binding?.state === "heat";
        this._addBox(g, 0.05, 0.02, 0.01, 0.08, 0.56, 0.145, new THREE.MeshStandardMaterial({
          color: acOn ? (acWarm ? "#ffaa70" : "#74e4ff") : lit ? "#74e4ff" : "#89949e",
          emissive: acOn ? (acWarm ? "#ff8845" : "#5cd8ff") : lit ? "#5cd8ff" : "#000000",
          emissiveIntensity: acOn ? 1.2 : lit ? 0.9 : 0,
        }), false, false);
        if (acOn && !ghost) {
          for (let i = 0; i < 3; i++) {
            const bMat = new THREE.MeshBasicMaterial({
              color: acWarm ? "#ffba82" : "#9ceeff",
              transparent: true,
              opacity: 0.55,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.03), bMat);
            ribbon.position.set(0, 0.85 + i * 0.09, 0.2 + i * 0.08);
            g.add(ribbon);
            this.breezeFX.push({ mesh: ribbon, mat: bMat, baseZ: 0.2 + i * 0.08, phase: i * 1.3 });
          }
        }
        g.scale.set(targetW / 0.38, 1, targetD / 0.32);
      } else if (kind === "air_purifier") {
        if (!ghost) this._addShadowBlob(g, 0.42, 0.42, 0, 0, 0.55);
        const cyl = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.17, 0.56, 18),
          new THREE.MeshStandardMaterial({ color: "#f3f5f6", roughness: 0.45 })
        );
        cyl.position.y = 0.28;
        cyl.castShadow = true;
        g.add(cyl);
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.166, 0.172, 0.18, 18),
          new THREE.MeshStandardMaterial({ color: "#4e565e", roughness: 0.7 })
        );
        band.position.y = 0.16;
        g.add(band);
        const purOn = Boolean(binding && ["on", "auto", "fan_only"].includes(binding.state));
        const topRing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.02, 16),
          purOn
            ? new THREE.MeshStandardMaterial({ color: "#8ff2be", emissive: "#55db98", emissiveIntensity: 0.9 })
            : this.kit.matMetalDark
        );
        topRing.position.y = 0.565;
        g.add(topRing);
        if (purOn && !ghost) {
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
          g.add(ring);
          this.breezeFX.push({ mesh: ring, mat: bMat, baseY: 0.63, vertical: true, phase: 0.4 });
        }
        g.scale.set(targetW / 0.38, 1, targetD / 0.38);
      } else if (kind === "washer") {
        if (!ghost) this._addShadowBlob(g, 0.62, 0.58, 0, 0, 0.62);
        this._addBox(g, 0.54, 0.68, 0.52, 0, 0.34, 0, new THREE.MeshStandardMaterial({ color: "#f2f4f5", roughness: 0.42 }));
        const rim = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.16, 0.04, 18),
          this.kit.matStainless
        );
        rim.rotation.x = Math.PI / 2;
        rim.position.set(0, 0.31, 0.26);
        g.add(rim);
        const glassDoor = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.05, 16),
          new THREE.MeshStandardMaterial({ color: "#283542", roughness: 0.2 })
        );
        glassDoor.rotation.x = Math.PI / 2;
        glassDoor.position.set(0, 0.31, 0.265);
        g.add(glassDoor);
        this._addBox(g, 0.46, 0.08, 0.02, 0, 0.59, 0.265, this.kit.matMetalDark);
        g.scale.set(targetW / 0.58, 1, targetD / 0.56);
      } else if (kind === "floor_lamp") {
        if (!ghost) this._addShadowBlob(g, 0.38, 0.38, 0, 0, 0.5);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.03, 16), this.kit.matMetalDark);
        base.position.y = 0.015;
        g.add(base);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.96, 10), this.kit.matWoodMid);
        pole.position.y = 0.49;
        pole.castShadow = true;
        g.add(pole);
        const shade = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.15, 0.22, 16),
          new THREE.MeshStandardMaterial({
            color: lit ? "#fff3db" : "#d9d2c5",
            emissive: lightColor,
            emissiveIntensity: lit ? 0.65 : 0,
            roughness: 0.6,
          })
        );
        shade.position.y = 1.03;
        shade.castShadow = true;
        g.add(shade);
        if (lit && !ghost) this._addPracticalLamp(g, 0, 1.0, 0, lightColor, 1.35, 3.6, 0.05, lit);
        g.scale.set(targetW / 0.36, 1, targetD / 0.36);
      } else if (kind === "bookcase" || kind === "dresser") {
        const shelf = kind === "bookcase";
        if (shelf) {
          if (!ghost) this._addShadowBlob(g, 0.92 * 1.15, 0.38 * 1.15, 0, 0, 0.62);
          this._addBox(g, 0.9, 1.1, 0.04, 0, 0.56, -0.14, this.kit.matWoodMid);
          for (const lx of [-0.43, 0.43]) this._addBox(g, 0.035, 1.12, 0.32, lx, 0.56, 0, this.kit.matMetalDark);
          for (let row = 0; row < 4; row++) {
            const sy = 0.12 + row * 0.32;
            this._addBox(g, 0.86, 0.03, 0.3, 0, sy, 0, this.kit.matWoodLight);
            if (row < 3) {
              for (let b = 0; b < 4; b++) {
                this._addBox(
                  g,
                  0.06,
                  0.17 + (b % 2) * 0.04,
                  0.2,
                  -0.3 + b * 0.09,
                  sy + 0.1,
                  0,
                  new THREE.MeshStandardMaterial({ color: ["#d68b72", "#698796", "#e4c98c", "#749272"][b], roughness: 0.8 })
                );
              }
            }
          }
          g.scale.set(targetW / 0.92, 1, targetD / 0.38);
        } else {
          if (!ghost) this._addShadowBlob(g, 0.82 * 1.15, 0.46 * 1.15, 0, 0, 0.62);
          this._addBox(g, 0.78, 0.48, 0.42, 0, 0.25, 0, this.kit.matWoodLight);
          this._addBox(g, 0.72, 0.18, 0.03, 0, 0.35, 0.22, this.kit.matWoodMid);
          this._addBox(g, 0.72, 0.18, 0.03, 0, 0.14, 0.22, this.kit.matWoodMid);
          g.scale.set(targetW / 0.82, 1, targetD / 0.46);
        }
      } else {
        // table or side_table
        const round = kind === "side_table";
        if (round) {
          if (!ghost) this._addShadowBlob(g, 0.5 * 1.15, 0.5 * 1.15, 0, 0, 0.62);
          const top = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 20), this.kit.matWoodLight);
          top.position.y = 0.36;
          top.castShadow = true;
          g.add(top);
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, 0.34, 12), this.kit.matWoodMid);
          leg.position.y = 0.17;
          g.add(leg);
          if (lit && !ghost) this._addPracticalLamp(g, 0, 0.45, 0, "#ffba6b", 1.1, 3.0, 0.08, lit);
          g.scale.set(targetW / 0.5, 1, targetD / 0.5);
        } else {
          if (!ghost) this._addShadowBlob(g, 0.82 * 1.15, 0.6 * 1.15, 0, 0, 0.62);
          this._addBox(g, 0.78, 0.045, 0.56, 0, 0.42, 0, this.kit.matWoodLight);
          for (const [lx, lz] of [[-0.33, -0.22], [0.33, -0.22], [-0.33, 0.22], [0.33, 0.22]]) {
            this._addBox(g, 0.04, 0.41, 0.04, lx, 0.205, lz, this.kit.matWoodMid);
          }
          g.scale.set(targetW / 0.82, 1, targetD / 0.6);
        }
      }
      parent.add(g);
    }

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
    }
    return g;
  }

  _addBindingIndicator(parent, x, y, z, binding) {
    if (!binding) return;
    const state = binding.state;
    const active = ["on", "open", "opening", "unlocked", "playing", "cool", "heat", "heat_cool", "auto", "fan_only", "dry"].includes(state);
    const unavailable = state === "unavailable" || state === "unknown";
    const color = unavailable
      ? "#889098"
      : active
        ? rgbToHex(binding.rgb_color, "#8ce874")
        : "#7cb7e8";
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.038, 10, 8),
      new THREE.MeshBasicMaterial({ color })
    );
    orb.position.set(x, y, z);
    parent.add(orb);
  }

  _buildBedroomSimProps(world, room, home, byId, cx, cz) {
    if (!home) return;
    const ox = home.x - cx;
    const oz = home.y - cz;
    const desk = (world.furniture ?? []).find((item) => item.room_id === home.id && item.kind === "desk");
    const lampOn = room.lamp.state === "on";
    const hasCustomPos = Array.isArray(room.lamp?.position) && room.lamp.position.length === 2;
    const lampSpace = (hasCustomPos && byId.get(room.lamp.room_id)) || home;

    if (!room.lamp?.hidden && (hasCustomPos || desk || room.lamp.entity_id || room.tutorial !== "done")) {
      const onDesk = !hasCustomPos && Boolean(desk);
      const lx = hasCustomPos
        ? lampSpace.x - cx + (lampSpace.width * room.lamp.position[0]) / 100
        : (desk ? ox + (home.width * desk.x) / 100 : ox + home.width * 0.24) - (onDesk ? 0.24 : 0);
      const lz = hasCustomPos
        ? lampSpace.y - cz + (lampSpace.height * room.lamp.position[1]) / 100
        : desk ? oz + (home.height * desk.y) / 100 : oz + home.height * 0.2;
      const lampGroup = new THREE.Group();
      lampGroup.position.set(lx, onDesk ? 0.5 : 0, lz);
      if (!onDesk) this._addShadowBlob(lampGroup, 0.28, 0.28, 0, 0, 0.5);
      this._addBox(lampGroup, 0.08, onDesk ? 0.1 : 0.48, 0.08, 0, onDesk ? 0.05 : 0.24, 0, this.kit.matWoodMid);
      this._addPracticalLamp(lampGroup, 0, onDesk ? 0.13 : 0.52, 0, "#ffbe6f", 2.0, 4.4, 0.105, lampOn);
      if (!room.lamp.entity_id || room.tutorial !== "done") {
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
        new THREE.MeshBasicMaterial({ visible: false })
      );
      lampHit.position.y = onDesk ? 0.13 : 0.45;
      lampGroup.add(lampHit);
      this.houseRoot.add(lampGroup);
      this.lampGroup = lampGroup;
      this.pickPropTargets.push(this._tagPick(lampGroup, { type: "lamp", roomId: lampSpace.id }));
    }

    if (room.book?.trace || desk) {
      const onChair = room.book?.trace?.location === "chair" && room.chair?.position;
      const [bxPct, bzPct] = onChair
        ? room.chair.position
        : desk ? [desk.x, desk.y] : [28, 25];
      const bx = ox + (home.width * bxPct) / 100 + (onChair ? 0.18 : 0.02);
      const bz = oz + (home.height * bzPct) / 100 + (onChair ? 0.06 : 0.06);
      const by = onChair ? 0.26 : desk ? 0.505 : 0.02;
      const bookGroup = new THREE.Group();
      bookGroup.position.set(bx, by, bz);
      this._addBox(bookGroup, 0.19, 0.026, 0.14, 0, 0.013, 0, new THREE.MeshStandardMaterial({ color: "#b66439", roughness: 0.75 }));
      this._addBox(bookGroup, 0.165, 0.028, 0.115, 0, 0.018, 0, new THREE.MeshStandardMaterial({ color: "#faf4e5", roughness: 0.9 }));
      this._addBox(bookGroup, 0.012, 0.032, 0.125, 0, 0.02, 0, new THREE.MeshStandardMaterial({ color: "#d65848", roughness: 0.6 }));
      if (room.book?.trace) {
        const bookGlow = new THREE.Mesh(
          new THREE.RingGeometry(0.11, 0.15, 20),
          new THREE.MeshBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false })
        );
        bookGlow.rotation.x = -Math.PI / 2;
        bookGlow.position.y = 0.004;
        bookGroup.add(bookGlow);
      }
      const bookHit = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.26, 0.28),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      bookHit.position.y = 0.08;
      bookGroup.add(bookHit);
      this.houseRoot.add(bookGroup);
      this.pickPropTargets.push(this._tagPick(bookGroup, { type: "book" }));
      this.bookWorldPos = new THREE.Vector3(bx, by + 0.16, bz);
    }
  }

  _buildCharacterGroup(kind, color, x, z, sitting = false, sleeping = false, readingBook = false, parent = this.houseRoot, floorSleeping = false) {
    const g = new THREE.Group();
    const isPet = kind === "cat" || kind === "dog";
    const baseY = sleeping ? (floorSleeping ? 0.1 : 0.28) : sitting ? (isPet ? 0.22 : 0.17) : 0.02;
    g.userData.rig = { legs: [], arms: [], eyes: [], pet: isPet };
    g.position.set(x, baseY, z);
    if (sleeping) g.rotation.x = -Math.PI / 2;
    if (!sitting && !sleeping) {
      this._addShadowBlob(g, isPet ? 0.28 : 0.34, isPet ? 0.28 : 0.34, 0, 0, 0.56, -baseY + 0.004);
    }

    const accentColor = color || (kind === "mori" ? "#98bd5e" : kind === "cat" ? "#e5a365" : kind === "dog" ? "#c98b55" : kind === "robot" ? "#6bb7d8" : "#6c92b8");
    const darkMat = kind === "robot" ? null : new THREE.MeshStandardMaterial({ color: "#2d3b27", roughness: 0.3 });
    const cheekMat = ["mori", "person_casual", "person_cozy"].includes(kind) ? new THREE.MeshStandardMaterial({ color: "#f39d89", roughness: 0.7 }) : null;

    if (kind === "mori") {
      const moriMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.65 });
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
      }
      if (readingBook) {
        const cover = this._addBox(g, 0.17, 0.018, 0.12, 0, 0.1, 0.155, new THREE.MeshStandardMaterial({ color: "#4e779a", roughness: 0.7 }));
        cover.rotation.x = 0.48;
        const pages = this._addBox(g, 0.15, 0.016, 0.1, 0, 0.11, 0.16, new THREE.MeshStandardMaterial({ color: "#f7f1e3", roughness: 0.9 }));
        pages.rotation.x = 0.48;
      }
    } else if (kind === "person_casual" || kind === "person_cozy") {
      const skinMat = new THREE.MeshStandardMaterial({ color: "#f6d2b5", roughness: 0.72 });
      const outfitMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.78 });
      const pantMat = new THREE.MeshStandardMaterial({ color: kind === "person_cozy" ? "#504b48" : "#3a4d66", roughness: 0.85 });
      const hairMat = new THREE.MeshStandardMaterial({ color: kind === "person_cozy" ? "#5b3b2c" : "#2f2a28", roughness: 0.8 });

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
    } else if (kind === "cat" || kind === "dog") {
      const furMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.78 });
      const bellyMat = kind === "dog" ? new THREE.MeshStandardMaterial({ color: "#f6efe4", roughness: 0.85 }) : null;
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
      if (kind === "cat") {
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
      nose.position.set(0, 0.16, kind === "dog" ? 0.175 : 0.151);
      g.add(nose);
      const tailPivot = new THREE.Group();
      tailPivot.position.set(0, 0.11, -0.115);
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.13, 8), furMat);
      tail.position.set(0, 0.055, -0.02);
      tail.rotation.x = kind === "cat" ? -0.45 : -0.65;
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

    // A book stays visible in the static pose when motion is reduced.
    if (readingBook && kind !== "mori" && !isPet) {
      const book = new THREE.Group();
      book.position.set(0, kind === "robot" ? 0.16 : 0.14, 0.14);
      book.rotation.x = 0.4;
      this._addBox(book, 0.18, 0.02, 0.12, 0, 0, 0, new THREE.MeshStandardMaterial({ color: "#4e779a", roughness: 0.7 }));
      this._addBox(book, 0.16, 0.012, 0.10, 0, 0.015, 0, new THREE.MeshStandardMaterial({ color: "#f7f1e3", roughness: 0.9 }));
      g.add(book);
      g.userData.rig.book = book;
    }
    applyCharacterMotion(g.userData.rig, { sitting, sleeping, motion: false });

    const hitPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.44, 10),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hitPad.position.y = 0.2;
    g.add(hitPad);
    parent.add(g);
    return { group: g, baseY, sleeping, worldPos: new THREE.Vector3(x, baseY + (isPet ? 0.34 : 0.48), z) };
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

  _buildSkyAndWeatherFX() {
    disposeObjectTree(this.skyFxGroup, this.sharedMaterials);
    disposeObjectTree(this.weatherFxGroup, this.sharedMaterials);
    this.skyFxGroup.clear();
    this.weatherFxGroup.clear();
    this.cloudMeshes = [];
    this.cloudMats = [];
    this.fireflies = [];

    // 3D Sun
    this.sunGroup = new THREE.Group();
    this.sunGroup.position.set(4.35, 2.05, -2.1);
    this.sunGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.35, 20, 16), new THREE.MeshBasicMaterial({ color: "#fff5c4" })));
    const sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.kit.texSunGlow, color: "#ffe799", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    sunSprite.scale.set(2.3, 2.3, 1);
    this.sunGroup.add(sunSprite);
    this.skyFxGroup.add(this.sunGroup);

    // 3D Crescent Moon
    this.moonGroup = new THREE.Group();
    this.moonGroup.position.set(4.35, 2.05, -2.1);
    const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.kit.texMoon, transparent: true, depthWrite: false }));
    moonSprite.scale.set(1.75, 1.75, 1);
    this.moonGroup.add(moonSprite);
    this.skyFxGroup.add(this.moonGroup);

    // Drifting 3D Fluffy Clouds
    this.cloudGroup = new THREE.Group();
    const puffOffsets = [
      [0, 0, 0, 0.34], [-0.32, -0.06, 0.04, 0.25], [0.32, -0.05, -0.02, 0.27],
      [0.14, 0.14, 0.05, 0.24], [-0.14, 0.12, -0.04, 0.23],
    ];
    for (const spec of [
      { x: -4.1, y: 1.98, z: -2.2, s: 0.92, speed: 0.14 },
      { x: -1.1, y: 2.22, z: -2.7, s: 1.08, speed: 0.1 },
      { x: 2.0, y: 2.08, z: -2.4, s: 0.86, speed: 0.12 },
      { x: -2.7, y: 2.28, z: -3.1, s: 0.98, speed: 0.09 },
    ]) {
      const cg = new THREE.Group();
      cg.position.set(spec.x, spec.y, spec.z);
      cg.scale.setScalar(spec.s);
      const cMat = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#d8e4f0", emissiveIntensity: 0.42, roughness: 0.9 });
      this.cloudMats.push(cMat);
      for (const [px, py, pz, r] of puffOffsets) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), cMat);
        puff.scale.set(1.2, 0.85, 0.95);
        puff.position.set(px, py, pz);
        cg.add(puff);
      }
      this.cloudGroup.add(cg);
      this.cloudMeshes.push({ mesh: cg, speed: spec.speed, baseY: spec.y });
    }
    this.skyFxGroup.add(this.cloudGroup);

    // Subtle, calm exterior rain streaks (kept light and sparse so it is never distracting)
    const rainCount = 88;
    const rainPos = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const x = (Math.random() - 0.5) * 14;
      const y = Math.random() * 5.6;
      const z = (Math.random() - 0.5) * 8.5 - 0.6;
      rainPos[i * 6] = x;
      rainPos[i * 6 + 1] = y;
      rainPos[i * 6 + 2] = z;
      rainPos[i * 6 + 3] = x - 0.03;
      rainPos[i * 6 + 4] = y - 0.18;
      rainPos[i * 6 + 5] = z;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
    this.rainMat = new THREE.LineBasicMaterial({ color: "#d5eaf8", transparent: true, opacity: 0.22, depthWrite: false });
    this.rainSystem = new THREE.LineSegments(rainGeo, this.rainMat);
    this.weatherFxGroup.add(this.rainSystem);

    // Distinct, clearly visible falling snow (two depth layers with custom crisp snowflake sprite)
    this.snowGroupFX = new THREE.Group();
    const makeSnowLayer = (count, size, opacity) => {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = (Math.random() - 0.5) * 15;
        pos[i * 3 + 1] = YARD_Y + Math.random() * 6.0;
        pos[i * 3 + 2] = (Math.random() - 0.5) * 10.5;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({
        color: "#ffffff",
        map: this.kit.texSnowflake,
        size,
        transparent: true,
        opacity,
        depthWrite: false,
      });
      return new THREE.Points(geo, mat);
    };
    this.snowNear = makeSnowLayer(170, 0.27, 0.96);
    this.snowFar = makeSnowLayer(190, 0.19, 0.88);
    this.snowGroupFX.add(this.snowNear, this.snowFar);
    this.weatherFxGroup.add(this.snowGroupFX);

    // Night stars
    const starCount = 130;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.random() * Math.PI * 0.46;
      const r = 22;
      starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      starPos[i * 3 + 1] = r * Math.cos(ph) + 1.4;
      starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    this.starSystem = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: "#f6f8ff", map: this.kit.texParticle, size: 0.22, transparent: true, opacity: 0.9, depthWrite: false })
    );
    this.weatherFxGroup.add(this.starSystem);

    // Night garden fireflies
    this.fireflyGroup = new THREE.Group();
    for (let i = 0; i < 14; i++) {
      const fMat = new THREE.MeshBasicMaterial({ color: "#ffe78c", transparent: true, opacity: 0.85 });
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), fMat);
      this.fireflyGroup.add(orb);
      this.fireflies.push({ mesh: orb, mat: fMat, bx: 0, by: 0.12, bz: 0, phase: i * 1.1 });
    }
    this.weatherFxGroup.add(this.fireflyGroup);
  }

  _positionFireflies() {
    this.fireflies.forEach((f, i) => {
      f.bx = ((i * 1.9) % this.bounds.width) - this.bounds.width / 2;
      f.bz = ((i * 1.5) % this.bounds.depth) - this.bounds.depth / 2 + this.bounds.baseZ;
      f.by = 0.05 + (i % 4) * 0.12;
      f.mesh.position.set(f.bx, f.by, f.bz);
    });
  }

  setRoom(room, selection) {
    const sel = typeof selection === "string" ? { roomId: selection } : (selection ?? {});
    const previousResidents = new Map([...this.residentGroups].filter(([id]) => id !== "mori").map(([id, info]) => [id, {
      x: info.group.position.x + this.worldOrigin.cx,
      y: info.group.position.z + this.worldOrigin.cz,
      roomId: info.currentRoomId,
    }]));
    disposeObjectTree(this.houseRoot, this.sharedMaterials);
    this.houseRoot.clear();
    for (const material of this.finishMaterials) { this.sharedMaterials.delete(material); material.dispose(); }
    this.finishMaterials = [];
    disposeObjectTree(this.residentRoot, this.sharedMaterials);
    this.residentRoot.clear();
    this.residentVisuals.clear();
    this.pickResidentTargets = [];
    this.interactiveFloors = [];
    this.pickFixtureTargets = [];
    this.pickPropTargets = [];
    this.pickOpeningTargets = [];
    this.pickFurnitureTargets = [];
    this.fixtureGroups.clear();
    this.furnitureGroups.clear();
    this.openingGroups.clear();
    this.doorGroups.clear();
    this.residentGroups.clear();
    this.cutawayWalls = [];
    this.spacesById.clear();
    this.practicalLights = [];
    this.emissiveBulbs = [];
    this.exteriorSconces = [];
    this.flowerMeshes = [];
    this.gardenBushes = [];
    this.splashInstances = [];
    this.sunbeams = [];
    this.breezeFX = [];
    this.animatedTails = [];
    this.moriGroup = null;
    this.moriVisit = null;
    this.moriSleeping = false;
    this.lampPulseMat = null;
    this.lampGroup = null;
    this.bookWorldPos = null;
    this.hiddenDraftTarget = null;
    this.hiddenOpeningTarget = null;
    this.objectSelectionMesh = null;
    this.openingSelectionMesh = null;

    if (!room?.apartment?.spaces?.length) return;
    const world = room.apartment;
    const spaces = world.spaces;
    for (const s of spaces) this.spacesById.set(s.id, s);
    this.allDoorsList = world.doors ?? [];
    this.allOpeningsList = world.openings ?? [];
    const layoutSig = JSON.stringify(spaces.map(({ x, y, width, height }) => [x, y, width, height]));
    const layoutChanged = layoutSig !== this.layoutBoundsSignature;
    this.layoutBoundsSignature = layoutSig;
    const byId = new Map(spaces.map((s) => [s.id, s]));
    const wallMaterials = new Map(spaces.map((space) => {
      const color = WALL_COLORS[space.wallpaper];
      if (!color) return [space.id, this.kit.matPlaster];
      const material = this.kit.matPlaster.clone();
      material.color.set(color);
      this.finishMaterials.push(material);
      this.sharedMaterials.add(material);
      return [space.id, material];
    }));
    const edges = edgesFor(spaces);

    const openingsByCell = new Map();
    let entrySpec = null;
    let balcony = null;
    for (const op of world.openings ?? []) {
      const sp = byId.get(op.room_id);
      if (!sp) continue;
      const cell = wallCellOf(sp, op.side, op.offset);
      const cellKey = `${cell.axis},${cell.fixed},${cell.along}`;
      openingsByCell.set(cellKey, { ...op, space: sp, cell });
      if (op.kind === "entry_door" && !entrySpec) {
        const horiz = cell.axis === "horizontal";
        entrySpec = {
          x: horiz ? cell.along + 0.5 : cell.fixed,
          y: horiz ? cell.fixed : cell.along + 0.5,
          axis: cell.axis,
          cellKey,
        };
      }
      if (op.kind === "patio_door" && !balcony && op.side === "north") {
        const matchingEdge = edges.find((e) => `${e.axis},${e.fixed},${e.along}` === cellKey);
        if (matchingEdge && !matchingEdge.shared && !matchingEdge.occluded) {
          balcony = {
            room: sp,
            x: cell.along + 0.04,
            y: cell.fixed - 0.85,
            wallY: cell.fixed,
            width: 0.92,
            depth: 0.85,
            cellKey,
          };
        }
      }
    }

    const minX = Math.min(...spaces.map((s) => s.x));
    const maxX = Math.max(...spaces.map((s) => s.x + s.width));
    const minY = Math.min(...spaces.map((s) => s.y));
    const maxY = Math.max(...spaces.map((s) => s.y + s.height));
    const cx = (minX + maxX) / 2;
    const cz = (minY + maxY) / 2;
    this.worldOrigin = { cx, cz };

    this.snowGroup = new THREE.Group();
    this.puddleGroup = new THREE.Group();
    this.houseRoot.add(this.snowGroup, this.puddleGroup);

    const baseMetrics = this._buildDioramaBase(spaces, balcony, entrySpec, minX, maxX, minY, maxY, cx, cz);
    this.bounds = { width: baseMetrics.baseW, depth: baseMetrics.baseD, baseZ: baseMetrics.baseZ };
    this._positionFireflies();

    // Room floor slabs & hit targets
    const floorMatByKind = {
      bedroom: this.kit.matOakFloor,
      living: this.kit.matLivingFloor,
      hallway: this.kit.matHallFloor,
      kitchen: this.kit.matKitchenFloor,
      bathroom: this.kit.matBathFloor,
    };
    for (const s of spaces) {
      const rx = s.x - cx + s.width / 2;
      const rz = s.y - cz + s.height / 2;
      this._addBox(this.houseRoot, s.width + 0.1, 0.16, s.height + 0.1, rx, -0.085, rz, this.kit.matSlab, true, true);
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(s.width, 0.02, s.height),
        ({ oak: this.kit.matOakFloor, tile: this.kit.matKitchenFloor, dark: this.kit.matHallFloor })[s.floor]
          ?? floorMatByKind[s.kind] ?? this.kit.matOakFloor
      );
      floor.position.set(rx, -0.005, rz);
      floor.receiveShadow = true;
      floor.userData = { roomId: s.id, space: s };
      this.houseRoot.add(floor);
      this.interactiveFloors.push(floor);
    }

    // Rear balcony geometry if present
    if (balcony) {
      const bx = balcony.x - cx + balcony.width / 2;
      const bz = balcony.y - cz + balcony.depth / 2;
      this._addBox(this.houseRoot, balcony.width, 0.14, balcony.depth, bx, -0.07, bz, this.kit.matBalconyFloor, true, true);
      this._addBox(this.houseRoot, balcony.width, 0.44, 0.03, bx, 0.22, bz - balcony.depth / 2 + 0.02, this.kit.matGlass, false, false);
      this._addBox(this.houseRoot, balcony.width + 0.04, 0.04, 0.05, bx, 0.45, bz - balcony.depth / 2 + 0.02, this.kit.matMetalDark);
      for (const sx of [-balcony.width / 2 + 0.03, balcony.width / 2 - 0.03]) {
        this._addBox(this.houseRoot, 0.04, 0.44, balcony.depth, bx + sx, 0.22, bz, this.kit.matMetalDark);
      }
      this._addPottedPlant(this.houseRoot, bx - balcony.width * 0.24, bz, 0.78);
      this._addBox(this.houseRoot, 0.34, 0.2, 0.32, bx + balcony.width * 0.2, 0.13, bz - 0.04, this.kit.matWoodMid);
      this._addBox(this.houseRoot, 0.34, 0.26, 0.05, bx + balcony.width * 0.2, 0.29, bz - 0.18, this.kit.matWoodMid);

      this._addBox(this.snowGroup, balcony.width - 0.08, 0.036, balcony.depth - 0.08, bx, 0.018, bz, this.kit.matSnow, false, true);
      this._addBox(this.snowGroup, balcony.width + 0.04, 0.035, 0.06, bx, 0.485, bz - balcony.depth / 2 + 0.02, this.kit.matSnow, true, true);
    }

    // Dynamic walls, doorways, windows, patio & entrance doors driven purely by saved world.doors + world.openings
    const allDoors = world.doors ?? [];
    for (const edge of edges) {
      const { axis, fixed, along, rear, occluded, room: sp, shared } = edge;
      const horizontal = axis === "horizontal";
      const alongAxis = horizontal ? "x" : "y";
      const fixedAxis = horizontal ? "y" : "x";
      const cellKey = `${axis},${fixed},${along}`;
      const opening = openingsByCell.get(cellKey);
      const fallback = wallMaterials.get(sp.id) ?? this.kit.matPlaster;
      const wallMaterial = shared ? sharedWallMaterials(axis, fixed, along, spaces, wallMaterials, fallback) : fallback;

      const isFrontCurb = !shared && horizontal && !rear;
      const cutaway = { axis, fixed: fixed - (horizontal ? cz : cx), along: along - (horizontal ? cx : cz) };
      const addWall = (length, x, z) => {
        const group = this._addSolidRun(this.houseRoot, length, x, z, axis, height, wallMaterial);
        if (group) this.cutawayWalls.push({ group, edge: cutaway, snow: null });
      };

      if (opening?.kind === "entry_door" && !shared) {
        const rotY = horizontal ? (rear ? Math.PI : 0) : (rear ? -Math.PI / 2 : Math.PI / 2);
        const fdX = (horizontal ? along + 0.5 : fixed) - cx;
        const fdZ = (horizontal ? fixed : along + 0.5) - cz;
        const doorGroup = new THREE.Group();
        doorGroup.position.set(fdX, 0, fdZ);
        doorGroup.rotation.y = rotY;
        const opBinding = world.bindings?.[`opening:${opening.id}`];
        const entryOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
        this._addBox(doorGroup, 0.96, 0.96, WALL_T, 0, 0.48, 0, wallMaterial);
        this._addBox(doorGroup, 0.98, 0.04, WALL_T + 0.01, 0, 0.98, 0, this.kit.matWallCap);
        const leafPivot = new THREE.Group();
        leafPivot.position.set(-0.34, 0, 0.055);
        if (entryOpen) leafPivot.rotation.y = 0.78;
        this._addBox(leafPivot, 0.52, 0.86, 0.05, 0.26, 0.43, 0, new THREE.MeshStandardMaterial({ color: "#4e4946", roughness: 0.6 }));
        this._addBox(leafPivot, 0.07, 0.025, 0.04, 0.42, 0.43, 0.03, this.kit.matStainless);
        doorGroup.add(leafPivot);
        this._addBox(doorGroup, 1.0, 0.14, 0.44, 0, -0.07, 0.22, this.kit.matSlab, true, true);
        this._addBox(doorGroup, 0.08, 0.11, 0.055, 0.27, 0.7, 0.08, this.kit.matMetalDark);
        this._addExteriorSconce(doorGroup, 0.27, 0.66, 0.11);
        const hit = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.04, 0.36), new THREE.MeshBasicMaterial({ visible: false }));
        hit.position.set(0, 0.5, 0.04);
        doorGroup.add(hit);
        this._addBindingIndicator(doorGroup, 0, 1.12, 0, opBinding);
        this.houseRoot.add(doorGroup);
        this._tagPick(doorGroup, { type: "opening", id: opening.id, roomId: opening.room_id, kind: opening.kind });
        this.pickOpeningTargets.push(doorGroup);
        this.openingGroups.set(opening.id, {
          group: doorGroup,
          axis,
          height: 1.0,
          length: 0.96,
          worldPos: new THREE.Vector3(fdX, 1.18, fdZ),
        });

        const snowDoorGroup = new THREE.Group();
        snowDoorGroup.position.set(fdX, 0, fdZ);
        snowDoorGroup.rotation.y = rotY;
        this._addBox(snowDoorGroup, 0.98, 0.055, WALL_T + 0.04, 0, 1.02, 0, this.kit.matSnow, true, true);
        this._addBox(snowDoorGroup, 0.96, 0.032, 0.4, 0, 0.016, 0.22, this.kit.matSnow, false, true);
        this.snowGroup.add(snowDoorGroup);
        continue;
      }

      const height = isFrontCurb ? CURB_H : occluded ? MID_H : WALL_H;
      const crossingDoors = allDoors.filter(
        (d) => d.axis === axis && Math.abs(d[fixedAxis] - fixed) < 0.05 && d[alongAxis] + 0.34 > along && d[alongAxis] - 0.34 < along + 1
      );

      if (crossingDoors.length || opening?.kind === "door") {
        const doorEntries = crossingDoors.length
          ? crossingDoors.map((d) => ({ kind: "door", door: d, alongVal: d[alongAxis] }))
          : [{ kind: "opening", opening, alongVal: along + 0.5 }];
        let cursor = along;
        for (const entry of doorEntries.sort((a, b) => a.alongVal - b.alongVal)) {
          const dStart = Math.max(along, entry.alongVal - 0.34);
          const dEnd = Math.min(along + 1, entry.alongVal + 0.34);
          if (dStart - cursor > 0.02) {
            const segLen = dStart - cursor;
            const segCenter = (cursor + dStart) / 2;
            addWall(segLen, horizontal ? segCenter - cx : fixed - cx, horizontal ? fixed - cz : segCenter - cz);
          }
          const openW = dEnd - dStart;
          const openCenter = (dStart + dEnd) / 2;
          const doorH = Math.min(1.24, height - 0.1);
          const opBinding = entry.kind === "opening" ? world.bindings?.[`opening:${entry.opening.id}`] : null;
          const doorOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
          const frame = this._addDoorwayFrame(
            this.houseRoot,
            openW,
            doorH,
            horizontal ? openCenter - cx : fixed - cx,
            horizontal ? fixed - cz : openCenter - cz,
            axis,
            height,
            doorOpen,
            wallMaterial
          );
          if (entry.kind === "opening") {
            const op = entry.opening;
            const opBinding = world.bindings?.[`opening:${op.id}`];
            this._addBindingIndicator(frame, 0, doorH + 0.1, 0, opBinding);
            this._tagPick(frame, { type: "opening", id: op.id, roomId: op.room_id, kind: op.kind });
            this.pickOpeningTargets.push(frame);
            this.openingGroups.set(op.id, {
              group: frame,
              axis,
              height: doorH,
              length: openW,
              worldPos: new THREE.Vector3(frame.position.x, doorH + 0.16, frame.position.z),
            });
          } else {
            const d = entry.door;
            const dKey = doorKeyOf(d);
            this._tagPick(frame, { type: "door", key: dKey, x: d.x, y: d.y, axis: d.axis, rooms: d.rooms });
            this.pickOpeningTargets.push(frame);
            this.doorGroups.set(dKey, { group: frame, axis, height: doorH, length: openW });
          }
          cursor = dEnd;
        }
        if (along + 1 - cursor > 0.02) {
          const segLen = along + 1 - cursor;
          const segCenter = (cursor + along + 1) / 2;
          addWall(segLen, horizontal ? segCenter - cx : fixed - cx, horizontal ? fixed - cz : segCenter - cz);
        }
        continue;
      }

      const centerPos = along + 0.5;
      const wx = horizontal ? centerPos - cx : fixed - cx;
      const wz = horizontal ? fixed - cz : centerPos - cz;

      if (opening?.kind === "patio_door" && !shared) {
        const pH = isFrontCurb ? CURB_H : height;
        const winH = Math.max(0.28, pH - 0.14);
        const opBinding = world.bindings?.[`opening:${opening.id}`];
        const isOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
        const wGroup = this._addWindowSegment(this.houseRoot, 1.0, axis, wx, wz, 0.02, winH, pH, isOpen, wallMaterial);
        this._addBindingIndicator(wGroup, 0, pH + 0.12, 0, opBinding);
        this._tagPick(wGroup, { type: "opening", id: opening.id, roomId: opening.room_id, kind: opening.kind });
        this.pickOpeningTargets.push(wGroup);
        this.openingGroups.set(opening.id, {
          group: wGroup,
          axis,
          height: pH,
          length: 1.0,
          worldPos: new THREE.Vector3(wx, pH + 0.18, wz),
        });
      } else if (opening?.kind === "window" && !shared) {
        const wH = Math.max(0.54, height);
        const sillH = wH <= 0.65 ? 0.08 : (sp.kind === "kitchen" || sp.kind === "bathroom" ? 0.68 : 0.28);
        const winH = Math.max(0.36, wH - sillH - 0.12);
        const opBinding = world.bindings?.[`opening:${opening.id}`];
        const isOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
        const wGroup = this._addWindowSegment(this.houseRoot, 1.0, axis, wx, wz, sillH, winH, wH, isOpen, wallMaterial);
        this._addBindingIndicator(wGroup, 0, wH + 0.12, 0, opBinding);
        this._tagPick(wGroup, { type: "opening", id: opening.id, roomId: opening.room_id, kind: opening.kind });
        this.pickOpeningTargets.push(wGroup);
        this.openingGroups.set(opening.id, {
          group: wGroup,
          axis,
          height: wH,
          length: 1.0,
          worldPos: new THREE.Vector3(wx, wH + 0.18, wz),
        });
      } else if (isFrontCurb) {
        this._addBox(this.houseRoot, 1.02, CURB_H, WALL_T, wx, CURB_H / 2, wz, this.kit.matCurb);
        continue;
      } else {
        addWall(1.02, wx, wz);
      }

      // Exterior snow cap on tall/mid exterior wall tops
      if (!shared && height >= MID_H) {
        const capY = height + CAP_H + 0.024;
        const snow = horizontal
          ? this._addBox(this.snowGroup, 1.04, 0.056, WALL_T + 0.04, wx, capY, wz, this.kit.matSnow, true, true)
          : this._addBox(this.snowGroup, WALL_T + 0.04, 0.056, 1.04, wx, capY, wz, this.kit.matSnow, true, true);
        if (!opening && this.cutawayWalls.length) this.cutawayWalls[this.cutawayWalls.length - 1].snow = snow;
      }
    }

    // User furniture (interactive 3D groups)
    for (const item of world.furniture ?? []) {
      const space = byId.get(item.room_id);
      const size = world.furniture_sizes?.[item.kind];
      if (!space || !size) continue;
      const targetW = (size[0] * space.width) / 100;
      const targetD = (size[1] * space.height) / 100;
      const fx = space.x + (space.width * item.x) / 100 - cx;
      const fz = space.y + (space.height * item.y) / 100 - cz;
      const binding = world.bindings?.[`furniture:${item.id}`];
      const powerBound = binding && ["light", "switch", "fan", "media_player", "climate", "humidifier"].includes(binding.domain);
      const effectiveLit = powerBound
        ? ["on", "playing", "cool", "heat", "heat_cool", "auto", "fan_only", "dry"].includes(binding.state)
        : this._roomIsLit(world, room, space);
      const lightColor = binding?.rgb_color ? rgbToHex(binding.rgb_color, "#ffbe6f") : "#ffbe6f";
      const rotDeg = world.rotations?.[item.id] ?? 0;
      const group = this._buildFurnitureItem(
        this.houseRoot,
        item.kind,
        fx,
        fz,
        targetW,
        targetD,
        effectiveLit,
        false,
        lightColor,
        binding
      );
      if (group) {
        applyFurnitureFinish(group, item, this.sharedMaterials);
        group.rotation.y = -(rotDeg * Math.PI) / 180;
        const swapped = rotDeg % 180 === 90;
        const effW = swapped ? targetD : targetW;
        const effD = swapped ? targetW : targetD;
        this._addBindingIndicator(group, 0, item.kind === "floor_lamp" ? 1.24 : 0.72, 0, binding);
        const hitPad = new THREE.Mesh(
          new THREE.BoxGeometry(Math.max(0.38, effW), 0.35, Math.max(0.38, effD)),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hitPad.position.set(fx, 0.18, fz);
        this.houseRoot.add(hitPad);
        const pick = { type: "furniture", id: item.id, roomId: item.room_id, kind: item.kind };
        this._tagPick(group, pick);
        this._tagPick(hitPad, pick);
        this.pickFurnitureTargets.push(group, hitPad);
        this.furnitureGroups.set(item.id, {
          group,
          width: effW,
          depth: effD,
          roomId: item.room_id,
          worldPos: new THREE.Vector3(fx, 0.85, fz),
        });
      }
    }

    // Minimal bedroom simulation hooks (lamp + book) tied strictly to saved objects/state
    this._buildBedroomSimProps(world, room, byId.get(room.id), byId, cx, cz);

    // HA ceiling lights -> flush/pendant fixtures + wide room illumination
    const litFixturesByRoom = new Map();
    for (const light of world.lights ?? []) {
      if (light.state === "on") {
        litFixturesByRoom.set(light.room_id, (litFixturesByRoom.get(light.room_id) ?? 0) + 1);
      }
    }
    for (const light of world.lights ?? []) {
      const space = byId.get(light.room_id);
      if (!space) continue;
      const lx = space.x + (space.width * light.x) / 100 - cx;
      const lz = space.y + (space.height * light.y) / 100 - cz;
      const on = light.state === "on";
      const strength = light.brightness == null ? 0.85 : 0.28 + light.brightness / 340;
      const col = rgbToHex(light.rgb_color, "#ffd396");
      const litInRoom = Math.max(1, litFixturesByRoom.get(space.id) ?? 1);

      const fg = new THREE.Group();
      fg.position.set(lx, 1.28, lz);
      const cord = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014, 0.014, 0.25, 8),
        this.kit.matMetalDark
      );
      cord.position.y = 0.145;
      fg.add(cord);

      const trim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.15, 0.165, 0.036, 20),
        this.kit.matMetalDark
      );
      trim.position.y = 0.01;
      fg.add(trim);

      const diffuserMat = new THREE.MeshStandardMaterial({
        color: on ? "#fff9eb" : light.state === "unavailable" ? "#6d7278" : "#9ba3ab",
        emissive: col,
        emissiveIntensity: on ? 1.8 : 0,
        roughness: 0.32,
      });
      const diffuser = new THREE.Mesh(new THREE.CylinderGeometry(0.138, 0.125, 0.045, 20), diffuserMat);
      diffuser.position.y = -0.02;
      fg.add(diffuser);
      if (on) this.emissiveBulbs.push({ mat: diffuserMat, baseEmissive: 1.8 });

      if (on) {
        const pt = new THREE.PointLight(col, 3.6 * strength, Math.max(space.width, space.height) * 2.4, 1.05);
        pt.position.y = -0.06;
        fg.add(pt);
        this.practicalLights.push({ light: pt, baseIntensity: 3.6 * strength });

        const wash = new THREE.Mesh(
          new THREE.PlaneGeometry(Math.max(0.4, space.width - 0.08), Math.max(0.4, space.height - 0.08)),
          new THREE.MeshBasicMaterial({
            map: this.kit.texRoomGlow,
            color: col,
            transparent: true,
            opacity: Math.min(0.3, (0.25 * strength) / Math.sqrt(litInRoom)),
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        wash.rotation.x = -Math.PI / 2;
        wash.position.set(space.x + space.width / 2 - cx, 0.011, space.y + space.height / 2 - cz);
        this.houseRoot.add(wash);
      } else {
        const guide = new THREE.Mesh(
          new THREE.CircleGeometry(0.24, 20),
          new THREE.MeshBasicMaterial({
            color: "#aab4be",
            transparent: true,
            opacity: 0.06,
            depthWrite: false,
          })
        );
        guide.rotation.x = -Math.PI / 2;
        guide.position.y = -1.264;
        fg.add(guide);
      }

      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 10, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      fg.add(hit);
      this.houseRoot.add(fg);
      this._tagPick(fg, { type: "fixture", id: light.id, roomId: light.room_id });
      this.pickFixtureTargets.push(fg);
      this.fixtureGroups.set(light.id, fg);
    }

    // Mori (sleeping in bed, reading in chair/desk, or walking between rooms)
    const home = byId.get(room.id);
    const visit = room.resident.visit;
    const sleeping = !visit && room.resident.activity === "sleep";
    if (sleeping && home) {
      const userBed = (world.furniture ?? []).find((f) => f.room_id === home.id && f.kind === "bed");
      const [bxPct, byPct] = userBed ? [userBed.x, userBed.y] : [81, 42];
      this._buildMori(home.x + (home.width * bxPct) / 100 - cx, home.y + (home.height * byPct) / 100 - cz, false, true, home.id);
    } else {
      const mori = findVisibleMoriSpot(room, world);
      this._buildMori(mori.x - cx, mori.y - cz, mori.sitting, false, mori.room?.id ?? room.id);
      if (visit && visit.phase !== "visit" && home) {
        const [rx, ry] = room.resident.position ?? [47, 67];
        const homePt = [home.x + (home.width * rx) / 100, home.y + (home.height * ry) / 100];
        const guestRoom = byId.get(visit.room_id);
        const guestPt = guestRoom
          ? [guestRoom.x + guestRoom.width * 0.5, guestRoom.y + guestRoom.height * 0.68]
          : homePt;
        const doorPt = visit.door ?? [(homePt[0] + guestPt[0]) / 2, (homePt[1] + guestPt[1]) / 2];
        this.moriVisit = {
          steps: visit.phase === "back" ? [guestPt, doorPt, homePt] : [homePt, doorPt, guestPt],
          duration: Math.max(0.2, visit.duration || 1.25),
          elapsed: visit.elapsed || 0,
          receivedAt: performance.now(),
          cx,
          cz,
        };
      }
    }

    this.setResidents(room, previousResidents);

    // Sunny window sunbeam planes
    for (const s of spaces.filter((sp) => sp.kind === "bedroom" || sp.kind === "living")) {
      const beamMat = new THREE.MeshBasicMaterial({ color: "#fff2c2", transparent: true, opacity: 0.0, depthWrite: false, side: THREE.DoubleSide });
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(s.width * 0.44, s.height * 0.65), beamMat);
      beam.rotation.x = -Math.PI / 2;
      beam.rotation.z = 0.25;
      beam.position.set(s.x - cx + s.width * 0.55, 0.012, s.y - cz + s.height * 0.45);
      this.houseRoot.add(beam);
      this.sunbeams.push(beamMat);
    }

    // Flat selection border (selected room + selected fixture/furniture)
    this.selectionMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.11, depthWrite: false })
    );
    this.selectionMesh.rotation.x = -Math.PI / 2;
    this.selectionMesh.position.y = 0.014;
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.85 })
    );
    border.position.z = 0.002;
    this.selectionMesh.add(border);
    this.selectionMesh.visible = false;
    this.houseRoot.add(this.selectionMesh);

    this.objectSelectionMesh = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: "#8ee6ff", transparent: true, opacity: 0.95 })
    );
    this.objectSelectionMesh.rotation.x = -Math.PI / 2;
    this.objectSelectionMesh.visible = false;
    this.houseRoot.add(this.objectSelectionMesh);

    this.openingSelectionMesh = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: "#8ee6ff", transparent: true, opacity: 0.96 })
    );
    this.openingSelectionMesh.visible = false;
    this.houseRoot.add(this.openingSelectionMesh);

    this._updateDefaultFraming(layoutChanged);
    this.setSelection({
      roomId: sel.roomId ?? this.selectedRoomId,
      lightId: sel.lightId ?? this.selectedLightId,
      itemId: sel.itemId ?? this.selectedItemId,
      openingId: sel.openingId ?? this.selectedOpeningId,
      doorKey: sel.doorKey ?? this.selectedDoorKey,
      lampSelected: sel.lampSelected ?? this.selectedLamp,
    });
    if (this.activeDraft) this.setDraft(this.activeDraft);
    if (this.activeOpeningKind) this.setOpeningDraft(this.activeOpeningKind, this.activeOpeningIgnore);
    this.setWeather(this.weather);
    this.renderer.shadowMap.needsUpdate = true;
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
        disposeObjectTree(existing.group, this.sharedMaterials);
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
      built.worldPos.set(initial.x - cx, built.baseY + (["cat", "dog"].includes(member.kind) ? 0.34 : 0.48), initial.y - cz);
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
      if (distance > 0.001) info.group.rotation.y = Math.atan2(dx, dz);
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

  updateWallCutaways() {
    const floor = this.interactiveFloors.find((item) => item.userData.roomId === this.focusedRoomId);
    const space = floor?.userData.space;
    let changed = false;
    for (const wall of this.cutawayWalls ?? []) {
      const room = space ? {
        x: floor.position.x, z: floor.position.z,
        halfAlong: (wall.edge.axis === "horizontal" ? space.width : space.height) / 2,
      } : null;
      const cut = room && shouldCutWall(wall.edge, this.camera.position, room, this.autoCutaway, this.editMode);
      const scale = cut ? 0.15 : 1;
      if (wall.group.scale.y !== scale) {
        wall.group.scale.y = scale;
        if (wall.snow) wall.snow.visible = !cut;
        changed = true;
      }
    }
    if (changed) this.renderer.shadowMap.needsUpdate = true;
  }

  setEditMode(enabled) {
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
    disposeObjectTree(this.draftGroup, this.sharedMaterials);
    this.draftGroup.clear();
    this.pickDraftTargets = [];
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
      const targetW = (draft.size[0] * space.width) / 100;
      const targetD = (draft.size[1] * space.height) / 100;
      const rotDeg = draft.rotation ?? 0;
      const swapped = rotDeg % 180 === 90;
      const effW = swapped ? targetD : targetW;
      const effD = swapped ? targetW : targetD;
      const ghostMesh = this._buildFurnitureItem(this.draftGroup, draft.kind, 0, 0, targetW, targetD, true, true);
      ghostMesh.rotation.y = -(rotDeg * Math.PI) / 180;
      const boxBorder = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.PlaneGeometry(effW + 0.08, effD + 0.08)),
        new THREE.LineBasicMaterial({ color: "#b6eb7a", transparent: true, opacity: 0.95 })
      );
      boxBorder.rotation.x = -Math.PI / 2;
      boxBorder.position.y = 0.025;
      this.draftGroup.add(boxBorder);
      const grabPad = new THREE.Mesh(
        new THREE.BoxGeometry(Math.max(0.55, effW + 0.16), 0.45, Math.max(0.55, effD + 0.16)),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      grabPad.position.y = 0.22;
      this.draftGroup.add(grabPad);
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
      const grabDisc = new THREE.Mesh(
        new THREE.CylinderGeometry(0.42, 0.42, 1.25, 14),
        new THREE.MeshBasicMaterial({ visible: false })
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
    const fx = space.x + (space.width * x) / 100 - this.worldOrigin.cx;
    const fz = space.y + (space.height * y) / 100 - this.worldOrigin.cz;
    this.draftGroup.position.set(fx, 0, fz);
  }

  setRoomPreview(preview) {
    disposeObjectTree(this.previewGroup, this.sharedMaterials);
    this.previewGroup.clear();
    this.activePreview = preview;
    if (!preview || !this.spacesById.size) return;

    const { cx, cz } = this.worldOrigin;
    const color = preview.occupied ? "#ff7668" : "#a4eb82";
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
      new THREE.EdgesGeometry(new THREE.BoxGeometry(preview.width, h, preview.height)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 })
    );
    wire.position.set(px, h / 2, pz);
    this.previewGroup.add(wire);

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

  setSeason(season) {
    this.season = ["spring", "summer", "autumn", "winter"].includes(season) ? season : "spring";
    this.updateGarden();
  }

  updateGarden() {
    const autumn = ["#c58345", "#ce9953", "#d7a95f"];
    this.gardenBushes.forEach(({ mesh, color }, index) => {
      mesh.material.color.set(this.season === "autumn" ? autumn[index % 3] : color);
      if (this.season === "winter") mesh.material.color.multiplyScalar(0.72);
    });
    for (const flower of this.flowerMeshes) flower.visible = this.weather.sky !== "snow" && this.season !== "winter" && this.season !== "autumn";
    if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
  }

  setQuality(quality) {
    this.quality = ["low", "balanced", "high"].includes(quality) ? quality : "balanced";
    const ratio = { low: 1, balanced: 1.5, high: 2 }[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
    this.renderer.shadowMap.enabled = this.quality !== "low";
    this.renderer.shadowMap.needsUpdate = true;
    if (this.rainSystem) this.setWeather(this.weather);
    this.resize();
  }

  setWeather(weather) {
    this.weather = weather ?? weatherScene();
    const t = WEATHER_THEMES[this.weather.sky] ?? WEATHER_THEMES.neutral;

    if (this.skyTexture) this.skyTexture.dispose();
    this.skyTexture = makeSkyTexture(t.skyTop, t.skyBottom);
    this.scene.background = this.skyTexture;
    this.scene.fog = this.weather.sky === "fog" ? new THREE.FogExp2("#bcc8d0", 0.032) : null;

    this.hemiLight.color.set(t.hemiSky);
    this.hemiLight.groundColor.set(t.hemiGround);
    this.hemiLight.intensity = t.hemiInt;
    this.dirLight.color.set(t.dirColor);
    this.dirLight.intensity = t.dirInt;
    this.dirLight.position.set(...t.dirPos);

    this.kit.matTurf.color.set(t.turfColor);
    this.kit.matTurf.map = this.weather.sky === "snow" ? null : this.kit.texGrass;
    this.kit.matTurf.roughness = t.turfRough;
    this.kit.matTurf.metalness = t.turfMetal;
    this.kit.matTurf.needsUpdate = true;
    this.kit.matSteppingStone.color.set(t.stoneColor);
    this.kit.matSteppingStone.roughness = this.weather.sky === "rain" ? 0.28 : 0.72;

    for (const p of this.practicalLights) p.light.intensity = p.baseIntensity * t.practicalScale;
    const sconceOn = ["night", "rain", "fog"].includes(this.weather.sky);
    for (const s of this.exteriorSconces) {
      s.light.intensity = sconceOn ? s.baseIntensity * t.practicalScale : 0;
      s.shadeMat.emissiveIntensity = sconceOn ? 1.45 : 0;
      s.shadeMat.color.set(sconceOn ? "#fff4df" : "#c8c2b8");
    }
    for (const sb of this.sunbeams) sb.opacity = this.weather.sky === "day" ? 0.14 : 0.0;
    this.updateGarden();

    if (this.snowGroup) this.snowGroup.visible = this.weather.sky === "snow";
    if (this.puddleGroup) this.puddleGroup.visible = this.weather.sky === "rain";

    this.sunGroup.visible = this.weather.sky === "day";
    this.moonGroup.visible = this.weather.sky === "night";
    this.cloudGroup.visible = this.weather.sky === "day" || this.weather.sky === "cloud";
    this.cloudMats.forEach((m, idx) => {
      m.color.set(this.weather.sky === "cloud" ? "#e3ebf2" : "#ffffff");
      m.emissive.set(this.weather.sky === "cloud" ? "#b7c6d4" : "#f0e8d5");
      if (this.cloudMeshes[idx]) this.cloudMeshes[idx].mesh.visible = this.weather.sky === "cloud" || idx < 3;
    });

    this.rainMat.opacity = this.weather.heavy ? 0.28 : 0.2;
    this.rainSystem.visible = this.quality !== "low" && this.weather.motion === "rain";
    this.snowGroupFX.visible = this.quality !== "low" && this.weather.motion === "snow";
    this.starSystem.visible = this.quality === "high" && this.weather.sky === "night";
    this.fireflyGroup.visible = this.quality === "high" && this.weather.sky === "night";
    this.renderer.shadowMap.needsUpdate = true;
  }

  _updateDefaultFraming(snap = false) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const aspect = w / h;
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfW = this.bounds.width * (aspect < 0.85 ? 0.46 : 0.52);
    const halfH = Math.max(2.66, this.bounds.depth * 0.44);
    const distW = halfW / (aspect * Math.tan(fovRad / 2));
    const distH = halfH / Math.tan(fovRad / 2);
    this.defaultRadius = Math.max(10.8, Math.max(distW, distH) * 1.15);
    if (snap || !this.hasFramed) {
      if (!this.focusedRoomId && !this.savedCamera) {
        this.targetRadius = this.radius = this.defaultRadius;
      }
      this.hasFramed = true;
    }
  }

  resize() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this._updateDefaultFraming(Math.abs(this.targetRadius - this.defaultRadius) < 0.001);
  }

  orbit(dx, dy) {
    this.targetTheta -= dx * 0.0085;
    this.targetPhi = THREE.MathUtils.clamp(this.targetPhi - dy * 0.007, 0.12, 1.18);
    if (this.targetPhi > 0.35) this.isTopView = false;
  }

  zoom(deltaY) {
    this.targetRadius = THREE.MathUtils.clamp(
      this.targetRadius + deltaY * 0.006,
      Math.min(3.6, this.defaultRadius * 0.34),
      this.defaultRadius * 1.65
    );
  }

  focusRoom(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId);
    if (!floor) return;
    const s = floor.userData.space;
    this.focusedRoomId = roomId;
    this.isTopView = false;
    this.targetLookTarget.set(floor.position.x, 0.28, floor.position.z);
    this.targetRadius = Math.max(4.6, Math.max(s.width / Math.min(1, this.camera.aspect), s.height) * 1.92);
    this.targetPhi = 0.76;
  }

  showWholeHome() {
    this.focusedRoomId = null;
    this.isTopView = false;
    this.targetLookTarget.set(0, 0.24, -0.08);
    this.targetTheta = 0;
    this.targetPhi = 0.86;
    this.targetRadius = this.defaultRadius;
  }

  setTopView(enabled) {
    this.isTopView = Boolean(enabled);
    if (this.isTopView) {
      this.targetPhi = 0.14;
      this.targetTheta = 0;
    } else {
      this.targetPhi = this.focusedRoomId ? 0.76 : 0.86;
    }
  }

  enterPlacementCamera(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId);
    if (!floor) return;
    if (!this.savedCamera) {
      this.savedCamera = {
        lookTarget: this.targetLookTarget.clone(),
        theta: this.targetTheta,
        phi: this.targetPhi,
        radius: this.targetRadius,
        focusedRoomId: this.focusedRoomId,
        isTopView: this.isTopView,
      };
    }
    const s = floor.userData.space;
    this.isTopView = true;
    this.targetLookTarget.set(floor.position.x, 0.1, floor.position.z);
    this.targetPhi = 0.16;
    this.targetTheta = 0;
    this.targetRadius = Math.max(5.2, Math.max(s.width, s.height) * 2.15);
  }

  exitPlacementCamera() {
    if (!this.savedCamera) return;
    const saved = this.savedCamera;
    this.savedCamera = null;
    this.targetLookTarget.copy(saved.lookTarget);
    this.targetTheta = saved.theta;
    this.targetPhi = saved.phi;
    this.targetRadius = saved.radius;
    this.focusedRoomId = saved.focusedRoomId;
    this.isTopView = saved.isTopView;
  }

  resetCamera() {
    if (this.focusedRoomId) this.focusRoom(this.focusedRoomId);
    else this.showWholeHome();
  }

  isSettling() {
    return (
      Math.abs(this.targetTheta - this.theta)
      + Math.abs(this.targetPhi - this.phi)
      + Math.abs(this.targetRadius - this.radius)
      + this.lookTarget.distanceTo(this.targetLookTarget)
    ) > 0.002;
  }

  _projectWorldPoint(worldVec) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!worldVec || !w || !h) return null;
    const v = worldVec.clone().project(this.camera);
    if (v.z < -1 || v.z > 1) return { x: 0, y: 0, visible: false };
    const x = (v.x * 0.5 + 0.5) * w;
    const y = (-v.y * 0.5 + 0.5) * h;
    return { x, y, visible: x >= 12 && x <= w - 12 && y >= 24 && y <= h - 12 };
  }

  projectRoomLabel(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId) ?? this.interactiveFloors[0];
    if (!floor) return null;
    return this._projectWorldPoint(new THREE.Vector3(floor.position.x, 0.92, floor.position.z));
  }

  projectBookLabel() {
    return this._projectWorldPoint(this.bookWorldPos);
  }

  projectTargetLabel(target) {
    if (!target) return null;
    if (target.type === "furniture") {
      return this._projectWorldPoint(this.furnitureGroups.get(target.id)?.worldPos);
    }
    if (target.type === "opening") {
      return this._projectWorldPoint(this.openingGroups.get(target.id)?.worldPos);
    }
    if (target.type === "resident") {
      const resident = this.residentGroups.get(target.id);
      if (!resident) return null;
      const position = new THREE.Vector3();
      resident.group.getWorldPosition(position);
      position.y += resident.worldPos.y - resident.baseY;
      return this._projectWorldPoint(position);
    }
    if (target.type === "lamp" && this.lampGroup) {
      return this._projectWorldPoint(
        new THREE.Vector3(this.lampGroup.position.x, this.lampGroup.position.y + 0.65, this.lampGroup.position.z)
      );
    }
    return null;
  }

  projectAllBindings(bindings) {
    if (!bindings) return [];
    const results = [];
    for (const [key, binding] of Object.entries(bindings)) {
      const [type, id] = key.split(":");
      const pos = this.projectTargetLabel({ type, id });
      if (pos?.visible) {
        results.push({ key, binding, x: pos.x, y: pos.y });
      }
    }
    return results;
  }

  _setRay(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    return true;
  }

  _isCellShared(cell) {
    const spaces = [...this.spacesById.values()];
    if (cell.axis === "horizontal") {
      return spaces.some((s) => s.y + s.height === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width)
        && spaces.some((s) => s.y === cell.fixed && cell.along >= s.x && cell.along < s.x + s.width);
    }
    return spaces.some((s) => s.x + s.width === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height)
      && spaces.some((s) => s.x === cell.fixed && cell.along >= s.y && cell.along < s.y + s.height);
  }

  _isCellOccupied(cell, ignoreTarget = null) {
    for (const d of this.allDoorsList) {
      if (ignoreTarget?.doorKey && doorKeyOf(d) === ignoreTarget.doorKey) continue;
      if (d.axis !== cell.axis) continue;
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
      this.hiddenOpeningTarget.visible = true;
      this.hiddenOpeningTarget = null;
    }
    disposeObjectTree(this.openingSlotsGroup, this.sharedMaterials);
    this.openingSlotsGroup.clear();
    this.pickWallSlotTargets = [];
    this.activeOpeningKind = kind || null;
    this.activeOpeningIgnore = ignoreTarget || null;
    if (!kind || !this.spacesById.size) return;

    if (ignoreTarget?.openingId && this.openingGroups.has(ignoreTarget.openingId)) {
      const target = this.openingGroups.get(ignoreTarget.openingId).group;
      target.visible = false;
      this.hiddenOpeningTarget = target;
    } else if (ignoreTarget?.doorKey && this.doorGroups.has(ignoreTarget.doorKey)) {
      const target = this.doorGroups.get(ignoreTarget.doorKey).group;
      target.visible = false;
      this.hiddenOpeningTarget = target;
    }

    const { cx, cz } = this.worldOrigin;
    const seen = new Set();
    const slotFillMat = new THREE.MeshBasicMaterial({
      color: "#8ce874", transparent: true, opacity: 0.44, depthWrite: false, side: THREE.DoubleSide,
    });
    const slotWireMat = new THREE.LineBasicMaterial({ color: "#d5ffbf", transparent: true, opacity: 0.95 });

    for (const sp of this.spacesById.values()) {
      for (const side of ["north", "east", "south", "west"]) {
        const limit = side === "east" || side === "west" ? sp.height : sp.width;
        for (let offset = 0; offset < limit; offset++) {
          const cell = wallCellOf(sp, side, offset);
          const key = `${cell.axis},${cell.fixed},${cell.along}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const shared = this._isCellShared(cell);
          if ((kind === "door") !== shared || this._isCellOccupied(cell, ignoreTarget)) continue;

          const horizontal = cell.axis === "horizontal";
          const wx = (horizontal ? cell.along + 0.5 : cell.fixed) - cx;
          const wz = (horizontal ? cell.fixed : cell.along + 0.5) - cz;
          const h = kind === "door" || kind === "patio_door" ? 1.24 : 1.05;
          const sg = new THREE.Group();
          sg.position.set(wx, h / 2 + 0.04, wz);
          if (!horizontal) sg.rotation.y = -Math.PI / 2;

          const box = new THREE.Mesh(new THREE.BoxGeometry(0.92, h, WALL_T + 0.14), slotFillMat.clone());
          const wire = new THREE.LineSegments(
            new THREE.EdgesGeometry(new THREE.BoxGeometry(0.92, h, WALL_T + 0.14)),
            slotWireMat.clone()
          );
          sg.add(box, wire);
          this._tagPick(sg, { type: "wall_slot", roomId: sp.id, side, offset, kind });
          this.openingSlotsGroup.add(sg);
          this.pickWallSlotTargets.push(sg);
        }
      }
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
      this.pickFixtureTargets,
      [...this.pickPropTargets, ...this.pickResidentTargets],
      this.pickOpeningTargets,
      this.pickFurnitureTargets,
    ]) {
      if (!list.length) continue;
      const hits = this.raycaster.intersectObjects(list, true);
      if (hits[0]?.object.userData.pick) return hits[0].object.userData.pick;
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

  render(now, dt, animateMotion) {
    this.theta += (this.targetTheta - this.theta) * 0.14;
    this.phi += (this.targetPhi - this.phi) * 0.14;
    this.radius += (this.targetRadius - this.radius) * 0.14;
    this.lookTarget.lerp(this.targetLookTarget, 0.14);

    this.camera.position.set(
      this.lookTarget.x + this.radius * Math.sin(this.phi) * Math.sin(this.theta),
      this.lookTarget.y + this.radius * Math.cos(this.phi),
      this.lookTarget.z + this.radius * Math.sin(this.phi) * Math.cos(this.theta)
    );
    this.camera.lookAt(this.lookTarget);
    this.updateWallCutaways();

    for (const [id, info] of this.residentGroups) {
      if (id !== "mori" && info.walk) this.advanceResidentWalk(info, dt, animateMotion);
    }
    let residentWalking = false;
    for (const [id, info] of this.residentGroups) {
      if (id !== "mori" && info.walk) { residentWalking = true; break; }
    }
    const shadowMoving = residentWalking || Boolean(this._moriMoving);
    if (shadowRefreshDue({
      moving: shadowMoving,
      wasMoving: Boolean(this._shadowWasMoving),
      enabled: this.renderer.shadowMap.enabled,
      now,
      lastRefresh: this._lastShadowRefresh,
      everyFrame: this.quality === "high",
    })) {
      this.renderer.shadowMap.needsUpdate = true;
      this._lastShadowRefresh = now;
    }
    this._shadowWasMoving = shadowMoving;
    this._moriMoving = false;
    if (!animateMotion) {
      for (const [id, info] of this.residentGroups) {
        if (id === "mori") continue;
        info.group.position.y = info.baseY;
        info.group.scale.setScalar(1);
        applyCharacterMotion(info.group.userData.rig, { sitting: info.sitting, sleeping: info.sleeping, activity: info.activity, motion: false });
      }
      if (this.moriGroup) applyCharacterMotion(this.moriGroup.userData.rig, { sleeping: this.moriSleeping, motion: false });
      for (const tail of this.animatedTails) tail.pivot.rotation.z = 0;
    }
    if (animateMotion) {
      const t = now / 1000;
      if (this.moriGroup) {
        if (this.moriVisit) {
          const { steps, duration, elapsed, receivedAt, cx, cz } = this.moriVisit;
          const totalSec = elapsed + (performance.now() - receivedAt) / 1000;
          const progress = Math.max(0, Math.min(1, totalSec / duration));
          const seg = progress < 0.5 ? 0 : 1;
          const localT = progress < 0.5 ? progress * 2 : (progress - 0.5) * 2;
          const [ax, az] = steps[seg];
          const [bx, bz] = steps[seg + 1];
          const wx = ax + (bx - ax) * localT - cx;
          const wz = az + (bz - az) * localT - cz;
          this.moriGroup.position.set(wx, this.moriBaseY + Math.abs(Math.sin(t * 10)) * 0.035, wz);
          this._moriMoving = progress < 1;
        } else if (this.moriSleeping) {
          this.moriGroup.scale.setScalar(1 + Math.sin(t * 2.1) * 0.035);
        } else {
          this.moriGroup.position.y = this.moriBaseY + Math.sin(t * 2.5) * (this.moriReaction ? 0.025 : 0.012);
        }
      }
      let idx = 0;
      for (const [id, info] of this.residentGroups) {
        if (id === "mori") continue;
        if (info.walk) {
          info.group.position.y = 0.02 + Math.abs(Math.sin(t * 9 + idx)) * 0.035;
        } else if (info.sleeping) {
          info.group.scale.setScalar(1 + Math.sin(t * 2.0 + idx) * 0.03);
        } else {
          const respondingPet = info.group.userData.rig?.pet && ["pet_cat", "pet_dog", "pet_play"].includes(info.reaction);
          info.group.position.y = info.baseY + Math.sin(t * 2.6 + idx * 1.4) * (respondingPet ? 0.03 : 0.01);
        }
        applyCharacterMotion(info.group.userData.rig, { walking: Boolean(info.walk), sitting: info.sitting, sleeping: info.sleeping, activity: info.activity, reaction: info.reaction, motion: true, time: t, phase: idx });
        idx++;
      }
      if (this.moriGroup) applyCharacterMotion(this.moriGroup.userData.rig, { sleeping: this.moriSleeping, motion: true, time: t });
      for (const tail of this.animatedTails) {
        const reacting = ["pet_cat", "pet_dog", "pet_play"].includes(tail.owner?.userData?.pick && this.residentGroups.get(tail.owner.userData.pick.id)?.reaction);
        tail.pivot.rotation.z = Math.sin(t * (reacting ? 7 : 4.5) + tail.phase) * (reacting ? 0.55 : 0.36);
      }
      for (const fx of this.breezeFX) {
        const p = (t * 0.9 + fx.phase) % 1;
        fx.mat.opacity = 0.55 * (1 - p);
        if (fx.vertical) {
          fx.mesh.position.y = fx.baseY + p * 0.22;
          fx.mesh.scale.setScalar(1 + p * 0.45);
        } else {
          fx.mesh.position.z = fx.baseZ + p * 0.28;
        }
      }
      if (this.lampPulseMat) {
        this.lampPulseMat.opacity = 0.42 + 0.42 * (0.5 + 0.5 * Math.sin(t * 3.4));
      }

      if (this.cloudGroup.visible) {
        for (const c of this.cloudMeshes) {
          c.mesh.position.x += c.speed * dt;
          c.mesh.position.y = c.baseY + Math.sin(t * 0.7 + c.mesh.position.z) * 0.04;
          if (c.mesh.position.x > 6.8) c.mesh.position.x = -6.8;
        }
      }

      if (this.rainSystem.visible) {
        const attr = this.rainSystem.geometry.attributes.position;
        const arr = attr.array;
        const fallSpeed = this.weather.heavy ? 5.2 : 4.0;
        for (let i = 0; i < arr.length; i += 6) {
          arr[i] -= dt * 0.35;
          arr[i + 1] -= dt * fallSpeed;
          arr[i + 3] = arr[i] - 0.03;
          arr[i + 4] = arr[i + 1] - 0.18;
          if (arr[i + 1] < YARD_Y) {
            arr[i] = (Math.random() - 0.5) * 14;
            arr[i + 1] = 5.6;
          }
        }
        attr.needsUpdate = true;

        for (const sp of this.splashInstances) {
          const p = (t * 0.68 + sp.phase) % 1;
          const ringScale = 0.35 + p * 1.55;
          sp.ring.scale.set(ringScale, ringScale, 1);
          sp.ringMat.opacity = (1 - p) * 0.38;
          const arcY = 4 * p * (1 - p) * 0.065;
          const spreadR = 0.015 + p * 0.06;
          for (const d of sp.drops) {
            d.mesh.position.set(Math.cos(d.angle) * spreadR, arcY, Math.sin(d.angle) * spreadR);
            d.mat.opacity = (1 - p) * 0.45;
          }
        }
      }

      if (this.snowGroupFX.visible) {
        const stepSnow = (points, speed, swayScale) => {
          const attr = points.geometry.attributes.position;
          const arr = attr.array;
          for (let i = 0; i < arr.length; i += 3) {
            arr[i] += Math.sin(t * 1.3 + i) * dt * swayScale;
            arr[i + 1] -= dt * speed;
            if (arr[i + 1] < YARD_Y) {
              arr[i] = (Math.random() - 0.5) * 15;
              arr[i + 1] = 5.8;
            }
          }
          attr.needsUpdate = true;
        };
        stepSnow(this.snowNear, 1.65, 0.42);
        stepSnow(this.snowFar, 1.15, 0.28);
      }

      if (this.fireflyGroup.visible) {
        for (const f of this.fireflies) {
          f.mesh.position.set(
            f.bx + Math.sin(t * 0.9 + f.phase) * 0.22,
            f.by + Math.sin(t * 1.6 + f.phase) * 0.09,
            f.bz + Math.cos(t * 0.8 + f.phase) * 0.22
          );
          f.mat.opacity = 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t * 3.1 + f.phase));
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    disposeObjectTree(this.houseRoot, this.sharedMaterials);
    disposeObjectTree(this.residentRoot, this.sharedMaterials);
    disposeObjectTree(this.draftGroup, this.sharedMaterials);
    disposeObjectTree(this.previewGroup, this.sharedMaterials);
    disposeObjectTree(this.openingSlotsGroup, this.sharedMaterials);
    disposeObjectTree(this.skyFxGroup, this.sharedMaterials);
    disposeObjectTree(this.weatherFxGroup, this.sharedMaterials);
    if (this.skyTexture) this.skyTexture.dispose();
    for (const material of this.finishMaterials) { this.sharedMaterials.delete(material); material.dispose(); }
    this.finishMaterials = [];
    this.kit.dispose();
    this.renderer.dispose();
  }
}
