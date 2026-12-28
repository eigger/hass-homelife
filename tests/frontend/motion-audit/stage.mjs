// A home with its residents and no browser: the real furniture models, the real planning
// (setResidents) and the real frame (render), only the WebGL drawing left out. Time is the
// stage's own, so a scene plays the same way every time.
import * as THREE from "../../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../../custom_components/homelife/frontend/scene/resource-pool.js";
import { ROOM, sceneResidents, sceneWorld } from "./scenes.mjs";

export const FRAME = 1 / 60;

function renderer(world) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool();
  const material = () => new THREE.MeshStandardMaterial(), group = () => new THREE.Group();
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials,
    breezeFX: [], animatedTails: [], practicalRequests: [], glows: [], fireflies: [], cloudMeshes: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), matWallCap: material(), matGlass: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: group(), residentRoot: group(), cloudGroup: group(), rainSystem: group(), snowGroupFX: group(), fireflyGroup: group(),
    worldOrigin: { cx: ROOM / 2, cz: ROOM / 2 }, expressionClock: 0, spacesById: new Map(world.spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), furnitureLiveTargets: new Map(), windowEvents: new Map(),
    renderer: { shadowMap: {}, render() {} }, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), weather: {}, moteTime: 0,
    theta: 0.8, targetTheta: 0.8, phi: 0.9, targetPhi: 0.9, radius: 9, targetRadius: 9, lookTarget: new THREE.Vector3(), targetLookTarget: new THREE.Vector3(),
  });
  for (const fx of [ctx.cloudGroup, ctx.rainSystem, ctx.snowGroupFX, ctx.fireflyGroup]) fx.visible = false;
  for (const item of world.furniture) {
    const [w, d] = world.furniture_sizes[item.kind];
    const piece = ctx._buildFurnitureItem(ctx.houseRoot, item.kind, item.x * ROOM / 100 - ROOM / 2, item.y * ROOM / 100 - ROOM / 2, w * 0.03, d * 0.03, true, false);
    if (!piece) throw new Error(`No model for ${item.kind}`);
    piece.rotation.y = -(world.rotations[item.id] ?? 0) * Math.PI / 180;
    ctx.furnitureGroups.set(item.id, { group: piece });
  }
  return ctx;
}

export function createStage(scene, kind) {
  const world = sceneWorld(scene);
  const ctx = renderer(world);
  const stage = {
    scene, kind, ctx, world, now: 100_000, residents: [], busy: false,
    plan(busy, patch = {}) {
      stage.busy = busy;
      stage.residents = sceneResidents(scene, kind, busy).map((one) => ({
        ...one, ...patch,
        ...(one.photo_pose && { photo_pose: { ...one.photo_pose, at: stage.now / 1000, until: stage.now / 1000 + 2 } }),
        ...(one.snack && { snack: { ...one.snack, at: stage.now / 1000, until: stage.now / 1000 + (one.snack.full ? 8 : 13) } }),
      }));
      ctx.setResidents(stage.room());
    },
    room: () => ({ id: "r", apartment: { ...world, residents: stage.residents } }),
    step(motion = true, dt = FRAME) {
      stage.now += dt * 1000;
      ctx.render(stage.now, dt, motion);
      ctx.residentRoot.updateMatrixWorld(true);
      ctx.houseRoot.updateMatrixWorld(true);
    },
    // Draw the same moment once more: a pose that adds to itself moves, a sound one stands.
    again() {
      ctx.render(stage.now, 0, true);
      ctx.residentRoot.updateMatrixWorld(true);
    },
    infos: () => stage.residents.map(({ id }) => ctx.residentGroups.get(id)),
    moving: () => stage.infos().some((info) => info && (info.walk || info.arrivalPose || info.arrivalTurning || info.seatMove || info.stepDown || info.departPose)),
    // The house drawn again (a lamp switched): the residents carry over as room.js does it.
    redraw() {
      const held = ctx._holdResidents();
      ctx.residentRoot.clear();
      ctx.residentGroups = new Map();
      ctx.residentVisuals = new Map();
      ctx.animatedTails = [];
      ctx.setResidents(stage.room(), held);
      ctx.residentRoot.updateMatrixWorld(true);
    },
    dispose() {
      for (const info of ctx.residentGroups.values()) ctx._disposeResident(info);
      ctx.residentGroups.clear();
      ctx.pool.dispose?.();
    },
  };
  return stage;
}
