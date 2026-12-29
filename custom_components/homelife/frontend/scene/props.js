import * as THREE from "../vendor/three.module.min.js";
import { addCurtain, addWallPanel, joinBoxes } from "./wall-details.js";
import { addShade } from "./window-shades.js";
import { OPENING_COLORS } from "../interior-finishes.js";
import { WALL_T, WALL_H, CONTACT_Y, YARD_Y } from "./shared.js";
import { applyWindShader } from "./wind-shader.js";

export class ScenePropMethods {
  _tagPick(root, pick) {
    root.userData.pick = pick;
    root.traverse((obj) => {
      if (obj.isMesh || obj.isLine) obj.userData.pick = pick;
    });
    return root;
  }

  _stdMat(color, roughness = 0.85, metalness = 0, map = null) {
    const mat = this.pool
      ? this.pool.getStandardMat(color, roughness, metalness, map)
      : new THREE.MeshStandardMaterial({ color, roughness, metalness, map });
    this.kit?.syncDynamicMaterial?.(mat);
    return mat;
  }

  _hitMat() {
    return this.pool ? this.pool.matInvisibleHit : new THREE.MeshBasicMaterial({ visible: false });
  }

  _addBox(parent, w, h, d, x, y, z, mat, cast = true, receive = true) {
    const mesh = this.pool
      ? new THREE.Mesh(this.pool.unitBox, mat)
      : new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    if (this.pool) mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    return mesh;
  }

  _addRoundedBox(parent, w, h, d, x, y, z, mat, radius = 0.025, cast = true, receive = true) {
    const geo = this.pool && this.quality !== "low"
      ? this.pool.getRoundedBox(w, h, d, radius, 2)
      : (this.pool ? this.pool.unitBox : new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, mat);
    if (this.pool && this.quality === "low") mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    return mesh;
  }

  _addShadowBlob(parent, w, d, x, z, opacity = 0.65, y) {
    // Furniture uses a broader footprint. Outdoor and character shadows stay radial.
    const map = y == null ? (this.kit.texContact ?? this.kit.texBlob) : this.kit.texBlob;
    const mat = this.pool
      ? this.pool.getShadowBlobMat(map, opacity)
      : new THREE.MeshBasicMaterial({ map, transparent: true, opacity, depthWrite: false });
    const mesh = new THREE.Mesh(this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(w, d), mat);
    mesh.userData.floorShadow = true;
    if (this.pool) mesh.scale.set(w, d, 1);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y ?? CONTACT_Y, z);
    parent.add(mesh);
    return mesh;
  }

  _addPracticalLamp(parent, x, y, z, color, intensity, distance, radius = 0.095, lit = true, priority = 2) {
    const shadeMat = new THREE.MeshStandardMaterial({
      color: lit ? "#fff4df" : "#d8d1c5",
      emissive: color,
      emissiveIntensity: lit ? 1.45 : 0,
      roughness: 0.45,
    });
    const shade = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), shadeMat);
    shade.position.set(x, y, z);
    parent.add(shade);

    const anchor = new THREE.Object3D();
    anchor.position.set(x, y - 0.02, z);
    parent.add(anchor);
    const request = {
      kind: "lamp",
      anchor,
      color,
      baseIntensity: intensity,
      distance,
      decay: 1.55,
      priority,
      active: Boolean(lit),
    };
    this.practicalRequests?.push(request);
    return { shadeMat, shade, request };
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

    const anchor = new THREE.Object3D();
    anchor.position.set(x, y - 0.02, z);
    parent.add(anchor);
    const request = {
      kind: "sconce",
      anchor,
      color,
      baseIntensity: intensity,
      distance,
      decay: 1.55,
      priority: 1,
      active: false,
    };
    this.practicalRequests?.push(request);
    this.exteriorSconces.push({ request, shadeMat, baseIntensity: intensity });
  }

  _roomIsLit(world, room, space) {
    if (!space) return false;
    const fixtures = (world.lights ?? []).filter((l) => l.room_id === space.id);
    if (fixtures.length) return fixtures.some((l) => l.state === "on");
    if (typeof space.lit === "boolean") return space.lit;
    return room.lamp?.state === "on";
  }

  _addPottedPlant(parent, x, z, scale = 1, baseY = 0, ghost = false, attachGlb = true) {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.scale.setScalar(scale);
    if (!ghost) this._addShadowBlob(g, 0.38, 0.38, 0, 0, 0.56, CONTACT_Y / scale);

    // Three short wooden feet + ceramic pot with terracotta rim collar
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.3;
      const foot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.011, 0.028, 8),
        this.kit.matWoodMid
      );
      foot.position.set(Math.cos(a) * 0.068, 0.014, Math.sin(a) * 0.068);
      foot.castShadow = true;
      g.add(foot);
    }

    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.115, 0.088, 0.185, 16),
      this._stdMat("#efe9de", 0.72)
    );
    pot.position.y = 0.112;
    pot.castShadow = true;
    pot.receiveShadow = true;
    g.add(pot);

    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.121, 0.118, 0.036, 16),
      this._stdMat("#d68868", 0.78)
    );
    rim.position.y = 0.194;
    rim.castShadow = true;
    g.add(rim);

    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.102, 0.102, 0.02, 12),
      this._stdMat("#4e3929", 0.92)
    );
    soil.position.y = 0.202;
    soil.userData.plantPart = "soil";
    g.add(soil);

    // Slender angled stems & multi-tiered botanical foliage blades
    const stemMat = this._stdMat("#4c743a", 0.8);
    const leafColors = ["#4a7a3b", "#5d8f48", "#70a357", "#83b566"];
    const stems = [
      [0.0, 0.0, 0.19, 0.0, 0.0],
      [0.04, 0.02, 0.17, 0.22, -0.18],
      [-0.045, 0.015, 0.16, -0.24, 0.16],
      [0.015, -0.045, 0.15, 0.14, 0.24],
      [-0.02, -0.04, 0.14, -0.18, -0.22],
      [0.025, 0.04, 0.13, 0.28, 0.12],
    ];
    for (const [sx, sz, h, rx, rz] of stems) {
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.009, h, 8), stemMat);
      stem.position.set(sx, 0.2 + h * 0.45, sz);
      stem.rotation.set(rx, 0, rz);
      g.add(stem);
    }

    const leaves = [
      [0.0, 0.39, 0.0, 0.0, 0.12, 0.15, 0.095, 0],
      [-0.065, 0.35, 0.045, 0.42, 0.32, 0.45, 0.088, 1],
      [0.07, 0.36, 0.035, -0.35, -0.28, 0.42, 0.088, 2],
      [0.02, 0.34, -0.07, 0.38, -0.1, -0.4, 0.085, 3],
      [-0.04, 0.33, -0.055, -0.32, 0.24, -0.36, 0.084, 0],
      [0.095, 0.29, 0.055, 0.55, -0.45, 0.5, 0.08, 2],
      [-0.095, 0.28, 0.05, 0.52, 0.48, -0.45, 0.08, 3],
      [0.085, 0.27, -0.06, -0.48, -0.42, 0.38, 0.078, 1],
      [-0.08, 0.27, -0.065, -0.45, 0.45, -0.38, 0.078, 2],
      [0.0, 0.29, 0.09, 0.65, 0.0, 0.1, 0.076, 3],
      [0.0, 0.28, -0.09, -0.62, 0.0, -0.1, 0.076, 1],
    ];
    this._pottedLeafMats ??= new Map();
    for (const [lx, ly, lz, rx, ry, rz, size, ci] of leaves) {
      const hex = leafColors[ci % leafColors.length];
      let leafMat = this._pottedLeafMats.get(hex);
      if (!leafMat) {
        leafMat = applyWindShader(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.78 }), { amplitude: 0.008, baseY: 0.22, topY: 0.45 });
        this._pottedLeafMats.set(hex, leafMat);
        this.sharedMaterials?.add(leafMat);
      }
      const leaf = new THREE.Mesh(
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(size, 10, 8),
        leafMat
      );
      if (this.pool) leaf.scale.set(size * 0.85, size * 0.36, size * 1.38);
      else leaf.scale.set(0.85, 0.36, 1.38);
      leaf.position.set(lx, ly, lz);
      leaf.rotation.set(rx, ry, rz);
      leaf.castShadow = true;
      leaf.userData.plantPart = "leaf";
      g.add(leaf);
    }
    parent.add(g);
    if (attachGlb && !ghost) {
      const plantCfg = this._getFurnitureGlbConfig?.("plant");
      if (plantCfg) {
        this._attachGlbModel?.(g, { ...plantCfg, fitMode: "native" }, { targetW: 1, targetD: 1, ghost: false });
      }
    }
    return g;
  }

  _addFramedArt(parent, x, y, z, rotY, w, h, accentColor) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    this._addBox(g, w, h, 0.024, 0, 0, 0, this.kit.matWoodMid, true, false);
    this._addBox(g, w - 0.05, h - 0.05, 0.028, 0, 0, 0.002, this._stdMat("#f6f0e4", 0.88), false, false);
    this._addBox(g, (w - 0.08) * 0.52, (h - 0.08) * 0.52, 0.03, -w * 0.08, h * 0.05, 0.004, this._stdMat(accentColor, 0.82), false, false);
    parent.add(g);
  }

  _addWindowSegment(parent, len, axis, wx, wz, sillH, winH, height = WALL_H, isOpen = false, wallMaterial = this.kit.matPlaster, interiorSign = 1, { joinLeft = false, joinRight = false, ends = {}, color = "default", shade = null } = {}) {
    const group = new THREE.Group();
    group.position.set(wx, 0, wz);
    if (axis === "vertical") group.rotation.y = -Math.PI / 2;

    const baseboardMat = this._stdMat("#f0e9dd", 0.82);
    if (sillH > 0.01) addWallPanel(this, group, len, sillH, 0, 0, wallMaterial, { ...ends, top: false });
    if (sillH > 0.1) {
      this._addBox(group, len, 0.068, WALL_T + 0.016, 0, 0.034, 0, baseboardMat);
    }
    const topH = Math.max(0.04, height - (sillH + winH));
    addWallPanel(this, group, len, topH, 0, height - topH, wallMaterial, ends);
    const detail = this.quality !== "low";
    const dimensions = `${len}:${sillH}:${winH}`;
    const surround = this._stdMat(OPENING_COLORS[color] ?? "#d6ab79", 0.69, 0, this.kit.matWoodLight.map);
    if (detail) {
      for (const side of [-1, 1]) {
        const faceZ = side * (WALL_T / 2 + 0.014);
        if (!joinLeft) this._addBox(group, 0.052, winH, 0.045, -len / 2 + 0.026, sillH + winH / 2, faceZ, surround);
        if (!joinRight) this._addBox(group, 0.052, winH, 0.045, len / 2 - 0.026, sillH + winH / 2, faceZ, surround);
        this._addBox(group, len, 0.046, 0.05, 0, sillH + winH, faceZ, surround);
      }
      joinBoxes(group, surround, this.pool, `surround:${dimensions}:${joinLeft}:${joinRight}`);
    }

    // Projecting window sill ledge kept within cell bounds (flush on joined edges)
    if (sillH > 0.05) {
      const sillLeft = joinLeft ? -len / 2 : -len / 2 + 0.004;
      const sillRight = joinRight ? len / 2 : len / 2 - 0.004;
      this._addRoundedBox(
        group,
        sillRight - sillLeft,
        0.036,
        WALL_T + (detail ? 0.136 : 0.065),
        (sillLeft + sillRight) / 2,
        sillH,
        0,
        detail ? surround : this._stdMat("#e7dccb", 0.78),
        0.01
      );
    }

    const frameT = 0.04;
    const customHex = OPENING_COLORS[color] ?? null;
    const closedColor = customHex ?? "#2d333b";
    const openColor = customHex ?? "#4e8ca3";
    const woodFrame = color === "oak" || color === "walnut";
    const frameMat = new THREE.MeshStandardMaterial({
      color: isOpen ? openColor : closedColor,
      roughness: customHex ? (woodFrame ? 0.72 : 0.48) : 0.45,
      metalness: customHex ? (woodFrame ? 0.04 : 0.18) : (isOpen ? 0.1 : 0.45),
    });
    const panes = len > 0.85 ? 2 : 1;
    const stileOffset = len / 2 - frameT / 2;
    for (let i = 0; i <= panes; i++) {
      const sx = panes === 1
        ? (i === 0 ? -stileOffset : stileOffset)
        : -stileOffset + (stileOffset * 2 * i) / panes;
      this._addBox(group, frameT, winH, WALL_T * 0.68, sx, sillH + winH / 2, 0, frameMat);
    }
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + frameT / 2, 0, frameMat);
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + winH - frameT / 2, 0, frameMat);
    // Horizontal transom bar across upper third + subtle cream inner sash trim & latch
    this._addBox(group, len - frameT * 2, 0.022, WALL_T * 0.55, 0, sillH + winH * 0.72, 0, frameMat);
    joinBoxes(group, frameMat, this.pool, `sash:${dimensions}`);
    const sashTrimMat = this._stdMat("#f4efe6", 0.76);
    this._addBox(group, len - frameT * 2, 0.016, WALL_T * 0.56, 0, sillH + frameT + 0.008, 0, sashTrimMat, false, false);
    this._addBox(group, 0.022, 0.032, WALL_T * 0.74, 0, sillH + winH * 0.44, 0, this.kit.matStainless, false, false);

    // Interior-facing curtain rod and soft tied linen drapes (omitting interior edges on joined windows)
    let setShade = null;
    if (shade && sillH > 0.05) {
      // A window set up on its own keeps its curtain within its own width, joined or not.
      setShade = addShade(this, group, shade, { len, sillH, winH, height, sign: interiorSign });
    } else if (sillH > 0.05 && winH >= 0.45) {
      const zIn = interiorSign * (WALL_T / 2 + 0.109);
      const rodY = Math.min(height - 0.03, sillH + winH + 0.056);
      const rodLeft = -len / 2 + (joinLeft ? 0 : 0.017);
      const rodRight = len / 2 - (joinRight ? 0 : 0.017);
      const brass = this._stdMat("#d6a568", 0.38, 0.45);
      const rod = new THREE.Mesh(this.pool?.unitCylinder ?? new THREE.CylinderGeometry(1, 1, 1, 12), brass);
      rod.scale.set(0.009, rodRight - rodLeft, 0.009);
      rod.rotation.z = Math.PI / 2;
      rod.position.set((rodLeft + rodRight) / 2, rodY, zIn);
      group.add(rod);
      const cloth = detail && this.kit.matCurtain ? this.kit.matCurtain : this._stdMat("#fff2df", 0.94);
      // Short cafe curtains stay clear of the worktop below a high sill.
      const drop = rodY - sillH + (sillH >= 0.6 ? -0.075 : 0.139);
      for (const side of [-1, 1]) {
        if (side < 0 ? joinLeft : joinRight) continue;
        const finial = new THREE.Mesh(this.pool?.unitSphere ?? new THREE.SphereGeometry(1, 8, 6), brass);
        finial.scale.setScalar(0.016);
        finial.position.set(side < 0 ? rodLeft : rodRight, rodY, zIn);
        group.add(finial);
        const x = side * (len / 2 - 0.134);
        if (detail) addCurtain(this, group, x, rodY, interiorSign, side, drop, cloth, brass);
        else this._addBox(group, 0.17, drop, 0.018, x, rodY - drop / 2, zIn, cloth, false);
      }
    }

    const glassW = len - frameT * 2;
    const glassH = winH - frameT;
    const glass = new THREE.Mesh(
      this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(1, 1),
      this.kit.matGlass
    );
    glass.scale.set(isOpen ? glassW * 0.5 : glassW, glassH, 1);
    glass.position.set(isOpen ? len * 0.24 : 0, sillH + winH / 2, isOpen ? 0.015 : 0);
    group.add(glass);

    this._addBox(
      group,
      len,
      Math.max(winH + sillH, 1.0),
      0.3,
      0,
      Math.max(sillH + winH / 2, 0.55),
      0,
      this._hitMat(),
      false,
      false
    );
    group.userData.animTarget = {
      shade: setShade,
      kind: "window",
      glass,
      glassW,
      glassH,
      len,
      sillH,
      winH,
      frameMat,
      closedColor,
      openColor,
    };
    parent.add(group);
    return group;
  }

  _addSolidRun(parent, length, x, z, axis, height, wallMaterial = this.kit.matPlaster, ends = {}) {
    if (length < 0.02) return;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    addWallPanel(this, g, length, height, 0, 0, wallMaterial, ends);
    this._addBox(g, length, 0.074, WALL_T + 0.024, 0, 0.037, 0, this._stdMat("#f0e9dd", 0.82));
    parent.add(g);
    return g;
  }

  _addDoorwayFrame(parent, doorW, doorH, x, z, axis, totalH, isOpen = false, wallMaterial = this.kit.matPlaster, color = "default") {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    if (totalH > doorH) {
      addWallPanel(this, g, doorW, totalH - doorH, 0, doorH, wallMaterial);
    }
    const customHex = OPENING_COLORS[color] ?? null;
    const frameMat = customHex ? this._stdMat(customHex, 0.72, 0.05) : this.kit.matWoodMid;
    const leafHex = customHex
      ? `#${new THREE.Color(customHex).lerp(new THREE.Color("#f5efe6"), 0.1).getHexString()}`
      : null;
    const panelHex = customHex
      ? `#${new THREE.Color(customHex).multiplyScalar(0.84).getHexString()}`
      : "#d8b389";
    const leafMat = leafHex ? this._stdMat(leafHex, 0.74, 0.04) : this.kit.matWoodLight;

    // Door jambs, projecting molding trim, header, and threshold strip
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, -doorW / 2 + 0.021, doorH / 2, 0, frameMat);
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, doorW / 2 - 0.021, doorH / 2, 0, frameMat);
    this._addBox(g, doorW, 0.042, WALL_T + 0.02, 0, doorH - 0.021, 0, frameMat);
    this._addBox(g, 0.026, doorH + 0.02, WALL_T + 0.028, -doorW / 2 + 0.012, doorH / 2 + 0.01, 0, frameMat);
    this._addBox(g, 0.026, doorH + 0.02, WALL_T + 0.028, doorW / 2 - 0.012, doorH / 2 + 0.01, 0, frameMat);
    this._addBox(g, doorW + 0.03, 0.026, WALL_T + 0.028, 0, doorH + 0.008, 0, frameMat);
    this._addBox(g, doorW - 0.06, 0.016, WALL_T + 0.018, 0, 0.008, 0, this.kit.matWoodLight);

    const leaf = new THREE.Group();
    leaf.position.set(-doorW / 2 + 0.04, 0, 0);
    leaf.rotation.y = 0.85;
    const leafW = doorW - 0.08;
    const leafH = doorH - 0.04;
    this._addBox(leaf, leafW, leafH, 0.036, leafW / 2, leafH / 2, 0, leafMat);
    const panelMat = this._stdMat(panelHex, 0.8);
    this._addBox(leaf, leafW * 0.66, leafH * 0.34, 0.042, leafW / 2, leafH * 0.7, 0, panelMat, false, false);
    this._addBox(leaf, leafW * 0.66, leafH * 0.32, 0.042, leafW / 2, leafH * 0.25, 0, panelMat, false, false);
    const brassMat = this._stdMat("#d7aa64", 0.35, 0.45);
    for (const zSide of [-0.028, 0.028]) {
      this._addBox(leaf, 0.06, 0.018, 0.016, leafW - 0.075, leafH * 0.47, zSide, brassMat, false, false);
    }
    leaf.visible = Boolean(isOpen);
    g.add(leaf);
    g.userData.animTarget = { kind: "door", leaf };

    this._addBox(g, Math.max(doorW, 0.56), doorH, 0.34, 0, doorH / 2, 0, this._hitMat(), false, false);
    parent.add(g);
    return g;
  }

  _addGardenTree(parent, x, z, scale = 1) {
    const g = new THREE.Group();
    g.position.set(x, YARD_Y, z);
    g.scale.setScalar(scale);
    this._addShadowBlob(parent, 0.92 * scale, 0.92 * scale, x, z, 0.5, YARD_Y + 0.005);

    const barkMat = this._stdMat("#7a5339", 0.86);
    // Flared root base + tapered trunk + 2 fork branches
    const rootFlare = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.135, 0.14, 12), barkMat);
    rootFlare.position.y = 0.07;
    rootFlare.castShadow = true;
    g.add(rootFlare);

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.098, 0.56, 12), barkMat);
    trunk.position.y = 0.36;
    trunk.castShadow = true;
    g.add(trunk);

    for (const [bx, by, bz, rz, rx] of [
      [-0.1, 0.58, 0.03, 0.48, 0.14],
      [0.11, 0.56, -0.03, -0.45, -0.12],
    ]) {
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.048, 0.24, 10), barkMat);
      branch.position.set(bx, by, bz);
      branch.rotation.set(rx, 0, rz);
      branch.castShadow = true;
      g.add(branch);
    }

    // 6 layered foliage puffs with individual materials so updateGarden() tints trees seasonally
    const puffs = [
      [-0.2, 0.68, 0.07, 0.24, "#387451", true],
      [0.2, 0.66, -0.05, 0.23, "#488455", true],
      [0.0, 0.72, 0.17, 0.22, "#68a759", false],
      [0.0, 0.73, -0.16, 0.21, "#538f58", false],
      [-0.14, 0.89, 0.02, 0.26, "#86bc62", true],
      [0.08, 1.02, -0.02, 0.29, "#a1c963", true],
    ];
    for (const [px, py, pz, r, col, hasSnow] of puffs) {
      const leaf = new THREE.Mesh(
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(r, 14, 12),
        applyWindShader(new THREE.MeshStandardMaterial({ color: col, roughness: 0.84 }), { amplitude: 0.022, baseY: 0.35, topY: 1.35 })
      );
      if (this.pool) leaf.scale.set(r * 1.08, r * 0.88, r * 1.08);
      else leaf.scale.set(1.08, 0.88, 1.08);
      leaf.position.set(px, py, pz);
      leaf.castShadow = true;
      g.add(leaf);
      this.gardenBushes.push({ mesh: leaf, color: col, owner: g });

      if (hasSnow) {
        const cap = new THREE.Mesh(
          new THREE.SphereGeometry(r * 0.98, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
          this.kit.matSnow
        );
        cap.scale.set(1.08 * scale, 0.86 * scale, 1.08 * scale);
        cap.position.set(x + px * scale, YARD_Y + (py + 0.025) * scale, z + pz * scale);
        cap.castShadow = true;
        this.snowGroup.add(cap);
      }
    }
    parent.add(g);
    this._attachGardenGlb(g, "garden_tree");
    return g;
  }

  _addGardenBush(parent, x, z, scale = 1, hasFlowers = true) {
    const g = new THREE.Group();
    g.position.set(x, YARD_Y, z);
    g.scale.setScalar(scale);
    this._addShadowBlob(parent, 0.56 * scale, 0.56 * scale, x, z, 0.44, YARD_Y + 0.005);

    const puffs = [
      [-0.1, 0.095, 0.04, 0.125, "#5d9644", true],
      [0.1, 0.095, -0.02, 0.125, "#68a34d", true],
      [0.0, 0.1, 0.09, 0.11, "#629c48", false],
      [-0.04, 0.12, -0.075, 0.115, "#599142", false],
      [0.0, 0.165, 0.01, 0.15, "#76b457", true],
    ];
    for (const [px, py, pz, r, col, hasSnow] of puffs) {
      const bush = new THREE.Mesh(
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(r, 12, 10),
        applyWindShader(new THREE.MeshStandardMaterial({ color: col, roughness: 0.86 }), { amplitude: 0.014, baseY: 0.0, topY: 0.28 })
      );
      if (this.pool) bush.scale.set(r * 1.1, r * 0.84, r * 1.1);
      else bush.scale.set(1.1, 0.84, 1.1);
      bush.position.set(px, py, pz);
      bush.castShadow = true;
      g.add(bush);
      this.gardenBushes.push({ mesh: bush, color: col, owner: g });

      if (hasSnow) {
        const cap = new THREE.Mesh(
          new THREE.SphereGeometry(r * 0.96, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.46),
          this.kit.matSnow
        );
        cap.scale.set(1.1 * scale, 0.82 * scale, 1.1 * scale);
        cap.position.set(x + px * scale, YARD_Y + (py + 0.02) * scale, z + pz * scale);
        this.snowGroup.add(cap);
      }
    }

    // Small rounded river pebbles tucked at bush base
    for (const [rx, rz, rr, col] of [
      [-0.16, 0.12, 0.032, "#c9c2b6"],
      [0.14, 0.13, 0.026, "#afa89d"],
      [0.04, 0.17, 0.022, "#c9c2b6"],
    ]) {
      const pebble = new THREE.Mesh(
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(rr, 8, 6),
        this._stdMat(col, 0.88)
      );
      if (this.pool) pebble.scale.set(rr * 1.25, rr * 0.65, rr * 1.1);
      else pebble.scale.set(1.25, 0.65, 1.1);
      pebble.position.set(rx, rr * 0.45, rz);
      g.add(pebble);
    }

    if (hasFlowers) {
      const fCols = ["#fff4d6", "#f4978e", "#ffd966", "#e2c2f5", "#fff4d6"];
      const centerMat = this._stdMat("#ffd257", 0.65);
      [
        [-0.085, 0.2, 0.085],
        [0.095, 0.195, 0.07],
        [0.0, 0.275, 0.045],
        [-0.11, 0.17, -0.02],
        [0.045, 0.205, 0.13],
      ].forEach(([fx, fy, fz], idx) => {
        const fl = new THREE.Group();
        fl.position.set(fx, fy, fz);
        const fCol = fCols[idx];
        const petalMat = applyWindShader(new THREE.MeshStandardMaterial({ color: fCol, roughness: 0.72 }), { amplitude: 0.014, baseY: 0.0, topY: 0.28 });
        const petals = new THREE.Mesh(
          this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(0.026, 8, 6),
          petalMat
        );
        if (this.pool) petals.scale.set(0.028, 0.018, 0.028);
        else petals.scale.set(1.08, 0.7, 1.08);
        fl.add(petals);
        const center = new THREE.Mesh(
          this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(0.011, 6, 6),
          centerMat
        );
        if (this.pool) center.scale.setScalar(0.011);
        center.position.y = 0.01;
        fl.add(center);
        fl.userData.preserveOnGlbSwap = true;
        g.add(fl);
        this.flowerMeshes.push(fl);
      });
    }
    parent.add(g);
    this._attachGardenGlb(g, "garden_bush");
    return g;
  }

  _attachGardenGlb(group, kind) {
    const config = this._getFurnitureGlbConfig?.(kind);
    if (!config || !this._attachGlbModel) return;
    const baseColor = config.baseColor ?? "#64a456";
    this._attachGlbModel(group, {
      ...config,
      fitMode: "native",
      onMount: ({ roles }) => {
        if (this.gardenBushes) {
          this.gardenBushes = this.gardenBushes.filter((entry) => entry.owner !== group);
        }
        const foliageMeshes = new Set(Object.values(roles?.foliage ?? {}));
        for (const foliageMesh of foliageMeshes) {
          if (!foliageMesh?.isMesh || !foliageMesh.material || Array.isArray(foliageMesh.material)) continue;
          // Clone foliage material per instance so seasonal tinting never mutates the shared GLB template.
          foliageMesh.material = applyWindShader(foliageMesh.material.clone(), {
            amplitude: kind === "garden_tree" ? 0.022 : 0.014,
            baseY: kind === "garden_tree" ? 0.35 : 0.0,
            topY: kind === "garden_tree" ? 1.35 : 0.28,
          });
          this.gardenBushes?.push({ mesh: foliageMesh, color: baseColor, owner: group });
        }
        this.updateGarden?.();
      },
    }, { targetW: 1, targetD: 1, ghost: false });
  }
}
