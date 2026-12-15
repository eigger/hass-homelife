import * as THREE from "../vendor/three.module.min.js";
import { makeRoundedPlateGeo, makeSkyTexture } from "../diorama-materials.js";
import { YARD_Y, disposeObjectTree } from "./shared.js";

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
}
