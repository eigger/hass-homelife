import * as THREE from "../vendor/three.module.min.js";
import { followLens } from "./shared.js";

// Exclude the open dollhouse footprint even when its walls are cut away.
export function excludeInterior(material, halfSize, open) {
  material.onBeforeCompile = shader => {
    shader.uniforms.houseHalfSize = { value: halfSize };
    // A yard inside that footprint (min x, min z, max x, max z) is still under the sky.
    shader.uniforms.openSky = { value: open };
    shader.vertexShader = "varying vec2 yard;\n" +
      shader.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        yard = position.xz;`);
    shader.fragmentShader = "uniform vec2 houseHalfSize; uniform vec4 openSky; varying vec2 yard;\n" +
      shader.fragmentShader.replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>
        if (all(lessThan(abs(yard), houseHalfSize))
          && !(all(greaterThan(yard, openSky.xy)) && all(lessThan(yard, openSky.zw)))) discard;`);
  };
}

export function makeMotes(parent, count, map) {
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  geometry.setAttribute("position", position.setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(geometry, new THREE.PointsMaterial({
    map, transparent: true, opacity: 0.8, depthWrite: false, size: 0.09,
  }));
  points.visible = false;
  points.frustumCulled = false;
  points.raycast = () => {};
  parent.add(points);
  return followLens(points);
}

function show(points, count) {
  points.visible = count > 0;
  points.geometry.setDrawRange(0, count);
  return points.geometry.attributes.position;
}

export function updateSeasonEffects(scene, dt, motion) {
  const { petals, petalsAlt, dust, season, weather, quality, bounds, daylight, morning } = scene;
  if (!petals) return;
  const high = quality === "high";
  const dry = !["snow", "rain"].includes(weather.motion) && !["snow", "rain"].includes(weather.sky);
  const enabled = Boolean(scene._lastRoom) && quality !== "low" && dry && motion;
  const time = scene.moteTime = (scene.moteTime ?? 0) + (enabled ? THREE.MathUtils.clamp(dt, 0, 0.1) : 0);
  const leaves = season === "autumn";
  const totalCount = enabled && daylight && (leaves || season === "spring") ? (high ? 32 : 16) : 0;
  const altCount = leaves && petalsAlt ? Math.floor(totalCount / 2) : 0;
  const primaryCount = totalCount - altCount;

  const placeMotes = (points, count, startIndex, texture, colorHex, size) => {
    const pos = show(points, count);
    if (!count) return;
    points.material.map = texture;
    points.material.color.set(colorHex);
    points.material.size = size;
    for (let i = 0; i < count; i++) {
      const idx = startIndex + i;
      const phase = idx * 2.4 + time;
      const x = (idx % 2 ? 1 : -1) * (bounds.width / 2 - 0.49) + 0.16 * Math.sin(phase);
      const z = bounds.baseZ + ((idx * 0.618 % 1) - 0.5) * (bounds.depth - 0.6);
      pos.setXYZ(i, x, 1.32 * (1 - ((idx * 0.37 + time * 0.17) % 1)), z + 0.09 * Math.cos(phase));
    }
    pos.needsUpdate = true;
  };

  placeMotes(
    petals,
    primaryCount,
    0,
    leaves ? scene.kit.texLeaf : scene.kit.texPetal,
    leaves ? "#e59843" : "#ffb9ca",
    leaves ? 0.19 : 0.16,
  );
  if (petalsAlt) {
    placeMotes(
      petalsAlt,
      altCount,
      primaryCount,
      scene.kit.texLeafAlt ?? scene.kit.texLeaf,
      "#d6733b",
      0.18,
    );
  }

  let n = 0;
  const attr = dust.geometry.attributes.position;
  if (enabled && morning) {
    const limit = high ? attr.count : attr.count / 2;
    for (const { beam, windows } of scene.windowBeams) {
      if (n >= limit) break;
      if (!beam.visible || !beam.material.opacity || !windows.some(w => w.visible && w.scale.y > 0.95)) continue;
      for (let i = 0; i < (high ? 10 : 5) && n < limit; i++) {
        const x = (0.26 * Math.sin(i * 4 + time * 0.21)) * beam.scale.x;
        const y = (0.24 * Math.cos(i * 7 + time * 0.17)) * beam.scale.y;
        const a = beam.rotation.z;
        attr.setXYZ(n++, beam.position.x + x * Math.cos(a) - y * Math.sin(a),
          0.09 + 0.18 * (1 + Math.sin(time * 0.4 + i)), beam.position.z - y * Math.cos(a) - x * Math.sin(a));
      }
    }
  }
  show(dust, n);
  if (n) attr.needsUpdate = true;
  scene.fireflyGroup.visible = enabled && season === "summer" && scene.summerEvening;
  if (scene.fireflyGroup.visible) scene.fireflies.forEach(({ mesh }, i) => { mesh.visible = high || i < 7; });
  for (const frost of scene.frostPanes) frost.visible = high && season === "winter";
}

function makeFrostMaterial(texFrost) {
  if (texFrost) {
    return new THREE.MeshBasicMaterial({
      map: texFrost,
      color: "#abdcff",
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
  }
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `varying vec2 vUv;
      void main(){
        vec2 edge = min(vUv, 1. - vUv);
        float d = min(edge.x, edge.y) + 0.012 * sin(vUv.x * 78.) * sin(vUv.y * 66.);
        gl_FragColor = vec4(.67, .86, 1., .42 * (1. - smoothstep(.02, .12, d)));
        #include <colorspace_fragment>
      }`,
  });
}

export function syncFrostPane(frost, texFrost) {
  if (!frost || !texFrost) return false;
  if (frost.material?.isMeshBasicMaterial && frost.material.map === texFrost) return false;
  const prev = frost.material;
  frost.material = makeFrostMaterial(texFrost);
  prev?.dispose?.();
  return true;
}

export function addFrost(glass, texFrost = null) {
  const frost = new THREE.Mesh(glass.geometry, makeFrostMaterial(texFrost));
  frost.visible = false;
  frost.raycast = () => {};
  glass.add(frost);
  return frost;
}
