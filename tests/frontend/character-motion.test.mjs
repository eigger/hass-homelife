import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { residentPace } from "../../custom_components/homelife/frontend/scene/resident-animation.js";

const makeRig = (pet = false) => ({
  pet,
  legs: Array.from({ length: pet ? 4 : 2 }, () => new THREE.Group()),
  arms: pet ? [] : [new THREE.Group(), new THREE.Group()],
  eyes: [{ mesh: new THREE.Object3D(), x: 0.03 }],
  book: { visible: true },
});

test("individual idle and conversation motions respect focus and reduced motion", () => {
  const rig = makeRig();
  rig.head = new THREE.Group();
  applyCharacterMotion(rig, { activity: "rest", personality: "playful", time: 1.5 });
  const playfulYaw = rig.head.rotation.y;
  applyCharacterMotion(rig, { activity: "rest", personality: "calm", time: 1.5 });
  assert.ok(playfulYaw > rig.head.rotation.y && rig.head.rotation.y > 0);
  applyCharacterMotion(rig, { activity: "rest", time: 1.5, motion: false });
  assert.equal(rig.head.rotation.y, 0);
  applyCharacterMotion(rig, { activity: "rest", time: 1.5, focused: true, focusYaw: 0.4 });
  assert.equal(rig.head.rotation.y, 0.4);
  applyCharacterMotion(rig, { activity: "rest", time: 1.5, sitting: true });
  assert.equal(rig.head.rotation.y, 0);
  rig.talking = true; rig.speakerOffset = 0;
  applyCharacterMotion(rig, { activity: "rest", personality: "social", time: 0.2 });
  const socialPitch = rig.head.rotation.x;
  applyCharacterMotion(rig, { activity: "rest", personality: "calm", time: 0.2 });
  assert.ok(socialPitch > rig.head.rotation.x);
  assert.ok(residentPace("calm") < residentPace("") && residentPace("") < residentPace("playful"));
  const pet = makeRig(true);
  pet.petPose = { body: new THREE.Group(), head: new THREE.Group(), tailPivot: new THREE.Group(), tuckedTail: new THREE.Group() };
  applyCharacterMotion(pet, { activity: "rest", residentKind: "cat", time: 1.5 });
  const catPitch = pet.petPose.head.rotation.x;
  applyCharacterMotion(pet, { activity: "rest", residentKind: "dog_shiba", time: 1.5 });
  assert.ok(pet.petPose.head.rotation.x > catPitch);
  applyCharacterMotion(pet, { activity: "rest", residentKind: "dog_shiba", time: 1.5, motion: false });
  assert.equal(pet.petPose.head.rotation.x, 0);
});

test("walking unseats joints and hides book, then restores the seated pose", () => {
  const rig = makeRig();
  applyCharacterMotion(rig, { walking: true, sitting: true, activity: "read", time: Math.PI / 18 });
  assert.ok(rig.legs[0].rotation.x > 0.5);
  assert.ok(rig.legs[1].rotation.x < -0.5);
  assert.ok(rig.arms[0].rotation.x < 0);
  assert.equal(rig.book.visible, false);
  applyCharacterMotion(rig, { sitting: true, activity: "read", motion: false });
  assert.equal(rig.legs[0].rotation.x, -Math.PI / 2);
  assert.equal(rig.arms[0].rotation.x, -0.65);
  assert.equal(rig.book.visible, true);
});

test("a person fans themselves when cooling off after the walk", () => {
  const rig = makeRig();
  applyCharacterMotion(rig, { activity: "hot_rest", time: 0 });
  const angle = rig.arms[1].rotation.x;
  applyCharacterMotion(rig, { activity: "hot_rest", time: Math.PI / 7.6 });
  assert.ok(rig.arms[1].rotation.x > angle);
  applyCharacterMotion(rig, { activity: "hot_rest", walking: true, motion: false });
  assert.equal(rig.arms[1].rotation.x, 0);
});

test("pet diagonal gait, blink, gaze and reduced motion reset", () => {
  const rig = makeRig(true);
  applyCharacterMotion(rig, { walking: true, time: Math.PI / 18 });
  assert.ok(rig.legs[0].rotation.x > 0 && rig.legs[3].rotation.x > 0);
  assert.ok(rig.legs[1].rotation.x < 0 && rig.legs[2].rotation.x < 0);
  applyCharacterMotion(rig, { time: 0 });
  assert.equal(rig.eyes[0].mesh.scale.y, 0.12);
  applyCharacterMotion(rig, { motion: false });
  assert.equal(rig.eyes[0].mesh.scale.y, 1);
  assert.equal(rig.eyes[0].mesh.position.x, 0.03);
  assert.ok(rig.legs.every((leg) => leg.rotation.x === 0));
  applyCharacterMotion(rig, { sleeping: true, motion: false });
  assert.equal(rig.eyes[0].mesh.scale.y, 0.12);
});

test("built human and pet rigs are attached to their disposable character trees", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();
  const human = renderer._buildCharacterGroup("person_casual", "#8899aa", 0, 0, true, false, false, renderer.residentRoot);
  const cat = renderer._buildCharacterGroup("cat", "#eeccaa", 1, 0);
  assert.equal(human.group.userData.rig.legs.length, 2);
  assert.equal(human.group.userData.rig.arms.length, 2);
  assert.equal(cat.group.userData.rig.legs.length, 4);
  assert.equal(human.group.userData.rig.eyes.length, 2);
  assert.equal(cat.group.userData.rig.eyes.length, 2);
  for (const joint of [...human.group.userData.rig.legs, ...cat.group.userData.rig.legs]) assert.ok(joint.parent);
  let disposed = 0;
  human.group.children.find((part) => part.isSkinnedMesh).geometry.addEventListener("dispose", () => disposed++);
  renderer.worldOrigin = { cx: 0, cz: 0 };
  renderer.residentGroups = new Map([["a", human]]);
  renderer.residentVisuals = new Map([["a", { pose: "old", location: "old" }]]);
  renderer.sharedMaterials = new Set([renderer.kit.matMetalDark]);
  renderer.renderer = { shadowMap: {} };
  renderer.setResidents({ apartment: { residents: [] } });
  assert.equal(disposed, 1);
  assert.equal(renderer.residentRoot.children.length, 0);
});

test("interaction waves only with motion and without disturbing sleep", () => {
  const rig = makeRig();
  applyCharacterMotion(rig, { reaction: "greet", motion: true, time: 1 });
  assert.ok(rig.arms[1].rotation.x < -0.7);
  applyCharacterMotion(rig, { reaction: "greet", motion: false, time: 1 });
  assert.equal(rig.arms[1].rotation.x, 0);
  applyCharacterMotion(rig, { reaction: "greet", sleeping: true, motion: true, time: 1 });
  assert.equal(rig.arms[1].rotation.x, 0);
});

test("mori leaf sway animates when awake and resets when sleeping or reduced motion", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();
  const mori = renderer._buildCharacterGroup("mori", "#98bd5e", 0, 0, false, false, false, renderer.residentRoot);
  const leaves = mori.group.userData.rig.leaves;
  assert.equal(leaves.length, 2);
  const base0 = leaves[0].baseRotZ;
  applyCharacterMotion(mori.group.userData.rig, { motion: true, time: 1.0, sleeping: false });
  assert.notEqual(leaves[0].mesh.rotation.z, base0);
  applyCharacterMotion(mori.group.userData.rig, { motion: false, time: 1.0, sleeping: false });
  assert.equal(leaves[0].mesh.rotation.z, base0);
  applyCharacterMotion(mori.group.userData.rig, { motion: true, time: 1.0, sleeping: true });
  assert.equal(leaves[0].mesh.rotation.z, base0);
});

test("all 15 custom resident kinds build rigs and animate cleanly", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();

  const humans = ["person_casual", "person_cozy", "person_glasses", "person_formal", "person_active", "person_classic", "person_relaxed", "person_maker"];
  for (const kind of humans) {
    const built = renderer._buildCharacterGroup(kind, "#6c92b8", 0, 0, false, false, false, renderer.residentRoot);
    assert.equal(built.group.userData.rig.legs.length, 2, kind);
    assert.equal(built.group.userData.rig.arms.length, 2, kind);
    assert.equal(built.group.userData.rig.eyes.length, 2, kind);
    assert.equal(built.group.userData.rig.pet, false, kind);
  }

  const pets = ["cat", "dog", "dog_shiba", "dog_husky", "fox"];
  for (const kind of pets) {
    const built = renderer._buildCharacterGroup(kind, "#d89252", 0.5, 0, false, false, false, renderer.residentRoot);
    assert.equal(built.group.userData.rig.legs.length, 4, kind);
    assert.equal(built.group.userData.rig.eyes.length, 2, kind);
    assert.equal(built.group.userData.rig.pet, true, kind);
  }
  assert.equal(renderer.animatedTails.length, pets.length);

  const robot = renderer._buildCharacterGroup("robot", "#6bb7d8", 1.0, 0, false, false, false, renderer.residentRoot);
  assert.equal(robot.group.userData.rig.legs.length, 2);
  assert.equal(robot.group.userData.rig.arms.length, 2);
  assert.equal(robot.group.userData.rig.eyes.length, 2);
});

test("a sleeping pet tucks its paws and tail and straightens up to walk", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  const sleeping = renderer._buildCharacterGroup("cat", "#dd9252", 0, 0, false, true);
  const rig = sleeping.group.userData.rig;
  assert.equal(sleeping.group.rotation.x, 0);
  assert.ok(rig.petPose.head.position.y < 0.15);
  assert.ok(rig.legs[0].rotation.x > 1 && rig.legs[2].rotation.x < -1);
  assert.equal(rig.petPose.tuckedTail.visible, true);
  assert.equal(rig.petPose.tailPivot.visible, false);
  applyCharacterMotion(rig, { walking: true, sleeping: true, motion: false });
  assert.equal(rig.petPose.head.position.y, 0.218);
  assert.equal(rig.petPose.tailPivot.visible, true);
  assert.equal(rig.petPose.tuckedTail.visible, false);
});

test("the drink activity raises the arms like cooking, without animation when motion is off", () => {
  const rig = makeRig();
  applyCharacterMotion(rig, { activity: "drink", motion: false });
  assert.equal(rig.arms[0].rotation.x, -0.65);
  applyCharacterMotion(rig, { activity: "unknown_activity", motion: false });
  assert.equal(rig.arms[0].rotation.x, 0);
});

test("household props stay with a focused resident and are replaced on release", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  const space = { id: "home", x: 0, y: 0, width: 3, height: 3 };
  Object.assign(renderer, {
    kit: { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() },
    houseRoot: new THREE.Group(), residentRoot: new THREE.Group(), animatedTails: [],
    worldOrigin: { cx: 0, cz: 0 }, spacesById: new Map([["home", space]]),
    residentGroups: new Map(), residentVisuals: new Map(), sharedMaterials: new Set(),
    renderer: { shadowMap: {} },
  });
  const member = { id: "a", kind: "person_casual", activity: "sweep", current_room_id: "home", x: 40, y: 50 };
  const room = { id: "home", apartment: { residents: [member], spaces: [space], furniture: [], furniture_sizes: {}, rotations: {} } };
  renderer.setResidents(room);
  const getRig = () => renderer.residentGroups.get("a").group.userData.rig;
  const rig = getRig();
  assert.ok(rig.prop.children.length > 1);
  const cleaning = renderer.residentGroups.get("a").cleaning;
  assert.ok(cleaning.path.length >= 2);
  assert.ok(cleaning.path.every((point) => point.roomId === "home"));
  applyCharacterMotion(rig, { activity: "sweep", walking: true, cleaning: true });
  assert.equal(rig.prop.visible, true);
  applyCharacterMotion(rig, { activity: "sweep", walking: true });
  assert.equal(rig.prop.visible, false);
  applyCharacterMotion(rig, { activity: "sweep", focused: true, focusYaw: 1.6 });
  assert.ok(rig.prop.visible && rig.head.rotation.y > 0);
  const disposed = [];
  rig.prop.getObjectByProperty("isMesh", true).geometry.addEventListener("dispose", () => disposed.push("vacuum"));
  renderer.focusResident("a", () => {});
  member.activity = "read";
  renderer.setResidents(room);
  assert.equal(getRig(), rig);
  renderer.focusResident(null);
  assert.deepEqual(disposed, ["vacuum"]);
  const { book } = getRig();
  assert.equal(book.children.filter(page => page !== book.userData.leaf).length, 2);
  assert.equal(book.userData.leaf.visible, false);
  for (const activity of ["water_plant", "wash_dishes", "laundry", "cook", "snack", "drink"]) {
    member.activity = activity;
    renderer.setResidents(room);
    assert.ok(getRig().prop.visible);
  }
});

test("conversation and player attention keep the seated pose", () => {
  const rig = { ...makeRig(), head: new THREE.Group(), talking: true, speakerOffset: 0, lookYaw: -1 };
  applyCharacterMotion(rig, { activity: "sit", sitting: true, time: 1 });
  assert.ok(rig.head.rotation.y < 0 && rig.arms[1].rotation.x < 0);
  applyCharacterMotion(rig, { activity: "sit", sitting: true, focused: true, focusYaw: 1, time: 1 });
  assert.ok(rig.head.rotation.y > 0);
  assert.equal(rig.legs[0].rotation.x, -Math.PI / 2);
  assert.equal(rig.arms[1].rotation.x, 0);
});

test("attention renews only on interaction and resumes the latest plan once", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const renderer = Object.create(Diorama3DRenderer.prototype);
  const seen = [];
  renderer.setResidents = room => seen.push(room);
  const wake = () => seen.push("wake");
  renderer.focusResident("a", wake);
  renderer.deferredResidentRoom = "latest";
  t.mock.timers.tick(10000);
  renderer.focusResident("a", wake);
  t.mock.timers.tick(5000);
  assert.equal(renderer.residentFocus.id, "a");
  assert.deepEqual(seen, []);
  t.mock.timers.tick(10000);
  assert.equal(renderer.residentFocus, null);
  assert.deepEqual(seen, ["latest", "wake"]);
  renderer.focusResident("b", wake);
  renderer.focusResident(null);
  t.mock.timers.tick(15000);
  assert.deepEqual(seen, ["latest", "wake"]);
});

test("pet walking lifts swinging paws, keeps paws separated, keeps rump stable, and keeps tail attached", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  renderer.kit = { matMetalDark: new THREE.MeshStandardMaterial(), texBlob: new THREE.Texture() };
  renderer.animatedTails = [];
  renderer.houseRoot = new THREE.Group();
  renderer.residentRoot = new THREE.Group();

  const cat = renderer._buildCharacterGroup("cat", "#e5a365", 0, 0, false, false, false, renderer.residentRoot);
  const rig = cat.group.userData.rig;
  const body = cat.group.children.find((part) => part.isSkinnedMesh);
  const pos = body.geometry.getAttribute("position");
  const si = body.geometry.getAttribute("skinIndex");
  const sw = body.geometry.getAttribute("skinWeight");
  cat.group.updateMatrixWorld(true);
  const rest = Array.from({ length: pos.count }, (_, i) => body.getVertexPosition(i, new THREE.Vector3()));

  // At gaitPhase = 0, cos(0) = 1: directions are [1, -1, -1, 1], so FR (1) and BL (2) swing/lift.
  applyCharacterMotion(rig, { walking: true, motion: true, gaitPhase: 0, gaitStrength: 1, residentKind: "cat" });
  assert.equal(rig.legs[0].position.y, 0.068);
  assert.ok(rig.legs[1].position.y > 0.068);
  assert.ok(rig.legs[2].position.y > 0.068);
  assert.equal(rig.legs[3].position.y, 0.068);

  // At gaitPhase = PI/2, walk peak: FL/BL paws stay separated and rump moves smoothly without shearing.
  applyCharacterMotion(rig, { walking: true, motion: true, gaitPhase: Math.PI / 2, gaitStrength: 1, residentKind: "cat" });
  cat.group.updateMatrixWorld(true);
  let flMinZ = Infinity, blMaxZ = -Infinity, maxRumpMove = 0;
  const tmp = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const p = body.getVertexPosition(i, tmp);
    if (si.getX(i) === 1 && sw.getX(i) > 0.8 && rest[i].y < 0.04) flMinZ = Math.min(flMinZ, p.z);
    if (si.getX(i) === 3 && sw.getX(i) > 0.8 && rest[i].y < 0.04) blMaxZ = Math.max(blMaxZ, p.z);
    if (rest[i].y > 0.095 && rest[i].z < -0.05) {
      maxRumpMove = Math.max(maxRumpMove, rest[i].distanceTo(rig.petPose.body.worldToLocal(cat.group.localToWorld(p.clone()))));
    }
  }
  assert.ok(flMinZ > blMaxZ, `front/back paws overlapped: FL=${flMinZ} BL=${blMaxZ}`);
  assert.ok(maxRumpMove < 0.006, `rump sheared: ${maxRumpMove}`);
  assert.ok(Math.abs(rig.petPose.body.rotation.z) > 0.01, "subtle body roll during walk");

  // Tail stays attached to body across posed actions.
  assert.equal(rig.petPose.tailPivot.parent, rig.petPose.body);
  for (const opts of [
    { activity: "rest", petBedStep: "stretch", motion: false },
    { activity: "rest", catTreeStep: "climb", motion: false },
    { activity: "rest", catTreeStep: "descend", motion: false },
    { activity: "sleep", petBedStep: "circle", motion: false },
    { activity: "flee_vacuum", motion: false },
  ]) {
    applyCharacterMotion(rig, { residentKind: "cat", ...opts });
    assert.equal(rig.petPose.tailPivot.parent, rig.petPose.body);
  }

  // Stationary / reduced motion resets paw lift and body roll cleanly.
  applyCharacterMotion(rig, { walking: true, motion: false, gaitPhase: 0, gaitStrength: 1, residentKind: "cat" });
  assert.ok(rig.legs.every((leg) => leg.position.y === 0.068));
  assert.equal(rig.petPose.body.rotation.z, 0);

  // Fox keeps its wagging tail visible while walking and tucks only when curled/sleeping.
  const fox = renderer._buildCharacterGroup("fox", "#d97343", 0, 0, false, false, false, renderer.residentRoot);
  const foxRig = fox.group.userData.rig;
  applyCharacterMotion(foxRig, { walking: true, motion: true, gaitPhase: 0.7, gaitStrength: 1, residentKind: "fox" });
  assert.equal(foxRig.petPose.tailPivot.visible, true);
  assert.equal(foxRig.petPose.tuckedTail.visible, false);
  applyCharacterMotion(foxRig, { sleeping: true, motion: false, residentKind: "fox" });
  assert.equal(foxRig.petPose.tailPivot.visible, false);
  assert.equal(foxRig.petPose.tuckedTail.visible, true);
});
