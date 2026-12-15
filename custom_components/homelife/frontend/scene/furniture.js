import * as THREE from "../vendor/three.module.min.js";
import { rgbToHex } from "./shared.js";

export class SceneFurnitureMethods {
  _buildFurnitureItem(parent, kind, x, z, targetW, targetD, lit = true, ghost = false, lightColor = "#ffbe6f", binding = null) {
    let g;
    if (kind === "plant") {
      g = this._addPottedPlant(parent, x, z, Math.min(1.1, Math.max(0.65, targetW * 1.6)));
    } else {
      g = new THREE.Group();
      g.position.set(x, 0, z);

      if (kind === "rug" || kind === "runner_rug") {
        this._addBox(
          g,
          targetW,
          0.016,
          targetD,
          0,
          0.008,
          0,
          new THREE.MeshStandardMaterial({
            map: kind === "runner_rug" ? this.kit.texRunnerRug : this.kit.texCreamRug,
            roughness: 0.95,
          }),
          false,
          true
        );
      } else if (kind === "chair") {
        if (!ghost) this._addShadowBlob(g, 0.58 * 1.15, 0.56 * 1.15, 0, 0, 0.62);
        const coral = new THREE.MeshStandardMaterial({ color: "#d57a62", roughness: 0.85 });
        const cushion = new THREE.MeshStandardMaterial({ color: "#e39179", roughness: 0.85 });
        this._addBox(g, 0.54, 0.18, 0.52, 0, 0.15, 0, coral);
        this._addBox(g, 0.54, 0.4, 0.13, 0, 0.38, -0.19, coral);
        this._addBox(g, 0.1, 0.24, 0.46, -0.23, 0.28, 0.02, coral);
        this._addBox(g, 0.1, 0.24, 0.46, 0.23, 0.28, 0.02, coral);
        this._addBox(g, 0.36, 0.08, 0.36, 0, 0.27, 0.04, cushion);
        g.scale.set(targetW / 0.58, 1, targetD / 0.56);
      } else if (kind === "sofa") {
        if (!ghost) this._addShadowBlob(g, 1.2 * 1.15, 0.62 * 1.15, 0, 0, 0.62);
        const olive = new THREE.MeshStandardMaterial({ color: "#768658", roughness: 0.88 });
        const seat = new THREE.MeshStandardMaterial({ color: "#879867", roughness: 0.88 });
        this._addBox(g, 1.18, 0.2, 0.58, 0, 0.16, 0, olive);
        this._addBox(g, 1.18, 0.4, 0.14, 0, 0.35, -0.22, olive);
        this._addBox(g, 0.12, 0.28, 0.52, -0.53, 0.28, 0.02, olive);
        this._addBox(g, 0.12, 0.28, 0.52, 0.53, 0.28, 0.02, olive);
        this._addBox(g, 0.92, 0.09, 0.4, 0, 0.28, 0.05, seat);
        this._addBox(g, 0.22, 0.18, 0.12, -0.32, 0.39, -0.07, new THREE.MeshStandardMaterial({ color: "#e9e0d2", roughness: 0.9 }));
        this._addBox(g, 0.28, 0.06, 0.34, 0.32, 0.32, 0.14, new THREE.MeshStandardMaterial({ color: "#ebe1d3", roughness: 0.92 }));
        g.scale.set(targetW / 1.2, 1, targetD / 0.62);
      } else if (kind === "bed") {
        if (!ghost) this._addShadowBlob(g, 1.04 * 1.15, 1.24 * 1.15, 0, 0, 0.62);
        this._addBox(g, 1.0, 0.6, 0.1, 0, 0.32, -0.56, new THREE.MeshStandardMaterial({ color: "#8c847c", roughness: 0.85 }));
        this._addBox(g, 0.98, 0.2, 1.16, 0, 0.12, 0.02, new THREE.MeshStandardMaterial({ color: "#f6f2eb", roughness: 0.85 }));
        this._addBox(g, 1.0, 0.13, 0.82, 0, 0.2, 0.19, new THREE.MeshStandardMaterial({ color: "#587385", roughness: 0.88 }));
        this._addBox(g, 1.02, 0.055, 0.28, 0, 0.27, 0.44, new THREE.MeshStandardMaterial({ color: "#e8dfd0", roughness: 0.9 }));
        this._addBox(g, 0.38, 0.11, 0.24, -0.22, 0.28, -0.37, new THREE.MeshStandardMaterial({ color: "#f5efe6", roughness: 0.9 }));
        this._addBox(g, 0.38, 0.11, 0.24, 0.22, 0.28, -0.37, new THREE.MeshStandardMaterial({ color: "#3d5566", roughness: 0.9 }));
        g.scale.set(targetW / 1.04, 1, targetD / 1.24);
      } else if (kind === "desk") {
        if (!ghost) this._addShadowBlob(g, 0.96, 0.55, 0, 0, 0.62);
        this._addBox(g, 0.88, 0.04, 0.46, 0, 0.48, 0, this.kit.matWoodLight);
        for (const [lx, lz] of [[-0.38, -0.18], [0.38, -0.18], [-0.38, 0.18], [0.38, 0.18]]) {
          this._addBox(g, 0.036, 0.48, 0.036, lx, 0.24, lz, this.kit.matMetalDark);
        }
        this._addBox(g, 0.24, 0.016, 0.18, 0.12, 0.51, 0, this.kit.matStainless);
        const scr = this._addBox(g, 0.24, 0.16, 0.014, 0.12, 0.58, -0.085, this.kit.matMetalDark);
        scr.rotation.x = -0.22;
        g.scale.set(targetW / 0.9, 1, targetD / 0.52);
      } else if (kind === "console") {
        if (!ghost) this._addShadowBlob(g, 0.36, 0.72, 0, 0, 0.55);
        this._addBox(g, 0.28, 0.48, 0.68, 0, 0.25, 0, this.kit.matWoodLight);
        this._addBox(g, 0.3, 0.03, 0.7, 0, 0.5, 0, this.kit.matWoodMid);
        if (lit && !ghost) this._addPracticalLamp(g, 0, 0.57, 0.16, "#ffc175", 1.25, 3.4, 0.075, lit);
        g.scale.set(targetW / 0.32, 1, targetD / 0.72);
      } else if (kind === "kitchen_counter") {
        if (!ghost) this._addShadowBlob(g, 1.12, 0.58, 0, 0, 0.62);
        this._addBox(g, 1.04, 0.54, 0.48, 0, 0.27, 0, new THREE.MeshStandardMaterial({ color: "#9c9186", roughness: 0.72 }));
        this._addBox(g, 1.08, 0.05, 0.52, 0, 0.565, 0, new THREE.MeshStandardMaterial({ color: "#f3efe8", roughness: 0.42 }));
        this._addBox(g, 0.26, 0.015, 0.28, -0.28, 0.595, 0, this.kit.matMetalDark);
        this._addBox(g, 0.26, 0.015, 0.28, 0.24, 0.595, 0, this.kit.matStainless);
        this._addBox(g, 0.03, 0.15, 0.03, 0.24, 0.67, -0.11, this.kit.matStainless);
        this._addBox(g, 0.42, 0.16, 0.3, -0.28, 1.15, -0.04, this.kit.matStainless);
        if (lit && !ghost) this._addPracticalLamp(g, 0, 1.0, -0.05, "#ffcf8c", 1.45, 3.6, 0.04, lit);
        g.scale.set(targetW / 1.1, 1, targetD / 0.54);
      } else if (kind === "fridge") {
        if (!ghost) this._addShadowBlob(g, 0.58, 0.54, 0, 0, 0.68);
        this._addBox(g, 0.52, 1.2, 0.48, 0, 0.6, 0, this.kit.matStainless);
        this._addBox(g, 0.53, 0.02, 0.49, 0, 0.72, 0, this.kit.matMetalDark);
        this._addBox(g, 0.025, 0.32, 0.025, 0.2, 0.94, 0.25, this.kit.matMetalDark);
        this._addBox(g, 0.025, 0.38, 0.025, 0.2, 0.46, 0.25, this.kit.matMetalDark);
        g.scale.set(targetW / 0.56, 1, targetD / 0.52);
      } else if (kind === "dining_table") {
        if (!ghost) this._addShadowBlob(g, 0.98, 0.72, 0, 0, 0.58);
        const top = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.038, 22), this.kit.matWoodLight);
        top.position.y = 0.46;
        top.castShadow = true;
        g.add(top);
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.08, 0.44, 12), this.kit.matWoodMid);
        leg.position.y = 0.22;
        g.add(leg);
        const teal = new THREE.MeshStandardMaterial({ color: "#5e8392", roughness: 0.82 });
        for (const offset of [-0.38, 0.38]) {
          this._addBox(g, 0.24, 0.055, 0.24, offset, 0.27, 0, teal);
          this._addBox(g, 0.045, 0.25, 0.24, offset + (offset < 0 ? -0.1 : 0.1), 0.4, 0, teal);
          this._addBox(g, 0.035, 0.24, 0.035, offset, 0.13, 0, this.kit.matMetalDark);
        }
        g.scale.set(targetW / 1.04, 1, targetD / 0.68);
      } else if (kind === "bathtub") {
        if (!ghost) this._addShadowBlob(g, 1.02, 0.78, 0, 0, 0.58);
        const whiteCer = new THREE.MeshStandardMaterial({ color: "#f6f8f8", roughness: 0.35 });
        this._addBox(g, 0.94, 0.4, 0.56, 0, 0.2, -0.06, whiteCer);
        this._addBox(g, 0.78, 0.08, 0.42, 0, 0.38, -0.06, new THREE.MeshStandardMaterial({ color: "#bee1ea", roughness: 0.25 }));
        this._addBox(g, 0.04, 0.12, 0.04, -0.4, 0.44, -0.06, this.kit.matStainless);
        this._addBox(g, 0.58, 0.018, 0.26, 0, 0.011, 0.38, new THREE.MeshStandardMaterial({ color: "#ecc1ac", roughness: 0.95 }));
        g.scale.set(targetW / 0.98, 1, targetD / 0.8);
      } else if (kind === "tv") {
        if (!ghost) this._addShadowBlob(g, 1.02, 0.44, 0, 0, 0.6);
        this._addBox(g, 0.96, 0.34, 0.34, 0, 0.17, 0, this.kit.matWoodLight);
        this._addBox(g, 0.06, 0.1, 0.06, 0, 0.39, -0.04, this.kit.matMetalDark);
        this._addBox(g, 0.86, 0.48, 0.035, 0, 0.64, -0.04, this.kit.matMetalDark);
        const tvActive = Boolean(binding && ["on", "playing", "paused"].includes(binding.state));
        this._addBox(
          g,
          0.8,
          0.42,
          0.01,
          0,
          0.64,
          -0.018,
          new THREE.MeshStandardMaterial({
            color: tvActive ? "#356c9c" : "#1c2430",
            emissive: tvActive ? "#5aa4e6" : lit ? "#2c4664" : "#000000",
            emissiveIntensity: tvActive ? 1.1 : lit ? 0.55 : 0,
            roughness: 0.25,
          }),
          false,
          false
        );
        g.scale.set(targetW / 1.0, 1, targetD / 0.4);
      } else if (kind === "air_conditioner") {
        if (!ghost) this._addShadowBlob(g, 0.44, 0.4, 0, 0, 0.58);
        const bodyMat = new THREE.MeshStandardMaterial({ color: "#f4f6f8", roughness: 0.38 });
        this._addBox(g, 0.34, 1.24, 0.28, 0, 0.62, 0, bodyMat);
        this._addBox(g, 0.24, 0.44, 0.02, 0, 0.9, 0.14, new THREE.MeshStandardMaterial({ color: "#36404a", roughness: 0.5 }));
        const acOn = Boolean(binding && !["off", "unavailable", "unknown"].includes(binding.state));
        const acWarm = binding?.state === "heat";
        this._addBox(g, 0.05, 0.02, 0.01, 0.08, 0.56, 0.145, new THREE.MeshStandardMaterial({
          color: acOn ? (acWarm ? "#ffaa70" : "#74e4ff") : lit ? "#74e4ff" : "#89949e",
          emissive: acOn ? (acWarm ? "#ff8845" : "#5cd8ff") : lit ? "#5cd8ff" : "#000000",
          emissiveIntensity: acOn ? 1.2 : lit ? 0.9 : 0,
        }), false, false);
        if (acOn && !ghost) {
          for (let i = 0; i < 3; i++) {
            const bMat = new THREE.MeshBasicMaterial({
              color: acWarm ? "#ffba82" : "#9ceeff",
              transparent: true,
              opacity: 0.55,
              side: THREE.DoubleSide,
              depthWrite: false,
            });
            const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.03), bMat);
            ribbon.position.set(0, 0.85 + i * 0.09, 0.2 + i * 0.08);
            g.add(ribbon);
            this.breezeFX.push({ mesh: ribbon, mat: bMat, baseZ: 0.2 + i * 0.08, phase: i * 1.3 });
          }
        }
        g.scale.set(targetW / 0.38, 1, targetD / 0.32);
      } else if (kind === "air_purifier") {
        if (!ghost) this._addShadowBlob(g, 0.42, 0.42, 0, 0, 0.55);
        const cyl = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.17, 0.56, 18),
          new THREE.MeshStandardMaterial({ color: "#f3f5f6", roughness: 0.45 })
        );
        cyl.position.y = 0.28;
        cyl.castShadow = true;
        g.add(cyl);
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(0.166, 0.172, 0.18, 18),
          new THREE.MeshStandardMaterial({ color: "#4e565e", roughness: 0.7 })
        );
        band.position.y = 0.16;
        g.add(band);
        const purOn = Boolean(binding && ["on", "auto", "fan_only"].includes(binding.state));
        const topRing = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.02, 16),
          purOn
            ? new THREE.MeshStandardMaterial({ color: "#8ff2be", emissive: "#55db98", emissiveIntensity: 0.9 })
            : this.kit.matMetalDark
        );
        topRing.position.y = 0.565;
        g.add(topRing);
        if (purOn && !ghost) {
          const bMat = new THREE.MeshBasicMaterial({
            color: "#b4ffe0",
            transparent: true,
            opacity: 0.5,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          const ring = new THREE.Mesh(new THREE.RingGeometry(0.08, 0.12, 18), bMat);
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.63;
          g.add(ring);
          this.breezeFX.push({ mesh: ring, mat: bMat, baseY: 0.63, vertical: true, phase: 0.4 });
        }
        g.scale.set(targetW / 0.38, 1, targetD / 0.38);
      } else if (kind === "washer") {
        if (!ghost) this._addShadowBlob(g, 0.62, 0.58, 0, 0, 0.62);
        this._addBox(g, 0.54, 0.68, 0.52, 0, 0.34, 0, new THREE.MeshStandardMaterial({ color: "#f2f4f5", roughness: 0.42 }));
        const rim = new THREE.Mesh(
          new THREE.CylinderGeometry(0.16, 0.16, 0.04, 18),
          this.kit.matStainless
        );
        rim.rotation.x = Math.PI / 2;
        rim.position.set(0, 0.31, 0.26);
        g.add(rim);
        const glassDoor = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.05, 16),
          new THREE.MeshStandardMaterial({ color: "#283542", roughness: 0.2 })
        );
        glassDoor.rotation.x = Math.PI / 2;
        glassDoor.position.set(0, 0.31, 0.265);
        g.add(glassDoor);
        this._addBox(g, 0.46, 0.08, 0.02, 0, 0.59, 0.265, this.kit.matMetalDark);
        g.scale.set(targetW / 0.58, 1, targetD / 0.56);
      } else if (kind === "floor_lamp") {
        if (!ghost) this._addShadowBlob(g, 0.38, 0.38, 0, 0, 0.5);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.03, 16), this.kit.matMetalDark);
        base.position.y = 0.015;
        g.add(base);
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.96, 10), this.kit.matWoodMid);
        pole.position.y = 0.49;
        pole.castShadow = true;
        g.add(pole);
        const shade = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.15, 0.22, 16),
          new THREE.MeshStandardMaterial({
            color: lit ? "#fff3db" : "#d9d2c5",
            emissive: lightColor,
            emissiveIntensity: lit ? 0.65 : 0,
            roughness: 0.6,
          })
        );
        shade.position.y = 1.03;
        shade.castShadow = true;
        g.add(shade);
        if (lit && !ghost) this._addPracticalLamp(g, 0, 1.0, 0, lightColor, 1.35, 3.6, 0.05, lit);
        g.scale.set(targetW / 0.36, 1, targetD / 0.36);
      } else if (kind === "bookcase" || kind === "dresser") {
        const shelf = kind === "bookcase";
        if (shelf) {
          if (!ghost) this._addShadowBlob(g, 0.92 * 1.15, 0.38 * 1.15, 0, 0, 0.62);
          this._addBox(g, 0.9, 1.1, 0.04, 0, 0.56, -0.14, this.kit.matWoodMid);
          for (const lx of [-0.43, 0.43]) this._addBox(g, 0.035, 1.12, 0.32, lx, 0.56, 0, this.kit.matMetalDark);
          for (let row = 0; row < 4; row++) {
            const sy = 0.12 + row * 0.32;
            this._addBox(g, 0.86, 0.03, 0.3, 0, sy, 0, this.kit.matWoodLight);
            if (row < 3) {
              for (let b = 0; b < 4; b++) {
                this._addBox(
                  g,
                  0.06,
                  0.17 + (b % 2) * 0.04,
                  0.2,
                  -0.3 + b * 0.09,
                  sy + 0.1,
                  0,
                  new THREE.MeshStandardMaterial({ color: ["#d68b72", "#698796", "#e4c98c", "#749272"][b], roughness: 0.8 })
                );
              }
            }
          }
          g.scale.set(targetW / 0.92, 1, targetD / 0.38);
        } else {
          if (!ghost) this._addShadowBlob(g, 0.82 * 1.15, 0.46 * 1.15, 0, 0, 0.62);
          this._addBox(g, 0.78, 0.48, 0.42, 0, 0.25, 0, this.kit.matWoodLight);
          this._addBox(g, 0.72, 0.18, 0.03, 0, 0.35, 0.22, this.kit.matWoodMid);
          this._addBox(g, 0.72, 0.18, 0.03, 0, 0.14, 0.22, this.kit.matWoodMid);
          g.scale.set(targetW / 0.82, 1, targetD / 0.46);
        }
      } else {
        // table or side_table
        const round = kind === "side_table";
        if (round) {
          if (!ghost) this._addShadowBlob(g, 0.5 * 1.15, 0.5 * 1.15, 0, 0, 0.62);
          const top = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.04, 20), this.kit.matWoodLight);
          top.position.y = 0.36;
          top.castShadow = true;
          g.add(top);
          const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, 0.34, 12), this.kit.matWoodMid);
          leg.position.y = 0.17;
          g.add(leg);
          if (lit && !ghost) this._addPracticalLamp(g, 0, 0.45, 0, "#ffba6b", 1.1, 3.0, 0.08, lit);
          g.scale.set(targetW / 0.5, 1, targetD / 0.5);
        } else {
          if (!ghost) this._addShadowBlob(g, 0.82 * 1.15, 0.6 * 1.15, 0, 0, 0.62);
          this._addBox(g, 0.78, 0.045, 0.56, 0, 0.42, 0, this.kit.matWoodLight);
          for (const [lx, lz] of [[-0.33, -0.22], [0.33, -0.22], [-0.33, 0.22], [0.33, 0.22]]) {
            this._addBox(g, 0.04, 0.41, 0.04, lx, 0.205, lz, this.kit.matWoodMid);
          }
          g.scale.set(targetW / 0.82, 1, targetD / 0.6);
        }
      }
      parent.add(g);
    }

    if (ghost) {
      g.traverse((obj) => {
        if (!obj.isMesh) return;
        const oldMats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of oldMats) {
          if (!this.sharedMaterials.has(m)) m.dispose();
        }
        obj.material = new THREE.MeshStandardMaterial({
          color: "#b6eb7a",
          emissive: "#7ec84b",
          emissiveIntensity: 0.35,
          transparent: true,
          opacity: 0.72,
          roughness: 0.5,
          depthWrite: false,
        });
        obj.castShadow = false;
        obj.receiveShadow = false;
      });
    }
    return g;
  }

  _addBindingIndicator(parent, x, y, z, binding) {
    if (!binding) return;
    const state = binding.state;
    const active = ["on", "open", "opening", "unlocked", "playing", "cool", "heat", "heat_cool", "auto", "fan_only", "dry"].includes(state);
    const unavailable = state === "unavailable" || state === "unknown";
    const color = unavailable
      ? "#889098"
      : active
        ? rgbToHex(binding.rgb_color, "#8ce874")
        : "#7cb7e8";
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.038, 10, 8),
      new THREE.MeshBasicMaterial({ color })
    );
    orb.position.set(x, y, z);
    parent.add(orb);
  }

  _buildBedroomSimProps(world, room, home, byId, cx, cz) {
    if (!home) return;
    const ox = home.x - cx;
    const oz = home.y - cz;
    const desk = (world.furniture ?? []).find((item) => item.room_id === home.id && item.kind === "desk");
    const lampOn = room.lamp.state === "on";
    const hasCustomPos = Array.isArray(room.lamp?.position) && room.lamp.position.length === 2;
    const lampSpace = (hasCustomPos && byId.get(room.lamp.room_id)) || home;

    if (!room.lamp?.hidden && (hasCustomPos || desk || room.lamp.entity_id || room.tutorial !== "done")) {
      const onDesk = !hasCustomPos && Boolean(desk);
      const lx = hasCustomPos
        ? lampSpace.x - cx + (lampSpace.width * room.lamp.position[0]) / 100
        : (desk ? ox + (home.width * desk.x) / 100 : ox + home.width * 0.24) - (onDesk ? 0.24 : 0);
      const lz = hasCustomPos
        ? lampSpace.y - cz + (lampSpace.height * room.lamp.position[1]) / 100
        : desk ? oz + (home.height * desk.y) / 100 : oz + home.height * 0.2;
      const lampGroup = new THREE.Group();
      lampGroup.position.set(lx, onDesk ? 0.5 : 0, lz);
      if (!onDesk) this._addShadowBlob(lampGroup, 0.28, 0.28, 0, 0, 0.5);
      this._addBox(lampGroup, 0.08, onDesk ? 0.1 : 0.48, 0.08, 0, onDesk ? 0.05 : 0.24, 0, this.kit.matWoodMid);
      this._addPracticalLamp(lampGroup, 0, onDesk ? 0.13 : 0.52, 0, "#ffbe6f", 2.0, 4.4, 0.105, lampOn);
      if (!room.lamp.entity_id || room.tutorial !== "done") {
        this.lampPulseMat = new THREE.MeshBasicMaterial({
          color: "#ffd875", transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false,
        });
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.145, 22), this.lampPulseMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.008;
        lampGroup.add(ring);
      }
      const lampHit = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 8, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      lampHit.position.y = onDesk ? 0.13 : 0.45;
      lampGroup.add(lampHit);
      this.houseRoot.add(lampGroup);
      this.lampGroup = lampGroup;
      this.pickPropTargets.push(this._tagPick(lampGroup, { type: "lamp", roomId: lampSpace.id }));
    }

    if (room.book?.trace || desk) {
      const onChair = room.book?.trace?.location === "chair" && room.chair?.position;
      const [bxPct, bzPct] = onChair
        ? room.chair.position
        : desk ? [desk.x, desk.y] : [28, 25];
      const bx = ox + (home.width * bxPct) / 100 + (onChair ? 0.18 : 0.02);
      const bz = oz + (home.height * bzPct) / 100 + (onChair ? 0.06 : 0.06);
      const by = onChair ? 0.26 : desk ? 0.505 : 0.02;
      const bookGroup = new THREE.Group();
      bookGroup.position.set(bx, by, bz);
      this._addBox(bookGroup, 0.19, 0.026, 0.14, 0, 0.013, 0, new THREE.MeshStandardMaterial({ color: "#b66439", roughness: 0.75 }));
      this._addBox(bookGroup, 0.165, 0.028, 0.115, 0, 0.018, 0, new THREE.MeshStandardMaterial({ color: "#faf4e5", roughness: 0.9 }));
      this._addBox(bookGroup, 0.012, 0.032, 0.125, 0, 0.02, 0, new THREE.MeshStandardMaterial({ color: "#d65848", roughness: 0.6 }));
      if (room.book?.trace) {
        const bookGlow = new THREE.Mesh(
          new THREE.RingGeometry(0.11, 0.15, 20),
          new THREE.MeshBasicMaterial({ color: "#ffd875", transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false })
        );
        bookGlow.rotation.x = -Math.PI / 2;
        bookGlow.position.y = 0.004;
        bookGroup.add(bookGlow);
      }
      const bookHit = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.26, 0.28),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      bookHit.position.y = 0.08;
      bookGroup.add(bookHit);
      this.houseRoot.add(bookGroup);
      this.pickPropTargets.push(this._tagPick(bookGroup, { type: "book" }));
      this.bookWorldPos = new THREE.Vector3(bx, by + 0.16, bz);
    }
  }
}
