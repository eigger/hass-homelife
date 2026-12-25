import * as THREE from "../vendor/three.module.min.js";
import { reachArm } from "./arm-ik.js";
import { beatAt } from "./pose-table.js";

const cycle = { beats: [["look", 0.6], ["scoop", 0.8], ["reach", 0.8], ["bite", 0.4],
  ["settle", 0.7], ["chew", 1.7], ["swallow", 1]] };
const target = new THREE.Vector3(), mouth = new THREE.Vector3();
const smooth = x => x * x * (3 - 2 * x);

// Convert the assigned place into resident units. Reject stale seats and unreachable edges.
function tablePlace(rig, furniture) {
  const place = Number.isInteger(rig.mealSeat) && furniture?.userData.contacts?.meals?.[rig.mealSeat];
  if (!place) return false;
  const at = rig.mealPlace ??= new THREE.Vector3();
  rig.root.worldToLocal(furniture.localToWorld(at.fromArray(place)));
  return Math.abs(at.x) < 0.012 && at.y >= 0.18 && at.y <= 0.26 && at.z >= 0.11 && at.z <= 0.126;
}

export function poseMeal(rig, motion, time, phase, carrying, furniture) {
  const { prop, head } = rig;
  const { spoon } = prop.userData;
  const beat = motion ? beatAt(cycle, time, phase) : null;
  const name = beat?.name, u = beat?.u ?? 0;
  const lift = name === "reach" || name === "settle" || name === "bite" ? beat.reach : 0;
  const dip = name === "scoop" ? smooth(Math.min(1, u * 1.5))
    : name === "reach" || name === "bite" ? 1 : name === "settle" ? lift : 0;
  prop.visible = true;
  rig.mealCarry = carrying ? 1 : 0;
  // Raise the dish while turning into a chair, then release the carrying hand.
  rig.mealRaise = carrying && furniture?.userData.contacts?.meals?.[rig.mealSeat] ? 1 : 0;
  rig.mealTable = !carrying && tablePlace(rig, furniture) ? 1 : 0;
  if (prop.userData.side) prop.userData.side.visible = Boolean(rig.mealTable);
  prop.quaternion.identity();
  if (motion) {
    const look = name === "look" ? smooth(u) : name === "chew" ? 1 - smooth(u) : name === "swallow" ? 0 : 1;
    const bite = name === "bite" && !spoon ? 0.07 * Math.sin(Math.PI * u) : 0;
    head.rotation.x += (rig.mealTable ? 0.09 : 0.25) * look + bite + (name === "chew" ? 0.035 * Math.sin(6 * Math.PI * u) : 0);
    head.rotation.y *= 1 - 0.8 * look;
    // Chewing, one looks about, each to their own side.
    if (name === "chew") head.rotation.y += (Math.sin(phase * 3.1) < 0 ? -0.3 : 0.3) * Math.sin(Math.PI * u);
  }
  rig.mealLift = lift;
  rig.mealDip = dip;
  if (spoon) spoon.userData.bite.visible = (name === "scoop" && u >= 0.75) || name === "reach" || (name === "bite" && u < 0.4);
}

function alignFood(rig, food, fruit, lift, table, carry) {
  const { prop } = rig;
  const { grip, tip, support } = food.userData.contacts;
  // Keep the same piece (including the leaf or crust) from pickup through the bite.
  const size = fruit ? 0.68 : 0.82 - 0.14 * table;
  food.scale.setScalar(size / prop.scale.x);
  food.rotation.x = (fruit ? -0.16 : 0.24 - 0.31 * table) * lift;
  const forward = smooth(Math.max(0, (lift - 0.55) / 0.45));
  food.rotation.y = fruit ? -2.95 * table * (1 - forward) : 0;
  target.fromArray(tip).multiplyScalar(food.scale.x).applyQuaternion(food.quaternion);
  mouth.sub(target);
  if (fruit) {
    // Lift beside the table edge before bringing the fruit forward over the top.
    food.position.set((0.052 + 0.052 * table) * (1 - carry), -0.026 * table, -0.068 * table);
    const up = smooth(Math.min(1, lift / 0.6));
    const y = food.position.y + (mouth.y - food.position.y) * (lift + table * (up - lift));
    food.position.lerp(mouth, lift + table * (forward - lift));
    food.position.y = y;
    food.localToWorld(target.fromArray(support));
    prop.worldToLocal(target);
    // Out of the way until it carries the fruit: down by the side, or by the table's edge.
    target.lerp(mouth.set(-0.092 + 0.027 * table, -0.064 * (1 - table), -0.06), 1 - carry);
    reachArm(rig, 0, prop.localToWorld(target));
  } else {
    food.position.set(0.014 * table, 0.011 - 0.008 * food.scale.x, -0.019).lerp(mouth, lift);
  }
  food.localToWorld(target.fromArray(grip));
}

// Resolve contact after the renderer has blended the head and applied gestures.
export function alignMeal(rig) {
  const { prop, head, mealLift: lift, mealDip: dip, mealCarry: carry, mealRaise: raise } = rig;
  const { spoon, contacts, handFood } = prop.userData;
  const fruit = Boolean(handFood?.userData.contacts.support);
  const table = rig.mealPlace && Number.isInteger(rig.mealSeat) ? rig.mealTable : 0;
  // A dish belongs to the resident even on a shared table. Its base rests on the placemat.
  // It is a small one, held close and tipped a little toward the eater (MOT-11).
  prop.scale.setScalar(fruit ? 1 : 0.72);
  if (fruit) {
    prop.position.set(0, 0.214 + 0.055 * raise, 0.09);
  } else {
    prop.position.set((spoon ? -0.026 : 0.009) * (1 - carry), 0.179 + 0.04 * carry + 0.05 * raise, 0.101 + 0.02 * carry + (spoon ? 0.009 * (1 - carry) : 0));
    prop.rotation.x = -0.16 * (1 - table) * (1 - carry);
    if (table) {
      prop.position.lerp(rig.mealPlace, table);
      prop.position.y += contacts.base * prop.scale.y * table;
    }
    reachArm(rig, 0, prop.localToWorld(target.fromArray(contacts.support)));
  }
  prop.worldToLocal(head.localToWorld(mouth.fromArray(head.userData.contacts.mouth)));
  if (handFood) {
    alignFood(rig, handFood, fruit, lift, table, carry);
  } else {
    spoon.visible = carry < 0.05;
    spoon.scale.setScalar(1 / prop.scale.x);
    spoon.position.fromArray(contacts.surface);
    spoon.position.x += 0.019 * (1 - dip);
    spoon.position.y += 0.006 * (1 - dip);
    // Put down to talk, the hand moves with the words.
    spoon.position.x += 0.012 * rig.mealTalk;
    spoon.position.y += 0.03 * rig.mealTalk;
    spoon.position.lerp(mouth, lift);
    // Flatten the raised handle at a high table so the wrist stays above the top.
    const scoopAngle = 0.04 - 0.46 * table, biteAngle = -0.58 + 0.43 * table;
    spoon.rotation.set(0, 0.53 - (0.8 - 0.09 * table) * lift, scoopAngle + (biteAngle - scoopAngle) * lift, "YXZ");
    spoon.localToWorld(target.fromArray(spoon.userData.contacts.grip));
  }
  if (carry && !fruit) {
    prop.worldToLocal(target).lerp(mouth.fromArray(contacts.carry), carry);
    prop.localToWorld(target);
  }
  reachArm(rig, 1, target);
}
