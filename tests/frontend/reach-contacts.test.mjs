// MOT-11: hands are on what they work at, at every turn of the piece and with reduced motion; what
// stands on the floor stays there; small bodies hold their things and headphones sit on the head.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { residentActivityKey } from "../../custom_components/homelife/frontend/resident-thought.js";
import { headFit } from "../../custom_components/homelife/frontend/scene/party.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";

const FRAME = 1 / 30;
const spaces = [{ id: "a", x: 0, y: 0, width: 4, height: 4 }, { id: "b", x: 4, y: 0, width: 4, height: 4 }];
// The sizes a newly placed piece has (apartment.py).
const SIZES = { turntable: [12, 10], alarm_clock: [8, 8], umbrella_stand: [10, 10], humidifier: [12, 12], coffee_machine: [16, 14], washer: [22, 22], wardrobe: [18, 12], plant: [16, 16], tea_table: [34, 26], headphone_stand: [10, 10], dishwasher: [20, 20], fridge: [16, 16], dining_table: [30, 22], kitchen_counter: [30, 14], sofa: [44, 22] };

// The server stands users south of the piece.
function use(kind, member, rotation = 0) {
  const ctx = Object.create(Diorama3DRenderer.prototype), pool = createResourcePool(), material = () => new THREE.MeshStandardMaterial();
  Object.assign(ctx, {
    quality: "low", pool, sharedGeometries: pool.sharedGeometries, sharedMaterials: pool.sharedMaterials, breezeFX: [], animatedTails: [],
    practicalRequests: [],
    kit: { matWoodLight: material(), matWoodMid: material(), matMetalDark: material(), matStainless: material(), texBlob: new THREE.Texture(), syncDynamicMaterial() {} },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), worldOrigin: { cx: 4, cz: 2 }, spacesById: new Map(spaces.map((space) => [space.id, space])),
    residentGroups: new Map(), residentVisuals: new Map(), furnitureGroups: new Map(), renderer: { shadowMap: {} }, theta: 0.8, phi: 0.9, radius: 9, lookTarget: new THREE.Vector3(),
  });
  const [w, d] = SIZES[kind];
  const piece = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, w * 0.04, d * 0.04, true, false);
  piece.position.set(2, piece.position.y, 0);
  piece.rotation.y = -rotation * Math.PI / 180;
  ctx.furnitureGroups.set("it", { group: piece });
  const world = { spaces, doors: [{ x: 4, y: 2, rooms: ["a", "b"] }], openings: [], rotations: { it: rotation }, furniture_sizes: SIZES,
    furniture: [{ id: "it", kind, room_id: "b", x: 50, y: 50 }] };
  ctx.setResidents({ id: "b", apartment: { ...world, residents: [{ id: "p", kind: "person_casual", color: "#fff", current_room_id: "b",
    x: 50, y: 64, furniture_id: "it", furniture_kind: kind, ...member }] } });
  const info = ctx.residentGroups.get("p");
  for (let i = 0; i < 600 && (info.walk || info.arrivalPose); i++) {
    if (info.walk) ctx.advanceResidentWalk(info, FRAME, true);
    else if (ctx.settleResident(info, FRAME) === 1) info.arrivalPose = null;
  }
  info.group.position.y = info.baseY;
  info.group.rotation.y = info.finalRotation;
  return { info, piece, rig: info.group.userData.rig };
}

function cycle({ info, piece, rig }, visit, { motion = true, seconds = 12 } = {}) {
  for (let time = 0; time < seconds; time += 0.1) {
    applyCharacterMotion(rig, { activity: info.activity, coffeeStage: info.coffeeStage, sitting: info.sitting, motion, time, phase: 0, furniture: piece });
    info.group.updateMatrixWorld(true);
    piece.updateWorldMatrix(true, true);
    visit(time);
  }
}
const at = (node, point = [0, 0, 0]) => node.localToWorld(new THREE.Vector3(...point));
const hand = (rig, i) => rig.hands[i].getWorldPosition(new THREE.Vector3());
// A tabletop piece hands its contacts on with the node they belong to.
const spot = (piece, contact) => Array.isArray(contact) ? at(piece, contact) : at(contact.node, contact.at);
const nearest = (rig, point) => Math.min(hand(rig, 0).distanceTo(point), hand(rig, 1).distanceTo(point));

// Where the hand belongs, in the world, this frame.
const CONTACTS = {
  "a tone arm": ["turntable", { activity: "play", household_step: "music" }, (piece) => spot(piece, piece.userData.contacts.arm)],
  "an alarm button": ["alarm_clock", { activity: "wake_alarm" }, (piece) => spot(piece, piece.userData.contacts.button)],
  "an umbrella's neck": ["umbrella_stand", { activity: "take_umbrella" }, (piece) => at(piece.userData.contacts.spare, piece.userData.contacts.umbrella.at)],
  "a coffee button": ["coffee_machine", { activity: "coffee", coffee_stage: "brew" }, (piece) => spot(piece, piece.userData.contacts.button)],
  "a humidifier tank": ["humidifier", { activity: "enjoy_mist" }, (piece) => {
    const { drawer, sides } = piece.userData.contacts;
    return at(drawer, [sides.at[0] + sides.radius, sides.at[1], sides.at[2]]);
  }],
};

test("a hand reaches what it works at, however the piece is turned and with reduced motion", () => {
  for (const [name, [kind, member, point]] of Object.entries(CONTACTS)) {
    for (const rotation of [0, 90, 180, 270]) {
      for (const motion of [true, false]) {
        const scene = use(kind, member, rotation);
        let best = Infinity;
        cycle(scene, () => {
          let near = nearest(scene.rig, point(scene.piece));
          // Either side of a round tank.
          if (kind === "humidifier") {
            const { drawer, sides } = scene.piece.userData.contacts;
            near = Math.min(...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) =>
              nearest(scene.rig, at(drawer, [sides.at[0] + x * sides.radius, sides.at[1], sides.at[2] + z * sides.radius]))));
          }
          best = Math.min(best, near);
        }, { motion });
        // Before MOT-11 these stayed 0.09 to 0.5 away.
        assert.ok(best < (motion ? 0.045 : 0.06), `${name} at ${rotation}, motion ${motion}: ${best.toFixed(3)}`);
      }
    }
  }
});

test("the laundry basket stays put on the floor while the resident works", () => {
  for (const activity of ["laundry", "unload_laundry"]) {
    for (const rotation of [0, 90]) {
      const scene = use("washer", { activity }, rotation);
      const places = [];
      cycle(scene, () => places.push(scene.rig.prop.userData.parts.basket.getWorldPosition(new THREE.Vector3())));
      const slide = Math.max(...places.map((place) => place.distanceTo(places[0])));
      assert.ok(slide < 0.01, `${activity} at ${rotation}: the basket slid ${slide.toFixed(3)}`);
    }
  }
});

test("the wardrobe's doors open for the clothes and shut again", () => {
  const scene = use("wardrobe", { activity: "play", household_step: "store" });
  const { doors } = scene.piece.userData.contacts.wardrobe;
  assert.ok(doors.length >= 2);
  let widest = 0;
  cycle(scene, () => { widest = Math.max(widest, ...doors.map((door) => Math.abs(door.rotation.y))); }, { seconds: 8 });
  assert.ok(widest > 1.2, `the doors opened ${widest.toFixed(2)}`);
});

test("the watering can stands on the floor while the soil is checked", () => {
  const scene = use("plant", { activity: "check_soil" });
  cycle(scene, (time) => {
    if (time < 1) return;
    const bottom = new THREE.Box3().setFromObject(scene.rig.prop).min.y;
    assert.ok(Math.abs(bottom - scene.info.group.position.y) < 0.01, `bottom ${bottom.toFixed(3)} at ${time}`);
  });
});

test("the cup waits on the tea table, not inside it", () => {
  const scene = use("tea_table", { activity: "drink", seat_index: 0 });
  const top = scene.piece.userData.contacts.edges[0][1] - 0.018;
  const surface = at(scene.piece, [0, top, 0]).y;
  let highest = -Infinity;
  cycle(scene, () => { highest = Math.max(highest, new THREE.Box3().setFromObject(scene.rig.prop).min.y); });
  assert.ok(highest > surface - 0.02, `cup bottom ${highest.toFixed(3)} under the top ${surface.toFixed(3)}`);
});

test("Mori and the robot have their things in their hands", () => {
  const cases = [["mori", "washer", { activity: "laundry" }], ["robot", "washer", { activity: "laundry" }]];
  for (const [kind, furniture, member] of cases) {
    const scene = use(furniture, { ...member, kind });
    const hands = kind === "mori" ? scene.rig.nubs ?? scene.rig.playing : scene.rig.arms;
    assert.ok(hands?.length >= 2, `${kind} has hands`);
    let far = 0;
    cycle(scene, () => {
      const box = new THREE.Box3().setFromObject(scene.rig.prop);
      for (const h of hands) {
        const tip = kind === "mori" ? h.getWorldPosition(new THREE.Vector3())
          : at(h, [0, -(scene.rig.handReach ?? 0), 0]);
        far = Math.max(far, box.distanceToPoint(tip));
      }
    });
    assert.ok(far < 0.06, `${kind} ${member.activity}: a hand is ${far.toFixed(3)} from it`);
  }
});

test("headphones are fitted round the head and its hair", () => {
  for (const kind of ["person_casual", "person_long", "person_cute", "person_maker"]) {
    const scene = use("headphone_stand", { activity: "play", household_step: "headphones", kind });
    cycle(scene, () => {}, { seconds: 1 });
    const { rig } = scene;
    assert.equal(rig.prop.parent, rig.head, `${kind}: on the head`);
    const { prop } = rig;
    rig.head.remove(prop);
    const fit = headFit(rig.head);
    rig.head.add(prop);
    const cups = prop.children.slice(1).map((cup) => Math.abs(cup.position.x));
    // Just outside the ears, not floating off them: before, a fixed 0.125 and 0.13 for everyone.
    assert.ok(Math.min(...cups) >= fit.side && Math.max(...cups) <= fit.side * (fit.bulge ?? 1) + 0.02, `${kind}: cups ${cups}`);
    const band = prop.children[0];
    const crown = band.geometry.parameters.radius * band.scale.y;
    assert.ok(crown >= fit.top && crown <= fit.top * (fit.bulge ?? 1) + 0.01, `${kind}: band ${crown.toFixed(3)} over ${fit.top.toFixed(3)}`);
  }
});

// How deep any point of a visible plate is inside the door's panel.
function inDoor(scene) {
  const { door } = scene.piece.userData.contacts.dishes;
  const plates = [];
  scene.piece.traverseVisible((node) => { if (node.isMesh && node.geometry.parameters?.radiusTop > 0.07) plates.push(node); });
  scene.rig.prop.traverseVisible((node) => { if (node.isMesh && node.geometry.parameters?.radiusTop === 0.048) plates.push(node); });
  const point = new THREE.Vector3();
  let worst = 0;
  for (const plate of plates) {
    const positions = plate.geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      door.worldToLocal(plate.localToWorld(point.fromBufferAttribute(positions, i)));
      // The panel is 0.4 wide, 0.24 high and 0.02 thick, standing on its hinge.
      worst = Math.max(worst, Math.min(0.2 - Math.abs(point.x), point.y, 0.24 - point.y, 0.01 - Math.abs(point.z)));
    }
  }
  return worst;
}

test("the dishwasher's door opens for everyone and no plate passes through it", () => {
  for (const kind of ["person_casual", "mori", "robot"]) {
    for (const activity of ["load_dishwasher", "unload_dishes"]) {
      for (const rotation of [0, 90]) {
        const scene = use("dishwasher", { kind, activity }, rotation);
        const { door } = scene.piece.userData.contacts.dishes;
        let widest = 0, deepest = 0, shut = Infinity;
        cycle(scene, () => {
          widest = Math.max(widest, door.rotation.x);
          shut = Math.min(shut, door.rotation.x);
          deepest = Math.max(deepest, inDoor(scene));
        });
        const name = `${kind} ${activity} at ${rotation}`;
        assert.ok(widest > 1.5 && shut < 0.05, `${name}: the door ran ${shut.toFixed(2)} to ${widest.toFixed(2)}`);
        assert.ok(deepest < 0.002, `${name}: a plate is ${deepest.toFixed(3)} into the door`);
        // Beside the open door, not where it folds down.
        const aside = scene.piece.worldToLocal(scene.info.group.position.clone());
        assert.ok(aside.x > 0.25, `${name}: stands at ${aside.x.toFixed(2)} across the machine`);
      }
    }
  }
});

// How deep the body (not the arms or what is held) is inside the door's panel, and how far a shin
// leans from upright: a shoe has no ankle of its own and tips with it.
function bodyInDoor({ info, piece, rig }) {
  const { door } = piece.userData.contacts.dishes;
  const inverse = door.matrixWorld.clone().invert(), point = new THREE.Vector3();
  const apart = [rig.prop, ...(rig.arms ?? []), ...(rig.hands ?? []), ...(rig.nubs ?? []), ...(rig.playing ?? [])];
  const arm = new Set([7, 8, 9, 10]);
  let worst = 0;
  info.group.traverseVisible((node) => {
    if (!node.isMesh) return;
    for (let at_ = node; at_; at_ = at_.parent) if (apart.includes(at_)) return;
    const { position, skinIndex, skinWeight } = node.geometry.attributes;
    for (let i = 0; i < position.count; i += 7) {
      if (node.isSkinnedMesh) {
        let share = 0;
        for (let n = 0; n < 4; n++) if (arm.has(skinIndex.getComponent(i, n))) share += skinWeight.getComponent(i, n);
        if (share > 0.3) continue;
      }
      node.getVertexPosition(i, point).applyMatrix4(node.matrixWorld).applyMatrix4(inverse);
      worst = Math.max(worst, Math.min(0.2 - Math.abs(point.x), point.y, 0.24 - point.y, point.z + 0.012, 0.032 - point.z));
    }
  });
  return worst;
}

test("nobody stands in the dishwasher's door, and soles stay flat while bending", () => {
  const up = new THREE.Vector3(), turned = new THREE.Quaternion();
  for (const kind of ["person_casual", "person_cozy", "person_cute", "person_long", "person_maker", "mori", "robot"]) {
    for (const activity of ["load_dishwasher", "unload_dishes"]) {
      const scene = use("dishwasher", { kind, activity });
      let deepest = 0, tilt = 0;
      cycle(scene, () => {
        deepest = Math.max(deepest, bodyInDoor(scene));
        for (const knee of scene.rig.spine ? scene.rig.knees : []) {
          tilt = Math.max(tilt, up.set(0, 1, 0).applyQuaternion(knee.getWorldQuaternion(turned)).angleTo(new THREE.Vector3(0, 1, 0)));
        }
      });
      assert.ok(deepest < 0.006, `${kind} ${activity}: the body is ${deepest.toFixed(3)} into the door`);
      assert.ok(tilt < 0.1, `${kind} ${activity}: a shin leans ${tilt.toFixed(2)}`);
    }
  }
});

test("looking through a kitchen with no fridge can be seen", () => {
  for (const kind of ["person_casual", "person_cozy", "mori", "robot"]) {
    for (const motion of [true, false]) {
      const scene = use("dining_table", { kind, activity: "browse_kitchen" });
      const boxes = [new THREE.Box3(), new THREE.Box3(), new THREE.Box3()];
      let least = Infinity, most = -Infinity;
      cycle(scene, () => {
        const { rig } = scene;
        // Which way one faces: the head's turn, or the whole small body's.
        const turned = rig.spine ? rig.head.rotation.y : rig.root.rotation.y;
        least = Math.min(least, turned);
        most = Math.max(most, turned);
        boxes[0].expandByPoint(rig.prop.getWorldPosition(new THREE.Vector3()));
        const hands = rig.hands ?? rig.nubs ?? rig.playing;
        hands?.forEach((h, i) => boxes[i + 1].expandByPoint(h.getWorldPosition(new THREE.Vector3())));
      }, { motion });
      const travel = boxes.map((box) => box.isEmpty() ? 0 : box.getSize(new THREE.Vector3()).length());
      const name = `${kind}${motion ? "" : " without motion"}`;
      if (motion) {
        assert.ok(most - least > 0.7, `${name}: turns only ${(most - least).toFixed(2)}`);
        assert.ok(travel[0] > 0.04, `${name}: the bowl moves only ${travel[0].toFixed(3)}`);
        if (rig_hands(scene.rig)) assert.ok(Math.min(travel[1], travel[2]) > 0.04, `${name}: hands move only ${travel.slice(1)}`);
      } else {
        assert.ok(most - least < 1e-6 && Math.max(...travel) < 1e-6, `${name}: not still`);
      }
    }
  }
});
const rig_hands = (rig) => rig.hands ?? rig.nubs ?? rig.playing;

const dishes = (rig) => {
  const found = [];
  rig.prop?.traverse((node) => { if (node.isMesh && node.material.color?.getHexString() === "cf6046") found.push(node); });
  return found;
};

test("looking about the kitchen has no cooked dish or steam, and the fridge is really looked into", () => {
  for (const kind of ["person_casual", "person_cozy", "mori", "robot"]) {
    for (const piece of ["fridge", "dining_table"]) {
      const scene = use(piece, { kind, activity: "cook" }, 0);
      const name = `${kind} at the ${piece}`;
      let widest = 0;
      cycle(scene, () => {
        assert.equal(dishes(scene.rig).length, 0, `${name}: a dish of food`);
        assert.ok(!scene.rig.prop.userData.steam, `${name}: steam`);
        const door = scene.piece.userData.contacts?.fridge?.door;
        if (door) widest = Math.max(widest, -door.rotation.y);
      });
      if (piece === "fridge") assert.ok(widest > 0.7, `${name}: the door opened ${widest.toFixed(2)}`);
      else assert.ok(scene.rig.prop.visible, `${name}: a bowl in the hands`);
    }
    // Only the pan on the hob steams.
    const hob = use("kitchen_counter", { kind, activity: "cook" });
    assert.ok(hob.rig.prop.userData.steam, `${kind}: steam over the pan`);
  }
  // The bowl stays under Mori's eyes and mouth.
  const mori = use("dining_table", { kind: "mori", activity: "cook" });
  cycle(mori, () => {
    const top = new THREE.Box3().setFromObject(mori.rig.prop).max.y;
    const lowest = Math.min(...mori.rig.eyes.map((eye) => at(eye.mesh).y));
    assert.ok(top < lowest, `the bowl reaches ${top.toFixed(3)}, the eyes are at ${lowest.toFixed(3)}`);
  });
});

test("cooking is called cooking only at the counter's hob", () => {
  const label = (furniture_kind) => residentActivityKey({ activity: "cook", furniture_kind });
  assert.equal(label("kitchen_counter"), "act_cook_hob");
  for (const kind of ["fridge", "dining_table", undefined]) assert.equal(label(kind), "act_cook");
});

test("a snack is a dish held close: a hand under it and a spoon that reaches the mouth", () => {
  for (const kind of ["person_casual", "person_cozy"]) {
    for (const piece of ["sofa", "fridge", "dining_table"]) {
      for (const rotation of [0, 90, 180, 270]) {
        const scene = use(piece, { kind, activity: "snack" }, rotation);
        const name = `${kind} at the ${piece}, ${rotation}`;
        let gap = 0, bite = Infinity, scale = 0;
        cycle(scene, () => {
          const { prop, head, hands } = scene.rig;
          scale = prop.scale.x;
          gap = Math.max(gap, at(prop, prop.userData.contacts.support).distanceTo(hand(scene.rig, 0)));
          bite = Math.min(bite, at(prop.userData.spoon).distanceTo(at(head, head.userData.contacts.mouth)));
        });
        assert.ok(scale < 0.75, `${name}: the dish is ${scale} of the old size`);
        assert.ok(gap < 0.01, `${name}: the hand is ${gap.toFixed(3)} under the dish`);
        assert.ok(bite < 0.01, `${name}: the spoon stops ${bite.toFixed(3)} from the mouth`);
      }
    }
  }
});

test("Mori and the robot eat from a dish below the face, or from the table's bowl", () => {
  for (const kind of ["mori", "robot"]) {
    for (const piece of ["sofa", "fridge"]) {
      const scene = use(piece, { kind, activity: "snack" });
      cycle(scene, () => {
        const top = new THREE.Box3().setFromObject(scene.rig.prop).max.y;
        const eyes = scene.rig.eyes
          ? Math.min(...scene.rig.eyes.map((eye) => at(eye.mesh).y)) : at(scene.rig.head).y;
        assert.ok(scene.rig.prop.visible && top < eyes, `${kind} at the ${piece}: ${top.toFixed(3)} against ${eyes.toFixed(3)}`);
      });
    }
    const table = use("dining_table", { kind, activity: "snack" });
    cycle(table, () => assert.ok(!table.rig.prop.visible, `${kind}: a second bowl under the table`));
  }
});

test("a hungry pet puts its head down to a dish on the floor", () => {
  const scene = use("fridge", { kind: "cat", activity: "snack" });
  let low = Infinity, high = -Infinity;
  cycle(scene, () => {
    assert.ok(scene.rig.dish.visible);
    const y = scene.rig.petPose.head.position.y;
    low = Math.min(low, y);
    high = Math.max(high, y);
  });
  assert.ok(low < 0.14 && high > 0.2, `the head ran ${low.toFixed(3)} to ${high.toFixed(3)}`);
});
