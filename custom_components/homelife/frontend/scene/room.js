import { onFurniture } from "../resident-traffic.js";
import { SNOWMAN } from "./snowman.js";
import { choreProgress } from "./chore-props.js";
import { mealClock } from "./work-motion.js";
import { seatState, shiftsOf } from "./seat-moves.js";
import { buildGlows, lightTint } from "./glow.js";
import { addFrost } from "./season-effects.js";
import * as THREE from "../vendor/three.module.min.js";
import { OPENING_COLORS, WALL_COLORS, applyFurnitureFinish, sharedWallMaterials } from "../interior-finishes.js";
import { WALL_T, WALL_H, MID_H, CAP_H, disposeObjectTree, makeEdgesGeometry, wallCellOf, doorKeyOf, furnitureFootprint, withEventProps, indoorWorld, LIGHT_DISTANCE, isSharedCell, isYard, addInstances, sharedWalls, OPEN_WALL } from "./shared.js";
import { addWallPanel, dressWalls } from "./wall-details.js";
import { edgesFor, isWallMounted, wallPlacement, wallPosition } from "./wall-mount.js";
export { edgesFor } from "./wall-mount.js";
import { bindingIndicatorColor, syncAirConditioner } from "./furniture.js";
import { applyAppliancePhase, doorOpen } from "../appliance-state.js";
import { syncPaper } from "./paper.js";
import { quietHazards, syncHazardMarkers } from "./hazard-markers.js";
import { syncParcel } from "./parcel.js";
import { syncWindowEvents } from "./window-events.js";
import { syncRobotVacuums } from "./robot-vacuum.js";
import { syncLawnMower } from "./lawn-mower.js";
import { syncStrayCat } from "./stray-cat.js";
import { alarmRinging, calendarBusy, doorbellRinging, mailWaiting } from "../notice-state.js";

const CURB_H = 0.14;
// Where only one side of a removed wall is drawn.
const SILL_H = 0.05;
const MOUNT_HEIGHTS = {
  wall_air_conditioner: { center: 1.32, indicator: 1.525 },
  thermostat: { center: 1.04, indicator: 1.245 },
};

// A doorway in the low front wall (only ever onto the yard) stands as a little gate.
const doorwayHeight = (wall) => (wall <= CURB_H ? 0.52 : Math.min(1.24, wall - 0.1));

// Keep the floor wash subtle and limit overlapping pools of ceiling light.
function ceilingOutput(strength, count) {
  const level = strength / Math.sqrt(count);
  return { intensity: 2.85 * level, wash: 0.09 * level };
}

// The share of a full pet bowl (0..1) the saved level stands for; no level means full.
export function bowlFraction(world, id) {
  const level = world?.bowls?.[id];
  return Number.isFinite(level) ? Math.max(0, Math.min(100, level)) / 100 : 1;
}

export class SceneRoomMethods {
  // Food in each bowl follows the saved level; the mound is only scaled, never rebuilt.
  _syncBowls(world) {
    for (const [id, info] of this.furnitureGroups ?? []) {
      const data = info.group.userData;
      if (!data.setLevel) continue;
      data.bowlLevel = bowlFraction(world, id);
      data.setLevel(data.bowlLevel);
    }
  }

  // What the residents report before the house is drawn again. Whoever is at rest on a piece, or
  // getting down off a step, is also kept as they are: leaving it starts from that body.
  _holdResidents() {
    return new Map([...this.residentGroups].map(([id, info]) => {
      const rest = info.stepDown || (info.furnitureId && !info.walk && !info.arrivalPose && !info.seatMove);
      // Out of the tree, so that drawing the house again does not dispose of them.
      if (rest) this.residentRoot.remove(info.group, ...(info.stepDown ? [info.stepDown.step] : []));
      return [id, {
        x: info.group.position.x - (info.playShift?.x ?? 0) - (info.chaseShift?.x ?? 0) - (info.group.userData.rig?.workShift?.x ?? 0) + this.worldOrigin.cx,
        y: info.group.position.z - (info.playShift?.z ?? 0) - (info.chaseShift?.z ?? 0) - (info.group.userData.rig?.workShift?.z ?? 0) + this.worldOrigin.cz,
        roomId: info.currentRoomId,
        furnitureId: onFurniture(info),
        yaw: info.finalRotation,
        chore: choreProgress(info),
        meal: mealClock(info),
        seat: seatState(info),
        shifts: shiftsOf(info),
        ...(rest && { rest: info, at: this._placed(info.furnitureId) }),
      }];
    }));
  }

  // Where a piece stands in the scene: a moved, turned or removed one reads differently.
  _placed(furnitureId) {
    const group = this.furnitureGroups?.get(furnitureId)?.group;
    return [this.worldOrigin.cx, this.worldOrigin.cz, group?.position.x, group?.position.z, group?.rotation.y].join();
  }

  _returnResidents(room, previous) {
    const held = [];
    for (const state of previous.values()) {
      const { rest } = state;
      if (!rest) continue;
      held.push(rest);
      if (state.at !== this._placed(rest.furnitureId)) delete state.rest;
      else if (rest.stepDown) this.residentRoot.add(rest.stepDown.step);
    }
    this.setResidents(room, previous);
    for (const info of held) this._disposeResident(info);
  }

  setRoom(room, selection) {
    const sel = typeof selection === "string" ? { roomId: selection } : (selection ?? {});
    const previousResidents = this._holdResidents();
    disposeObjectTree(this.houseRoot, this.sharedMaterials, this.sharedGeometries);
    this.houseRoot.clear();
    this.glows = [];
    this.windowEvents?.clear();
    this.birdNest = null;
    this.fledgling = null;
    this.paper = null;
    this.parcel = null;
    for (const material of this.finishMaterials) { this.sharedMaterials.delete(material); material.dispose(); }
    this.finishMaterials = [];
    disposeObjectTree(this.residentRoot, this.sharedMaterials, this.sharedGeometries);
    this.residentRoot.clear();
    this.residentVisuals.clear();
    this.pickResidentTargets = [];
    this.interactiveFloors = [];
    this.pickFixtureTargets = [];
    this.pickPropTargets = [];
    this.pickOpeningTargets = [];
    this.pickFurnitureTargets = [];
    this.fixtureGroups.clear();
    this.fixtureStates.clear();
    this.furnitureGroups.clear();
    this.furnitureLiveTargets.clear();
    this.openingGroups.clear();
    this.openingAnimTargets.clear();
    this.doorGroups.clear();
    this.bindingIndicators.clear();
    this.residentGroups.clear();
    this.fadingResidents = [];
    this.cutawayWalls = [];
    this._lastCutawayKey = "";
    this._cutawayAnimating = false;
    this.spacesById.clear();
    this.practicalRequests = [];
    this.exteriorSconces = [];
    this.flowerMeshes = [];
    this.gardenBushes = [];
    this.splashInstances = [];
    this.footprints = null;
    this.entryFloor = null;
    this.entryShadows = null;
    this.sunbeams = [];
    this.windowBeams = [];
    this.frostPanes = [];
    this.hoverHit = null;
    this.breezeFX = [];
    this.shineFX = [];
    this.pulseFX = [];
    this.animatedTails = [];
    this.lampPulseMat = null;
    this.lampGroup = null;
    this.lampLiveTarget = null;
    this.bookWorldPos.clear();
    this.hiddenDraftTarget = null;
    this.hiddenOpeningTarget = null;
    this.objectSelectionMesh = null;
    this.openingSelectionMesh = null;
    this.selectionMesh = null;
    this.snowGroup = null;
    this.puddleGroup = null;

    if (!room?.apartment?.spaces?.length) {
      this._lastRoom = null;
      return;
    }
    room = withEventProps(room);
    this._lastRoom = room;
    const world = quietHazards(room.apartment);
    const spaces = world.spaces;
    for (const s of spaces) this.spacesById.set(s.id, s);
    this.allDoorsList = world.doors ?? [];
    this.allOpeningsList = world.openings ?? [];
    const layoutSig = JSON.stringify(spaces.map(({ x, y, width, height }) => [x, y, width, height]));
    const layoutChanged = layoutSig !== this.layoutBoundsSignature;
    this.layoutBoundsSignature = layoutSig;
    const byId = new Map(spaces.map((s) => [s.id, s]));
    const wallMaterials = new Map(spaces.map((space) => {
      const color = WALL_COLORS[space.wallpaper] ?? (space.kind === "kitchen" ? "#b9d1ca" : null);
      if (!color) return [space.id, this.kit.matPlaster];
      const material = this.kit.matPlaster.clone();
      material.color.set(color);
      if (["blush", "lavender", "gold"].includes(space.wallpaper)) {
        material.userData.pbrKind = `wp_${space.wallpaper}`;
        material.userData.fallbackColor = color;
        this.kit.syncDynamicMaterial?.(material);
      }
      // Material.clone() in Three.js r170 does not copy onBeforeCompile hooks.
      this.kit.attachWorldVariation?.(material, 0.024, 0.036, "plaster");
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
        this.entryFloor = { ...entrySpec, space: sp, rugs: [] };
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
    this.houseHalfSize?.set((maxX - minX) / 2 + 0.24, (maxY - minY) / 2 + 0.24);
    const yard = spaces.find(isYard);
    if (yard) this.openSky?.set(yard.x - cx, yard.y - cz, yard.x + yard.width - cx, yard.y + yard.height - cz);
    else this.openSky?.set(0, 0, 0, 0);

    this.snowGroup = new THREE.Group();
    this.puddleGroup = new THREE.Group();
    this.houseRoot.add(this.snowGroup, this.puddleGroup);

    const baseMetrics = this._buildDioramaBase(spaces, balcony, entrySpec, minX, maxX, minY, maxY, cx, cz);
    const yardWidthChanged = baseMetrics.baseW !== this.bounds.width;
    this.bounds = { width: baseMetrics.baseW, depth: baseMetrics.baseD, baseZ: baseMetrics.baseZ };
    this._fitShadowFrustum();
    this._positionClouds(yardWidthChanged);
    this._positionFireflies();

    // Room floor slabs & hit targets
    const floorMatByKind = {
      bedroom: this.kit.matOakFloor,
      living: this.kit.matLivingFloor,
      hallway: this.kit.matHallFloor,
      kitchen: this.kit.matKitchenFloor,
      bathroom: this.kit.matBathFloor,
    };
    const floorMat = (space) => ({ oak: this.kit.matOakFloor, tile: this.kit.matKitchenFloor, dark: this.kit.matHallFloor })[space.floor]
      ?? floorMatByKind[space.kind] ?? this.kit.matOakFloor;
    // The cells without a wall: where two floors meet, and where no corner is darkened.
    const openCells = spaces.filter((space) => !isYard(space)).flatMap((space) => sharedWalls(world, space.id)
      .flatMap((wall) => wall.cells.filter((cell) => cell.open).map((cell) => ({ ...cell, space, side: wall.side, neighbor: byId.get(wall.neighbor) }))));
    for (const { x, y, axis, side, space, neighbor } of openCells) {
      // Each cell is seen from both rooms; one strip is enough, and none between like floors.
      if ((side !== "east" && side !== "south") || floorMat(space) === floorMat(neighbor)) continue;
      const flat = axis === "horizontal";
      this._addBox(this.houseRoot, flat ? 1 : 0.09, 0.008, flat ? 0.09 : 1, x - cx, 0.008, y - cz, this.kit.matWoodMid, false, true);
    }
    for (const s of spaces) {
      const rx = s.x - cx + s.width / 2;
      const rz = s.y - cz + s.height / 2;
      if (isYard(s)) {
        this._addYard(s, spaces, rx, rz, cx, cz);
        continue;
      }
      this._addBox(this.houseRoot, s.width + 0.1, 0.16, s.height + 0.1, rx, -0.085, rz, this.kit.matSlab, true, true);
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(s.width, 0.02, s.height),
        floorMat(s)
      );
      floor.position.set(rx, -0.005, rz);
      floor.receiveShadow = true;
      floor.userData = { roomId: s.id, space: s };
      this.houseRoot.add(floor);
      this.interactiveFloors.push(floor);

      if (this.kit.texCornerAO) {
        const gaps = {};
        for (const { space, side, offset } of openCells) {
          if (space !== s) continue;
          const length = side === "east" || side === "west" ? s.height : s.width;
          (gaps[side] ??= []).push([offset / length, (offset + 1) / length]);
        }
        const texture = Object.keys(gaps).length ? this.kit.makeCornerAO(gaps) : this.kit.texCornerAO;
        const ao = new THREE.Mesh(
          this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.92, depthWrite: false })
        );
        // One made for this room goes with it.
        if (texture !== this.kit.texCornerAO) ao.material.addEventListener("dispose", () => texture.dispose());
        ao.scale.set(s.width, s.height, 1);
        ao.rotation.x = -Math.PI / 2;
        ao.position.set(rx, 0.006, rz);
        this.houseRoot.add(ao);
      }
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
      // Slatted wooden balcony lounge chair + small round side table
      const chX = bx + balcony.width * 0.22;
      const chZ = bz - 0.04;
      for (const [lx, lz] of [[-0.14, -0.13], [0.14, -0.13], [-0.14, 0.13], [0.14, 0.13]]) {
        this._addBox(this.houseRoot, 0.03, 0.16, 0.03, chX + lx, 0.08, chZ + lz, this.kit.matWoodMid);
      }
      for (const sz of [-0.1, -0.02, 0.06, 0.13]) {
        this._addRoundedBox(this.houseRoot, 0.34, 0.024, 0.055, chX, 0.17, chZ + sz, this.kit.matWoodLight, 0.008);
      }
      for (const sx of [-0.155, 0.155]) {
        this._addBox(this.houseRoot, 0.032, 0.12, 0.32, chX + sx, 0.24, chZ, this.kit.matWoodMid);
      }
      for (const by of [0.24, 0.31, 0.38]) {
        const backSlat = this._addRoundedBox(this.houseRoot, 0.31, 0.042, 0.026, chX, by, chZ - 0.155, this.kit.matWoodLight, 0.008);
        backSlat.rotation.x = -0.14;
      }
      const bTblX = bx + balcony.width * 0.02;
      const bTblZ = bz + 0.06;
      const bTblTop = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.022, 14), this.kit.matWoodLight);
      bTblTop.position.set(bTblX, 0.21, bTblZ);
      bTblTop.castShadow = true;
      this.houseRoot.add(bTblTop);
      const bTblLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.034, 0.2, 10), this.kit.matWoodMid);
      bTblLeg.position.set(bTblX, 0.1, bTblZ);
      this.houseRoot.add(bTblLeg);

      this._addBox(this.snowGroup, balcony.width - 0.08, 0.036, balcony.depth - 0.08, bx, 0.018, bz, this.kit.matSnow, false, true);
      this._addBox(this.snowGroup, balcony.width + 0.04, 0.035, 0.06, bx, 0.485, bz - balcony.depth / 2 + 0.02, this.kit.matSnow, true, true);
    }

    // Dynamic walls, doorways, windows, patio & entrance doors driven purely by saved world.doors + world.openings
    const wallCells = new Map();
    const decorationSites = [];
    // A wall taken away between two rooms leaves no edge, so the walls beside it get end caps.
    const edgeKeys = new Set(edges.map(e => `${e.axis},${e.fixed},${e.along}`)
      .filter((key, index) => !(edges[index].shared && openingsByCell.get(key)?.kind === OPEN_WALL)));
    const allDoors = world.doors ?? [];
    const doorSpans = new Map();
    for (const edge of edges) {
      const { axis, fixed, along, rear, occluded, room: sp, shared } = edge;
      const horizontal = axis === "horizontal";
      const alongAxis = horizontal ? "x" : "y";
      const fixedAxis = horizontal ? "y" : "x";
      const cellKey = `${axis},${fixed},${along}`;
      const opening = openingsByCell.get(cellKey);
      if (opening?.kind === OPEN_WALL) {
        // With only one of the two rooms in the picture, a low sill says where it goes on.
        if (!shared) {
          const at = along + 0.5;
          this._addRoundedBox(this.houseRoot, horizontal ? 1 : WALL_T, SILL_H, horizontal ? WALL_T : 1,
            (horizontal ? at : fixed) - cx, SILL_H / 2, (horizontal ? fixed : at) - cz, this.kit.matCurb, 0.012);
        }
        continue;
      }
      const fallback = wallMaterials.get(sp.id) ?? this.kit.matPlaster;
      const wallMaterial = shared ? sharedWallMaterials(axis, fixed, along, spaces, wallMaterials, fallback) : fallback;

      const interiorSign = horizontal ? (rear ? 1 : -1) : (rear ? -1 : 1);
      const isFrontCurb = !shared && horizontal && !rear;
      const cutaway = { axis, shared, rear, fixed: fixed - (horizontal ? cz : cx), along: along - (horizontal ? cx : cz) };
      const ends = {
        left: !edgeKeys.has(`${axis},${fixed},${along - 1}`),
        right: !edgeKeys.has(`${axis},${fixed},${along + 1}`),
      };
      const addWall = (length, x, z) => {
        const group = this._addSolidRun(this.houseRoot, length, x, z, axis, height, wallMaterial, ends);
        if (group) {
          const wall = { group, edge: cutaway, snow: null, fixtures: [] };
          this.cutawayWalls.push(wall);
          wallCells.set(cellKey, wall);
          if (!shared && height === WALL_H && length >= 1) {
            decorationSites.push({ wall, room: sp, sign: interiorSign, length });
          }
        }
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
        // Keep the entrance upright, including its lintel, in every camera view.
        // Leave the actual opening clear so the moving leaf reveals the interior.
        const entryHeaderY = 0.88;
        addWallPanel(this, doorGroup, 0.16, entryHeaderY, -0.42, 0, wallMaterial, { top: false, left: true });
        addWallPanel(this, doorGroup, 0.32, entryHeaderY, 0.34, 0, wallMaterial, { top: false, right: true });
        addWallPanel(this, doorGroup, 1, WALL_H - entryHeaderY, 0, entryHeaderY, wallMaterial, { left: true, right: true });
        // Outer wooden entry door frame surround
        const entryColor = OPENING_COLORS[opening.color] ?? null;
        const entryFrameMat = entryColor ? this._stdMat(entryColor, 0.72, 0.05) : this.kit.matWoodMid;
        const entryLeafMat = entryColor ? this._stdMat(entryColor, 0.65, 0.06) : this._stdMat("#4e4946", 0.65);
        const entryPanelHex = entryColor
          ? `#${new THREE.Color(entryColor).multiplyScalar(0.78).getHexString()}`
          : "#3c3735";
        this._addBox(doorGroup, 0.046, 0.89, WALL_T + 0.032, -0.355, 0.445, 0, entryFrameMat);
        this._addBox(doorGroup, 0.046, 0.89, WALL_T + 0.032, 0.205, 0.445, 0, entryFrameMat);
        this._addBox(doorGroup, 0.61, 0.046, WALL_T + 0.032, -0.075, 0.885, 0, entryFrameMat);
        const leafPivot = new THREE.Group();
        leafPivot.position.set(-0.34, 0, 0.055);
        leafPivot.rotation.y = entryOpen ? 0.78 : 0;
        this._addRoundedBox(leafPivot, 0.52, 0.86, 0.05, 0.26, 0.43, 0, entryLeafMat, 0.016);
        this._addBox(leafPivot, 0.28, 0.24, 0.054, 0.26, 0.64, 0, this._stdMat("#7b8fa2", 0.3), false, false);
        this._addRoundedBox(leafPivot, 0.32, 0.26, 0.058, 0.26, 0.24, 0, this._stdMat(entryPanelHex, 0.72), 0.008, false, false);
        this._addBox(leafPivot, 0.07, 0.025, 0.04, 0.42, 0.43, 0.03, this._stdMat("#d7aa64", 0.35, 0.45));
        doorGroup.add(leafPivot);
        // Over the grass where the door opens onto the yard.
        const ontoYard = isSharedCell(spaces, { axis, fixed, along });
        this._addBox(doorGroup, 1.0, 0.14, 0.44, 0, ontoYard ? -0.058 : -0.07, 0.22, this.kit.matSlab, true, true);
        // Textured cozy doormat on exterior threshold step
        this._addRoundedBox(doorGroup, 0.52, 0.016, 0.28, -0.08, 0.008, 0.26, this._stdMat("#b98b60", 0.94), 0.008, false, true);
        this._addRoundedBox(doorGroup, 0.42, 0.018, 0.2, -0.08, 0.01, 0.26, this._stdMat("#936a46", 0.95), 0.006, false, true);
        this._addBox(doorGroup, 0.08, 0.11, 0.055, 0.27, 0.7, 0.08, this.kit.matMetalDark);
        this._addExteriorSconce(doorGroup, 0.27, 0.66, 0.11);
        this._addBox(doorGroup, 1.0, 1.04, 0.36, 0, 0.5, 0.04, this._hitMat(), false, false);
        const opKey = `opening:${opening.id}`;
        this._addBindingIndicator(doorGroup, 0, WALL_H + 0.12, 0, opBinding, opKey);
        this.houseRoot.add(doorGroup);
        this._tagPick(doorGroup, { type: "opening", id: opening.id, roomId: opening.room_id, kind: opening.kind });
        this.pickOpeningTargets.push(doorGroup);
        this.openingAnimTargets.set(opening.id, { kind: "entry_door", leafPivot });
        const snowDoorGroup = new THREE.Group();
        this.openingGroups.set(opening.id, {
          group: doorGroup, snow: snowDoorGroup,
          axis,
          height: WALL_H,
          length: 1,
          indicatorPos: [0, WALL_H + 0.12, 0],
          worldPos: new THREE.Vector3(fdX, WALL_H + 0.18, fdZ),
        });

        snowDoorGroup.position.set(fdX, 0, fdZ);
        snowDoorGroup.rotation.y = rotY;
        this._addBox(snowDoorGroup, 0.98, 0.055, WALL_T + 0.04, 0, WALL_H + CAP_H + 0.024, 0, this.kit.matSnow, true, true);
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
          const doorH = doorwayHeight(height);
          const opBinding = entry.kind === "opening" ? world.bindings?.[`opening:${entry.opening.id}`] : null;
          const doorOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
          const doorColor = entry.kind === "opening" ? entry.opening.color : entry.door.color;
          if (entry.kind === "opening") {
            const openW = dEnd - dStart;
            const openCenter = (dStart + dEnd) / 2;
            const frame = this._addDoorwayFrame(
              this.houseRoot,
              openW,
              doorH,
              horizontal ? openCenter - cx : fixed - cx,
              horizontal ? fixed - cz : openCenter - cz,
              axis,
              height,
              doorOpen,
              wallMaterial,
              doorColor ?? "default"
            );
            const op = entry.opening;
            this._addBindingIndicator(frame, 0, doorH + 0.1, 0, opBinding, `opening:${op.id}`);
            this.cutawayWalls.push({ group: frame, edge: cutaway });
            this._tagPick(frame, { type: "opening", id: op.id, roomId: op.room_id, kind: op.kind });
            this.pickOpeningTargets.push(frame);
            if (frame.userData.animTarget) this.openingAnimTargets.set(op.id, frame.userData.animTarget);
            this.openingGroups.set(op.id, {
              group: frame,
              axis,
              height: doorH,
              length: openW,
              indicatorPos: [0, doorH + 0.1, 0],
              worldPos: new THREE.Vector3(frame.position.x, doorH + 0.16, frame.position.z),
            });
          } else {
            const d = entry.door;
            const dKey = doorKeyOf(d);
            let span = doorSpans.get(dKey);
            if (!span) {
              span = { door: d, axis, fixed, horizontal, shared, rear, slices: [] };
              doorSpans.set(dKey, span);
            }
            span.slices.push({ start: dStart, end: dEnd, height, wallMaterial });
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
        const pH = Math.max(0.54, height);
        const winH = Math.max(0.28, pH - 0.14);
        const opBinding = world.bindings?.[`opening:${opening.id}`];
        const isOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
        const wGroup = this._addWindowSegment(
          this.houseRoot,
          1.0,
          axis,
          wx,
          wz,
          0.02,
          winH,
          pH,
          isOpen,
          wallMaterial,
          interiorSign,
          { ends, color: opening.color ?? "default" }
        );
        this._addBindingIndicator(wGroup, 0, pH + 0.12, 0, opBinding, `opening:${opening.id}`);
        this.cutawayWalls.push({ group: wGroup, edge: cutaway });
        this._tagPick(wGroup, { type: "opening", id: opening.id, roomId: opening.room_id, kind: opening.kind });
        this.pickOpeningTargets.push(wGroup);
        if (wGroup.userData.animTarget) this.openingAnimTargets.set(opening.id, wGroup.userData.animTarget);
        this.openingGroups.set(opening.id, {
          group: wGroup,
          axis,
          height: pH,
          length: 1.0,
          indicatorPos: [0, pH + 0.12, 0],
          worldPos: new THREE.Vector3(wx, pH + 0.18, wz),
        });
      } else if (opening?.kind === "window" && !shared) {
        const wH = Math.max(0.54, height);
        const sillH = wH <= 0.65 ? 0.08 : (sp.kind === "kitchen" || sp.kind === "bathroom" ? 0.68 : 0.43);
        const winH = Math.max(0.36, wH - sillH - 0.12);
        const opBinding = world.bindings?.[`opening:${opening.id}`];
        const isOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
        const isSameWindow = (adj) => Boolean(adj && adj.kind === "window" && adj.room_id === opening.room_id);
        const prevOp = openingsByCell.get(`${axis},${fixed},${along - 1}`);
        const nextOp = openingsByCell.get(`${axis},${fixed},${along + 1}`);
        const wGroup = this._addWindowSegment(
          this.houseRoot,
          1.0,
          axis,
          wx,
          wz,
          sillH,
          winH,
          wH,
          isOpen,
          wallMaterial,
          interiorSign,
          { ends, joinLeft: isSameWindow(prevOp), joinRight: isSameWindow(nextOp), color: opening.color ?? "default", shade: opening.shade ?? null }
        );
        this._addBindingIndicator(wGroup, 0, wH + 0.12, 0, opBinding, `opening:${opening.id}`);
        this.cutawayWalls.push({ group: wGroup, edge: cutaway });
        this._tagPick(wGroup, { type: "opening", id: opening.id, roomId: opening.room_id, kind: opening.kind });
        this.pickOpeningTargets.push(wGroup);
        if (wGroup.userData.animTarget) this.openingAnimTargets.set(opening.id, wGroup.userData.animTarget);
        this.openingGroups.set(opening.id, {
          group: wGroup,
          axis,
          interiorSign, sillH,
          height: wH,
          length: 1.0,
          indicatorPos: [0, wH + 0.12, 0],
          worldPos: new THREE.Vector3(wx, wH + 0.18, wz),
        });
      } else if (isFrontCurb) {
        this._addRoundedBox(this.houseRoot, 1.02, CURB_H, WALL_T, wx, CURB_H / 2, wz, this.kit.matCurb, 0.014);
        continue;
      } else {
        addWall(1, wx, wz);
      }

      // Exterior snow cap on tall/mid exterior wall tops
      if (!shared && height >= MID_H) {
        const capY = height + CAP_H + 0.024;
        const snow = horizontal
          ? this._addBox(this.snowGroup, 1.04, 0.056, WALL_T + 0.04, wx, capY, wz, this.kit.matSnow, true, true)
          : this._addBox(this.snowGroup, WALL_T + 0.04, 0.056, 1.04, wx, capY, wz, this.kit.matSnow, true, true);
        this.cutawayWalls.at(-1).snow = snow;
      }
    }

    for (const [dKey, span] of doorSpans) {
      const { door: d, axis, fixed, horizontal, slices } = span;
      const spanStart = Math.min(...slices.map((s) => s.start));
      const spanEnd = Math.max(...slices.map((s) => s.end));
      const openW = spanEnd - spanStart;
      if (openW <= 0.02) continue;
      const openCenter = (spanStart + spanEnd) / 2;
      const minHeight = Math.min(...slices.map((s) => s.height));
      const doorH = doorwayHeight(minHeight);
      const frame = this._addDoorwayFrame(
        this.houseRoot,
        openW,
        doorH,
        horizontal ? openCenter - cx : fixed - cx,
        horizontal ? fixed - cz : openCenter - cz,
        axis,
        doorH,
        false,
        slices[0].wallMaterial,
        d.color ?? "default"
      );
      for (const slice of slices) {
        const sliceW = slice.end - slice.start;
        if (sliceW <= 0.01 || slice.height <= doorH) continue;
        const localX = (slice.start + slice.end) / 2 - openCenter;
        addWallPanel(this, frame, sliceW, slice.height - doorH, localX, doorH, slice.wallMaterial);
      }
      this._tagPick(frame, { type: "door", key: dKey, x: d.x, y: d.y, axis: d.axis, rooms: d.rooms });
      this.cutawayWalls.push({ group: frame, edge: {
        axis, shared: span.shared, rear: span.rear, fixed: fixed - (horizontal ? cz : cx), along: openCenter - 0.5 - (horizontal ? cx : cz),
      } });
      this.pickOpeningTargets.push(frame);
      this.doorGroups.set(dKey, { group: frame, axis, height: doorH, length: openW });
    }

    // User furniture (interactive 3D groups)
    for (const item of world.furniture ?? []) {
      const space = byId.get(item.room_id);
      const size = world.furniture_sizes?.[item.kind];
      if (!space || !size) continue;
      const [targetW, targetD] = furnitureFootprint(size, space);
      const rotation = world.rotations?.[item.id] ?? 0;
      // A fallback stand stays at its saved location until the server moves it.
      const slot = isWallMounted(item.kind) && wallPlacement(world, {
        kind: item.kind, roomId: space.id, objectId: item.id, x: item.x, y: item.y, rotation,
      }, room.lamp, false, edges);
      const pose = slot && slot.x === item.x && slot.y === item.y && slot.rotation === rotation ? slot : null;
      const { x: fx, z: fz } = pose ? wallPosition(space, pose, targetD, cx, cz) : {
        x: space.x + space.width * item.x / 100 - cx,
        z: space.y + space.height * item.y / 100 - cz,
      };
      const binding = world.bindings?.[`furniture:${item.id}`];
      const powerBound = binding && ["light", "switch", "fan", "media_player", "climate", "humidifier"].includes(binding.domain);
      const effectiveLit = powerBound
        ? ["on", "playing", "cool", "heat", "heat_cool", "auto", "fan_only", "dry"].includes(binding.state)
        : this._roomIsLit(world, room, space);
      const lightColor = lightTint(binding, "#ffbe6f");
      const rotDeg = rotation;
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
      const outdoors = group && isYard(space);
      if (group) {
        group.userData.furnitureFinish = {
          color: item.color ?? "default",
          material: item.material ?? "default",
        };
        applyFurnitureFinish(group, item, this.sharedMaterials);
        group.rotation.y = -(rotDeg * Math.PI) / 180;
        const swapped = rotDeg % 180 === 90;
        const effW = swapped ? targetD : targetW;
        const effD = swapped ? targetW : targetD;
        // A snowman is snow already, and its hidden sizes and hats would catch it in mid air.
        if (outdoors && item.kind !== SNOWMAN) this._weatherYardPiece(group, fx, fz, effW, effD);
        const mount = group.userData.mount ?? MOUNT_HEIGHTS[item.kind];
        const indY = mount?.indicator ?? (item.kind === "floor_lamp" ? 1.24 : 0.72);
        this._addBindingIndicator(group, 0, indY, 0, binding, `furniture:${item.id}`);
        const hitPad = this._addBox(
          this.houseRoot,
          Math.max(0.38, effW),
          0.35,
          Math.max(0.38, effD),
          fx,
          mount?.center ?? 0.18,
          fz,
          this._hitMat(),
          false,
          false
        );
        if (pose) {
          const side = ["north", "east", "south", "west"][rotDeg / 90];
          const offset = Math.floor(swapped ? space.height * pose.y / 100 : space.width * pose.x / 100);
          const { axis, fixed, along } = wallCellOf(space, side, offset);
          wallCells.get(`${axis},${fixed},${along}`)?.fixtures.push({ group, hitPad });
        } else if (mount) {
          // A legacy room can have no usable wall. Keep its item accessible on a slim backing.
          this._addBox(group, Math.min(targetW, 0.09), mount.center, 0.025, 0, mount.center / 2,
            -targetD / 2 + 0.013, this.kit.matMetalDark);
        }
        const pick = { type: "furniture", id: item.id, roomId: item.room_id, kind: item.kind };
        if (!item.temporary) {
          this._tagPick(group, pick);
          this._tagPick(hitPad, pick);
          this.pickFurnitureTargets.push(group, hitPad);
        }
        if (group.userData.liveTarget) {
          this.furnitureLiveTargets.set(item.id, { item, space, target: group.userData.liveTarget });
        }
        if (this.entryFloor?.space.id === item.room_id && ["rug", "runner_rug"].includes(item.kind)) {
          this.entryFloor.rugs.push({ x: fx, z: fz, w: effW, d: effD });
        }
        this.furnitureGroups.set(item.id, {
          group,
          width: effW,
          depth: effD,
          roomId: item.room_id,
          indicatorPos: [0, indY, 0],
          worldPos: new THREE.Vector3(fx, mount?.center ?? 0.85, fz),
        });
      }
    }

    dressWalls(this, decorationSites);
    syncWindowEvents(this, room);
    syncParcel(this, room);
    syncPaper(this, room);
    this.directThrow = room.apartment?.throw;
    this.sofaBall = room.events?.active?.find(event => event.kind === "ball");
    syncRobotVacuums(this, indoorWorld(world), room);
    syncLawnMower(this, world);
    syncStrayCat(this, room);
    syncHazardMarkers(this, room);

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
      const col = lightTint(light, "#ffd396");
      const litInRoom = Math.max(1, litFixturesByRoom.get(space.id) ?? 1);

      const { intensity, wash: washOpacity } = ceilingOutput(strength, litInRoom);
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

      const anchor = new THREE.Object3D();
      anchor.position.y = -0.06;
      fg.add(anchor);
      const lightRequest = {
        kind: "ceiling",
        anchor,
        color: col,
        baseIntensity: intensity,
        distance: Math.max(space.width, space.height) * 2.4,
        decay: 1.05,
        priority: 3,
        active: on,
      };
      this.practicalRequests.push(lightRequest);

      const washMat = new THREE.MeshBasicMaterial({
        map: this.kit.texRoomGlow,
        color: col,
        transparent: true,
        opacity: washOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const wash = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.max(0.4, space.width - 0.08), Math.max(0.4, space.height - 0.08)),
        washMat
      );
      wash.rotation.x = -Math.PI / 2;
      wash.position.set(space.x + space.width / 2 - cx, 0.011, space.y + space.height / 2 - cz);
      wash.visible = on;
      this.houseRoot.add(wash);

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
      guide.visible = !on;
      fg.add(guide);

      this.fixtureStates.set(light.id, { diffuserMat, wash, washMat, guide, lightRequest, space });

      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(0.26, 10, 8),
        this._hitMat()
      );
      fg.add(hit);
      this.houseRoot.add(fg);
      this._tagPick(fg, { type: "fixture", id: light.id, roomId: light.room_id });
      this.pickFixtureTargets.push(fg);
      this.fixtureGroups.set(light.id, fg);
    }

    this.glows = buildGlows(this);
    this._syncFurnitureLiveEffects(world, room);
    this._returnResidents(room, previousResidents);
    this._syncBowls(world);

    const windows = new Map();
    for (const opening of world.openings ?? []) {
      const group = this.openingGroups.get(opening.id)?.group;
      const glass = group?.userData.animTarget?.glass;
      if (opening.kind !== "window" || !glass) continue;
      this.frostPanes.push(addFrost(glass, this.kit.texFrost));
      if (!windows.has(opening.room_id)) windows.set(opening.room_id, []);
      group.userData.windowSide = opening.side;
      windows.get(opening.room_id).push(group);
    }
    // Sunny window sunbeam planes
    for (const s of spaces.filter((sp) => sp.kind === "bedroom" || sp.kind === "living")) {
      const beamMat = new THREE.MeshBasicMaterial({
        map: this.kit.texSunbeam ?? null,
        color: "#fff2c2",
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beam = new THREE.Mesh(this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(1, 1), beamMat);
      beam.scale.set(s.width * 0.52, s.height * 0.72, 1);
      beam.rotation.x = -Math.PI / 2;
      beam.rotation.z = 0.25;
      beam.position.set(s.x - cx + s.width * 0.55, 0.012, s.y - cz + s.height * 0.45);
      this.houseRoot.add(beam);
      this.sunbeams.push(beamMat);
      this.windowBeams.push({
        beam, windows: windows.get(s.id) ?? [], space: s,
        position: beam.position.clone(), scale: beam.scale.clone(),
      });
    }

    // Flat selection border (selected room + selected fixture/furniture)
    this.selectionMesh = new THREE.Mesh(
      this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.11, depthWrite: false })
    );
    this.selectionMesh.rotation.x = -Math.PI / 2;
    this.selectionMesh.position.y = 0.014;
    const border = new THREE.LineSegments(
      this.pool ? this.pool.unitEdgesPlane : makeEdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.85 })
    );
    border.position.z = 0.002;
    this.selectionMesh.add(border);
    this.selectionMesh.visible = false;
    this.houseRoot.add(this.selectionMesh);

    this.objectSelectionMesh = new THREE.LineSegments(
      this.pool ? this.pool.unitEdgesPlane : makeEdgesGeometry(new THREE.PlaneGeometry(1, 1)),
      new THREE.LineBasicMaterial({ color: "#8ee6ff", transparent: true, opacity: 0.95 })
    );
    this.objectSelectionMesh.rotation.x = -Math.PI / 2;
    this.objectSelectionMesh.visible = false;
    this.houseRoot.add(this.objectSelectionMesh);

    this.openingSelectionMesh = new THREE.LineSegments(
      this.pool ? this.pool.unitEdgesBox : makeEdgesGeometry(new THREE.BoxGeometry(1, 1, 1)),
      new THREE.LineBasicMaterial({ color: "#8ee6ff", transparent: true, opacity: 0.96 })
    );
    this.openingSelectionMesh.visible = false;
    this.houseRoot.add(this.openingSelectionMesh);

    if (this.focusedRoomId && !this.spacesById.has(this.focusedRoomId)) {
      this.focusedRoomId = null;
    }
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
    if (this.activePreview) this.setRoomPreview(this.activePreview);
    this.setWeather(this.weather);
    this._assignPracticalLightPool();
    this.renderer.shadowMap.needsUpdate = true;
  }

  _fitShadowFrustum() {
    if (!this.dirLight?.shadow) return;
    // The light rotates around the yard, so any corner can become the widest point.
    const halfSpan = Math.max(4.5, Math.hypot(this.bounds.width, this.bounds.depth) / 2 + 1.25);
    this.dirLight.shadow.camera.left = -halfSpan;
    this.dirLight.shadow.camera.right = halfSpan;
    this.dirLight.shadow.camera.top = halfSpan;
    this.dirLight.shadow.camera.bottom = -halfSpan;
    // The light hangs LIGHT_DISTANCE from the middle, so a large home reaches behind it.
    this.dirLight.shadow.camera.near = Math.min(1, LIGHT_DISTANCE - halfSpan);
    this.dirLight.shadow.camera.far = Math.max(28, LIGHT_DISTANCE + halfSpan);
    this.dirLight.target?.position.set(0, 0, this.bounds.baseZ ?? 0);
    this.dirLight.target?.updateMatrixWorld();
    this.dirLight.shadow.camera.updateProjectionMatrix();
  }

  _syncFurnitureLiveEffects(world, room) {
    // 3. Furniture live effects (TV, AC, Purifier, Lamps)
    for (const [itemId, entry] of this.furnitureLiveTargets ?? []) {
      const { item, space, target } = entry;
      const binding = world.bindings?.[`furniture:${itemId}`];
      const powerBound = binding && ["light", "switch", "fan", "media_player", "climate", "humidifier"].includes(binding.domain);
      const effectiveLit = powerBound
        ? ["on", "playing", "cool", "heat", "heat_cool", "auto", "fan_only", "dry"].includes(binding.state)
        : this._roomIsLit(world, room, space);
      const lightColor = lightTint(binding, target.defaultColor || "#ffbe6f");

      if (target.kind === "plant_soil") {
        target.setStage(binding?.soil_stage);
      } else if (target.kind === "tv") {
        const tvActive = Boolean(binding && ["on", "playing", "paused"].includes(binding.state));
        target.screenMat.color.set(tvActive ? "#356c9c" : "#1c2430");
        target.screenMat.emissive.set(tvActive ? "#5aa4e6" : effectiveLit ? "#2c4664" : "#000000");
        target.screenMat.emissiveIntensity = tvActive ? 1.1 : effectiveLit ? 0.55 : 0;
      } else if (target.kind === "air_conditioner") {
        syncAirConditioner(target, binding, effectiveLit);
      } else if (target.kind === "air_purifier") {
        const purOn = Boolean(binding && ["on", "auto", "fan_only"].includes(binding.state));
        target.topRingMat.color.set(purOn ? "#8ff2be" : "#2d333b");
        target.topRingMat.emissive.set(purOn ? "#55db98" : "#000000");
        target.topRingMat.emissiveIntensity = purOn ? 0.9 : 0;
        if (target.breezeGroup) target.breezeGroup.visible = purOn;
      } else if (target.kind === "thermometer") {
        // The column follows a real, fresh reading only; any other binding or none rests at neutral.
        target.setReading(binding?.reading?.value ?? null);
      } else if (target.kind === "humidifier") {
        const unitOn = binding?.state === "on";
        const drying = binding?.device_class === "dehumidifier";
        target.ledMat.color.set(unitOn ? (drying ? "#ffd27a" : "#74e4ff") : "#89949e");
        target.ledMat.emissive.set(unitOn ? (drying ? "#ffb23e" : "#5cd8ff") : "#000000");
        target.ledMat.emissiveIntensity = unitOn ? 1.1 : 0;
        target.mist.visible = unitOn && !drying;
      } else if (target.kind === "fan") {
        if (target.breezeGroup) {
          target.breezeGroup.visible = Boolean(binding && ["on", "auto"].includes(binding.state));
        }
      } else if (target.kind === "thermostat") {
        target.setClimate(binding);
      } else if (target.kind === "heater") {
        // A switch that is on or a climate that is heating glows; anything else is a cold heater.
        target.setOn(Boolean(binding && ((binding.domain === "switch" && binding.state === "on") || (binding.domain === "climate" && binding.state === "heat" && !["idle", "off"].includes(binding.hvac_action)))));
      } else if (target.kind === "electric_blanket") {
        target.setOn(Boolean(binding && binding.domain === "switch" && binding.state === "on"));
      } else if (target.kind === "doorbell") {
        target.setRinging(doorbellRinging(binding, Date.now()));
      } else if (target.kind === "mailbox") {
        target.setFlag(mailWaiting(binding));
      } else if (target.kind === "wall_calendar") {
        target.setBusy(calendarBusy(binding));
      } else if (target.kind === "alarm_clock") {
        target.setRinging(alarmRinging(binding, Date.now()));
      } else if (target.kind === "battery_box") {
        // Only that some battery in the home is low, never which one.
        target.setLow(Number(room?.environment?.low_batteries) > 0);
      } else if (target.kind === "smart_panel") {
        target.setTemperature(room?.environment?.room_temperatures?.[space.id]);
      } else if (target.kind === "appliance") {
        // Washer, dryer and dishwasher: the bound status or power switch says running, done or neither.
        applyAppliancePhase(target, binding?.appliance_phase);
      } else if (target.kind === "fridge") {
        if (target.glow) target.glow.visible = binding?.door_open ?? doorOpen(binding?.domain, binding?.state);
      } else if (target.kind === "floor_lamp" || target.kind === "practical_lamp") {
        if (target.outerShadeMat) {
          target.outerShadeMat.color.set(effectiveLit ? "#fff3db" : "#d9d2c5");
          target.outerShadeMat.emissive.set(lightColor);
          target.outerShadeMat.emissiveIntensity = effectiveLit ? 0.65 : 0;
        }
        if (target.shadeMat) {
          target.shadeMat.color.set(effectiveLit ? "#fff4df" : "#d8d1c5");
          target.shadeMat.emissive.set(lightColor);
          target.shadeMat.emissiveIntensity = effectiveLit ? 1.45 : 0;
        }
        if (target.request) {
          target.request.active = effectiveLit;
          target.request.color = lightColor;
        }
      }
    }

  }

  updateLiveState(room) {
    room = withEventProps(room);
    this._lastRoom = room;
    const world = quietHazards(room?.apartment);
    if (!world || !this.worldOrigin) return;
    syncWindowEvents(this, room);
    syncParcel(this, room);
    syncPaper(this, room);
    this.directThrow = room.apartment?.throw;
    this.sofaBall = room.events?.active?.find(event => event.kind === "ball");
    const { cx, cz } = this.worldOrigin;
    const byId = this.spacesById;
    let geometryChanged = false;

    // 1. Ceiling lights
    const litFixturesByRoom = new Map();
    for (const light of world.lights ?? []) {
      if (light.state === "on") {
        litFixturesByRoom.set(light.room_id, (litFixturesByRoom.get(light.room_id) ?? 0) + 1);
      }
    }
    for (const light of world.lights ?? []) {
      const st = this.fixtureStates?.get(light.id);
      if (!st) continue;
      const on = light.state === "on";
      const strength = light.brightness == null ? 0.85 : 0.28 + light.brightness / 340;
      const col = lightTint(light, "#ffd396");
      const litInRoom = Math.max(1, litFixturesByRoom.get(st.space.id) ?? 1);
      st.diffuserMat.color.set(on ? "#fff9eb" : light.state === "unavailable" ? "#6d7278" : "#9ba3ab");
      st.diffuserMat.emissive.set(col);
      st.diffuserMat.emissiveIntensity = on ? 1.8 : 0;
      st.wash.visible = on;
      st.washMat.color.set(col);
      const output = ceilingOutput(strength, litInRoom);
      st.washMat.opacity = output.wash;
      st.guide.visible = !on;
      st.lightRequest.active = on;
      st.lightRequest.color = col;
      st.lightRequest.baseIntensity = output.intensity;
    }

    // 2. Bedroom simulation lamp
    if (this.lampLiveTarget) {
      const lampOn = room.lamp?.state === "on";
      this.lampLiveTarget.shadeMat.color.set(lampOn ? "#fff4df" : "#d8d1c5");
      this.lampLiveTarget.shadeMat.emissiveIntensity = lampOn ? 1.45 : 0;
      if (this.lampLiveTarget.request) this.lampLiveTarget.request.active = lampOn;
    }

    this._syncFurnitureLiveEffects(world, room);

    // 3b. Robot vacuums: what the bound vacuum is doing decides how the body moves.
    syncRobotVacuums(this, indoorWorld(world), room);
    syncLawnMower(this, world);
    syncStrayCat(this, room);

    // 4. Binding indicator orbs
    const seenIndicators = new Set();
    for (const [key, binding] of Object.entries(world.bindings ?? {})) {
      seenIndicators.add(key);
      const existing = this.bindingIndicators.get(key);
      if (existing) {
        existing.orb.visible = true;
        existing.mat.color.set(bindingIndicatorColor(binding));
      } else {
        const [type, id] = key.split(":");
        const holder = type === "furniture" ? this.furnitureGroups.get(id) : type === "opening" ? this.openingGroups.get(id) : null;
        if (holder?.group && holder.indicatorPos) {
          const entry = this._addBindingIndicator(holder.group, ...holder.indicatorPos, binding, key);
          if (entry && holder.group.userData.pick) {
            this._tagPick(entry.orb, holder.group.userData.pick);
          }
        }
      }
    }
    for (const [key, existing] of this.bindingIndicators) {
      if (!seenIndicators.has(key)) existing.orb.visible = false;
    }

    // 5. Openings (doors/windows open state)
    for (const op of world.openings ?? []) {
      const anim = this.openingAnimTargets.get(op.id);
      if (!anim) continue;
      const opBinding = world.bindings?.[`opening:${op.id}`];
      const isOpen = Boolean(opBinding && ["on", "open", "opening", "unlocked"].includes(opBinding.state));
      if (anim.kind === "entry_door") {
        const nextRot = isOpen ? 0.78 : 0;
        if (anim.leafPivot.rotation.y !== nextRot) {
          anim.leafPivot.rotation.y = nextRot;
          geometryChanged = true;
        }
      } else if (anim.kind === "door") {
        if (anim.leaf.visible !== isOpen) {
          anim.leaf.visible = isOpen;
          geometryChanged = true;
        }
      } else if (anim.kind === "window") {
        if (anim.shade?.(op.shade?.layers)) geometryChanged = true;
        const nextScaleX = isOpen ? anim.glassW * 0.5 : anim.glassW;
        if (Math.abs(anim.glass.scale.x - nextScaleX) > 0.001) {
          anim.glass.scale.x = nextScaleX;
          anim.glass.position.x = isOpen ? anim.len * 0.24 : 0;
          anim.glass.position.z = isOpen ? 0.015 : 0;
          anim.frameMat.color.set(isOpen ? (anim.openColor ?? "#4e8ca3") : (anim.closedColor ?? "#2d333b"));
          geometryChanged = true;
        }
      }
    }

    // 5b. Pet bowls show the food left in them.
    this._syncBowls(world);

    syncHazardMarkers(this, room);

    // 6. Residents
    this.setResidents(room);

    this._assignPracticalLightPool();
    if (geometryChanged) this.renderer.shadowMap.needsUpdate = true;
  }

  // What the sky leaves on a piece standing out (YARD-02): snow or a wet sheen wherever a drop
  // from above would land, shown with the snow and the puddles of the house.
  _weatherYardPiece(group, x, z, width, depth) {
    group.updateWorldMatrix(true, true);
    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const spots = [];
    for (const i of [-1, -0.5, 0, 0.5, 1]) {
      for (const k of [-1, -0.5, 0, 0.5, 1]) {
        const from = this.houseRoot.localToWorld(new THREE.Vector3(x + i * width * 0.4, 4, z + k * depth * 0.4));
        ray.set(from, down);
        const hit = ray.intersectObject(group, true).find(({ object }) => object.isMesh && !object.material.transparent);
        if (!hit) continue;
        const at = this.houseRoot.worldToLocal(hit.point.clone());
        // The ground around a piece has its own snow and puddles.
        if (at.y > 0.04) spots.push([at.x, at.y + 0.004, at.z, width * 0.32, 0.022, depth * 0.32]);
      }
    }
    if (!spots.length) return;
    const film = new THREE.MeshStandardMaterial({ color: "#8fb3cf", roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.42, depthWrite: false });
    addInstances(this.snowGroup, new THREE.SphereGeometry(0.5, 10, 6), this.kit.matSnow, spots);
    addInstances(this.puddleGroup, new THREE.SphereGeometry(0.5, 10, 6), film,
      spots.map(([sx, y, sz, w, , d]) => [sx, y - 0.004, sz, w, 0.008, d]));
  }

  // The yard: grass at floor height that runs into the lawn, and a low fence along the
  // sides the house does not stand on.
  _addYard(space, spaces, rx, rz, cx, cz) {
    const floor = new THREE.Mesh(new THREE.BoxGeometry(space.width, 0.14, space.height), this.kit.matTurf);
    floor.position.set(rx, -0.065, rz);
    floor.receiveShadow = true;
    floor.userData = { roomId: space.id, space };
    this.houseRoot.add(floor);
    this.interactiveFloors.push(floor);

    const posts = [];
    const rails = [];
    const taken = new Set(edgesFor(spaces).map((edge) => `${edge.axis},${edge.fixed},${edge.along}`));
    for (const side of ["north", "east", "south", "west"]) {
      const length = side === "north" || side === "south" ? space.width : space.height;
      for (let offset = 0; offset < length; offset++) {
        const cell = wallCellOf(space, side, offset);
        if (taken.has(`${cell.axis},${cell.fixed},${cell.along}`)) continue;
        const flat = cell.axis === "horizontal";
        const inset = side === "north" || side === "west" ? 0.04 : -0.04;
        const x = (flat ? cell.along + 0.5 : cell.fixed + inset) - cx;
        const z = (flat ? cell.fixed + inset : cell.along + 0.5) - cz;
        for (const step of [-0.34, 0, 0.34]) {
          posts.push([x + (flat ? step : 0), 0.1, z + (flat ? 0 : step), 0.045, 0.2, 0.045]);
        }
        for (const height of [0.08, 0.16]) {
          rails.push([x, height, z, flat ? 1 : 0.024, 0.03, flat ? 0.024 : 1]);
        }
        this._addBox(this.snowGroup, flat ? 1 : 0.032, 0.022, flat ? 0.032 : 1, x, 0.19, z, this.kit.matSnow);
      }
    }
    const box = () => this.pool?.unitBox ?? new THREE.BoxGeometry();
    if (posts.length) {
      addInstances(this.houseRoot, box(), this.kit.matWoodMid, posts);
      addInstances(this.houseRoot, box(), this.kit.matWoodLight, rails);
    }
    this._createRainSplash(rx - space.width * 0.22, 0.014, rz + space.height * 0.18, 0.2);
    this._createRainSplash(rx + space.width * 0.25, 0.014, rz - space.height * 0.2, 0.9);
  }
}
