import { BalancedResolution } from "./render-policy.js";
import * as THREE from "./vendor/three.module.min.js";
import { VIEW_FOV } from "./scene/shared.js";
import { createMaterialKit, STUDIO_IBL_ASSET, STUDIO_IBL_NIGHT_ASSET } from "./diorama-materials.js";
import { syncFrostPane } from "./scene/season-effects.js";
import { createAssetLoader } from "./asset-loader.js";
import { createResourcePool } from "./scene/resource-pool.js";
import { ScenePropMethods } from "./scene/props.js";
import { SceneEnvironmentMethods, weatherScene } from "./scene/environment.js";
import { SceneFurnitureMethods } from "./scene/furniture.js";
import { SceneCharacterMethods } from "./scene/characters.js";
import { SceneRoomMethods } from "./scene/room.js";
import { SceneInteractionMethods } from "./scene/interaction.js";
import { SceneCameraRenderMethods } from "./scene/camera-render.js";
import { SceneClimateMethods } from "./scene/climate-rugs.js";
import { setClaySssLight } from "./scene/clay-residents.js";
import { installPcssShadow } from "./scene/pcss-shadow.js";
import { installMixin } from "./class-mixin.js";
export { weatherScene } from "./scene/environment.js";

const MAX_POINT_LIGHTS = 6;
const POINT_LIGHT_LIMITS = { low: 0, balanced: 4, high: 6 };
const SHADOW_SIZES = { low: 1024, balanced: 1024, high: 2048 };
const ANISOTROPY_LEVELS = { low: 1, balanced: 4, high: 8 };

export class Diorama3DRenderer {
  constructor(canvas, options = {}) {
    installPcssShadow();
    this.canvas = canvas;
    this.autoCutaway = true;
    this.quality = "balanced";
    this.allowPostProcess = options.allowPostProcess !== false;
    this.tiltShift = false;
    this.postProcess = null;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.97;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(VIEW_FOV, 1.6, 0.1, 80);
    this.kit = createMaterialKit();
    this._assetProgressListeners = new Set();
    this._glbModelOverrides = new Map();
    this._mountedGlbRecords = new Set();
    this.assets = createAssetLoader({
      onProgress: () => this._notifyAssetProgress(),
    });
    this.pool = createResourcePool();
    this.finishMaterials = [];
    this.sharedGeometries = this.pool.sharedGeometries;
    this.sharedMaterials = this.pool.sharedMaterials;
    for (const mat of this.kit.materials) this.sharedMaterials.add(mat);

    this.hemiLight = new THREE.HemisphereLight("#cfe0ee", "#6d747c", 1.0);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight("#eff4f8", 0.95);
    this.dirLight.castShadow = true;
    this.dirLight.shadow.mapSize.set(1024, 1024);
    this.dirLight.shadow.camera.near = 1;
    this.dirLight.shadow.camera.far = 28;
    this.dirLight.shadow.camera.left = -8.5;
    this.dirLight.shadow.camera.right = 8.5;
    this.dirLight.shadow.camera.top = 7.5;
    this.dirLight.shadow.camera.bottom = -7.5;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.02;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    this.pointLightPool = [];
    for (let i = 0; i < MAX_POINT_LIGHTS; i++) {
      const light = new THREE.PointLight("#ffbe6f", 0, 4, 1.4);
      this.scene.add(light);
      this.pointLightPool.push(light);
    }

    // Soft non-shadow-casting indirect bounce fill lights (warm floor/wall bounce + sky fill)
    this.bounceLights = {
      warmA: new THREE.PointLight("#ffd7a8", 0, 5.8, 1.45),
      warmB: new THREE.PointLight("#ffebd2", 0, 4.8, 1.5),
      skyFill: new THREE.PointLight("#cfe4ff", 0, 6.4, 1.35),
    };
    this.bounceLights.warmA.position.set(-1.1, 0.62, 0.05);
    this.bounceLights.warmB.position.set(1.6, 0.68, 0.05);
    this.bounceLights.skyFill.position.set(-2.2, 1.72, -1.5);
    this.scene.add(this.bounceLights.warmA, this.bounceLights.warmB, this.bounceLights.skyFill);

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
    this.fixtureStates = new Map();
    this.furnitureGroups = new Map();
    this.furnitureLiveTargets = new Map();
    this.openingGroups = new Map();
    this.openingAnimTargets = new Map();
    this.doorGroups = new Map();
    this.bindingIndicators = new Map();
    this.residentGroups = new Map();
    this.spacesById = new Map();
    this.allDoorsList = [];
    this.allOpeningsList = [];
    this.worldOrigin = { cx: 0, cz: 0 };
    this.practicalRequests = [];
    this.exteriorSconces = [];
    this.flowerMeshes = [];
    this.gardenBushes = [];
    this.splashInstances = [];
    this.sunbeams = [];
    this.breezeFX = [];
    this.shineFX = [];
    this.pulseFX = [];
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
    this.skyTextures = new Map();
    this.moonPhaseTextures = new Map();
    this.celestial = { lat: 37.5665, lon: 126.978, date: null, sunState: null, heading: "south" };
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
    this.lampLiveTarget = null;
    this.activePreview = null;
    this.activeOpeningKind = null;
    this.bookWorldPos = new Map();
    this.lampPulseMat = null;

    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._scratchVec = new THREE.Vector3();
    this._scratchWorldVec = new THREE.Vector3();
    this._lastCutawayKey = "";
    this._practicalScale = 0.95;
    this._disposed = false;

    this.envRenderTarget = null;
    this.nightEnvRenderTarget = null;
    this._studioIblTexture = null;
    this._studioIblNightTexture = null;
    this._isNightEnv = false;
    this._buildStudioEnvironment();
    this._buildSkyAndWeatherFX();
    this._loadStudioIbl();
    this.kit.loadSurfaceAssets?.(this.assets, () => this._syncPbrMaterials());
    this.kit.loadSpriteAndDecalAssets?.(this.assets, () => this._syncPbrMaterials());
  }

  _syncPbrMaterials() {
    if (this._disposed || !this.kit) return;
    const plaster = this.kit.matPlaster;
    for (const mat of this.finishMaterials ?? []) {
      if (mat.userData?.pbrKind) {
        this.kit.syncDynamicMaterial?.(mat);
        continue;
      }
      mat.map = plaster.map;
      mat.bumpMap = plaster.bumpMap;
      mat.normalMap = plaster.normalMap;
      if (plaster.normalMap && mat.normalScale && plaster.normalScale) {
        mat.normalScale.copy(plaster.normalScale);
      }
      mat.vertexColors = plaster.vertexColors;
      mat.roughness = plaster.roughness;
      mat.needsUpdate = true;
    }
    if (this.kit.matTurf) {
      this.kit.matTurf.normalMap = this.weather?.sky === "snow"
        ? (this.kit.texSnowNormal ?? null)
        : (this.kit.texGrassNormal ?? null);
      this.kit.matTurf.needsUpdate = true;
    }
    if (this.kit.syncDynamicMaterial) {
      for (const mat of this.sharedMaterials ?? []) {
        this.kit.syncDynamicMaterial(mat);
      }
      const syncTree = (root) => {
        root?.traverse((obj) => {
          if (!obj.material) return;
          if (Array.isArray(obj.material)) {
            for (const mat of obj.material) this.kit.syncDynamicMaterial(mat);
          } else {
            this.kit.syncDynamicMaterial(obj.material);
          }
        });
      };
      syncTree(this.houseRoot);
      syncTree(this.weatherFxGroup);
      syncTree(this.residentRoot);
    }
    if (this.kit.texFrost && this.frostPanes?.length) {
      for (const frost of this.frostPanes) {
        syncFrostPane(frost, this.kit.texFrost);
      }
    }
  }

  _syncActiveEnvironment() {
    if (this._disposed) return;
    if (this.quality === "low") {
      this.scene.environment = null;
      return;
    }
    const target = this._isNightEnv && this.nightEnvRenderTarget
      ? this.nightEnvRenderTarget
      : this.envRenderTarget;
    this.scene.environment = target ? target.texture : null;
  }

  _applyStudioIbl(tex, slot = "day") {
    if (this._disposed || !tex) return false;
    let pmrem = null;
    try {
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      pmrem = new THREE.PMREMGenerator(this.renderer);
      pmrem.compileEquirectangularShader();
      const nextTarget = pmrem.fromEquirectangular(tex);
      if (slot === "night") {
        this.nightEnvRenderTarget?.dispose();
        this.nightEnvRenderTarget = nextTarget;
        this._studioIblNightTexture = tex;
      } else {
        this.envRenderTarget?.dispose();
        this.envRenderTarget = nextTarget;
        this._studioIblTexture = tex;
      }
      this._syncActiveEnvironment();
      return true;
    } catch {
      return false;
    } finally {
      pmrem?.dispose();
    }
  }

  _loadStudioIbl() {
    this.assets?.loadTexture?.(STUDIO_IBL_ASSET.path, {
      colorSpace: STUDIO_IBL_ASSET.colorSpace,
      onLoad: (tex) => {
        this._applyStudioIbl(tex, "day");
      },
    });
    this.assets?.loadTexture?.(STUDIO_IBL_NIGHT_ASSET.path, {
      colorSpace: STUDIO_IBL_NIGHT_ASSET.colorSpace,
      onLoad: (tex) => {
        this._applyStudioIbl(tex, "night");
      },
    });
  }

  _buildStudioEnvironment() {
    if (this._studioIblNightTexture) {
      this._applyStudioIbl(this._studioIblNightTexture, "night");
    }
    if (this._studioIblTexture && this._applyStudioIbl(this._studioIblTexture, "day")) {
      return;
    }
    let domeGeo = null;
    let domeMat = null;
    let panelGeo = null;
    let warmPanelMat = null;
    let coolPanelMat = null;
    let pmrem = null;
    try {
      const envScene = new THREE.Scene();
      domeGeo = new THREE.SphereGeometry(12, 16, 12);
      domeMat = new THREE.MeshBasicMaterial({ color: "#dbe8f4", side: THREE.BackSide });
      envScene.add(new THREE.Mesh(domeGeo, domeMat));

      const skyLight = new THREE.HemisphereLight("#fff8eb", "#b8a894", 1.8);
      envScene.add(skyLight);

      panelGeo = new THREE.PlaneGeometry(8, 8);
      warmPanelMat = new THREE.MeshBasicMaterial({ color: "#fff1d6", side: THREE.DoubleSide });
      const warmPanel = new THREE.Mesh(panelGeo, warmPanelMat);
      warmPanel.position.set(-6, 7, 5);
      warmPanel.lookAt(0, 0, 0);
      envScene.add(warmPanel);

      coolPanelMat = new THREE.MeshBasicMaterial({ color: "#d4e6f8", side: THREE.DoubleSide });
      const coolPanel = new THREE.Mesh(panelGeo, coolPanelMat);
      coolPanel.position.set(6, 5, -4);
      coolPanel.lookAt(0, 0, 0);
      envScene.add(coolPanel);

      pmrem = new THREE.PMREMGenerator(this.renderer);
      this.envRenderTarget?.dispose();
      this.envRenderTarget = pmrem.fromScene(envScene, 0.04);
      this._syncActiveEnvironment();
    } catch {
      this.envRenderTarget = null;
      this.scene.environment = null;
    } finally {
      pmrem?.dispose();
      domeGeo?.dispose();
      domeMat?.dispose();
      panelGeo?.dispose();
      warmPanelMat?.dispose();
      coolPanelMat?.dispose();
    }
  }

  onAssetProgress(listener) {
    if (typeof listener !== "function") return () => {};
    this._assetProgressListeners?.add(listener);
    return () => {
      this._assetProgressListeners?.delete(listener);
    };
  }

  _notifyAssetProgress() {
    const progress = this.getAssetProgress();
    for (const listener of this._assetProgressListeners ?? []) {
      listener(progress);
    }
  }

  getAssetProgress() {
    return this.assets ? this.assets.getProgress() : { loaded: 0, total: 0, pending: 0, failed: 0 };
  }

  setGlbModelOverrides(entries = null) {
    this._glbModelOverrides.clear();
    if (!entries) return;
    const list = entries instanceof Map ? entries.entries() : Object.entries(entries);
    for (const [kind, config] of list) {
      if (config === null) {
        this._glbModelOverrides.set(kind, null);
      } else if (config?.path) {
        this._glbModelOverrides.set(kind, { ...config });
      }
    }
  }

  rebuildEnvironment() {
    this.outlineMask?.dispose();
    this.outlineMask = null;
    this.postProcess?.dispose();
    this.postProcess = null;
    this._buildStudioEnvironment();
    this.setWeather(this.weather);
  }

  setTiltShift(enabled) {
    this.tiltShift = Boolean(enabled);
  }

  _assignPracticalLightPool() {
    if (!this.pointLightPool?.length) return;
    const limit = POINT_LIGHT_LIMITS[this.quality] ?? 4;
    this.houseRoot?.updateMatrixWorld(true);
    const active = (this.practicalRequests ?? [])
      .filter((req) => req.active && req.baseIntensity > 0)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

    for (let i = 0; i < this.pointLightPool.length; i++) {
      const light = this.pointLightPool[i];
      const req = i < limit ? active[i] : null;
      if (!req) {
        light.intensity = 0;
        continue;
      }
      req.anchor.getWorldPosition(this._scratchWorldVec);
      light.position.copy(this._scratchWorldVec);
      light.color.set(req.color);
      light.distance = req.distance;
      light.decay = req.decay ?? 1.4;
      light.intensity = req.baseIntensity * (this._practicalScale ?? 1);
    }
    this._updateBounceLights?.();
  }

  setQuality(quality, room) {
    const wasLow = this.quality === "low";
    this.quality = ["low", "balanced", "high"].includes(quality) ? quality : "balanced";
    const ratio = { low: 1, balanced: 1.5, high: 2 }[this.quality];
    const maxRatio = Math.min(window.devicePixelRatio || 1, ratio);
    this.resolution = this.quality === "high" && (this.allowPostProcess || maxRatio > 1)
      ? new BalancedResolution(maxRatio, {
        minRatio: 1,
        postScale: this.allowPostProcess ? 0.75 : 1,
        minPostScale: this.allowPostProcess ? 0.5 : 1,
      })
      : this.quality === "balanced" && maxRatio > 1
        ? new BalancedResolution(maxRatio)
        : null;
    this.renderer.setPixelRatio(maxRatio);
    this.renderer.shadowMap.enabled = this.quality !== "low";
    this.dirLight.shadow.radius = this.quality === "high" ? 3.5 : 1.0;
    if (this.quality !== "high" || !this.allowPostProcess) {
      this.postProcess?.dispose();
      this.postProcess = null;
    }
    if (this.studioGround) this.studioGround.visible = this.quality !== "low";
    const shadowSize = SHADOW_SIZES[this.quality] ?? 1024;
    if (this.dirLight.shadow.mapSize.x !== shadowSize) {
      this.dirLight.shadow.mapSize.set(shadowSize, shadowSize);
      if (this.dirLight.shadow.map) {
        this.dirLight.shadow.map.dispose();
        this.dirLight.shadow.map = null;
      }
    }
    this.renderer.shadowMap.needsUpdate = true;
    const maxAniso = this.renderer.capabilities?.getMaxAnisotropy?.() ?? 4;
    const aniso = Math.min(maxAniso, ANISOTROPY_LEVELS[this.quality] ?? 4);
    this.kit.applyAnisotropy?.(aniso);
    this.assets?.applyAnisotropy?.(aniso);
    this.kit.setDetailMapsEnabled?.(this.quality !== "low");
    this.kit.setVariationStrength?.(this.quality === "low" ? 0 : this.quality === "high" ? 1 : 0.75);
    setClaySssLight(this.dirLight?.position, this.quality === "low" ? 0 : this.quality === "high" ? 1 : 0.85);
    this._syncPbrMaterials();
    this._syncActiveEnvironment();
    if (this.rainSystem) this.setWeather(this.weather);
    this._updateBounceLights?.();
    // Geometry is chosen at build time. Reuse the current snapshot so a
    // quality change cannot restore residents from an older layout update.
    if (wasLow !== (this.quality === "low") && room?.apartment?.spaces?.length) {
      this.setRoom(room);
    }
    this._assignPracticalLightPool();
    this.resize();
  }
}

installMixin(Diorama3DRenderer.prototype, ScenePropMethods);
installMixin(Diorama3DRenderer.prototype, SceneEnvironmentMethods);
installMixin(Diorama3DRenderer.prototype, SceneFurnitureMethods);
installMixin(Diorama3DRenderer.prototype, SceneCharacterMethods);
installMixin(Diorama3DRenderer.prototype, SceneRoomMethods);
installMixin(Diorama3DRenderer.prototype, SceneInteractionMethods);
installMixin(Diorama3DRenderer.prototype, SceneCameraRenderMethods);
installMixin(Diorama3DRenderer.prototype, SceneClimateMethods);
