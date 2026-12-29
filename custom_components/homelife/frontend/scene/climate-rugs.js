// The dashboard card's climate display as scene objects: a rug with the readings, a floor tint
// and a slow air effect. It lives beside houseRoot, so rebuilding the rooms leaves it standing.
import * as THREE from "../vendor/three.module.min.js";
import { RUG_DEPTH, RUG_WIDTH } from "../climate-model.js";
import { VIEW_FOV, followLens } from "./shared.js";

const CREAM = "#f1e7d3";
const FONT = '"SF Pro Rounded",ui-rounded,"Arial Rounded MT Bold",system-ui,sans-serif';
// count per 9 m² of floor, point size, speed (units per second), and which way it moves.
const EFFECTS = {
  cold: { count: 20, size: 0.19, rise: -0.09, sway: 0.05, opacity: 1 },
  hot: { count: 11, size: 0.34, rise: 0.11, sway: 0.02, opacity: 0.95 },
  humid: { count: 16, size: 0.15, rise: -0.13, sway: 0, opacity: 1 },
  dry: { count: 46, size: 0.085, rise: 0.012, sway: 0.16, opacity: 1 },
  air: { count: 9, size: 0.95, rise: 0.015, sway: 0.12, opacity: 0.5 },
};
const LOW_Y = 0.3, HIGH_Y = 1.05;
const noRaycast = () => {};

function roundedRect(width, height, radius) {
  const w = width / 2, h = height / 2, shape = new THREE.Shape();
  shape.moveTo(-w + radius, -h);
  shape.lineTo(w - radius, -h);
  shape.quadraticCurveTo(w, -h, w, -h + radius);
  shape.lineTo(w, h - radius);
  shape.quadraticCurveTo(w, h, w - radius, h);
  shape.lineTo(-w + radius, h);
  shape.quadraticCurveTo(-w, h, -w, h - radius);
  shape.lineTo(-w, -h + radius);
  shape.quadraticCurveTo(-w, -h, -w + radius, -h);
  return shape;
}

function slab(width, height, radius, depth) {
  const geometry = new THREE.ExtrudeGeometry(roundedRect(width, height, radius), { depth, bevelEnabled: false, curveSegments: 6 });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

// Stronger at the walls, fading towards the middle; alpha only, the colour is the material's.
function edgeTexture(width, height) {
  const size = 64, data = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = (col + 0.5) / size * width, y = (row + 0.5) / size * height;
      const edge = Math.min(x, width - x, y, height - y);
      const value = Math.round(255 * (0.26 + 0.62 * Math.exp(-edge / 0.32)));
      data.set([value, value, value, 255], (row * size + col) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function canvasTexture(width, height, draw) {
  if (typeof document === "undefined" || !document.createElement) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;
  draw(context);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function drawLines(g, lines) {
  g.clearRect(0, 0, 800, 400);
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  const single = lines.length === 1;
  lines.forEach((line, index) => {
    let size = single ? 230 : index ? 162 : 208;
    g.font = `800 ${size}px ${FONT}`;
    const width = g.measureText(line.text).width;
    if (width > 760) g.font = `800 ${Math.floor(size * 760 / width)}px ${FONT}`;
    g.fillStyle = line.color;
    g.fillText(line.text, 400, single ? 282 : index ? 362 : 190);
  });
}

function drawParticle(kind, g) {
  g.lineCap = "round";
  if (kind === "cold") {
    g.translate(64, 64);
    for (const [color, width] of [["#2f6fb8", 17], ["#ffffff", 9]]) {
      g.strokeStyle = color;
      g.lineWidth = width;
      for (let i = 0; i < 6; i++) {
        g.rotate(Math.PI / 3);
        g.beginPath();
        g.moveTo(0, 0); g.lineTo(0, 50); g.moveTo(0, 30); g.lineTo(13, 43); g.moveTo(0, 30); g.lineTo(-13, 43);
        g.stroke();
      }
    }
  } else if (kind === "hot") {
    for (const [color, width] of [["#c8270a", 21], ["#ffe3b0", 9]]) {
      g.strokeStyle = color;
      g.lineWidth = width;
      for (const x of [30, 64, 98]) {
        g.beginPath();
        g.moveTo(x, 114);
        g.bezierCurveTo(x - 24, 84, x + 24, 48, x, 14);
        g.stroke();
      }
    }
  } else if (kind === "humid") {
    g.fillStyle = "#d8fbf6";
    g.strokeStyle = "#06625c";
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(64, 12);
    g.bezierCurveTo(70, 40, 100, 60, 100, 84);
    g.arc(64, 84, 36, 0, Math.PI);
    g.bezierCurveTo(28, 60, 58, 40, 64, 12);
    g.fill();
    g.stroke();
  } else if (kind === "dry") {
    // Sandy grains with a dark rim, to stand apart from the wooden floor.
    g.fillStyle = "#fff6c8";
    g.strokeStyle = "#8a5a00";
    g.lineWidth = 18;
    g.beginPath();
    g.arc(64, 64, 44, 0, Math.PI * 2);
    g.stroke();
    g.fill();
  } else {
    const glow = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    glow.addColorStop(0, "#d9c3f0ff");
    glow.addColorStop(0.55, "#b794dc99");
    glow.addColorStop(1, "#b794dc00");
    g.fillStyle = glow;
    g.fillRect(0, 0, 128, 128);
  }
}

// A repeatable scatter, so the same room always looks the same when still.
function scatter(seed) {
  let value = seed % 2147483646 + 1;
  return () => (value = value * 16807 % 2147483647) / 2147483647;
}

export class ClimateLayer {
  constructor(renderer) {
    this.renderer = renderer;
    this.group = new THREE.Group();
    this.group.name = "climate-rugs";
    this.rooms = new Map();
    this.particleTextures = new Map();
    this.geometry = {
      border: slab(RUG_WIDTH, RUG_DEPTH, 0.16, 0.022),
      centre: slab(RUG_WIDTH - 0.14, RUG_DEPTH - 0.14, 0.1, 0.026),
      text: new THREE.PlaneGeometry(1.48, 0.74).rotateX(-Math.PI / 2),
      tint: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    };
    renderer.scene.add(this.group);
  }

  // rooms: [{id, space, rug: {x, y, scale, raised}, lines, border, tint, effect}], in plan units.
  update(rooms) {
    const seen = new Set();
    for (const data of rooms) {
      seen.add(data.id);
      let room = this.rooms.get(data.id);
      if (!room) this.rooms.set(data.id, room = this._createRoom());
      this._placeRoom(room, data);
    }
    for (const [id, room] of this.rooms) {
      if (seen.has(id)) continue;
      this._removeRoom(room);
      this.rooms.delete(id);
    }
  }

  _mesh(geometry, material, parent) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.raycast = noRaycast;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  _createRoom() {
    const group = new THREE.Group();
    const rug = new THREE.Group();
    group.add(rug);
    this.group.add(group);
    const border = this._mesh(this.geometry.border, new THREE.MeshStandardMaterial({ roughness: 0.9 }), rug);
    const centre = this._mesh(this.geometry.centre, new THREE.MeshStandardMaterial({
      color: CREAM, roughness: 0.95, emissive: CREAM, emissiveIntensity: 0.22 }), rug);
    const text = this._mesh(this.geometry.text, new THREE.MeshBasicMaterial({
      transparent: true, depthWrite: false, toneMapped: false }), rug);
    text.position.y = 0.029;
    text.visible = false;
    return { group, rug, border, centre, text, tint: null, points: null };
  }

  _placeRoom(room, data) {
    const { cx, cz } = this.renderer.worldOrigin;
    const { space, rug } = data;
    const centreX = space.x + space.width / 2 - cx, centreZ = space.y + space.height / 2 - cz;
    room.rug.position.set(rug.x - cx, 0.006, rug.y - cz);
    room.rug.scale.set(rug.scale, 1, rug.scale);
    // With no free floor the rug is drawn over whatever stands on it.
    for (const [index, mesh] of [room.border, room.centre, room.text].entries()) {
      const material = mesh.material;
      const transparent = rug.raised || index === 2;
      if (material.transparent !== transparent || material.depthTest === rug.raised) {
        material.transparent = transparent;
        material.depthTest = !rug.raised;
        material.needsUpdate = true;
      }
      mesh.renderOrder = rug.raised ? 20 + index : index === 2 ? 4 : 0;
    }
    if (room.borderColor !== data.border) {
      room.borderColor = data.border;
      room.border.material.color.set(data.border);
      room.border.material.emissive.set(data.border).multiplyScalar(0.18);
    }
    const textKey = JSON.stringify(data.lines);
    if (room.textKey !== textKey) {
      room.textKey = textKey;
      const map = room.text.material.map;
      if (map) {
        drawLines(map.image.getContext("2d"), data.lines);
        map.needsUpdate = true;
      } else {
        room.text.material.map = canvasTexture(800, 400, (g) => drawLines(g, data.lines));
        room.text.material.needsUpdate = true;
      }
      room.text.visible = Boolean(room.text.material.map);
    }
    this._placeTint(room, data, centreX, centreZ);
    this._placeEffect(room, data, centreX, centreZ);
  }

  _placeTint(room, data, x, z) {
    const { space, tint } = data;
    const sizeKey = `${space.width}x${space.height}`;
    if (room.tint && (!tint || room.tint.userData.sizeKey !== sizeKey)) {
      this._removeMesh(room.tint);
      room.tint = null;
    }
    if (!tint) return;
    if (!room.tint) {
      room.tint = this._mesh(this.geometry.tint, new THREE.MeshBasicMaterial({
        alphaMap: edgeTexture(space.width, space.height), transparent: true, depthWrite: false, toneMapped: false }), room.group);
      room.tint.userData.sizeKey = sizeKey;
      room.tint.renderOrder = 3;
    }
    room.tint.position.set(x, 0.019, z);
    room.tint.scale.set(space.width - 0.04, 1, space.height - 0.04);
    room.tint.material.color.set(tint.color);
    room.tint.material.opacity = tint.strength;
  }

  _placeEffect(room, data, x, z) {
    const kind = this.renderer.quality === "low" ? null : data.effect;
    const spec = EFFECTS[kind];
    const { space, rug } = data;
    const key = spec ? JSON.stringify([kind, x, z, space.width, space.height, rug.x, rug.y]) : "";
    if (room.effectKey === key) return;
    room.effectKey = key;
    if (room.points) this._removeMesh(room.points);
    room.points = null;
    if (!spec) return;
    if (!this.particleTextures.has(kind)) this.particleTextures.set(kind, canvasTexture(128, 128, (g) => drawParticle(kind, g)));
    const count = Math.max(4, Math.round(spec.count * Math.min(2, space.width * space.height / 9)));
    const random = scatter([...data.id].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7) >>> 0);
    const { cx, cz } = this.renderer.worldOrigin;
    const seeds = [];
    for (let i = 0; i < count; i++) {
      let px, pz;
      // Keep the air over the rug clear, so the numbers stay readable.
      for (let attempt = 0; attempt < 12; attempt++) {
        px = x + (random() - 0.5) * Math.max(0, space.width - 0.5);
        pz = z + (random() - 0.5) * Math.max(0, space.height - 0.5);
        if (Math.abs(px - (rug.x - cx)) > RUG_WIDTH * rug.scale / 2 + 0.1
          || Math.abs(pz - (rug.y - cz)) > RUG_DEPTH * rug.scale / 2 + 0.2) break;
      }
      seeds.push({ x: px, z: pz, height: random(), phase: random() * Math.PI * 2 });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({
      // Point sizes ignore the field of view, so scale a world size by the ordinary lens's.
      size: spec.size / Math.tan(THREE.MathUtils.degToRad(VIEW_FOV / 2)),
      map: this.particleTextures.get(kind), transparent: true, opacity: spec.opacity,
      depthWrite: false, toneMapped: false,
    }));
    points.raycast = noRaycast;
    points.frustumCulled = false;
    points.renderOrder = 6;
    points.userData = { seeds, spec };
    room.group.add(followLens(points));
    room.points = points;
    this._movePoints(points, 0);
  }

  _movePoints(points, time) {
    const { seeds, spec } = points.userData;
    const attribute = points.geometry.attributes.position;
    const span = HIGH_Y - LOW_Y;
    seeds.forEach((seed, i) => {
      const travelled = seed.height * span + time * spec.rise;
      attribute.setXYZ(i,
        seed.x + Math.sin(time * 0.5 + seed.phase) * spec.sway,
        LOW_Y + ((travelled % span) + span) % span,
        seed.z + Math.cos(time * 0.4 + seed.phase) * spec.sway * 0.5);
    });
    attribute.needsUpdate = true;
  }

  animate(now, motion) {
    const time = motion ? now / 1000 : 0;
    for (const { points } of this.rooms.values()) {
      if (points && points.userData.time !== time) {
        points.userData.time = time;
        this._movePoints(points, time);
      }
    }
  }

  _removeMesh(mesh) {
    mesh.removeFromParent();
    mesh.material.alphaMap?.dispose();
    mesh.material.dispose();
    if (mesh.isPoints) mesh.geometry.dispose();
  }

  _removeRoom(room) {
    if (room.tint) this._removeMesh(room.tint);
    if (room.points) this._removeMesh(room.points);
    room.text.material.map?.dispose();
    for (const mesh of [room.border, room.centre, room.text]) mesh.material.dispose();
    room.group.removeFromParent();
  }

  dispose() {
    this.update([]);
    for (const geometry of Object.values(this.geometry)) geometry.dispose();
    for (const texture of this.particleTextures.values()) texture?.dispose();
    this.particleTextures.clear();
    this.group.removeFromParent();
  }
}

// Framing for the card's locked top view: the home (or the chosen room) fills the stage.
// `zoom` keeps the viewer's own zoom across resizes.
function topRadius(renderer, space) {
  const spaces = space ? [space] : [...renderer.spacesById.values()];
  if (!spaces.length) return renderer.defaultRadius;
  const width = Math.max(...spaces.map((s) => s.x + s.width)) - Math.min(...spaces.map((s) => s.x)) + 0.4;
  const depth = Math.max(...spaces.map((s) => s.y + s.height)) - Math.min(...spaces.map((s) => s.y)) + 0.6;
  const tan = Math.tan(THREE.MathUtils.degToRad(VIEW_FOV / 2));
  // Wall tops are nearer the camera than the floor, hence the extra distance.
  return Math.max(3.6, Math.max(width / (2 * tan * renderer.camera.aspect), depth / (2 * tan)) + 1.2);
}

export class SceneClimateMethods {
  // Only the dashboard card calls this; without it nothing is added to the scene.
  setClimate(rooms) {
    if (!rooms?.length) {
      this.climate?.dispose();
      this.climate = null;
      return;
    }
    this.climate ??= new ClimateLayer(this);
    this.climate.update(rooms);
  }

  frameTopView(keepZoom = false) {
    const space = this.spacesById.get(this.focusedRoomId);
    // Only a zoom made since the last framing counts: a clamped radius is not the viewer's choice.
    if (!keepZoom || !this.topFit) this.topZoom = 1;
    else if (this.targetRadius !== this.topSet) this.topZoom = this.targetRadius / this.topFit;
    this.setTopView(true);
    this.topFit = topRadius(this, space);
    // zoom() is limited relative to the default radius; the framing has to stay inside that.
    this.targetRadius = this.topSet = THREE.MathUtils.clamp(this.topFit * this.topZoom,
      Math.min(3.6, this.defaultRadius * 0.34), this.defaultRadius * 1.65);
  }
}
