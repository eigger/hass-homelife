import * as THREE from "./vendor/three.module.min.js";
import { createMaterialKit } from "./diorama-materials.js";
import { createResourcePool } from "./scene/resource-pool.js";
import { createAssetLibrary } from "./scene/asset-library.js";
import { ScenePropMethods } from "./scene/props.js";
import { SceneEnvironmentMethods, weatherScene } from "./scene/environment.js";
import { SceneFurnitureMethods } from "./scene/furniture.js";
import { SceneCharacterMethods } from "./scene/characters.js";
import { SceneRoomMethods } from "./scene/room.js";
import { SceneInteractionMethods } from "./scene/interaction.js";
import { SceneCameraRenderMethods } from "./scene/camera-render.js";
import { installMixin } from "./class-mixin.js";
export { weatherScene } from "./scene/environment.js";

const MAX_POINT_LIGHTS = 6;
const POINT_LIGHT_LIMITS = { low: 0, balanced: 4, high: 6 };
const SHADOW_SIZES = { low: 1024, balanced: 1024, high: 2048 };
const ANISOTROPY_LEVELS = { low: 1, balanced: 4, high: 8 };

export class Diorama3DRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.autoCutaway = true;
    this.quality = "balanced";
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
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
    this.pool = createResourcePool();
    this.finishMaterials = [];
    this.sharedGeometries = this.pool.sharedGeometries;
    this.sharedMaterials = this.pool.sharedMaterials;
    for (const mat of [
      this.kit.matOakFloor, this.kit.matLivingFloor, this.kit.matHallFloor,
      this.kit.matKitchenFloor, this.kit.matBathFloor, this.kit.matBalconyFloor,
      this.kit.matPlaster, this.kit.matWallCap, this.kit.matCurb, this.kit.matSlab,
      this.kit.matTurf, this.kit.matPlinth, this.kit.matPlinthTrim,
      this.kit.matSteppingStone, this.kit.matWoodLight, this.kit.matWoodMid,
      this.kit.matMetalDark, this.kit.matStainless, this.kit.matSnow, this.kit.matGlass,
    ]) {
      this.sharedMaterials.add(mat);
    }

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
    this.moriPoseKey = null;
    this.activePreview = null;
    this.activeOpeningKind = null;
    this.bookWorldPos = null;
    this.moriVisit = null;
    this.moriSleeping = false;
    this.lampPulseMat = null;

    this.floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this._scratchVec = new THREE.Vector3();
    this._scratchWorldVec = new THREE.Vector3();
    this._lastCutawayKey = "";
    this._practicalScale = 0.95;
    this._disposed = false;
    this.onAssetUpgrade = null;
    this.onAssetProgress = null;

    this.assets = createAssetLibrary({
      sharedMaterials: this.sharedMaterials,
      sharedGeometries: this.sharedGeometries,
      onAssetReady: (kind, category) => (
        category === "character" ? this._onCharacterAssetReady(kind) : this._onAssetReady(kind)
      ),
      onProgress: (progress) => this.onAssetProgress?.(progress),
    });

    this.envRenderTarget = null;
    this._buildStudioEnvironment();
    this._buildSkyAndWeatherFX();
  }

  _buildStudioEnvironment() {
    try {
      const envScene = new THREE.Scene();
      const domeGeo = new THREE.SphereGeometry(12, 16, 12);
      const domeMat = new THREE.MeshBasicMaterial({ color: "#dbe8f4", side: THREE.BackSide });
      envScene.add(new THREE.Mesh(domeGeo, domeMat));

      const skyLight = new THREE.HemisphereLight("#fff8eb", "#b8a894", 1.8);
      envScene.add(skyLight);

      const panelGeo = new THREE.PlaneGeometry(8, 8);
      const warmPanelMat = new THREE.MeshBasicMaterial({ color: "#fff1d6", side: THREE.DoubleSide });
      const warmPanel = new THREE.Mesh(panelGeo, warmPanelMat);
      warmPanel.position.set(-6, 7, 5);
      warmPanel.lookAt(0, 0, 0);
      envScene.add(warmPanel);

      const coolPanelMat = new THREE.MeshBasicMaterial({ color: "#d4e6f8", side: THREE.DoubleSide });
      const coolPanel = new THREE.Mesh(panelGeo, coolPanelMat);
      coolPanel.position.set(6, 5, -4);
      coolPanel.lookAt(0, 0, 0);
      envScene.add(coolPanel);

      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.envRenderTarget?.dispose();
      this.envRenderTarget = pmrem.fromScene(envScene, 0.04);
      pmrem.dispose();
      domeGeo.dispose();
      domeMat.dispose();
      panelGeo.dispose();
      warmPanelMat.dispose();
      coolPanelMat.dispose();
      this.scene.environment = this.quality === "low" ? null : this.envRenderTarget.texture;
    } catch {
      this.envRenderTarget = null;
      this.scene.environment = null;
    }
  }

  getAssetProgress() {
    return this.assets?.getProgress?.() ?? { loaded: 0, total: 0, pending: 0 };
  }

  rebuildEnvironment() {
    this._buildStudioEnvironment();
    this.setWeather(this.weather);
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
  }

  setQuality(quality) {
    this.quality = ["low", "balanced", "high"].includes(quality) ? quality : "balanced";
    const ratio = { low: 1, balanced: 1.5, high: 2 }[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
    this.renderer.shadowMap.enabled = this.quality !== "low";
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
    this.kit.applyAnisotropy?.(Math.min(maxAniso, ANISOTROPY_LEVELS[this.quality] ?? 4));
    this.kit.setDetailMapsEnabled?.(this.quality !== "low");
    for (const mat of this.finishMaterials) {
      mat.bumpMap = this.kit.matPlaster.bumpMap;
      mat.needsUpdate = true;
    }
    this.assets?.setAnisotropy?.(Math.min(maxAniso, ANISOTROPY_LEVELS[this.quality] ?? 4));
    if (this.envRenderTarget) {
      this.scene.environment = this.quality === "low" ? null : this.envRenderTarget.texture;
    }
    if (this.rainSystem) this.setWeather(this.weather);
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
