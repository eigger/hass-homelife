import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { PROCEDURAL_CHARACTER_KINDS } from "../../custom_components/homelife/frontend/scene/character-models.js";
import { planResidentUpdates, residentOutfit } from "../../custom_components/homelife/frontend/resident-diff.js";
import { applyCharacterMotion } from "../../custom_components/homelife/frontend/character-motion.js";
import { HUMAN_SLEEP_TILT } from "../../custom_components/homelife/frontend/scene/characters.js";

test("cold only invalidates the pose when it changes the garment", () => {
  for (const kind of PROCEDURAL_CHARACTER_KINDS) {
    for (const activity of ["rest", "nap", "sleep", "cook"]) {
      const member = { id: "a", kind, activity };
      const cold = { ...member, discomfort: { cold: { active: true } } };
      const previous = planResidentUpdates(new Map(), [member]).next;
      const changes = planResidentUpdates(previous, [cold]).changes;
      const human = kind.startsWith("person_");
      assert.deepEqual(changes, human && activity === "rest" ? [{ id: "a", kind: "rebuild" }] : []);
      assert.equal(residentOutfit(cold), !human ? null : activity === "rest" ? "coat" : activity === "cook" ? "apron" : "pajamas");
    }
  }
});

test("human outfits keep the posed limbs and props and restore each model's own clothes", () => {
  const renderer = Object.create(Diorama3DRenderer.prototype);
  const space = { id: "home", x: 0, y: 0, width: 4, height: 4 };
  Object.assign(renderer, {
    worldOrigin: { cx: 0, cz: 0 }, spacesById: new Map([[space.id, space]]),
    residentRoot: new THREE.Group(), residentGroups: new Map(), residentVisuals: new Map(),
    animatedTails: [], sharedMaterials: new Set(), renderer: { shadowMap: {} },
    _addShadowBlob() {}, _hitMat: () => new THREE.MeshBasicMaterial({ visible: false }),
  });
  for (const kind of PROCEDURAL_CHARACTER_KINDS.filter((name) => name.startsWith("person_"))) {
    const member = { id: "a", kind, current_room_id: "home", x: 50, y: 50, color: kind === "person_formal" ? "#ffffff" : "#ac7351" };
    const show = (activity, comfort = "cold") => {
      renderer.setResidents({ id: space.id, apartment: {
        residents: [{ ...member, activity, comfort }], spaces: [space], furniture: [], furniture_sizes: {}, rotations: {},
      } });
      return renderer.residentGroups.get("a").group;
    };
    const bodyColors = (group) => group.children.find((part) => part.isSkinnedMesh).geometry.getAttribute("color").array;
    // The accent shows as the clothes' own color (shaded), on some vertex of the body.
    const accent = new THREE.Color(member.color);
    const showsAccent = (colors) => {
      for (let i = 0; i < colors.length; i += 3) {
        const k = colors[i] / accent.r;
        if (k > 0.5 && Math.abs(colors[i + 1] - accent.g * k) < 0.02 && Math.abs(colors[i + 2] - accent.b * k) < 0.02) return true;
      }
      return false;
    };
    const findAccessories = (group) => {
      const list = [];
      group.traverse((node) => { if (node.userData?.outfitAccessory) list.push(node); });
      return list;
    };
    const findTrims = (group) => {
      const list = [];
      group.traverse((node) => { if (node.userData?.garmentTrim) list.push(node); });
      return list;
    };
    const defaultGroup = show("rest", "cozy");
    const original = bodyColors(defaultGroup).slice();
    assert.ok(showsAccent(original));
    assert.equal(findAccessories(defaultGroup).length, 0);
    const defaultTrims = findTrims(defaultGroup);
    assert.equal(defaultTrims.length, 1, `${kind}: default garmentTrim mesh`);
    assert.equal(defaultTrims[0].parent, defaultGroup.userData.rig.spine);
    assert.equal(defaultTrims[0].userData.ignoreSleepBounds, true);
    const seenColors = new Set([Array.from(original, (v) => v.toFixed(3)).join(",")]);
    for (const [activity, outfit] of [["cook", "apron"], ["sleep", "pajamas"], ["read", "coat"]]) {
      const group = show(activity);
      const rig = group.userData.rig;
      assert.equal(rig.outfit, outfit);
      const torso = group.children.find((part) => part.material?.vertexColors);
      const { color, position } = torso.geometry.attributes;
      assert.equal(color.count, position.count);
      assert.ok(new Set(color.array).size > 3);
      seenColors.add(Array.from(color.array, (v) => v.toFixed(3)).join(","));
      assert.equal(findTrims(group).length, 0, `${kind} ${outfit}: no default garmentTrim`);
      const accessories = findAccessories(group);
      if (outfit === "coat") {
        assert.equal(accessories.length, 1, `${kind}: coat scarf/lapel/button accessory`);
        assert.equal(accessories[0].userData.outfitAccessory, "coat");
        assert.equal(accessories[0].parent, rig.spine);
        assert.equal(accessories[0].userData.ignoreSleepBounds, true);
      } else if (outfit === "apron") {
        assert.equal(accessories.length, 2, `${kind}: apron straps + bow accessories`);
        assert.ok(accessories.every((a) => a.userData.outfitAccessory === "apron" && a.userData.ignoreSleepBounds === true));
        assert.ok(accessories.some((a) => a.parent === rig.spine), `${kind}: apron straps on spine`);
        assert.ok(accessories.some((a) => a.parent === rig.pelvis), `${kind}: apron bow on pelvis`);
      } else {
        assert.equal(accessories.length, 1, `${kind}: pajamas collar/buttons/pocket accessory`);
        assert.equal(accessories[0].userData.outfitAccessory, "pajamas");
        assert.equal(accessories[0].parent, rig.spine);
        assert.equal(accessories[0].userData.ignoreSleepBounds, true);
      }
      if (outfit === "pajamas") {
        // Vertical cream stripes appear across torso vertices
        let lightVertices = 0;
        for (let i = 0; i < position.count; i++) {
          const y = position.getY(i);
          if (y < 0.16 || y > 0.24) continue;
          if (color.getX(i) > 0.7 && color.getY(i) > 0.7 && color.getZ(i) > 0.65) lightVertices++;
        }
        assert.ok(lightVertices > 10, `${kind}: expected pajama stripe vertices, got ${lightVertices}`);
      }
      if (kind === "person_active" && (outfit === "pajamas" || outfit === "coat")) {
        // Full-length pants cover lower legs instead of exposing bare skin
        const skin = new THREE.Color("#efc39c");
        let skinLegVerts = 0;
        for (let i = 0; i < position.count; i++) {
          const y = position.getY(i);
          if (y < 0.055 || y > 0.082) continue;
          const r = color.getX(i), g = color.getY(i), b = color.getZ(i);
          if (r > 0.01 && Math.abs(g / r - skin.g / skin.r) < 0.04 && Math.abs(b / r - skin.b / skin.r) < 0.04) skinLegVerts++;
        }
        assert.equal(skinLegVerts, 0, `${kind} ${outfit}: lower legs should not expose skin`);
      }
      applyCharacterMotion(rig, { activity, sleeping: activity === "sleep", sitting: activity === "read", time: 1 });
      assert.equal(rig.eyes.length, 2);
      if (activity === "cook") {
        assert.ok(rig.prop.visible);
        assert.ok(rig.arms.every((arm) => arm.rotation.x < 0));
      }
      if (activity === "read") {
        assert.ok(rig.book.visible);
        const seated = renderer._buildCharacterGroup(kind, member.color, 0, 0, true, false, true, renderer.residentRoot, outfit);
        const reader = seated.group.userData.rig;
        applyCharacterMotion(reader, { activity, sitting: true, motion: false });
        assert.ok(reader.arms.every((arm) => arm.rotation.x < -1));
        seated.group.updateMatrixWorld(true);
        const cover = new THREE.Box3().setFromObject(reader.book, true);
        // The legs are the body vertices skinned to the hip and knee joints.
        const body = seated.group.children.find((part) => part.isSkinnedMesh);
        const { skinIndex, skinWeight } = body.geometry.attributes;
        const legBones = [...reader.legs, ...reader.knees].map((leg) => body.skeleton.bones.indexOf(leg));
        const vertex = new THREE.Vector3();
        let legTop = -Infinity;
        for (let i = 0; i < skinIndex.count; i++) {
          if (!legBones.includes(skinIndex.getX(i)) || skinWeight.getX(i) < 0.9) continue;
          legTop = Math.max(legTop, body.getVertexPosition(i, vertex).applyMatrix4(body.matrixWorld).y);
        }
        assert.ok(legTop > -Infinity && legTop < cover.min.y, `${kind}: legs ${legTop} cover ${cover.min.y}`);
        renderer._disposeResident(seated);
      }
      if (activity === "sleep") assert.equal(group.rotation.x, HUMAN_SLEEP_TILT);
    }
    assert.equal(seenColors.size, 4, `${kind}: default/apron/pajamas/coat must have distinct body colors`);
    const restored = show("rest", "cozy");
    assert.equal(restored.userData.rig.outfit, null);
    assert.equal(findAccessories(restored).length, 0);
    assert.equal(findTrims(restored).length, 1);
    assert.deepEqual(bodyColors(restored), original);
  }
});
