import * as THREE from "../vendor/three.module.min.js";
import { WALL_T, WALL_H, MID_H, CAP_H, YARD_Y } from "./shared.js";

export class ScenePropMethods {
  _tagPick(root, pick) {
    root.userData.pick = pick;
    root.traverse((obj) => {
      if (obj.isMesh || obj.isLine) obj.userData.pick = pick;
    });
    return root;
  }

  _stdMat(color, roughness = 0.85, metalness = 0) {
    return this.pool
      ? this.pool.getStandardMat(color, roughness, metalness)
      : new THREE.MeshStandardMaterial({ color, roughness, metalness });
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

  _addShadowBlob(parent, w, d, x, z, opacity = 0.65, y = 0.004) {
    const mat = this.pool
      ? this.pool.getShadowBlobMat(this.kit.texBlob, opacity)
      : new THREE.MeshBasicMaterial({ map: this.kit.texBlob, transparent: true, opacity, depthWrite: false });
    const mesh = new THREE.Mesh(this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(w, d), mat);
    if (this.pool) mesh.scale.set(w, d, 1);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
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
    this.emissiveBulbs.push({ mat: shadeMat, baseEmissive: lit ? 1.45 : 0 });
    return { shadeMat, request };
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

  _addPottedPlant(parent, x, z, scale = 1, baseY = 0) {
    const g = new THREE.Group();
    g.position.set(x, baseY, z);
    g.scale.setScalar(scale);
    this._addShadowBlob(g, 0.38, 0.38, 0, 0, 0.56, 0.004);

    const pot = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.085, 0.19, 14),
      this._stdMat("#e8e3d9", 0.78)
    );
    pot.position.y = 0.095;
    pot.castShadow = true;
    g.add(pot);

    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 0.02, 12),
      this._stdMat("#4e3929", 0.92)
    );
    soil.position.y = 0.185;
    g.add(soil);

    const leafColors = ["#5d8746", "#6c9952", "#4e753b", "#7ca85f"];
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const height = 0.27 + (i % 3) * 0.09;
      const r = 0.055 + (i % 2) * 0.045;
      const leaf = new THREE.Mesh(
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(0.08, 10, 8),
        this._stdMat(leafColors[i % leafColors.length], 0.8)
      );
      if (this.pool) leaf.scale.set(0.08 * 1.2, 0.08 * 0.55, 0.08 * 0.8);
      else leaf.scale.set(1.2, 0.55, 0.8);
      leaf.position.set(Math.cos(angle) * r, height, Math.sin(angle) * r);
      leaf.rotation.set(0.3, -angle, 0.25);
      leaf.castShadow = true;
      g.add(leaf);
    }
    parent.add(g);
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

  _addWindowSegment(parent, len, axis, wx, wz, sillH, winH, height = WALL_H, isOpen = false, wallMaterial = this.kit.matPlaster) {
    const group = new THREE.Group();
    group.position.set(wx, 0, wz);
    if (axis === "vertical") group.rotation.y = -Math.PI / 2;

    if (sillH > 0.01) this._addBox(group, len, sillH, WALL_T, 0, sillH / 2, 0, wallMaterial);
    const topH = Math.max(0.04, height - (sillH + winH));
    this._addBox(group, len, topH, WALL_T, 0, height - topH / 2, 0, wallMaterial);
    this._addRoundedBox(group, len + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap, 0.014);

    const frameT = 0.04;
    const frameMat = new THREE.MeshStandardMaterial({
      color: isOpen ? "#4e8ca3" : "#2d333b",
      roughness: isOpen ? 0.45 : 0.45,
      metalness: isOpen ? 0.1 : 0.45,
    });
    const panes = len > 0.85 ? 2 : 1;
    for (let i = 0; i <= panes; i++) {
      this._addBox(group, frameT, winH, WALL_T * 0.68, -len / 2 + (len * i) / panes, sillH + winH / 2, 0, frameMat);
    }
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + frameT / 2, 0, frameMat);
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + winH - frameT / 2, 0, frameMat);

    const glassW = len - frameT;
    const glassH = winH - frameT;
    const glass = new THREE.Mesh(
      this.pool ? this.pool.unitPlane : new THREE.PlaneGeometry(1, 1),
      this.kit.matGlass
    );
    glass.scale.set(isOpen ? glassW * 0.5 : glassW, glassH, 1);
    glass.position.set(isOpen ? len * 0.24 : 0, sillH + winH / 2, isOpen ? 0.015 : 0);
    group.add(glass);

    const hit = this._addBox(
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
    hit.visible = false;
    group.userData.animTarget = { kind: "window", glass, glassW, glassH, len, sillH, winH, frameMat };
    parent.add(group);
    return group;
  }

  _addSolidRun(parent, length, x, z, axis, height, wallMaterial = this.kit.matPlaster) {
    if (length < 0.02) return;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    this._addBox(g, length, height, WALL_T, 0, height / 2, 0, wallMaterial);
    if (height >= MID_H) {
      this._addRoundedBox(g, length + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap, 0.014);
    }
    parent.add(g);
    return g;
  }

  _addDoorwayFrame(parent, doorW, doorH, x, z, axis, totalH, isOpen = false, wallMaterial = this.kit.matPlaster) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    if (axis === "vertical") g.rotation.y = -Math.PI / 2;
    if (totalH > doorH) {
      this._addBox(g, doorW, totalH - doorH, WALL_T, 0, doorH + (totalH - doorH) / 2, 0, wallMaterial);
      this._addRoundedBox(g, doorW + 0.01, CAP_H, WALL_T + 0.01, 0, totalH + CAP_H / 2, 0, this.kit.matWallCap, 0.014);
    }
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, -doorW / 2 + 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, doorW / 2 - 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, doorW, 0.042, WALL_T + 0.02, 0, doorH - 0.021, 0, this.kit.matWoodMid);

    const leaf = new THREE.Group();
    leaf.position.set(-doorW / 2 + 0.04, 0, 0);
    leaf.rotation.y = 0.85;
    this._addBox(leaf, doorW - 0.08, doorH - 0.04, 0.036, (doorW - 0.08) / 2, (doorH - 0.04) / 2, 0, this.kit.matWoodLight);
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
    this._addShadowBlob(parent, 0.85 * scale, 0.85 * scale, x, z, 0.5, YARD_Y + 0.005);

    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.105, 0.65, 12),
      this._stdMat("#7d5438", 0.86)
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
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(r, 14, 12),
        this._stdMat(col, 0.84)
      );
      if (this.pool) leaf.scale.set(r * 1.06, r * 0.88, r * 1.06);
      else leaf.scale.set(1.06, 0.88, 1.06);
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
        this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(r, 12, 10),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.86 })
      );
      if (this.pool) bush.scale.set(r * 1.08, r * 0.84, r * 1.08);
      else bush.scale.set(1.08, 0.84, 1.08);
      bush.position.set(px, py, pz);
      bush.castShadow = true;
      g.add(bush);
      this.gardenBushes.push({ mesh: bush, color: col });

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
          this.pool ? this.pool.unitSphere : new THREE.SphereGeometry(0.028, 8, 6),
          this._stdMat(fCols[idx], 0.72)
        );
        if (this.pool) fl.scale.setScalar(0.028);
        fl.position.set(fx, fy, fz);
        g.add(fl);
        this.flowerMeshes.push(fl);
      });
    }
    parent.add(g);
  }
}
