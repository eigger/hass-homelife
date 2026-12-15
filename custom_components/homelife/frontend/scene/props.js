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

  _addBox(parent, w, h, d, x, y, z, mat, cast = true, receive = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    parent.add(mesh);
    return mesh;
  }

  _addShadowBlob(parent, w, d, x, z, opacity = 0.65, y = 0.004) {
    const mat = new THREE.MeshBasicMaterial({ map: this.kit.texBlob, transparent: true, opacity, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    parent.add(mesh);
  }

  _addPracticalLamp(parent, x, y, z, color, intensity, distance, radius = 0.095, lit = true) {
    const shadeMat = new THREE.MeshStandardMaterial({
      color: lit ? "#fff4df" : "#d8d1c5",
      emissive: color,
      emissiveIntensity: lit ? 1.45 : 0,
      roughness: 0.45,
    });
    const shade = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6), shadeMat);
    shade.position.set(x, y, z);
    parent.add(shade);

    const light = new THREE.PointLight(color, lit ? intensity : 0, distance, 1.55);
    light.position.set(x, y - 0.02, z);
    parent.add(light);
    this.practicalLights.push({ light, baseIntensity: lit ? intensity : 0 });
    this.emissiveBulbs.push({ mat: shadeMat, baseEmissive: lit ? 1.45 : 0 });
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

    const light = new THREE.PointLight(color, 0, distance, 1.55);
    light.position.set(x, y - 0.02, z);
    parent.add(light);
    this.exteriorSconces.push({ light, shadeMat, baseIntensity: intensity });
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
      new THREE.MeshStandardMaterial({ color: "#e8e3d9", roughness: 0.7 })
    );
    pot.position.y = 0.095;
    pot.castShadow = true;
    g.add(pot);

    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.095, 0.02, 12),
      new THREE.MeshStandardMaterial({ color: "#4e3929", roughness: 0.9 })
    );
    soil.position.y = 0.185;
    g.add(soil);

    const leafColors = ["#5d8746", "#6c9952", "#4e753b", "#7ca85f"];
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const height = 0.27 + (i % 3) * 0.09;
      const r = 0.055 + (i % 2) * 0.045;
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(0.08, 10, 8),
        new THREE.MeshStandardMaterial({ color: leafColors[i % leafColors.length], roughness: 0.72 })
      );
      leaf.scale.set(1.2, 0.55, 0.8);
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
    this._addBox(g, w - 0.05, h - 0.05, 0.028, 0, 0, 0.002, new THREE.MeshStandardMaterial({ color: "#f6f0e4", roughness: 0.85 }), false, false);
    this._addBox(g, (w - 0.08) * 0.52, (h - 0.08) * 0.52, 0.03, -w * 0.08, h * 0.05, 0.004, new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.8 }), false, false);
    parent.add(g);
  }

  _addWindowSegment(parent, len, axis, wx, wz, sillH, winH, height = WALL_H, isOpen = false, wallMaterial = this.kit.matPlaster) {
    const group = new THREE.Group();
    group.position.set(wx, 0, wz);
    if (axis === "vertical") group.rotation.y = -Math.PI / 2;

    if (sillH > 0.01) this._addBox(group, len, sillH, WALL_T, 0, sillH / 2, 0, wallMaterial);
    const topH = Math.max(0.04, height - (sillH + winH));
    this._addBox(group, len, topH, WALL_T, 0, height - topH / 2, 0, wallMaterial);
    this._addBox(group, len + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap);

    const frameT = 0.04;
    const frameMat = isOpen
      ? new THREE.MeshStandardMaterial({ color: "#4e8ca3", roughness: 0.45 })
      : this.kit.matMetalDark;
    const panes = len > 0.85 ? 2 : 1;
    for (let i = 0; i <= panes; i++) {
      this._addBox(group, frameT, winH, WALL_T * 0.68, -len / 2 + (len * i) / panes, sillH + winH / 2, 0, frameMat);
    }
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + frameT / 2, 0, frameMat);
    this._addBox(group, len, frameT, WALL_T * 0.68, 0, sillH + winH - frameT / 2, 0, frameMat);

    const glass = new THREE.Mesh(new THREE.PlaneGeometry(len - frameT, winH - frameT), this.kit.matGlass);
    if (isOpen) {
      glass.scale.x = 0.5;
      glass.position.set(len * 0.24, sillH + winH / 2, 0.015);
    } else {
      glass.position.set(0, sillH + winH / 2, 0);
    }
    group.add(glass);

    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(len, Math.max(winH + sillH, 1.0), 0.3),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(0, Math.max(sillH + winH / 2, 0.55), 0);
    group.add(hit);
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
      this._addBox(g, length + 0.01, CAP_H, WALL_T + 0.01, 0, height + CAP_H / 2, 0, this.kit.matWallCap);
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
      this._addBox(g, doorW + 0.01, CAP_H, WALL_T + 0.01, 0, totalH + CAP_H / 2, 0, this.kit.matWallCap);
    }
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, -doorW / 2 + 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, 0.042, doorH, WALL_T + 0.02, doorW / 2 - 0.021, doorH / 2, 0, this.kit.matWoodMid);
    this._addBox(g, doorW, 0.042, WALL_T + 0.02, 0, doorH - 0.021, 0, this.kit.matWoodMid);
    if (isOpen) {
      const leaf = new THREE.Group();
      leaf.position.set(-doorW / 2 + 0.04, 0, 0);
      leaf.rotation.y = 0.85;
      this._addBox(leaf, doorW - 0.08, doorH - 0.04, 0.036, (doorW - 0.08) / 2, (doorH - 0.04) / 2, 0, this.kit.matWoodLight);
      g.add(leaf);
    }
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(Math.max(doorW, 0.56), doorH, 0.34),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(0, doorH / 2, 0);
    g.add(hit);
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
      new THREE.MeshStandardMaterial({ color: "#7d5438", roughness: 0.82 })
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
        new THREE.SphereGeometry(r, 14, 12),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.78 })
      );
      leaf.scale.set(1.06, 0.88, 1.06);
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
        new THREE.SphereGeometry(r, 12, 10),
        new THREE.MeshStandardMaterial({ color: col, roughness: 0.82 })
      );
      bush.scale.set(1.08, 0.84, 1.08);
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
          new THREE.SphereGeometry(0.028, 8, 6),
          new THREE.MeshStandardMaterial({ color: fCols[idx], roughness: 0.6 })
        );
        fl.position.set(fx, fy, fz);
        g.add(fl);
        this.flowerMeshes.push(fl);
      });
    }
    parent.add(g);
  }
}
