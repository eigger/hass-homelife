// Local visual beats only. Seats, sleep and screen modes come from the snapshot.
import * as THREE from "../vendor/three.module.min.js";
import { reachArm } from "./arm-ik.js";
import { beatAt, POSES } from "./pose-table.js";
import { poseSeat } from "./seat-motion.js";

const point = new THREE.Vector3(), edge = new THREE.Vector3();
const parentRotation = new THREE.Quaternion(), aimed = new THREE.Quaternion();
const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
const pulse = (t, start, end) => t <= start || t >= end ? 0 : Math.sin(Math.PI * (t - start) / (end - start)) ** 2;

function read(rig, time, phase) {
  const book = rig.book, leaf = book.userData.leaf;
  const beat = beatAt(POSES.read.cycle, time, phase);
  const turning = beat.name === "page";
  const u = beat.u;
  // Scan three lines, returning quickly to the margin between them.
  const line = turning ? 0 : u * 3;
  const column = line % 1;
  const scan = (smooth(column / 0.83) - smooth((column - 0.83) / 0.17)) * 2 - 1;
  rig.head.rotation.y += scan * 0.13;
  rig.head.rotation.x += 0.055 * (turning ? 1 - smooth(u) : u);
  for (const eye of rig.eyes) eye.mesh.position.x = eye.x + scan * 0.005;
  leaf.visible = turning;
  if (!turning) return;
  leaf.rotation.z = 0.26 + (Math.PI - 0.52) * smooth((u - 0.2) / 0.65);
  // The paper bows at the spine. Release before the hand would have to cross the binding.
  leaf.scale.x = 1 - 0.57 * pulse(u, 0.2, 0.85);
  const grip = smooth(u / 0.2) * (1 - smooth((u - 0.34) / 0.4));
  book.localToWorld(point.set(0.07, -0.012, -0.055));
  leaf.localToWorld(edge.set(0.077, 0, -0.051));
  reachArm(rig, 1, point.lerp(edge, grip));
}

// Orient after the final hand transform, including the arrival and gesture layers.
export function aimRemote(rig) {
  const remote = rig.remote;
  if (!remote?.visible) return;
  rig.tvScreen.localToWorld(point.fromArray(rig.tvScreen.userData.tvCenter));
  remote.lookAt(point);
  remote.getWorldQuaternion(aimed);
  rig.root.getWorldQuaternion(remote.quaternion);
  remote.quaternion.multiply(idleRotation).slerp(aimed, rig.aim);
  remote.parent.getWorldQuaternion(parentRotation);
  remote.quaternion.premultiply(parentRotation.invert());
}
const idleRotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.32, 0, 0));

function stretch(rig, amount) {
  rig.spine.rotation.x -= 0.12 * amount;
  rig.head.rotation.x -= 0.22 * amount;
  for (let i = 0; i < 2; i++) {
    const arm = rig.arms[i].rotation;
    arm.x += (-2.9 - arm.x) * amount;
    arm.z += (i ? 0.38 : -0.38) * amount;
    rig.elbows[i].rotation.x *= 1 - 0.65 * amount;
  }
}

function computer(rig, mode, station, time, phase) {
  if (time > 0) rig.computerAt ??= time;
  const approach = time === 0 || mode === "type" ? 1 : smooth((time - rig.computerAt) / 0.45);
  if (mode === "launch") {
    stretch(rig, time === 0 ? 0.94 : pulse(time - rig.computerAt, 0, 2.4));
  } else if (mode === "design") {
    rig.head.rotation.x += 0.14 * approach;
    rig.head.localToWorld(point.set(0.045, -0.09, 0.1));
    if (approach < 1) point.lerp(rig.hands[0].getWorldPosition(edge), 1 - approach);
    reachArm(rig, 0, point);
  } else if (mode === "game" || mode === "trial") {
    const focus = pulse((time + phase) % 4.6, 0.6, 3.8);
    rig.spine.rotation.x += focus * 0.19;
    rig.head.rotation.y += focus * Math.sin(time * 3) * 0.14;
  } else if (mode === "video") {
    stretch(rig, pulse((time + phase) % 10, 2.2, 5));
  } else if ((mode === "type" || mode === "coding" || mode === "debug") && station?.userData.contacts?.keys && station.userData.contacts.mouse) {
    const { keys, mouse } = station.userData.contacts;
    const t = (time + phase) % 6;
    if (mode === "debug") rig.head.rotation.z += 0.28 * pulse(t, 1.5, 5);
    const slide = smooth((t - 2) / 0.8) * (1 - smooth((t - 4) / 0.8));
    rig.spine.rotation.x += 0.09 * slide;
    for (let i = 0; i < 2; i++) {
      point.fromArray(keys);
      point.x += i ? -0.075 : 0.085;
      if (i) point.lerp(edge.fromArray(mouse), slide);
      point.y += (1 - slide) * (1 + Math.sin(time * 13 + i * Math.PI)) * 0.008;
      point.z += i * slide * Math.sin(time * 6) * 0.009;
      station.localToWorld(point);
      if (approach < 1) point.lerp(rig.hands[i].getWorldPosition(edge), 1 - approach);
      reachArm(rig, i, point);
    }
  }
}

export function poseRest(rig, activity, station, mode, active, asleep, motion, time, phase) {
  const t = (time + phase) % 8;
  const leaf = rig.book?.userData.leaf;
  if (leaf) {
    leaf.visible = false;
    leaf.rotation.z = 0.26;
    leaf.scale.x = 1;
    if (active && activity === "read" && motion) read(rig, time, phase);
  }
  if (rig.remote) {
    rig.remote.visible = Boolean(active && activity === "tv" && rig.tvScreen);
    if (rig.remote.visible) {
      const aim = rig.aim = motion ? smooth(t / 0.6) * (1 - smooth((t - 1.6) / 0.8)) : 0;
      const relax = motion ? pulse(t, 2.4, 7.8) : 0;
      rig.spine.rotation.x = 0.08 * aim - 0.22 * relax;
      rig.head.rotation.x += 0.12 * relax;
      rig.root.localToWorld(point.set(0.082, 0.18 + aim * 0.064, 0.062 + aim * 0.03));
      reachArm(rig, 1, point);
      aimRemote(rig);
    }
  }
  if (rig.quilt) {
    rig.quilt.visible = asleep;
    if (rig.plushHome) {
      rig.plushHome.visible = !asleep;
      rig.plush.visible = asleep;
    }
    const roll = asleep && motion ? pulse(t, 0.5, 2.7) - pulse(t, 4.5, 6.7) : 0;
    rig.quilt.morphTargetInfluences[0] = roll;
    if (asleep) {
      rig.pelvis.rotation.y = roll * 0.22;
      rig.spine.rotation.y = roll * 0.16;
      rig.head.rotation.y += roll * 0.28;
      if (rig.plushHome) {
        rig.plush.position.x = roll * .018;
        rig.plush.rotation.y = roll * .18;
        for (const side of [0, 1]) {
          rig.plush.localToWorld(point.set(side ? .45 : -.45, .8, -.06));
          reachArm(rig, side, point);
        }
      }
    }
  }
  if (active && activity === "toilet_wait") {
    // Shift weight and glance around with both hands folded in front.
    const shift = motion ? Math.sin(2 * t * Math.PI / 4) : 0;
    rig.spine.rotation.z = shift * .09;
    rig.head.rotation.y += shift * .45;
    rig.head.rotation.x += .17;
    for (const side of [0, 1]) {
      rig.root.localToWorld(point.set(side ? .022 : -.022, .17, .075));
      reachArm(rig, side, point);
    }
  }
  if (rig.waking) {
    if (!motion || activity !== "rest" || rig.talking || rig.prop || !active) {
      rig.waking = false;
    } else {
      rig.wakeStart ??= time;
      const elapsed = time - rig.wakeStart;
      if (elapsed >= 2.2 || elapsed < 0) rig.waking = false;
      else stretch(rig, pulse(elapsed, 0, 2.2));
    }
  }
  if (active && activity === "computer" && (motion || (mode !== "game" && mode !== "video" && mode !== "trial"))) {
    computer(rig, mode, station, motion ? time : 0, motion ? phase : 0);
  }
  if (active && activity === "sit" && !rig.talking && !rig.prop) poseSeat(rig, station, motion, time, phase);
  if (!active || !motion) return;
  if (activity === "wake_alarm") {
    // Ease into the existing overhead pose, then bring both arms down between stretches.
    const beat = beatAt(POSES.wake_alarm.cycle, time, phase);
    const lift = beat.name === "yawn" ? smooth(beat.u * 3) * smooth((1 - beat.u) * 3) : 0;
    // The hand on its way to the clock, and the lean that takes it there, stay as they were solved.
    const out = Math.max(lift, beat.reach);
    rig.head.rotation.x *= lift;
    rig.spine.rotation.x *= out;
    for (const [hand, arm] of rig.arms.entries()) arm.rotation.x *= hand ? out : lift;
    for (const [hand, elbow] of rig.elbows.entries()) elbow.rotation.x *= hand ? out : lift;
  }
}
