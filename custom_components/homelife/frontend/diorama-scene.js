import * as THREE from "./vendor/three.module.min.js";
import { planEntrance } from "./floor-plan-geometry.js";
import { createMaterialKit, makeRoundedPlateGeo, makeSkyTexture } from "./diorama-materials.js";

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
    hemiGround: "#877c67",
    hemiInt: 1.06,
    dirColor: "#fff2d4",
    dirInt: 1.5,
    dirPos: [-6.5, 8.2, 4.5],
    turfColor: "#7bb553",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#dfd7c9",
    practicalScale: 0.72,
  },
  cloud: {
    skyTop: "#75889b",
    skyBottom: "#c1ced9",
    hemiSky: "#cedae5",
    hemiGround: "#6d7176",
    hemiInt: 1.04,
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
    hemiGround: "#535b64",
    hemiInt: 0.94,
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
    hemiGround: "#1f2430",
    hemiInt: 0.56,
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
    hemiGround: "#6f757c",
    hemiInt: 1.0,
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

function chooseRearBalcony(edges) {
  const freeRear = edges.filter(
    (e) => !e.shared && e.rear && !e.occluded && e.axis === "horizontal" && e.room.kind !== "bathroom" && e.room.kind !== "kitchen"
  );
  const hall = freeRear.filter((e) => e.room.kind === "hallway");
  const pool = hall.length ? hall : freeRear;
  if (!pool.length) return null;
  const edge = pool[0];
  const span = pool.some((c) => c.room === edge.room && c.fixed === edge.fixed && c.along === edge.along + 1) ? 1.4 : 1.0;
  return {
    room: edge.room,
    x: edge.along + (span === 1 ? 0.04 : 0.25),
    y: edge.fixed - 0.85,
    wallY: edge.fixed,
    width: Math.min(span, edge.room.width) - 0.08,
    depth: 0.85,
  };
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
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(34, 1.6, 0.1, 80);
    this.kit = createMaterialKit();
    this.sharedMaterials = new Set([
      this.kit.matOakFloor, this.kit.matLivingFloor, this.kit.matHallFloor,
      this.kit.matKitchenFloor, this.kit.matBathFloor, this.kit.matBalconyFloor,
      this.kit.matPlaster, this.kit.matWallCap, this.kit.matCurb, this.kit.matSlab,
      this.kit.matTurf, this.kit.matPlinth, this.kit.matPlinthTrim,
      this.kit.matSteppingStone, this.kit.matWoodLight, this.kit.matWoodMid,
      this.kit.matMetalDark, this.kit.matStainless, this.kit.matSnow, this.kit.matGlass,
      ...Object.values(this.kit.cityMaterials),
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
    this.skyFxGroup = new THREE.Group();
    this.weatherFxGroup = new THREE.Group();
    this.scene.add(this.houseRoot, this.skyFxGroup, this.weatherFxGroup);

    this.interactiveFloors = [];
    this.practicalLights = [];
    this.emissiveBulbs = [];
    this.exteriorSconces = [];
    this.windowBackdrops = [];
    this.flowerMeshes = [];
    this.splashInstances = [];
    this.sunbeams = [];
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
    this.skyTexture = null;
    this.weather = weatherScene();
    this.selectedRoomId = null;

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this._buildSkyAndWeatherFX();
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
    this._addShadowBlob(parent, 0.38 * scale, 0.38 * scale, x, z, 0.56, baseY + 0.004);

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

  _addWindowSegment(parent, len, axis, wx, wz, sillH, winH, height = WALL_H, withBackdrop = true) {
    const group = new THREE.Group();
    group.position.set(wx, 0, wz);
    if (axis === "vertical") group.rotation.y = -Math.PI / 2;

    if (sillH > 0.01) this._addBox(group, len, sillH, WALL_T, 0, sillH / 2, 0, this.kit.matPlaster);
    const topH = Math.max(0.04, height - (sillH + winH));
    this._addBox(group, len, topH, WALL_T, 0, height - topH / 2, 0, this.kit.matPlaster);
    this._addBox(group, len + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap);

    const frameT = 0.04;
    const panes = len > 0.85 ? 2 : 1;
    for (let i = 0; i <= panes; i++) {
      this._addBox(group, frameT, winH, WALL_T * 0.68, -len / 2 + (len * i) / panes, sillH + winH / 2, 0, this.kit.matMetalDark);
    }
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + frameT / 2, 0, this.kit.matMetalDark);
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + winH - frameT / 2, 0, this.kit.matMetalDark);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(len - frameT, winH - frameT), this.kit.matGlass);
    glass.position.set(0, sillH + winH / 2, 0);
    group.add(glass);

    if (withBackdrop) {
      const back = new THREE.Mesh(
        new THREE.PlaneGeometry(len - 0.04, winH - 0.04),
        this.kit.cityMaterials[this.weather.sky] ?? this.kit.cityMaterials.neutral
      );
      back.position.set(0, sillH + winH / 2, -WALL_T * 0.48);
      group.add(back);
      this.windowBackdrops.push(back);
    }
    parent.add(group);
  }

  _addSolidRun(parent, length, x, z, axis, height) {
    if (length < 0.02) return;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    this._addBox(g, length, height, WALL_T, 0, height / 2, 0, this.kit.matPlaster);
    if (height >= MID_H) {
      this._addBox(g, length + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap);
    }
    parent.add(g);
  }

  _addDoorwayFrame(parent, doorW, doorH, x, z, axis, totalH) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    if (totalH > doorH) {
      this._addBox(g, doorW, totalH - doorH, WALL_T, 0, doorH + (totalH - doorH) / 2, 0, this.kit.matPlaster);
      this._addBox(g, doorW + 0.01, CAP_H, WALL_T + 0.01, 0, totalH + CAP_H / 2, 0, this.kit.matWallCap);
    }
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, -doorW / 2 + 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, doorW / 2 - 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, doorW, 0.042, WALL_T + 0.02, 0, doorH - 0.021, 0, this.kit.matWoodMid);
    parent.add(g);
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

  _buildFurnitureItem(parent, kind, x, z, targetW, targetD, lit = true) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    this._addShadowBlob(parent, Math.max(0.35, targetW * 1.15), Math.max(0.35, targetD * 1.15), x, z, kind === "rug" ? 0 : 0.62);

    if (kind === "rug") {
      this._addBox(
        g,
        targetW,
        0.016,
        targetD,
        0,
        0.008,
        0,
        new THREE.MeshStandardMaterial({ map: this.kit.texCreamRug, roughness: 0.95 }),
        false,
        true
      );
      parent.add(g);
      return;
    }

    if (kind === "plant") {
      parent.remove(g);
      this._addPottedPlant(parent, x, z, Math.min(1.1, Math.max(0.65, targetW * 1.6)));
      return;
    }

    if (kind === "chair") {
      const coral = new THREE.MeshStandardMaterial({ color: "#d57a62", roughness: 0.85 });
      const cushion = new THREE.MeshStandardMaterial({ color: "#e39179", roughness: 0.85 });
      this._addBox(g, 0.54, 0.18, 0.52, 0, 0.15, 0, coral);
      this._addBox(g, 0.54, 0.4, 0.13, 0, 0.38, -0.19, coral);
      this._addBox(g, 0.1, 0.24, 0.46, -0.23, 0.28, 0.02, coral);
      this._addBox(g, 0.1, 0.24, 0.46, 0.23, 0.28, 0.02, coral);
      this._addBox(g, 0.36, 0.08, 0.36, 0, 0.27, 0.04, cushion);
      g.scale.set(targetW / 0.58, 1, targetD / 0.56);
    } else if (kind === "sofa") {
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
      this._addBox(g, 1.0, 0.6, 0.1, 0, 0.32, -0.56, new THREE.MeshStandardMaterial({ color: "#8c847c", roughness: 0.85 }));
      this._addBox(g, 0.98, 0.2, 1.16, 0, 0.12, 0.02, new THREE.MeshStandardMaterial({ color: "#f6f2eb", roughness: 0.85 }));
      this._addBox(g, 1.0, 0.13, 0.82, 0, 0.2, 0.19, new THREE.MeshStandardMaterial({ color: "#587385", roughness: 0.88 }));
      this._addBox(g, 1.02, 0.055, 0.28, 0, 0.27, 0.44, new THREE.MeshStandardMaterial({ color: "#e8dfd0", roughness: 0.9 }));
      this._addBox(g, 0.38, 0.11, 0.24, -0.22, 0.28, -0.37, new THREE.MeshStandardMaterial({ color: "#f5efe6", roughness: 0.9 }));
      this._addBox(g, 0.38, 0.11, 0.24, 0.22, 0.28, -0.37, new THREE.MeshStandardMaterial({ color: "#3d5566", roughness: 0.9 }));
      g.scale.set(targetW / 1.04, 1, targetD / 1.24);
    } else if (kind === "bookcase" || kind === "dresser") {
      const shelf = kind === "bookcase";
      if (shelf) {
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
        this._addBox(g, 0.78, 0.48, 0.42, 0, 0.25, 0, this.kit.matWoodLight);
        this._addBox(g, 0.72, 0.18, 0.03, 0, 0.35, 0.22, this.kit.matWoodMid);
        this._addBox(g, 0.72, 0.18, 0.03, 0, 0.14, 0.22, this.kit.matWoodMid);
        g.scale.set(targetW / 0.82, 1, targetD / 0.46);
      }
    } else {
      // table or side_table
      const round = kind === "side_table";
      if (round) {
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 20), this.kit.matWoodLight);
        top.position.y = 0.36;
        top.castShadow = true;
        g.add(top);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, 0.34, 12), this.kit.matWoodMid);
        leg.position.y = 0.17;
        g.add(leg);
        if (lit) this._addPracticalLamp(g, 0, 0.45, 0, "#ffba6b", 1.1, 3.0, 0.08, lit);
        g.scale.set(targetW / 0.5, 1, targetD / 0.5);
      } else {
        this._addBox(g, 0.78, 0.045, 0.56, 0, 0.42, 0, this.kit.matWoodLight);
        for (const [lx, lz] of [[-0.33, -0.22], [0.33, -0.22], [-0.33, 0.22], [0.33, 0.22]]) {
          this._addBox(g, 0.04, 0.41, 0.04, lx, 0.205, lz, this.kit.matWoodMid);
        }
        g.scale.set(targetW / 0.82, 1, targetD / 0.6);
      }
    }
    parent.add(g);
  }

  _populateStarterProps(world, room, home, hall, kitchen, cx, cz) {
    const overlapsUserItem = (space, rx, ry, halfW, halfD) =>
      (world.furniture ?? []).some((item) => {
        if (item.room_id !== space.id || item.kind === "rug") return false;
        const size = world.furniture_sizes?.[item.kind];
        if (!size) return false;
        return Math.abs(item.x - rx) < size[0] * 0.5 + halfW && Math.abs(item.y - ry) < size[1] * 0.5 + halfD;
      });

    const lampOn = room.lamp.state === "on";

    if (home) {
      const ox = home.x - cx;
      const oz = home.y - cz;
      // Plush bedroom rug if user did not place a rug in home
      if (!(world.furniture ?? []).some((f) => f.room_id === home.id && f.kind === "rug")) {
        this._buildFurnitureItem(this.houseRoot, "rug", ox + home.width * 0.48, oz + home.height * 0.58, home.width * 0.55, home.height * 0.44);
      }
      // Starter bed on right side if clear
      if (!overlapsUserItem(home, 80, 42, 16, 22)) {
        this._buildFurnitureItem(this.houseRoot, "bed", ox + home.width * 0.81, oz + home.height * 0.42, home.width * 0.34, home.height * 0.44);
      }
      // Desk + laptop + lamp on rear-left if clear
      if (!overlapsUserItem(home, 23, 21, 15, 11)) {
        const dx = ox + home.width * 0.24;
        const dz = oz + home.height * 0.2;
        this._addShadowBlob(this.houseRoot, 0.96, 0.55, dx, dz, 0.62);
        this._addBox(this.houseRoot, 0.88, 0.04, 0.46, dx, 0.48, dz, this.kit.matWoodLight);
        for (const [lx, lz] of [[-0.38, -0.18], [0.38, -0.18], [-0.38, 0.18], [0.38, 0.18]]) {
          this._addBox(this.houseRoot, 0.036, 0.48, 0.036, dx + lx, 0.24, dz + lz, this.kit.matMetalDark);
        }
        this._addBox(this.houseRoot, 0.24, 0.016, 0.18, dx + 0.12, 0.51, dz, this.kit.matStainless);
        const scr = this._addBox(this.houseRoot, 0.24, 0.16, 0.014, dx + 0.12, 0.58, dz - 0.085, this.kit.matMetalDark);
        scr.rotation.x = -0.22;
        this._addBox(this.houseRoot, 0.08, 0.1, 0.08, dx - 0.24, 0.55, dz, this.kit.matWoodMid);
        this._addPracticalLamp(this.houseRoot, dx - 0.24, 0.63, dz, "#ffbe6f", 2.0, 4.4, 0.105, lampOn);
      }
      // Framed patchwork art on bedroom rear wall
      this._addFramedArt(this.houseRoot, ox + home.width * 0.52, 1.0, oz + 0.09, 0, 0.38, 0.44, "#738b87");
    }

    if (hall) {
      const ox = hall.x - cx;
      const oz = hall.y - cz;
      this._addBox(
        this.houseRoot,
        Math.min(0.62, hall.width * 0.58),
        0.014,
        Math.min(1.5, hall.height * 0.5),
        ox + hall.width * 0.52,
        0.007,
        oz + hall.height * 0.48,
        new THREE.MeshStandardMaterial({ map: this.kit.texRunnerRug, roughness: 0.95 }),
        false,
        true
      );
      if (!overlapsUserItem(hall, 28, 42, 20, 20) && hall.width >= 1) {
        const cbX = ox + 0.24;
        const cbZ = oz + hall.height * 0.36;
        this._addShadowBlob(this.houseRoot, 0.36, 0.72, cbX, cbZ, 0.55);
        this._addBox(this.houseRoot, 0.28, 0.48, 0.68, cbX, 0.25, cbZ, this.kit.matWoodLight);
        this._addPracticalLamp(this.houseRoot, cbX, 0.56, cbZ + 0.16, "#ffc175", 1.25, 3.4, 0.08, this._roomIsLit(world, room, hall));
      }
    }

    if (kitchen) {
      const ox = kitchen.x - cx;
      const oz = kitchen.y - cz;
      const counterW = Math.max(1.2, kitchen.width - 0.95);
      const kX = ox + 0.16 + counterW / 2;
      const kZ = oz + 0.32;
      this._addShadowBlob(this.houseRoot, counterW + 0.1, 0.58, kX, kZ, 0.62);
      this._addBox(this.houseRoot, counterW, 0.54, 0.48, kX, 0.27, kZ, new THREE.MeshStandardMaterial({ color: "#9c9186", roughness: 0.72 }));
      this._addBox(this.houseRoot, counterW + 0.04, 0.05, 0.52, kX, 0.565, kZ, new THREE.MeshStandardMaterial({ color: "#f3efe8", roughness: 0.42 }));
      this._addBox(this.houseRoot, counterW * 0.24, 0.015, 0.28, kX - counterW * 0.26, 0.595, kZ, this.kit.matMetalDark);
      this._addBox(this.houseRoot, counterW * 0.24, 0.015, 0.28, kX + counterW * 0.22, 0.595, kZ, this.kit.matStainless);
      this._addBox(this.houseRoot, 0.03, 0.15, 0.03, kX + counterW * 0.22, 0.67, kZ - 0.11, this.kit.matStainless);
      this._addBox(this.houseRoot, 0.42, 0.16, 0.3, kX - counterW * 0.26, 1.15, kZ - 0.04, this.kit.matStainless);
      this._addPracticalLamp(this.houseRoot, kX, 1.0, kZ - 0.05, "#ffcf8c", 1.45, 3.6, 0.04, this._roomIsLit(world, room, kitchen));

      // Stainless refrigerator on right rear corner of kitchen
      const frX = ox + kitchen.width - 0.42;
      const frZ = oz + 0.36;
      this._addShadowBlob(this.houseRoot, 0.56, 0.54, frX, frZ, 0.68);
      this._addBox(this.houseRoot, 0.52, 1.2, 0.48, frX, 0.6, frZ, this.kit.matStainless);
      this._addBox(this.houseRoot, 0.53, 0.02, 0.49, frX, 0.72, frZ, this.kit.matMetalDark);

      if (kitchen.height >= 2 && !overlapsUserItem(kitchen, 56, 65, 18, 18)) {
        const dtX = ox + kitchen.width * 0.56;
        const dtZ = oz + kitchen.height * 0.64;
        this._addShadowBlob(this.houseRoot, 0.68, 0.68, dtX, dtZ, 0.58);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.038, 22), this.kit.matWoodLight);
        top.position.set(dtX, 0.46, dtZ);
        top.castShadow = true;
        this.houseRoot.add(top);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.08, 0.44, 12), this.kit.matWoodMid);
        leg.position.set(dtX, 0.22, dtZ);
        this.houseRoot.add(leg);
        const teal = new THREE.MeshStandardMaterial({ color: "#5e8392", roughness: 0.82 });
        for (const offset of [-0.4, 0.4]) {
          this._addBox(this.houseRoot, 0.24, 0.055, 0.24, dtX + offset, 0.27, dtZ, teal);
          this._addBox(this.houseRoot, 0.045, 0.25, 0.24, dtX + offset + (offset < 0 ? -0.1 : 0.1), 0.4, dtZ, teal);
          this._addBox(this.houseRoot, 0.035, 0.24, 0.035, dtX + offset, 0.13, dtZ, this.kit.matMetalDark);
        }
      }
    }

    for (const s of world.spaces) {
      if (s.kind !== "bathroom" || s.width < 1.5 || s.height < 1.5) continue;
      const ox = s.x - cx;
      const oz = s.y - cz;
      const whiteCer = new THREE.MeshStandardMaterial({ color: "#f6f8f8", roughness: 0.35 });
      this._addShadowBlob(this.houseRoot, 1.05, 0.65, ox + 0.68, oz + 0.54, 0.58);
      this._addBox(this.houseRoot, 0.94, 0.4, 0.56, ox + 0.68, 0.2, oz + 0.54, whiteCer);
      this._addBox(this.houseRoot, 0.78, 0.08, 0.42, ox + 0.68, 0.38, oz + 0.54, new THREE.MeshStandardMaterial({ color: "#bee1ea", roughness: 0.25 }));
      this._addBox(this.houseRoot, 0.58, 0.018, 0.32, ox + 0.68, 0.011, oz + 1.08, new THREE.MeshStandardMaterial({ color: "#ecc1ac", roughness: 0.95 }));
    }
  }

  _buildMori(x, z, sitting) {
    this.moriGroup = new THREE.Group();
    this.moriBaseY = sitting ? 0.31 : 0.02;
    this.moriGroup.position.set(x, this.moriBaseY, z);
    if (!sitting) this._addShadowBlob(this.houseRoot, 0.34, 0.34, x, z, 0.58);

    const moriGreen = new THREE.MeshStandardMaterial({ color: "#98bd5e", roughness: 0.65 });
    const moriDark = new THREE.MeshStandardMaterial({ color: "#2d3b27", roughness: 0.3 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.145, 20, 16), moriGreen);
    body.scale.set(1.0, 1.08, 0.95);
    body.position.y = 0.14;
    body.castShadow = true;
    this.moriGroup.add(body);

    for (const ex of [-0.045, 0.045]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 8), moriDark);
      eye.position.set(ex, 0.16, 0.132);
      this.moriGroup.add(eye);
      const cheek = new THREE.Mesh(
        new THREE.SphereGeometry(0.019, 8, 8),
        new THREE.MeshStandardMaterial({ color: "#f39d89", roughness: 0.7 })
      );
      cheek.scale.set(1.2, 0.7, 0.5);
      cheek.position.set(ex * 1.6, 0.13, 0.128);
      this.moriGroup.add(cheek);
    }

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.01, 0.012, 0.085, 8),
      new THREE.MeshStandardMaterial({ color: "#5e8744", roughness: 0.7 })
    );
    stem.position.set(0, 0.31, 0);
    this.moriGroup.add(stem);
    for (const [lx, rot] of [[-0.042, 0.45], [0.042, -0.45]]) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), moriGreen);
      leaf.scale.set(1.3, 0.38, 0.75);
      leaf.position.set(lx, 0.35, 0);
      leaf.rotation.z = rot;
      this.moriGroup.add(leaf);
    }
    if (sitting) {
      const cover = this._addBox(this.moriGroup, 0.17, 0.018, 0.12, 0, 0.1, 0.155, new THREE.MeshStandardMaterial({ color: "#4e779a", roughness: 0.7 }));
      cover.rotation.x = 0.48;
      const pages = this._addBox(this.moriGroup, 0.15, 0.016, 0.1, 0, 0.11, 0.16, new THREE.MeshStandardMaterial({ color: "#f7f1e3", roughness: 0.9 }));
      pages.rotation.x = 0.48;
    }
    this.houseRoot.add(this.moriGroup);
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

  setRoom(room, selectedRoomId) {
    disposeObjectTree(this.houseRoot, this.sharedMaterials);
    this.houseRoot.clear();
    this.interactiveFloors = [];
    this.practicalLights = [];
    this.emissiveBulbs = [];
    this.exteriorSconces = [];
    this.windowBackdrops = [];
    this.flowerMeshes = [];
    this.splashInstances = [];
    this.sunbeams = [];
    this.moriGroup = null;

    if (!room?.apartment?.spaces?.length) return;
    const world = room.apartment;
    const spaces = world.spaces;
    const layoutSig = JSON.stringify(spaces.map(({ x, y, width, height }) => [x, y, width, height]));
    const layoutChanged = layoutSig !== this.layoutBoundsSignature;
    this.layoutBoundsSignature = layoutSig;
    const byId = new Map(spaces.map((s) => [s.id, s]));
    const entrance = planEntrance(spaces);
    const edges = edgesFor(spaces);
    const balcony = chooseRearBalcony(edges);

    const minX = Math.min(...spaces.map((s) => s.x));
    const maxX = Math.max(...spaces.map((s) => s.x + s.width));
    const minY = Math.min(...spaces.map((s) => s.y));
    const maxY = Math.max(...spaces.map((s) => s.y + s.height));
    const cx = (minX + maxX) / 2;
    const cz = (minY + maxY) / 2;

    this.snowGroup = new THREE.Group();
    this.puddleGroup = new THREE.Group();
    this.houseRoot.add(this.snowGroup, this.puddleGroup);

    const baseMetrics = this._buildDioramaBase(spaces, balcony, entrance, minX, maxX, minY, maxY, cx, cz);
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
        floorMatByKind[s.kind] ?? this.kit.matOakFloor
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

    // Dynamic walls, doorways, windows, and front entrance door
    const allDoors = world.doors ?? [];
    for (const edge of edges) {
      const { axis, fixed, along, rear, occluded, index, room: sp, shared } = edge;
      const horizontal = axis === "horizontal";
      const alongAxis = horizontal ? "x" : "y";
      const fixedAxis = horizontal ? "y" : "x";

      const isFrontCurb = !shared && horizontal && !rear;
      const hasEntrance = !shared && entrance && entrance.axis === axis && entrance[fixedAxis] === fixed
        && entrance[alongAxis] >= along && entrance[alongAxis] <= along + 1;

      if (hasEntrance) {
        const rotY = horizontal ? (rear ? Math.PI : 0) : (rear ? -Math.PI / 2 : Math.PI / 2);
        const fdX = entrance.x - cx;
        const fdZ = entrance.y - cz;
        const doorGroup = new THREE.Group();
        doorGroup.position.set(fdX, 0, fdZ);
        doorGroup.rotation.y = rotY;
        this._addBox(doorGroup, 0.96, 0.96, WALL_T, 0, 0.48, 0, this.kit.matPlaster);
        this._addBox(doorGroup, 0.98, 0.04, WALL_T + 0.01, 0, 0.98, 0, this.kit.matWallCap);
        this._addBox(doorGroup, 0.52, 0.86, 0.05, -0.08, 0.43, 0.055, new THREE.MeshStandardMaterial({ color: "#4e4946", roughness: 0.6 }));
        this._addBox(doorGroup, 0.07, 0.025, 0.04, 0.08, 0.43, 0.085, this.kit.matStainless);
        this._addBox(doorGroup, 1.0, 0.14, 0.44, 0, -0.07, 0.22, this.kit.matSlab, true, true);
        this._addBox(doorGroup, 0.08, 0.11, 0.055, 0.27, 0.7, 0.08, this.kit.matMetalDark);
        this._addExteriorSconce(doorGroup, 0.27, 0.66, 0.11);
        this.houseRoot.add(doorGroup);

        const snowDoorGroup = new THREE.Group();
        snowDoorGroup.position.set(fdX, 0, fdZ);
        snowDoorGroup.rotation.y = rotY;
        this._addBox(snowDoorGroup, 0.98, 0.055, WALL_T + 0.04, 0, 1.02, 0, this.kit.matSnow, true, true);
        this._addBox(snowDoorGroup, 0.96, 0.032, 0.4, 0, 0.016, 0.22, this.kit.matSnow, false, true);
        this.snowGroup.add(snowDoorGroup);
        continue;
      }

      if (isFrontCurb) {
        const wx = (along + 0.5) - cx;
        const wz = fixed - cz;
        this._addBox(this.houseRoot, 1.02, CURB_H, WALL_T, wx, CURB_H / 2, wz, this.kit.matCurb);
        continue;
      }

      const height = occluded ? MID_H : WALL_H;
      const crossingDoors = allDoors.filter(
        (d) => d.axis === axis && d[fixedAxis] === fixed && d[alongAxis] + 0.34 > along && d[alongAxis] - 0.34 < along + 1
      );

      if (crossingDoors.length) {
        let cursor = along;
        for (const d of crossingDoors.sort((a, b) => a[alongAxis] - b[alongAxis])) {
          const dStart = Math.max(along, d[alongAxis] - 0.34);
          const dEnd = Math.min(along + 1, d[alongAxis] + 0.34);
          if (dStart - cursor > 0.02) {
            const segLen = dStart - cursor;
            const segCenter = (cursor + dStart) / 2;
            this._addSolidRun(
              this.houseRoot,
              segLen,
              horizontal ? segCenter - cx : fixed - cx,
              horizontal ? fixed - cz : segCenter - cz,
              axis,
              height
            );
          }
          const openW = dEnd - dStart;
          const openCenter = (dStart + dEnd) / 2;
          this._addDoorwayFrame(
            this.houseRoot,
            openW,
            Math.min(1.24, height - 0.1),
            horizontal ? openCenter - cx : fixed - cx,
            horizontal ? fixed - cz : openCenter - cz,
            axis,
            height
          );
          cursor = dEnd;
        }
        if (along + 1 - cursor > 0.02) {
          const segLen = along + 1 - cursor;
          const segCenter = (cursor + along + 1) / 2;
          this._addSolidRun(
            this.houseRoot,
            segLen,
            horizontal ? segCenter - cx : fixed - cx,
            horizontal ? fixed - cz : segCenter - cz,
            axis,
            height
          );
        }
        continue;
      }

      const centerPos = along + 0.5;
      const wx = horizontal ? centerPos - cx : fixed - cx;
      const wz = horizontal ? fixed - cz : centerPos - cz;

      const patioWall = !shared && balcony && balcony.room === sp && horizontal && rear && fixed === balcony.wallY
        && along + 1 > balcony.x && along < balcony.x + balcony.width;
      const tallRearWindow = !shared && !occluded && rear && sp.kind !== "hallway"
        && (horizontal ? (sp.kind === "kitchen" ? index >= 1 : index % 2 === 1) : index % 2 === 0 || sp.kind === "bedroom");

      if (patioWall) {
        this._addWindowSegment(this.houseRoot, 1.0, axis, wx, wz, 0.02, 1.38, height, false);
      } else if (tallRearWindow) {
        const sillH = sp.kind === "kitchen" || sp.kind === "bathroom" ? 0.68 : sp.kind === "bedroom" && !horizontal ? 0.14 : 0.34;
        const winH = sp.kind === "kitchen" || sp.kind === "bathroom" ? 0.72 : sp.kind === "bedroom" && !horizontal ? 1.26 : 1.06;
        this._addWindowSegment(this.houseRoot, 1.0, axis, wx, wz, sillH, winH, height, true);
      } else {
        this._addSolidRun(this.houseRoot, 1.02, wx, wz, axis, height);
      }

      // Exterior snow cap on tall/mid exterior wall tops
      if (!shared && height >= MID_H) {
        const capY = height + CAP_H + 0.024;
        if (horizontal) this._addBox(this.snowGroup, 1.04, 0.056, WALL_T + 0.04, wx, capY, wz, this.kit.matSnow, true, true);
        else this._addBox(this.snowGroup, WALL_T + 0.04, 0.056, 1.04, wx, capY, wz, this.kit.matSnow, true, true);
      }
    }

    // User furniture
    for (const item of world.furniture ?? []) {
      const space = byId.get(item.room_id);
      const size = world.furniture_sizes?.[item.kind];
      if (!space || !size) continue;
      const targetW = (size[0] * space.width) / 100;
      const targetD = (size[1] * space.height) / 100;
      const fx = space.x + (space.width * item.x) / 100 - cx;
      const fz = space.y + (space.height * item.y) / 100 - cz;
      this._buildFurnitureItem(this.houseRoot, item.kind, fx, fz, targetW, targetD, this._roomIsLit(world, room, space));
    }

    // Overlap-safe starter details
    this._populateStarterProps(world, room, byId.get(room.id), byId.get("hall"), spaces.find((s) => s.kind === "kitchen"), cx, cz);

    // HA ceiling lights -> real Three.js PointLights
    for (const light of world.lights ?? []) {
      const space = byId.get(light.room_id);
      if (!space || light.state !== "on") continue;
      const lx = space.x + (space.width * light.x) / 100 - cx;
      const lz = space.y + (space.height * light.y) / 100 - cz;
      const strength = light.brightness == null ? 0.85 : 0.28 + light.brightness / 340;
      const col = rgbToHex(light.rgb_color, "#ffd396");
      const pt = new THREE.PointLight(col, 2.2 * strength, Math.max(space.width, space.height) * 1.65, 1.5);
      pt.position.set(lx, 1.18, lz);
      this.houseRoot.add(pt);
      this.practicalLights.push({ light: pt, baseIntensity: 2.2 * strength });
    }

    // Mori
    const mori = findVisibleMoriSpot(room, world);
    this._buildMori(mori.x - cx, mori.y - cz, mori.sitting);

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

    // Flat selection border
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
    this.houseRoot.add(this.selectionMesh);

    this._updateDefaultFraming(layoutChanged);
    this.setSelectedRoom(selectedRoomId);
    this.setWeather(this.weather);
    this.renderer.shadowMap.needsUpdate = true;
  }

  setSelectedRoom(roomId) {
    this.selectedRoomId = roomId;
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId) ?? this.interactiveFloors[0];
    if (!floor || !this.selectionMesh) return;
    const s = floor.userData.space;
    this.selectionMesh.position.set(floor.position.x, 0.014, floor.position.z);
    this.selectionMesh.scale.set(s.width - 0.14, s.height - 0.14, 1);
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
    for (const wb of this.windowBackdrops) wb.material = this.kit.cityMaterials[this.weather.sky] ?? this.kit.cityMaterials.neutral;
    for (const sb of this.sunbeams) sb.opacity = this.weather.sky === "day" ? 0.14 : 0.0;
    for (const fl of this.flowerMeshes) fl.visible = this.weather.sky !== "snow";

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
    this.rainSystem.visible = this.weather.motion === "rain";
    this.snowGroupFX.visible = this.weather.motion === "snow";
    this.starSystem.visible = this.weather.sky === "night";
    this.fireflyGroup.visible = this.weather.sky === "night";
    this.renderer.shadowMap.needsUpdate = true;
  }

  _updateDefaultFraming(snap = false) {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    const aspect = Math.max(0.8, w / h);
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    const halfW = this.bounds.width * 0.52;
    const halfH = Math.max(2.66, this.bounds.depth * 0.44);
    const distW = halfW / (aspect * Math.tan(fovRad / 2));
    const distH = halfH / Math.tan(fovRad / 2);
    this.defaultRadius = Math.max(10.8, Math.max(distW, distH) * 1.15);
    if (snap || !this.hasFramed) {
      this.targetRadius = this.radius = this.defaultRadius;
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
    this._updateDefaultFraming(false);
  }

  orbit(dx, dy) {
    this.targetTheta -= dx * 0.0085;
    this.targetPhi = THREE.MathUtils.clamp(this.targetPhi - dy * 0.007, 0.3, 1.18);
  }

  zoom(deltaY) {
    this.targetRadius = THREE.MathUtils.clamp(
      this.targetRadius + deltaY * 0.006,
      this.defaultRadius * 0.52,
      this.defaultRadius * 1.65
    );
  }

  resetCamera() {
    this.targetTheta = 0;
    this.targetPhi = 0.86;
    this.targetRadius = this.defaultRadius;
  }

  isSettling() {
    return (
      Math.abs(this.targetTheta - this.theta)
      + Math.abs(this.targetPhi - this.phi)
      + Math.abs(this.targetRadius - this.radius)
    ) > 0.0015;
  }

  projectRoomLabel(roomId) {
    const floor = this.interactiveFloors.find((f) => f.userData.roomId === roomId) ?? this.interactiveFloors[0];
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!floor || !w || !h) return null;
    const v = new THREE.Vector3(floor.position.x, 0.92, floor.position.z).project(this.camera);
    if (v.z < -1 || v.z > 1) return { x: 0, y: 0, visible: false };
    const x = (v.x * 0.5 + 0.5) * w;
    const y = (-v.y * 0.5 + 0.5) * h;
    return { x, y, visible: x >= 12 && x <= w - 12 && y >= 24 && y <= h - 12 };
  }

  roomAt(clientX, clientY) {
    if (!this.interactiveFloors.length) return undefined;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return undefined;
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.interactiveFloors, false);
    return hits[0]?.object.userData.roomId;
  }

  render(now, dt, animateMotion) {
    this.theta += (this.targetTheta - this.theta) * 0.14;
    this.phi += (this.targetPhi - this.phi) * 0.14;
    this.radius += (this.targetRadius - this.radius) * 0.14;

    this.camera.position.set(
      this.lookTarget.x + this.radius * Math.sin(this.phi) * Math.sin(this.theta),
      this.lookTarget.y + this.radius * Math.cos(this.phi),
      this.lookTarget.z + this.radius * Math.sin(this.phi) * Math.cos(this.theta)
    );
    this.camera.lookAt(this.lookTarget);

    if (animateMotion) {
      const t = now / 1000;
      if (this.moriGroup) this.moriGroup.position.y = this.moriBaseY + Math.sin(t * 2.5) * 0.012;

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
    disposeObjectTree(this.skyFxGroup, this.sharedMaterials);
    disposeObjectTree(this.weatherFxGroup, this.sharedMaterials);
    if (this.skyTexture) this.skyTexture.dispose();
    this.kit.dispose();
    this.renderer.dispose();
  }
}
