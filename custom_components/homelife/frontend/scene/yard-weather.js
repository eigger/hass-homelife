import * as THREE from "../vendor/three.module.min.js";

export function equipYardWeather(group, step) {
  const rig = group.userData.rig;
  if (!rig || !["rain_walk", "snow_throw", "snow_dodge"].includes(step)) return;
  rig.yardStep = step;
  if (step === "rain_walk") {
    const umbrella = new THREE.Group();
    umbrella.name = "yard-umbrella";
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.36, 8), new THREE.MeshStandardMaterial({ color: "#725440" }));
    shaft.position.set(0.10, 0.34, 0.04);
    const canopy = new THREE.Group();
    canopy.position.set(0.10, 0.54, 0.04);
    const panel = new THREE.SphereGeometry(0.22, 4, 6, 0, Math.PI / 4, 0, Math.PI / 2);
    const fabric = ["#ffb02d", "#fff0b8"].map((color) => new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.8 }));
    for (let i = 0; i < 8; i++) {
      const wedge = new THREE.Mesh(panel, fabric[i % 2]);
      wedge.rotation.y = i * Math.PI / 4;
      wedge.scale.y = 0.52;
      canopy.add(wedge);
    }
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.016, 8, 6), shaft.material);
    cap.position.y = 0.117;
    canopy.add(cap);
    shaft.scale.y = 1.36;
    shaft.position.y = 0.405;
    umbrella.add(shaft, canopy);
    group.add(umbrella);
    rig.yardUmbrella = umbrella;
  } else if (step === "snow_throw") {
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.043, 12, 8), new THREE.MeshStandardMaterial({ color: "#f6fbff", roughness: 0.9 }));
    ball.name = "yard-snowball";
    ball.castShadow = true;
    group.add(ball);
    rig.yardSnowball = ball;
  }
}

// A distinct still pose makes the activity legible with reduced motion.
const handPoint = new THREE.Vector3();
const cycle = (time) => ((time % 2) + 2) % 2 / 2;
const release = 0.28, arrival = 0.8;
export function poseYardWeather(rig, motion, time) {
  if (!rig.yardStep) return;
  const phase = motion ? cycle(time) : 0.55;
  const beat = Math.cos(2 * Math.PI * (phase - release)) * 0.5 + 0.5;
  if (rig.yardStep === "rain_walk") {
    if (rig.arms?.[1]) rig.arms[1].rotation.x = -2.15;
    if (rig.hands?.[1] && rig.yardUmbrella?.parent) {
      rig.hands[1].updateWorldMatrix(true, false);
      rig.hands[1].getWorldPosition(handPoint);
      rig.yardUmbrella.parent.worldToLocal(handPoint);
      rig.yardUmbrella.position.set(handPoint.x - 0.10, 0, handPoint.z - 0.04);
    }
  } else if (rig.yardStep === "snow_throw") {
    if (rig.arms?.[1]) rig.arms[1].rotation.x = -0.5 - beat * 1.6;
    if (rig.spine) rig.spine.rotation.y = 0.2 - beat * 0.4;
  } else {
    const dodge = motion ? Math.cos(2 * Math.PI * (phase - arrival)) * 0.5 + 0.5 : 1;
    if (rig.spine) rig.spine.rotation.z = 0.08 + dodge * 0.39;
    if (rig.arms?.[0]) rig.arms[0].rotation.x = -1.4;
    if (rig.arms?.[1]) rig.arms[1].rotation.x = -1.7;
  }
}

const target = new THREE.Vector3();
export function updateYardWeather(info, peer, time, motion) {
  const rig = info.group.userData.rig, ball = rig?.yardSnowball;
  if (!ball) return;
  ball.visible = Boolean(peer && !info.walk && !peer.walk && !info.arrivalTurning && !peer.arrivalTurning);
  if (!ball.visible) return;
  const phase = motion ? cycle(time) : (release + arrival) / 2;
  const u = THREE.MathUtils.clamp((phase - release) / (arrival - release), 0, 1);
  ball.visible = phase <= arrival;
  if (!ball.visible) return;
  info.group.updateWorldMatrix(true, false);
  peer.group.updateWorldMatrix(true, false);
  // Follow the throwing hand until release. Preserve the launch point during flight.
  if (!rig.launch) rig.launch = new THREE.Vector3(0.1, 0.26, 0.13);
  if (!u && rig.hands?.[1]) {
    rig.hands[1].getWorldPosition(rig.launch);
    info.group.worldToLocal(rig.launch);
  }
  peer.group.localToWorld(target.set(0, 0.32, 0));
  info.group.worldToLocal(target);
  ball.position.lerpVectors(rig.launch, target, u);
  ball.position.y += 4 * 0.25 * u * (1 - u);
}
