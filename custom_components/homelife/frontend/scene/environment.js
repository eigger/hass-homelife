import { setAzaleaSeason } from "./mild-seats.js";
import { excludeInterior, makeMotes } from "./season-effects.js";
import { addInstances, isYard } from "./shared.js";
import * as THREE from "../vendor/three.module.min.js";
import { makeRoundedPlateGeo, makeSkyTexture, makeMoonPhaseTexture } from "../diorama-materials.js";
import { FOG_DENSITY, LIGHT_DISTANCE, YARD_FLOOR_Y, YARD_Y, disposeObjectTree, followLens } from "./shared.js";
import { STARS, CONSTELLATION_LINES } from "./constellations.js";
import {
  SKY_HEADING_DEG,
  localSiderealTimeRad,
  equatorialToHorizontal,
  resolveSunPosition,
  computeMoonState,
  horizontalToSkyVector,
  twilightFactor,
} from "./astronomy.js";

export function skyBowlPosition(
  altitudeDeg,
  azimuthDeg,
  radius,
  heading = "south",
  yBase = 1.56,
  ySpan = 1.08,
  minHorizFrac = 0.50,
) {
  const altRad = (Math.max(0, altitudeDeg) * Math.PI) / 180;
  const horizR = radius * (minHorizFrac + (1 - minHorizFrac) * Math.cos(altRad));
  const unit = horizontalToSkyVector(0, azimuthDeg, horizR, heading);
  return {
    x: unit.x,
    y: yBase + Math.sin(altRad) * ySpan,
    z: unit.z,
  };
}

export function dioramaLightElevation(altitudeDeg, minElev = 58, maxElev = 80) {
  const clamped = Math.max(0, Math.min(90, Number.isFinite(altitudeDeg) ? altitudeDeg : 0));
  return minElev + (clamped / 90) * (maxElev - minElev);
}

function celestialBackdropPosition(altitudeDeg, azimuthDeg, heading, bounds) {
  const altitude = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(altitudeDeg, 0, 90));
  const direction = horizontalToSkyVector(0, azimuthDeg, 1, heading);
  const halfWidth = bounds.width / 2;
  const halfDepth = bounds.depth / 2;
  // Intersect the yard perimeter along the actual azimuth, then leave a gap beyond it.
  const edge = 1 / Math.max(Math.abs(direction.x) / halfWidth, Math.abs(direction.z) / halfDepth);
  const distance = edge + 0.28 + 0.37 * Math.cos(altitude);
  return {
    x: direction.x * distance,
    y: 1.64 + 0.44 * Math.sin(altitude),
    z: bounds.baseZ + direction.z * distance,
  };
}

function pinSkyBackdropDepth(mat) {
  mat.depthTest = true;
  mat.depthWrite = false;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      "#include <project_vertex>\nif (gl_Position.w > 0.0 && gl_Position.z <= gl_Position.w) { gl_Position.z = gl_Position.w * 0.9998; }",
    );
  };
  mat.customProgramCacheKey = () => "homelife-sky-backdrop-depth";
  return mat;
}

const WEATHER_THEMES = {
  day: {
    skyTop: "#6ca6d4",
    skyBottom: "#d6eaf6",
    hemiSky: "#e9f6ff",
    hemiGround: "#98846c",
    hemiInt: 0.94,
    dirColor: "#ffd9ab",
    dirInt: 3.1,
    dirPos: [-6.5, 8.2, 4.5],
    turfColor: "#77ad64",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#dfd7c9",
    practicalScale: 0.9,
    envIntensity: 0.4,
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
    envIntensity: 0.42,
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
    envIntensity: 0.45,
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
    envIntensity: 0.5,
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
    envIntensity: 0.36,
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
    envIntensity: 0.18,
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
    turfColor: "#719b62",
    turfRough: 0.88,
    turfMetal: 0.0,
    stoneColor: "#d6cfc2",
    practicalScale: 0.95,
    envIntensity: 0.45,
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

export class SceneEnvironmentMethods {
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
    // The path and mailbox stay in front of a front door onto the yard, on the yard's grass.
    const yard = spaces.find(isYard);
    const rooms = yard ? spaces.filter((space) => space !== yard) : spaces;
    const inYard = (x, z) => Boolean(yard) && x + cx > yard.x && x + cx < yard.x + yard.width
      && z + cz > yard.y && z + cz < yard.y + yard.height;
    if (entrance) {
      if (entrance.axis === "vertical") {
        entranceOutDx = rooms.some(
          (s) => entrance.x + 0.5 >= s.x && entrance.x + 0.5 < s.x + s.width && entrance.y >= s.y && entrance.y < s.y + s.height
        ) ? -1 : 1;
      } else {
        entranceOutDz = rooms.some(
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

    // What stands on the lawn, for the lawn mower to keep clear of.
    const obstacles = [];
    const occupy = (x, z, hw, hd = hw) => obstacles.push({ x, z, hw, hd });

    // Stepping stones + mailbox aligned to entrance
    const puddleSpots = [];
    if (entrance) {
      const ex = entrance.x - cx;
      const ez = entrance.y - cz;
      const stepDx = entranceOutDx;
      const stepDz = entranceOutDz;

      const contacts = [];
      for (let i = 0; i < 3; i++) {
        const dist = 0.58 + i * 0.31;
        const sx = ex + stepDx * dist + (stepDz ? (i % 2 ? 0.05 : -0.05) : 0);
        const sz = ez + stepDz * dist + (stepDx ? (i % 2 ? 0.05 : -0.05) : 0);
        // Nearly flush with the yard's grass, where residents walk over it.
        const stoneY = inYard(sx, sz) ? YARD_FLOOR_Y - 0.016 : YARD_Y;
        const st = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.03, 14), this.kit.matSteppingStone);
        st.scale.set(1.2, 1, 0.88);
        st.position.set(sx, stoneY + 0.015, sz);
        st.receiveShadow = true;
        this.houseRoot.add(st);
        occupy(sx, sz, 0.23, 0.17);
        // Trim the outer stone's footprint where the path reaches the plinth edge.
        const left = Math.max(-baseW / 2, sx - 0.295);
        const right = Math.min(baseW / 2, sx + 0.295);
        contacts.push([(left + right) / 2, sz, right - left, 0.44, inYard(sx, sz) ? YARD_FLOOR_Y : YARD_Y]);

        const stSnow = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.024, 14), this.kit.matSnow);
        stSnow.scale.set(1.18, 1, 0.86);
        stSnow.position.set(sx, stoneY + 0.032, sz);
        this.snowGroup.add(stSnow);
      }

      const mbX = ex + stepDx * 0.68 + (stepDz ? 0.55 : 0);
      const mbZ = ez + stepDz * 0.68 + (stepDx ? 0.55 : 0);
      const mbY = inYard(mbX, mbZ) ? YARD_FLOOR_Y : YARD_Y;
      const mailbox = this._addShadowBlob(this.houseRoot, 0.28, 0.28, mbX, mbZ, 0.48, mbY + 0.005);
      contacts.push([mbX, mbZ, 0.23, 0.23, mbY]);
      this.entryShadows = { mailbox, contacts };
      occupy(mbX, mbZ, 0.12);
      this._addBox(this.houseRoot, 0.08, 0.025, 0.08, mbX, mbY + 0.012, mbZ, this.kit.matMetalDark);
      this._addBox(this.houseRoot, 0.055, 0.3, 0.055, mbX, mbY + 0.15, mbZ, this.kit.matWoodMid);
      const mbMat = this._stdMat("#d66857", 0.72);
      this._addRoundedBox(this.houseRoot, 0.16, 0.085, 0.22, mbX, mbY + 0.33, mbZ, mbMat, 0.014);
      const mbTop = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.215, 12), mbMat);
      mbTop.rotation.x = Math.PI / 2;
      mbTop.position.set(mbX, mbY + 0.37, mbZ);
      mbTop.castShadow = true;
      this.houseRoot.add(mbTop);
      this._addBox(this.houseRoot, 0.11, 0.022, 0.016, mbX, mbY + 0.34, mbZ + 0.11, this.kit.matMetalDark, false, false);
      this._addBox(this.houseRoot, 0.012, 0.075, 0.02, mbX + 0.086, mbY + 0.36, mbZ - 0.02, this._stdMat("#d94e45", 0.65));
      this._addBox(this.snowGroup, 0.15, 0.034, 0.21, mbX, mbY + 0.44, mbZ, this.kit.matSnow);

      if (!inYard(ex + stepDx * 0.5, ez + stepDz * 0.5)) puddleSpots.push([ex + stepDx * 0.9 - (stepDz ? 0.48 : 0), ez + stepDz * 0.9 - (stepDx ? 0.48 : 0), 0.36, 0.24]);
    }

    const entEx = entrance ? entrance.x - cx : Infinity;
    const entEz = entrance ? entrance.y - cz : Infinity;
    const balMinX = balcony ? balcony.x - cx - 0.25 : Infinity;
    const balMaxX = balcony ? balcony.x - cx + balcony.width + 0.25 : -Infinity;
    const balMinZ = balcony ? balcony.y - cz - 0.25 : Infinity;
    const balMaxZ = balcony ? balcony.y - cz + balcony.depth + 0.25 : -Infinity;
    const clearOfAccess = (x, z) => {
      if (entrance && Math.hypot(x - entEx, z - entEz) < 1.05) return false;
      if (balcony && x >= balMinX && x <= balMaxX && z >= balMinZ && z <= balMaxZ) return false;
      return true;
    };

    // Leave the entrance path and balcony clear even with the larger crowns.
    for (const side of [-1, 1]) {
      const x = side * (baseW / 2 - 0.54);
      const treeZ = baseZ - (side < 0 ? 0.98 : 0.53);
      const bushZ = baseZ + baseD / 2 - 0.54;
      if (clearOfAccess(x, treeZ)) {
        this._addGardenTree(this.houseRoot, x, treeZ, side < 0 ? 1.33 : 1.19);
        occupy(x, treeZ, 0.5);
      }
      if (clearOfAccess(x, bushZ)) {
        this._addGardenBush(this.houseRoot, x, bushZ, side < 0 ? 1.28 : 1.16);
        occupy(x, bushZ, 0.36);
      }
    }

    // Low miniature timber garden fences along outer rear corners.
    const posts = [], rails = [];
    const rearFenceZ = baseZ - baseD / 2 + 0.26;
    for (const side of [-1, 1]) {
      const fStart = side < 0 ? -baseW / 2 + 0.34 : baseW / 2 - 1.14;
      const fEnd = side < 0 ? -baseW / 2 + 1.14 : baseW / 2 - 0.34;
      const fMid = (fStart + fEnd) / 2;
      if (clearOfAccess(fMid, rearFenceZ)) {
        const span = Math.abs(fEnd - fStart);
        for (let p = 0; p < 3; p++) {
          const px = fStart + (span * p) / 2;
          posts.push([px, YARD_Y + 0.115, rearFenceZ, 0.045, 0.23, 0.045]);
        }
        rails.push([fMid, YARD_Y + 0.18, rearFenceZ, span + 0.04, 0.032, 0.024]);
        rails.push([fMid, YARD_Y + 0.095, rearFenceZ, span + 0.04, 0.032, 0.024]);
        occupy(fMid, rearFenceZ, span / 2 + 0.03, 0.03);
        this._addBox(this.snowGroup, span + 0.04, 0.022, 0.032, fMid, YARD_Y + 0.205, rearFenceZ, this.kit.matSnow);
      }
    }

    if (posts.length) {
      addInstances(this.houseRoot, this.pool?.unitBox ?? new THREE.BoxGeometry(), this.kit.matWoodMid, posts);
      addInstances(this.houseRoot, this.pool?.unitBox ?? new THREE.BoxGeometry(), this.kit.matWoodLight, rails);
    }

    // Accent garden pebbles near yard corners & trees + two path bollard lanterns
    for (const [sx, sz, sr] of [
      [-baseW / 2 + 0.72, baseZ - 0.56, 0.055],
      [-baseW / 2 + 0.82, baseZ - 0.48, 0.038],
      [baseW / 2 - 0.72, baseZ - 0.54, 0.05],
      [-baseW / 2 + 0.92, baseZ + baseD / 2 - 0.36, 0.048],
      [baseW / 2 - 0.94, baseZ + baseD / 2 - 0.34, 0.044],
    ]) {
      if (!clearOfAccess(sx, sz)) continue;
      const stone = new THREE.Mesh(
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(sr, 10, 8),
        this.kit.matSteppingStone
      );
      if (this.pool) stone.scale.set(sr * 1.35, sr * 0.55, sr * 1.1);
      else stone.scale.set(1.35, 0.55, 1.1);
      stone.position.set(sx, YARD_Y + sr * 0.4, sz);
      stone.receiveShadow = true;
      this.houseRoot.add(stone);
      occupy(sx, sz, sr * 1.35);
    }

    const lanternZ = baseZ + baseD / 2 - 0.28;
    for (const lx of [-baseW / 2 + 0.92, baseW / 2 - 0.92]) {
      if (!clearOfAccess(lx, lanternZ)) continue;
      occupy(lx, lanternZ, 0.05);
      this._addShadowBlob(this.houseRoot, 0.22, 0.22, lx, lanternZ, 0.42, YARD_Y + 0.005);
      this._addBox(this.houseRoot, 0.06, 0.025, 0.06, lx, YARD_Y + 0.012, lanternZ, this.kit.matMetalDark);
      this._addBox(this.houseRoot, 0.042, 0.2, 0.042, lx, YARD_Y + 0.12, lanternZ, this.kit.matMetalDark);
      this._addExteriorSconce(this.houseRoot, lx, YARD_Y + 0.22, lanternZ, "#ffcf82", 1.15, 2.4, 0.032);
      this._addBox(this.houseRoot, 0.072, 0.016, 0.072, lx, YARD_Y + 0.255, lanternZ, this.kit.matMetalDark);
    }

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

    if (balcony) occupy((balMinX + balMaxX) / 2, (balMinZ + balMaxZ) / 2, (balMaxX - balMinX) / 2, (balMaxZ - balMinZ) / 2);
    this.mowerYard = { baseW, baseD, baseZ, houseMaxZ: maxY - cz, obstacles };

    return { baseW, baseD, baseZ };
  }

  _buildSkyAndWeatherFX() {
    disposeObjectTree(this.skyFxGroup, this.sharedMaterials, this.sharedGeometries);
    disposeObjectTree(this.weatherFxGroup, this.sharedMaterials, this.sharedGeometries);
    this.skyFxGroup.clear();
    this.weatherFxGroup.clear();
    this.cloudMeshes = [];
    this.cloudMats = [];
    this.fireflies = [];

    // 3D Sun
    this.sunGroup = new THREE.Group();
    this.sunGroup.add(new THREE.Mesh(new THREE.SphereGeometry(0.28, 20, 16), new THREE.MeshBasicMaterial({ color: "#fff5c4" })));
    const sunSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.kit.texSunGlow, color: "#ffe799", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    sunSprite.scale.set(1.85, 1.85, 1);
    this.sunGroup.add(sunSprite);
    this.skyFxGroup.add(this.sunGroup);

    // 3D Crescent Moon (dynamic lunar phase texture)
    this.moonGroup = new THREE.Group();
    this.moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._getMoonPhaseTexture(0.5), transparent: true, depthWrite: false }));
    this.moonSprite.scale.set(1.5, 1.5, 1);
    this.moonGroup.add(this.moonSprite);
    this.skyFxGroup.add(this.moonGroup);

    // Drifting 3D Fluffy Clouds
    this.cloudGroup = new THREE.Group();
    this.cloudGroup.position.y = 0.48;
    const puffOffsets = [
      [0, 0, 0, 0.34], [-0.32, -0.06, 0.04, 0.25], [0.32, -0.05, -0.02, 0.27],
      [0.14, 0.14, 0.05, 0.24], [-0.14, 0.12, -0.04, 0.23],
    ];
    for (const spec of [
      { x: -0.40, y: 1.05, z: -0.68, s: 0.78, speed: 0.14 },
      { x: 0.04, y: 0.82, z: -0.86, s: 0.88, speed: 0.1 },
      { x: 0.31, y: 1.15, z: -0.74, s: 0.72, speed: 0.12 },
      { x: -0.19, y: 0.92, z: -0.97, s: 0.82, speed: 0.09 },
    ]) {
      const cg = new THREE.Group();
      cg.position.set(0, spec.y, spec.z);
      cg.scale.setScalar(spec.s);
      const cMat = new THREE.MeshStandardMaterial({ color: "#ffffff", emissive: "#d8e4f0", emissiveIntensity: 0.42, roughness: 0.9 });
      this.cloudMats.push(cMat);
      const sphere = this.pool?.getDetailGeometry("cloud", () => new THREE.SphereGeometry(1, 14, 12))
        ?? new THREE.SphereGeometry(1, 14, 12);
      addInstances(cg, sphere, cMat, puffOffsets.map(([x, y, z, r]) =>
        [x, y, z, 1.2 * r, 0.85 * r, 0.95 * r]), false);
      this.cloudGroup.add(cg);
      this.cloudMeshes.push({ mesh: cg, speed: spec.speed, baseY: spec.y, offsetX: spec.x });
    }
    this.skyFxGroup.add(this.cloudGroup);
    this._positionClouds();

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
      return followLens(new THREE.Points(geo, mat));
    };
    this.snowNear = makeSnowLayer(170, 0.27, 0.96);
    this.snowFar = makeSnowLayer(190, 0.19, 0.88);
    this.snowGroupFX.add(this.snowNear, this.snowFar);
    this.weatherFxGroup.add(this.snowGroupFX);

    // Real night-sky stars & constellations
    this.starIndex = new Map(STARS.map((s, idx) => [s[0], idx]));
    const starPos = new Float32Array(STARS.length * 3);
    const starCol = new Float32Array(STARS.length * 3);
    const tmpCol = new THREE.Color();
    STARS.forEach(([, , , mag, hex], idx) => {
      tmpCol.set(hex || "#f6f8ff");
      const brightness = Math.max(0.45, Math.min(1.0, 1.08 - mag * 0.14));
      starCol[idx * 3] = tmpCol.r * brightness;
      starCol[idx * 3 + 1] = tmpCol.g * brightness;
      starCol[idx * 3 + 2] = tmpCol.b * brightness;
    });
    this.starBaseColors = new Float32Array(starCol);
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute("color", new THREE.BufferAttribute(starCol, 3));
    starGeo.setDrawRange(0, 0);
    this.starMat = pinSkyBackdropDepth(new THREE.PointsMaterial({
      vertexColors: true,
      map: this.kit.texParticle,
      size: 0.26,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }));
    this.starSystem = followLens(new THREE.Points(starGeo, this.starMat));
    this.starSystem.frustumCulled = false;
    this.starSystem.renderOrder = -10;
    this.weatherFxGroup.add(this.starSystem);

    const linePos = new Float32Array(CONSTELLATION_LINES.length * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(linePos, 3));
    lineGeo.setDrawRange(0, 0);
    this.constellationMat = pinSkyBackdropDepth(new THREE.LineBasicMaterial({
      color: "#a8cdf8",
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }));
    this.constellationLines = new THREE.LineSegments(lineGeo, this.constellationMat);
    this.constellationLines.frustumCulled = false;
    this.constellationLines.renderOrder = -11;
    this.weatherFxGroup.add(this.constellationLines);

    this.houseHalfSize = new THREE.Vector2();
    this.openSky = new THREE.Vector4();
    for (const system of [this.rainSystem, this.snowNear, this.snowFar]) {
      excludeInterior(system.material, this.houseHalfSize, this.openSky);
    }
    this.petals = makeMotes(this.weatherFxGroup, 32, this.kit.texPetal);
    this.petalsAlt = makeMotes(this.weatherFxGroup, 16, this.kit.texLeafAlt ?? this.kit.texLeaf);
    this.dust = makeMotes(this.weatherFxGroup, 40, this.kit.texParticle);
    this.dust.material.color.set("#fff3bc");
    this.dust.material.size = 0.054;

    // Night garden fireflies
    this.fireflyGroup = new THREE.Group();
    for (let i = 0; i < 14; i++) {
      const fMat = new THREE.MeshBasicMaterial({ color: "#ffe78c", transparent: true, opacity: 0.85 });
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), fMat);
      this.fireflyGroup.add(orb);
      this.fireflies.push({ mesh: orb, mat: fMat, bx: 0, by: 0.12, bz: 0, phase: i * 1.1 });
    }
    this.weatherFxGroup.add(this.fireflyGroup);
    this._updateCelestialSky();
  }

  _positionFireflies() {
    this.fireflies.forEach((f, i) => {
      f.bx = (i % 2 ? 1 : -1) * (this.bounds.width / 2 - 0.53);
      f.bz = ((i * 1.5) % (this.bounds.depth - 0.6)) - this.bounds.depth / 2 + 0.3 + this.bounds.baseZ;
      f.by = 0.05 + (i % 4) * 0.12;
      f.mesh.position.set(f.bx, f.by, f.bz);
    });
  }

  _positionClouds(resetDrift = true) {
    this.cloudGroup.position.z = this.bounds.baseZ - this.bounds.depth / 2;
    if (resetDrift) {
      for (const cloud of this.cloudMeshes) cloud.mesh.position.x = cloud.offsetX * this.bounds.width;
    }
  }

  _updateSkyBackdropVisibility() {
    const cameraX = Math.sin(this.theta);
    const cameraZ = Math.cos(this.theta);
    // Sky objects on the viewer's side of the yard would appear over the foreground.
    for (const body of [this.sunGroup, this.moonGroup]) {
      const { x, z } = body.position;
      const dz = z - this.bounds.baseZ;
      body.visible = body.userData.visibleInWeather && x * cameraX + dz * cameraZ <= Math.hypot(x, dz) * 0.25;
    }
    this.cloudGroup.visible = cameraZ >= -0.25 && Boolean(this.cloudGroup.userData.visibleInWeather);
  }

  setSeason(season) {
    this.season = ["spring", "summer", "autumn", "winter"].includes(season) ? season : "spring";
    for (const { group } of this.furnitureGroups?.values() ?? []) {
      if (group.userData.azalea) setAzaleaSeason(group.userData.azalea, this.season);
    }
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

  setSkyHeading(heading) {
    const valid = Object.hasOwn(SKY_HEADING_DEG, heading) ? heading : "south";
    this.skyHeading = valid;
    if (this.celestial) this.celestial.heading = valid;
    if (this.starSystem) this._updateCelestialSky();
  }

  setCelestial({ lat, lon, date, sunState, heading } = {}) {
    if (!this.celestial) this.celestial = { lat: 37.5665, lon: 126.978, date: null, sunState: null, heading: "south" };
    if (Number.isFinite(lat)) this.celestial.lat = lat;
    if (Number.isFinite(lon)) this.celestial.lon = lon;
    if (date !== undefined) this.celestial.date = date;
    if (sunState !== undefined) this.celestial.sunState = sunState;
    if (heading && Object.hasOwn(SKY_HEADING_DEG, heading)) {
      this.skyHeading = heading;
      this.celestial.heading = heading;
    }
    if (this.starSystem) this._updateCelestialSky();
  }

  _skyBowlPosition(altitudeDeg, azimuthDeg, radius, heading, yBase = 1.56, ySpan = 1.08, minHorizFrac = 0.50) {
    return skyBowlPosition(altitudeDeg, azimuthDeg, radius, heading, yBase, ySpan, minHorizFrac);
  }

  _getMoonPhaseTexture(phase) {
    const step = Math.round((((phase % 1) + 1) % 1) * 24) % 24;
    let tex = this.moonPhaseTextures?.get(step);
    if (!tex) {
      tex = makeMoonPhaseTexture(step / 24);
      this.moonPhaseTextures?.set(step, tex);
    }
    return tex;
  }

  _updateCelestialSky() {
    if (!this.starSystem || !this.celestial) return;
    const c = this.celestial;
    const date = c.date ?? new Date();
    const lat = Number.isFinite(c.lat) ? c.lat : 37.5665;
    const lon = Number.isFinite(c.lon) ? c.lon : 126.978;
    const heading = c.heading || this.skyHeading || "south";
    const t = WEATHER_THEMES[this.weather?.sky] ?? WEATHER_THEMES.neutral;

    const sun = resolveSunPosition({ sunState: c.sunState, date, lat, lon });
    const moon = computeMoonState(date, lat, lon);
    const tw = twilightFactor(sun.altitudeDeg);
    const explicitNight = this.weather?.sky === "night";
    const isNightSky = explicitNight || tw.mode === "night";
    const isTwilight = !explicitNight && tw.mode === "twilight" && ["day", "cloud", "neutral"].includes(this.weather?.sky);

    const skyR = Math.max(5.5, Math.max(this.bounds?.width ?? 9, this.bounds?.depth ?? 6) * 0.62);

    // 1. Sky gradient & lighting (blending sunrise/sunset warmth or astro night)
    let skyTop = t.skyTop;
    let skyBottom = t.skyBottom;
    let dirColor = t.dirColor;
    let dirInt = t.dirInt;
    let hemiSky = t.hemiSky;
    let hemiGround = t.hemiGround;
    let hemiInt = t.hemiInt;
    let envIntensity = t.envIntensity ?? 0.45;
    let practicalScale = t.practicalScale;
    let cacheKey = `${skyTop}|${skyBottom}`;

    if (isTwilight) {
      const wStep = Math.round(tw.warmth * 10);
      const w = wStep / 10;
      const topC = new THREE.Color(t.skyTop).lerp(new THREE.Color("#2b3d63"), w * 0.78);
      const botC = new THREE.Color(t.skyBottom).lerp(new THREE.Color("#f0a472"), w * 0.82);
      skyTop = `#${topC.getHexString()}`;
      skyBottom = `#${botC.getHexString()}`;
      cacheKey = `tw_${this.weather?.sky}_${wStep}`;
      dirColor = `#${new THREE.Color(t.dirColor).lerp(new THREE.Color("#ffb070"), w * 0.85).getHexString()}`;
      dirInt = t.dirInt * (0.52 + 0.48 * tw.daylight);
      hemiSky = `#${new THREE.Color(t.hemiSky).lerp(new THREE.Color("#d9a998"), w * 0.6).getHexString()}`;
      hemiInt = t.hemiInt * (0.72 + 0.28 * tw.daylight);
      envIntensity = (t.envIntensity ?? 0.45) * (0.55 + 0.45 * tw.daylight);
      practicalScale = t.practicalScale * (1 + 0.25 * w);
    } else if (!explicitNight && tw.mode === "night") {
      const nt = WEATHER_THEMES.night;
      skyTop = nt.skyTop;
      skyBottom = nt.skyBottom;
      cacheKey = `${skyTop}|${skyBottom}`;
      dirColor = nt.dirColor;
      dirInt = nt.dirInt * (0.75 + 0.55 * moon.fraction);
      hemiSky = nt.hemiSky;
      hemiGround = nt.hemiGround;
      hemiInt = nt.hemiInt;
      envIntensity = nt.envIntensity;
      practicalScale = nt.practicalScale;
    }

    let skyTex = this.skyTextures?.get(cacheKey);
    if (!skyTex) {
      skyTex = makeSkyTexture(skyTop, skyBottom);
      this.skyTextures?.set(cacheKey, skyTex);
    }
    this.skyTexture = skyTex;
    this.scene.background = skyTex;

    this.hemiLight.color.set(hemiSky);
    this.hemiLight.groundColor.set(hemiGround);
    this.hemiLight.intensity = hemiInt;
    this.dirLight.color.set(dirColor);
    this.dirLight.intensity = dirInt;
    this._isNightEnv = Boolean(isNightSky);
    this._syncActiveEnvironment?.();
    if ("environmentIntensity" in this.scene) {
      this.scene.environmentIntensity = isNightSky && this.nightEnvRenderTarget
        ? Math.max(envIntensity, 0.32)
        : envIntensity;
    }

    // 2. Real Sun & Moon 3D position + directional shadow vector
    const skyScale = Math.min(1.4, skyR / 5.5);
    const sunPos = celestialBackdropPosition(sun.altitudeDeg, sun.azimuthDeg, heading, this.bounds);
    this.sunGroup.position.set(sunPos.x, sunPos.y, sunPos.z);
    this.sunGroup.userData.visibleInWeather = !isNightSky && sun.altitudeDeg > -2 && ["day", "cloud", "neutral"].includes(this.weather?.sky);

    const moonPos = celestialBackdropPosition(moon.altitudeDeg, moon.azimuthDeg, heading, this.bounds);
    this.moonGroup.position.set(moonPos.x, moonPos.y, moonPos.z);
    if (this.moonSprite) {
      const phaseTex = this._getMoonPhaseTexture(moon.phase);
      if (this.moonSprite.material.map !== phaseTex) {
        this.moonSprite.material.map = phaseTex;
        this.moonSprite.material.needsUpdate = true;
      }
    }
    this.moonGroup.userData.visibleInWeather = moon.altitudeDeg > 0 && (isNightSky || sun.altitudeDeg < 2);
    this._updateSkyBackdropVisibility();

    const lightSource = !isNightSky && sun.altitudeDeg > -2
      ? sun
      : moon.altitudeDeg > 0 ? moon : null;
    const lightElev = lightSource === sun && this.weather?.sky === "day"
      ? dioramaLightElevation(sun.altitudeDeg, 39, 71)
      : lightSource ? dioramaLightElevation(lightSource.altitudeDeg) : 66;
    const lightAzim = lightSource?.azimuthDeg ?? 210;
    const lightVec = horizontalToSkyVector(lightElev, lightAzim, LIGHT_DISTANCE, heading);
    const lightPosition = this._scratchVec.set(lightVec.x, lightVec.y, lightVec.z).add(this.dirLight.target.position);
    const movedLight = this.dirLight.position.distanceToSquared(lightPosition) > 0.000001;
    if (movedLight) {
      this.dirLight.position.copy(lightPosition);
      if (this.renderer?.shadowMap) this.renderer.shadowMap.needsUpdate = true;
    }

    this._practicalScale = practicalScale;
    const sconceOn = isNightSky || ["rain", "fog"].includes(this.weather?.sky);
    for (const s of this.exteriorSconces) {
      if (s.request) s.request.active = sconceOn;
      s.shadeMat.emissiveIntensity = sconceOn ? 1.45 : 0;
      s.shadeMat.color.set(sconceOn ? "#fff4df" : "#c8c2b8");
    }
    this._assignPracticalLightPool?.();

    this.windowLight = lightVec;
    this._updateBounceLights();
    for (const sb of this.sunbeams) {
      sb.opacity = !isNightSky && this.weather?.sky === "day" && sun.altitudeDeg > 0 ? 0.24 * (0.4 + 0.6 * tw.daylight) : 0.0;
    }

    // 3. Real 360° Night Sky Stars & Constellations
    const showStars = this.quality !== "low" && (explicitNight || sun.altitudeDeg < -3);
    this.starSystem.visible = showStars;
    this.constellationLines.visible = showStars;
    this.daylight = !isNightSky && sun.altitudeDeg > 0;
    this.morning = this.daylight && sun.azimuthDeg < 180 && sun.altitudeDeg < 55;
    this.summerEvening = isNightSky || (isTwilight && sun.azimuthDeg >= 180);

    if (showStars) {
      const fade = explicitNight ? 1 : Math.max(0, Math.min(1, (-3 - sun.altitudeDeg) / 7));
      this.starMat.opacity = 0.95 * fade;
      this.constellationMat.opacity = 0.34 * fade;

      const lst = localSiderealTimeRad(date, lon);
      const starR = skyR * 0.95;
      const posAttr = this.starSystem.geometry.attributes.position;
      const posArr = posAttr.array;
      const colAttr = this.starSystem.geometry.attributes.color;
      const colArr = colAttr.array;
      const visibleCoords = new Float32Array(STARS.length * 3);
      const visibleFlag = new Uint8Array(STARS.length);
      let starCount = 0;

      for (let i = 0; i < STARS.length; i++) {
        const [, raH, decD] = STARS[i];
        const hz = equatorialToHorizontal((raH * Math.PI) / 12, (decD * Math.PI) / 180, lat, lst);
        if (hz.altitudeDeg >= 2) {
          const p = this._skyBowlPosition(hz.altitudeDeg, hz.azimuthDeg, starR, heading, 0.85, 2.4 * skyScale, 0.22);
          posArr[starCount * 3] = p.x;
          posArr[starCount * 3 + 1] = p.y;
          posArr[starCount * 3 + 2] = p.z;
          colArr[starCount * 3] = this.starBaseColors[i * 3];
          colArr[starCount * 3 + 1] = this.starBaseColors[i * 3 + 1];
          colArr[starCount * 3 + 2] = this.starBaseColors[i * 3 + 2];
          starCount++;
          visibleCoords[i * 3] = p.x;
          visibleCoords[i * 3 + 1] = p.y;
          visibleCoords[i * 3 + 2] = p.z;
          visibleFlag[i] = 1;
        }
      }
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      this.starSystem.geometry.setDrawRange(0, starCount);

      const lineAttr = this.constellationLines.geometry.attributes.position;
      const lineArr = lineAttr.array;
      let lineVertCount = 0;
      for (let i = 0; i < CONSTELLATION_LINES.length; i++) {
        const [idA, idB] = CONSTELLATION_LINES[i];
        const ia = this.starIndex.get(idA);
        const ib = this.starIndex.get(idB);
        if (ia !== undefined && ib !== undefined && visibleFlag[ia] && visibleFlag[ib]) {
          const base = lineVertCount * 3;
          lineArr[base] = visibleCoords[ia * 3];
          lineArr[base + 1] = visibleCoords[ia * 3 + 1];
          lineArr[base + 2] = visibleCoords[ia * 3 + 2];
          lineArr[base + 3] = visibleCoords[ib * 3];
          lineArr[base + 4] = visibleCoords[ib * 3 + 1];
          lineArr[base + 5] = visibleCoords[ib * 3 + 2];
          lineVertCount += 2;
        }
      }
      lineAttr.needsUpdate = true;
      this.constellationLines.geometry.setDrawRange(0, lineVertCount);
    }
  }

  _updateBounceLights() {
    const bl = this.bounceLights;
    if (!bl) return;
    if (this.quality === "low") {
      bl.warmA.intensity = 0;
      bl.warmB.intensity = 0;
      bl.skyFill.intensity = 0;
      return;
    }
    const qScale = this.quality === "high" ? 1.0 : 0.7;
    const hw = Math.max(1.2, (this.bounds?.width ?? 6) * 0.24);
    const cz = this.bounds?.baseZ ?? -0.1;
    bl.warmA.position.set(-hw * 0.7, 0.62, cz);
    bl.warmB.position.set(hw * 0.85, 0.68, cz);
    bl.skyFill.position.set(-hw * 1.35, 1.72, cz - 1.3);

    const sky = this.weather?.sky ?? "neutral";
    const isNight = Boolean(this._isNightEnv);
    const anyPracticalOn = (this.practicalRequests ?? []).some((req) => req.active && req.baseIntensity > 0);
    if (isNight) {
      bl.warmA.color.set("#ffbe78");
      bl.warmB.color.set("#ffd09c");
      bl.skyFill.color.set("#88a8e0");
      bl.warmA.intensity = (anyPracticalOn ? 0.68 : 0.08) * qScale;
      bl.warmB.intensity = (anyPracticalOn ? 0.48 : 0.06) * qScale;
      bl.skyFill.intensity = 0.26 * qScale;
    } else if (sky === "day") {
      bl.warmA.color.set("#ffd7a8");
      bl.warmB.color.set("#ffebd2");
      bl.skyFill.color.set("#cfe4ff");
      bl.warmA.intensity = 0.56 * qScale;
      bl.warmB.intensity = 0.36 * qScale;
      bl.skyFill.intensity = 0.34 * qScale;
    } else if (["rain", "fog", "snow"].includes(sky)) {
      const cool = sky === "snow" ? "#edf4fb" : "#d0dce8";
      bl.warmA.color.set(cool);
      bl.warmB.color.set(cool);
      bl.skyFill.color.set("#bfd2e6");
      bl.warmA.intensity = (anyPracticalOn ? 0.34 : 0.22) * qScale;
      bl.warmB.intensity = (anyPracticalOn ? 0.26 : 0.16) * qScale;
      bl.skyFill.intensity = 0.24 * qScale;
    } else {
      bl.warmA.color.set("#f2e0c8");
      bl.warmB.color.set("#e9e0d4");
      bl.skyFill.color.set("#d4e2f0");
      bl.warmA.intensity = 0.32 * qScale;
      bl.warmB.intensity = 0.24 * qScale;
      bl.skyFill.intensity = 0.24 * qScale;
    }
  }

  setWeather(weather) {
    this.weather = weather ?? weatherScene();
    const t = WEATHER_THEMES[this.weather.sky] ?? WEATHER_THEMES.neutral;

    this.scene.fog = this.weather.sky === "fog" ? new THREE.FogExp2("#bcc8d0", FOG_DENSITY) : null;

    this.kit.matTurf.color.set(t.turfColor);
    this.kit.matTurf.map = this.weather.sky === "snow" ? null : this.kit.texGrass;
    this.kit.matTurf.normalMap = this.weather.sky === "snow"
      ? (this.kit.texSnowNormal ?? null)
      : (this.kit.texGrassNormal ?? null);
    this.kit.matTurf.roughness = t.turfRough;
    this.kit.matTurf.metalness = t.turfMetal;
    this.kit.matTurf.needsUpdate = true;
    this.kit.matSteppingStone.color.set(t.stoneColor);
    this.kit.matSteppingStone.roughness = this.weather.sky === "rain" ? 0.28 : 0.72;

    this.updateGarden();

    if (this.snowGroup) this.snowGroup.visible = this.weather.sky === "snow";
    if (this.puddleGroup) this.puddleGroup.visible = this.weather.sky === "rain";

    this.cloudGroup.userData.visibleInWeather = this.weather.sky === "day" || this.weather.sky === "cloud";
    this.cloudMats.forEach((m, idx) => {
      m.color.set(this.weather.sky === "cloud" ? "#e3ebf2" : "#ffffff");
      m.emissive.set(this.weather.sky === "cloud" ? "#b7c6d4" : "#f0e8d5");
      if (this.cloudMeshes[idx]) this.cloudMeshes[idx].mesh.visible = this.weather.sky === "cloud" || idx < 3;
    });

    this.rainMat.opacity = this.weather.heavy ? 0.28 : 0.2;
    this.rainSystem.visible = this.quality !== "low" && this.weather.motion === "rain";
    this.snowGroupFX.visible = this.quality !== "low" && this.weather.motion === "snow";
    this._updateCelestialSky();
    this.renderer.shadowMap.needsUpdate = true;
  }
}
