import * as THREE from "../vendor/three.module.min.js";
import { WALL_COLORS, applyFurnitureFinish, sharedWallMaterials } from "../interior-finishes.js";
import { WALL_T, WALL_H, MID_H, CAP_H, rgbToHex, disposeObjectTree, wallCellOf, doorKeyOf } from "./shared.js";

const CURB_H = 0.14;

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

export class SceneRoomMethods {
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
}
