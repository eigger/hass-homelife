import * as THREE from "./vendor/three.module.min.js";
import { createMaterialKit } from "./diorama-materials.js";
import { ScenePropMethods } from "./scene/props.js";
import { SceneEnvironmentMethods, weatherScene } from "./scene/environment.js";
import { SceneFurnitureMethods } from "./scene/furniture.js";
import { SceneCharacterMethods } from "./scene/characters.js";
import { SceneRoomMethods } from "./scene/room.js";
import { SceneInteractionMethods } from "./scene/interaction.js";
import { SceneCameraRenderMethods } from "./scene/camera-render.js";
import { installMixin } from "./class-mixin.js";
export { weatherScene } from "./scene/environment.js";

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

  setQuality(quality) {
    this.quality = ["low", "balanced", "high"].includes(quality) ? quality : "balanced";
    const ratio = { low: 1, balanced: 1.5, high: 2 }[this.quality];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, ratio));
    this.renderer.shadowMap.enabled = this.quality !== "low";
    this.renderer.shadowMap.needsUpdate = true;
    if (this.rainSystem) this.setWeather(this.weather);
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
