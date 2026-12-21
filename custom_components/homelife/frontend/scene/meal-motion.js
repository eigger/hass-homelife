import * as THREE from "../vendor/three.module.min.js";
import { reachArm } from "./arm-ik.js";
import { beatAt } from "./pose-table.js";

const cycle = { beats: [["look", 0.6], ["scoop", 0.8], ["reach", 0.8], ["bite", 0.4],
  ["settle", 0.7], ["chew", 1.7], ["swallow", 1]] };
const target = new THREE.Vector3(), mouth = new THREE.Vector3();
const smooth = x => x * x * (3 - 2 * x);

export function poseMeal(rig, motion, time, phase) {
  const { prop, head } = rig;
  const { spoon } = prop.userData;
  const beat = motion ? beatAt(cycle, time, phase) : null;
  const name = beat?.name, u = beat?.u ?? 0;
  const lift = name === "reach" || name === "settle" || name === "bite" ? beat.reach : 0;
  const dip = name === "scoop" ? smooth(Math.min(1, u * 1.5))
    : name === "reach" || name === "bite" ? 1 : name === "settle" ? lift : 0;
  prop.visible = true;
  prop.position.set(-0.026, 0.179, 0.13);
  prop.quaternion.identity();
  if (motion) {
    const look = name === "look" ? smooth(u) : name === "chew" ? 1 - smooth(u) : name === "swallow" ? 0 : 1;
    head.rotation.x += 0.25 * look + (name === "chew" ? 0.035 * Math.sin(6 * Math.PI * u) : 0);
    head.rotation.y *= 1 - 0.8 * look;
  }
  rig.mealLift = lift;
  rig.mealDip = dip;
  spoon.userData.bite.visible = (name === "scoop" && u >= 0.75) || name === "reach" || (name === "bite" && u < 0.4);
}

// Resolve contact after the renderer has blended the head and applied gestures.
export function alignMeal(rig) {
  const { prop, head, mealLift: lift, mealDip: dip } = rig;
  const { spoon, contacts } = prop.userData;
  reachArm(rig, 0, prop.localToWorld(target.fromArray(contacts.support)));
  // The tip is the pivot. Keep both tools in the resident's disposable prop tree.
  prop.worldToLocal(head.localToWorld(mouth.fromArray(head.userData.contacts.mouth)));
  spoon.position.fromArray(contacts.surface);
  spoon.position.x += 0.019 * (1 - dip);
  spoon.position.y += 0.012 * (1 - dip);
  spoon.position.lerp(mouth, lift);
  spoon.rotation.set(0, 0.53 - 0.8 * lift, 0.04 - 0.62 * lift, "YXZ");
  reachArm(rig, 1, spoon.localToWorld(target.fromArray(spoon.userData.contacts.grip)));
}
