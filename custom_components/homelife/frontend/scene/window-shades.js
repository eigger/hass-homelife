// The curtain or blind a window was given (SHADE-01). A layer's position runs from 0 (closed) to
// 100 (open); the meshes are moved in place, so a cover on its way never rebuilds the room.
import * as THREE from "../vendor/three.module.min.js";
import { WALL_T } from "./shared.js";

// A drawn-back panel keeps this share of its half of the window.
const STACKED = 0.3;
const SLAT = 0.052;

// One pleated panel, one unit wide and one tall, hanging from y = 0.
function panelGeometry() {
  const geo = new THREE.PlaneGeometry(1, 1, 24, 1);
  const { position } = geo.attributes;
  const colors = [];
  for (let i = 0; i < position.count; i++) {
    const u = position.getX(i) + 0.5;
    const fold = Math.cos(u * Math.PI * 10);
    position.setXYZ(i, u - 0.5, position.getY(i) - 0.5, 0.016 * fold);
    const light = 0.79 + 0.2 * fold;
    colors.push(light, light, light);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

// One material per cloth, shared by every window. Disposing it with a room only frees its GPU copy.
const CLOTHS = new Map();
function cloth(color, opacity = 1) {
  const key = `${color}:${opacity}`;
  if (!CLOTHS.has(key)) {
    CLOTHS.set(key, new THREE.MeshStandardMaterial({
      color, roughness: 0.94, vertexColors: true, side: THREE.DoubleSide,
      transparent: opacity < 1, opacity, depthWrite: opacity >= 1,
    }));
  }
  return CLOTHS.get(key);
}

/** Two panels that meet in the middle when closed. */
function drapes(ctx, group, { len, rodY, drop, z, material, shadow }) {
  const geo = ctx.pool ? ctx.pool.getDetailGeometry("shade-panel", panelGeometry) : panelGeometry();
  const half = len / 2 - 0.02;
  const panels = [-1, 1].map((side) => {
    const panel = new THREE.Mesh(geo, material);
    panel.name = "shade-panel";
    panel.position.y = rodY - 0.012;
    panel.position.z = z;
    panel.castShadow = shadow;
    group.add(panel);
    return { panel, side };
  });
  return (open) => {
    const width = half * (1 - (1 - STACKED) * open);
    for (const { panel, side } of panels) {
      panel.scale.set(width, drop, 1);
      panel.position.x = side * (len / 2 - 0.02 - width / 2);
    }
  };
}

/** Slats that fill the frame when closed and gather at its head when open. */
function blind(ctx, group, { len, top, height, z }) {
  const count = Math.max(3, Math.floor(height / SLAT));
  const step = height / count;
  const material = ctx._stdMat("#f1e3c4", 0.8);
  const slats = Array.from({ length: count }, () => {
    const slat = ctx._addBox(group, len - 0.1, step * 0.82, 0.012, 0, 0, z, material, false, false);
    slat.name = "shade-slat";
    return slat;
  });
  ctx._addBox(group, len - 0.08, 0.035, 0.035, 0, top + 0.012, z, ctx.kit.matWoodMid, false, false);
  return (open) => {
    // Gathered slats lie on one another, a fifth of their spread apart.
    const pitch = step * (1 - 0.8 * open);
    slats.forEach((slat, i) => {
      slat.scale.y = step * 0.82 * (1 - 0.7 * open);
      slat.position.y = top - (i + 0.5) * pitch;
    });
  };
}

/**
 * Draw a window's chosen treatment and return `set(layers)`, which moves it to the positions the
 * server sends. "none" hangs nothing.
 */
export function addShade(ctx, group, shade, { len, sillH, winH, height, sign }) {
  if (shade.type === "none") return () => false;
  const rodY = Math.min(height - 0.03, sillH + winH + 0.056);
  // Short of the worktop below a high sill, past the sill elsewhere.
  const drop = rodY - sillH + (sillH >= 0.6 ? -0.075 : 0.139);
  const zAt = (out) => sign * (WALL_T / 2 + out);
  const parts = new Map();
  if (shade.type === "blinds") {
    parts.set("blinds", blind(ctx, group, { len, top: sillH + winH - 0.03, height: winH - 0.06, z: zAt(0.03) }));
  } else {
    const rod = ctx._addBox(group, len - 0.04, 0.018, 0.018, 0, rodY, zAt(0.109), ctx._stdMat("#d6a568", 0.38, 0.45), false, false);
    rod.name = "shade-rod";
    if (shade.type === "double") {
      parts.set("sheer", drapes(ctx, group, { len, rodY, drop, z: zAt(0.08), material: cloth("#ffffff", 0.45), shadow: false }));
      parts.set("blackout", drapes(ctx, group, { len, rodY, drop, z: zAt(0.135), material: cloth("#8d6b73"), shadow: true }));
    } else {
      parts.set("curtain", drapes(ctx, group, { len, rodY, drop, z: zAt(0.109), material: cloth("#fff2df"), shadow: true }));
    }
  }
  const drawn = new Map();
  // Returns whether anything moved, so that the shadows are drawn again.
  const set = (layers) => {
    let moved = false;
    for (const [layer, move] of parts) {
      const position = Math.max(0, Math.min(100, layers?.[layer]?.position ?? 100));
      if (drawn.get(layer) === position) continue;
      drawn.set(layer, position);
      move(position / 100);
      moved = true;
    }
    return moved;
  };
  set(shade.layers);
  return set;
}
