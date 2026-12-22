import assert from "node:assert/strict";
import { test } from "node:test";
import * as THREE from "../../custom_components/homelife/frontend/vendor/three.module.min.js";
import { Diorama3DRenderer } from "../../custom_components/homelife/frontend/diorama-scene.js";
import { createResourcePool } from "../../custom_components/homelife/frontend/scene/resource-pool.js";
import { disposeObjectTree } from "../../custom_components/homelife/frontend/scene/shared.js";
import { applyFurnitureFinish } from "../../custom_components/homelife/frontend/interior-finishes.js";
import { PROCEDURAL_FURNITURE_KINDS } from "../../custom_components/homelife/frontend/scene/furniture-models.js";
import { PROCEDURAL_CHARACTER_KINDS } from "../../custom_components/homelife/frontend/scene/character-models.js";

function createTestContext() {
  const ctx = Object.create(Diorama3DRenderer.prototype);
  const pool = createResourcePool();
  const kit = {
    matWoodLight: new THREE.MeshStandardMaterial({ color: "#c99a69", roughness: 0.8 }),
    matWoodMid: new THREE.MeshStandardMaterial({ color: "#a5774b", roughness: 0.82 }),
    matMetalDark: new THREE.MeshStandardMaterial({ color: "#3d4550", roughness: 0.52, metalness: 0.35 }),
    matStainless: new THREE.MeshStandardMaterial({ color: "#c3c9ce", roughness: 0.32, metalness: 0.62 }),
    texBlob: new THREE.Texture(),
  };
  ctx.kit = kit;
  ctx.pool = pool;
  ctx.quality = "balanced";
  ctx.sharedGeometries = pool.sharedGeometries;
  ctx.sharedMaterials = pool.sharedMaterials;
  for (const mat of [kit.matWoodLight, kit.matWoodMid, kit.matMetalDark, kit.matStainless]) {
    ctx.sharedMaterials.add(mat);
  }
  ctx.practicalRequests = [];
  ctx.animatedTails = [];
  ctx.houseRoot = new THREE.Group();
  ctx.residentRoot = new THREE.Group();
  kit.matWoodLight = new THREE.MeshStandardMaterial({ color: "#c99a69", roughness: 0.8 });
  kit.matWallCap = new THREE.MeshStandardMaterial({ color: "#4d5560", roughness: 0.78 });
  kit.matGlass = new THREE.MeshStandardMaterial({ color: "#d4e8f7", transparent: true, opacity: 0.16 });
  ctx.sharedMaterials.add(kit.matWallCap);
  ctx.sharedMaterials.add(kit.matGlass);
  return { ctx, pool, kit };
}

test("all procedural furniture models build synchronously, recolor cleanly, and dispose safely", () => {
  const { ctx, pool, kit } = createTestContext();
  const origWoodLightColor = kit.matWoodLight.color.getHexString();
  const origWoodMidColor = kit.matWoodMid.color.getHexString();

  for (const kind of PROCEDURAL_FURNITURE_KINDS) {
    const startPracts = ctx.practicalRequests.length;
    const g = ctx._buildFurnitureItem(ctx.houseRoot, kind, 0, 0, 0.9, 0.6, true, false, "#ffbe6f");
    assert.ok(g, `expected group for ${kind}`);

    let meshCount = 0;
    g.traverse((obj) => { if (obj.isMesh) meshCount++; });
    assert.ok(meshCount > 0, `expected meshes for ${kind}`);

    const box = new THREE.Box3().setFromObject(g);
    const size = new THREE.Vector3();
    box.getSize(size);
    // A bowl, a cushion, a kitchen caddy or a blanket on the floor are the only models that are not a piece of standing furniture.
    const minHeight = ["game_console", "pet_bowl", "pet_bed", "dog_cushion", "dumbbells", "exercise_mat", "pet_ball", "electric_blanket", "robot_vacuum", "food_waste_bin", "dog_chew", "pet_brush", "litter_box", "kimjang_mat", "pyeongsang", "yut_mat", "floor_table"].includes(kind) ? 0.05 : 0.25;
    assert.ok(size.y > minHeight, `expected height > ${minHeight}m for ${kind}, got ${size.y}`);

    if (kind === "side_table" || kind === "console") {
      assert.equal(g.userData.liveTarget?.kind, "practical_lamp");
      assert.equal(ctx.practicalRequests.length, startPracts + 1);
    } else if (kind === "floor_lamp") {
      assert.equal(g.userData.liveTarget?.kind, "floor_lamp");
      assert.ok(g.userData.liveTarget?.outerShadeMat);
      assert.equal(ctx.practicalRequests.length, startPracts + 1);
    }

    const replaced = applyFurnitureFinish(g, { color: "sage", material: "satin" }, ctx.sharedMaterials);
    assert.ok(replaced, `expected applyFurnitureFinish to recolor ${kind}`);
    assert.equal(replaced.color.getHexString(), "8ca481");
    assert.equal(replaced.roughness, 0.4);
    assert.equal(kit.matWoodLight.color.getHexString(), origWoodLightColor);
    assert.equal(kit.matWoodMid.color.getHexString(), origWoodMidColor);
    if (kind === "floor_lamp") {
      assert.notEqual(g.userData.liveTarget.outerShadeMat, replaced);
      assert.notEqual(g.userData.liveTarget.shadeMat, replaced);
    }

    // Ghost mode must not register practical lights and must use translucent ghost materials.
    const beforeGhostPracts = ctx.practicalRequests.length;
    const ghostGroup = ctx._buildFurnitureItem(ctx.houseRoot, kind, 1, 1, 0.9, 0.6, true, true, "#ffbe6f");
    assert.equal(ctx.practicalRequests.length, beforeGhostPracts);
    ghostGroup.traverse((obj) => {
      if (!obj.isMesh) return;
      assert.equal(obj.material.transparent, true);
      assert.equal(obj.castShadow, false);
    });

    disposeObjectTree(g, ctx.sharedMaterials, ctx.sharedGeometries);
    disposeObjectTree(ghostGroup, ctx.sharedMaterials, ctx.sharedGeometries);
  }

  let pooledDisposed = false;
  pool.unitBox.addEventListener("dispose", () => { pooledDisposed = true; });
  assert.equal(pooledDisposed, false);
  pool.dispose();
  kit.matWoodLight.dispose();
  kit.matWoodMid.dispose();
  kit.matMetalDark.dispose();
  kit.matStainless.dispose();
  kit.matWallCap.dispose();
  kit.matGlass.dispose();
  kit.texBlob.dispose();
});

test("resident detail keeps custom colors, placement and mesh counts across quality levels", () => {
  const { ctx, pool } = createTestContext();
  for (const kind of PROCEDURAL_CHARACTER_KINDS) {
    const clay = kind.startsWith("person_") || !["mori", "robot"].includes(kind);
    const build = (quality, color = "#987654") => {
      ctx.quality = quality;
      const { group } = ctx._buildCharacterGroup(kind, color, 0.2, 0.3, false, false, false, ctx.residentRoot);
      const meshes = [];
      group.traverse(obj => { if (obj.isMesh) meshes.push(obj); });
      const rig = group.userData.rig;
      const body = meshes.find(mesh => mesh.isSkinnedMesh);
      const triangles = meshes.reduce((sum, mesh) => sum + (mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position").count) / 3, 0);
      if (clay) {
        // Clay bodies carry their colors per vertex and are skinned to the rig's own joints.
        assert.equal(body.material.vertexColors, true, kind);
        const colors = body.geometry.getAttribute("color");
        assert.equal(colors.count, body.geometry.getAttribute("position").count, kind);
        assert.ok(Math.min(...colors.array) < Math.max(...colors.array), kind);
        for (const joint of [...rig.legs, ...rig.arms]) assert.ok(body.skeleton.bones.includes(joint), kind);
      } else if (kind === "mori" && quality !== "low") {
        const face = meshes.find(mesh => mesh.material.vertexColors && mesh.geometry.hasAttribute("color"));
        assert.equal(face.material.color.getHexString(), "987654");
      }
      const result = {
        placement: [group.position.toArray(), group.scale.toArray(), meshes.length],
        triangles,
        radius: rig.eyes[0].mesh.geometry?.parameters?.radius,
        colors: body?.geometry.getAttribute("color").array,
        positions: body?.geometry.getAttribute("position").array,
      };
      disposeObjectTree(group, ctx.sharedMaterials, ctx.sharedGeometries);
      group.removeFromParent();
      return result;
    };
    const low = build("low");
    let previous = low;
    for (const quality of ["balanced", "high"]) {
      const detailed = build(quality);
      assert.deepEqual(detailed.placement, low.placement, kind);
      if (clay) assert.ok(detailed.triangles > previous.triangles, kind);
      else assert.ok(detailed.radius > low.radius, kind);
      previous = detailed;
    }
    if (clay) {
      // A new accent repaints the same shape.
      const recolored = build("high", "#3366cc");
      assert.equal(recolored.positions, previous.positions, kind);
      assert.notDeepEqual(recolored.colors, previous.colors, kind);
    }
  }
  pool.dispose();
});

test("all 16 procedural character models build synchronously with expected rig joints", () => {
  const { ctx, pool, kit } = createTestContext();

  for (const kind of PROCEDURAL_CHARACTER_KINDS) {
    const prevTails = ctx.animatedTails.length;
    const built = ctx._buildCharacterGroup(kind, "#6c92b8", 0.2, 0.3, false, false, false, ctx.residentRoot);
    const rig = built.group.userData.rig;
    assert.ok(rig, `expected rig for ${kind}`);

    let meshCount = 0;
    built.group.traverse((obj) => { if (obj.isMesh) meshCount++; });
    assert.ok(meshCount >= 5, `expected >= 5 meshes for ${kind}`);
    assert.equal(rig.eyes.length, 2, `expected 2 eyes for ${kind}`);

    if (kind === "mori") {
      assert.equal(rig.leaves.length, 2);
      assert.equal(rig.legs.length, 0);
      assert.equal(rig.arms.length, 0);
    } else if (kind.startsWith("person_") || kind === "robot") {
      assert.equal(rig.legs.length, 2, `expected 2 legs for ${kind}`);
      assert.equal(rig.arms.length, 2, `expected 2 arms for ${kind}`);
      assert.equal(rig.pet, false);
    } else {
      assert.equal(rig.legs.length, 4, `expected 4 legs for ${kind}`);
      assert.equal(rig.pet, true);
      assert.equal(ctx.animatedTails.length, prevTails + 1);
      assert.equal(ctx.animatedTails.at(-1).owner, built.group);
    }

    disposeObjectTree(built.group, ctx.sharedMaterials, ctx.sharedGeometries);
  }

  pool.dispose();
  kit.matWoodLight.dispose();
  kit.matWoodMid.dispose();
  kit.matMetalDark.dispose();
  kit.matStainless.dispose();
  kit.matWallCap.dispose();
  kit.matGlass.dispose();
  kit.texBlob.dispose();
});

test("window segments stay within cell X bounds and omit interior curtains when joined", () => {
  const { ctx, pool, kit } = createTestContext();
  const root = new THREE.Group();

  const countNonCapBoundsAndCurtains = (grp) => {
    grp.updateWorldMatrix(true, true);
    let minX = Infinity;
    let maxX = -Infinity;
    let meshCount = 0;
    grp.traverse((obj) => {
      if (!obj.isMesh || !obj.visible || obj.material === pool.matInvisibleHit) return;
      meshCount++;
      const b = new THREE.Box3().setFromObject(obj);
      if (obj.material === kit.matWallCap) return;
      minX = Math.min(minX, b.min.x);
      maxX = Math.max(maxX, b.max.x);
    });
    return { minX, maxX, meshCount };
  };

  const single = ctx._addWindowSegment(root, 1.0, "horizontal", 0, 0, 0.28, 0.96, 1.36, false, kit.matWoodLight, 1, { joinLeft: false, joinRight: false });
  const leftJoined = ctx._addWindowSegment(root, 1.0, "horizontal", 0, 0, 0.28, 0.96, 1.36, false, kit.matWoodLight, 1, { joinLeft: false, joinRight: true });
  const middleJoined = ctx._addWindowSegment(root, 1.0, "horizontal", 0, 0, 0.28, 0.96, 1.36, false, kit.matWoodLight, 1, { joinLeft: true, joinRight: true });

  const drapes = single.getObjectsByProperty("name", "linen-curtain");
  assert.equal(drapes.length, 2);
  assert.equal(drapes[0].geometry, drapes[1].geometry);
  assert.ok(new THREE.Box3().setFromObject(drapes[0]).getSize(new THREE.Vector3()).z > 0.04);
  assert.equal(middleJoined.getObjectsByProperty("name", "linen-curtain").length, 0);

  const sInfo = countNonCapBoundsAndCurtains(single);
  const lInfo = countNonCapBoundsAndCurtains(leftJoined);
  const mInfo = countNonCapBoundsAndCurtains(middleJoined);

  assert.ok(sInfo.minX >= -0.501 && sInfo.maxX <= 0.501, `single window out of bounds: [${sInfo.minX}, ${sInfo.maxX}]`);
  assert.ok(lInfo.minX >= -0.501 && lInfo.maxX <= 0.501, `joined window out of bounds: [${lInfo.minX}, ${lInfo.maxX}]`);
  assert.ok(mInfo.minX >= -0.501 && mInfo.maxX <= 0.501, `middle joined window out of bounds: [${mInfo.minX}, ${mInfo.maxX}]`);
  assert.equal(sInfo.meshCount - lInfo.meshCount, 3); // 1 finial + 1 drape + 1 tieback omitted on joined side
  assert.equal(sInfo.meshCount - mInfo.meshCount, 6); // both sides omitted on middle joined window

  disposeObjectTree(root, ctx.sharedMaterials, ctx.sharedGeometries);
  pool.dispose();
  kit.matWoodLight.dispose();
  kit.matWoodMid.dispose();
  kit.matMetalDark.dispose();
  kit.matStainless.dispose();
  kit.matWallCap.dispose();
  kit.matGlass.dispose();
  kit.texBlob.dispose();
});

test("window and doorway props support OPENING_COLORS finishes", () => {
  const { ctx, kit, pool } = createTestContext();
  const root = new THREE.Group();

  const defaultWin = ctx._addWindowSegment(root, 1.0, "horizontal", 0, 0, 0.28, 0.96, 1.36, false, kit.matWoodLight, 1);
  assert.equal(defaultWin.userData.animTarget.closedColor, "#2d333b");
  assert.equal(defaultWin.userData.animTarget.openColor, "#4e8ca3");

  const oakWin = ctx._addWindowSegment(root, 1.0, "horizontal", 0, 0, 0.28, 0.96, 1.36, false, kit.matWoodLight, 1, { color: "oak" });
  assert.equal(oakWin.userData.animTarget.closedColor, "#b98a5b");
  assert.equal(oakWin.userData.animTarget.openColor, "#b98a5b");
  assert.equal(`#${oakWin.userData.animTarget.frameMat.color.getHexString()}`, "#b98a5b");

  const defaultDoor = ctx._addDoorwayFrame(root, 0.68, 1.24, 0, 0, "horizontal", 1.36, true, kit.matWoodLight, "default");
  const navyDoor = ctx._addDoorwayFrame(root, 0.68, 1.24, 0, 0, "horizontal", 1.36, true, kit.matWoodLight, "navy");
  const defaultDoorColors = new Set();
  defaultDoor.traverse((o) => { if (o.isMesh && o.material?.color) defaultDoorColors.add(`#${o.material.color.getHexString()}`); });
  const navyDoorColors = new Set();
  navyDoor.traverse((o) => { if (o.isMesh && o.material?.color) navyDoorColors.add(`#${o.material.color.getHexString()}`); });
  assert.ok(navyDoorColors.has("#465c75"));
  assert.ok(!defaultDoorColors.has("#465c75"));

  disposeObjectTree(root, ctx.sharedMaterials, ctx.sharedGeometries);
  pool.dispose();
  kit.matWoodLight.dispose();
  kit.matWoodMid.dispose();
  kit.matMetalDark.dispose();
  kit.matStainless.dispose();
  kit.matWallCap.dispose();
  kit.matGlass.dispose();
  kit.texBlob.dispose();
});

test("white cats keep their fur white on the head and outer ears", () => {
  const { ctx, pool } = createTestContext();
  for (const quality of ["low", "balanced", "high"]) {
    ctx.quality = quality;
    const { group } = ctx._buildCharacterGroup("cat", "#ffffff", 0, 0, false, false, false, ctx.residentRoot);
    const { petPose, ears } = group.userData.rig;
    const head = petPose.head.getObjectsByProperty("isSkinnedMesh", true)[0];
    assert.equal(head.material, group.children.find((part) => part.isSkinnedMesh).material);
    // The back of the head and of each ear: lit fur only, no tint.
    const { color, normal, skinIndex, skinWeight } = head.geometry.attributes;
    const back = (filter) => {
      const sum = [0, 0, 0];
      let n = 0;
      for (let i = 0; i < color.count; i++) {
        if (normal.getZ(i) > -0.5 || !filter(i)) continue;
        sum[0] += color.getX(i); sum[1] += color.getY(i); sum[2] += color.getZ(i);
        n++;
      }
      assert.ok(n > 3);
      return sum.map((v) => v / n);
    };
    const headBack = back((i) => skinIndex.getX(i) === 0 && skinWeight.getX(i) > 0.95);
    const earBack = back((i) => skinIndex.getX(i) > 0 && skinWeight.getX(i) > 0.9);
    for (const rgb of [headBack, earBack]) {
      assert.ok(Math.min(...rgb) > 0.6, `${quality}: ${rgb}`);
      assert.ok(Math.max(...rgb) - Math.min(...rgb) < 0.05, `${quality}: ${rgb}`);
    }
    assert.equal(ears.length, 2);
    disposeObjectTree(group, ctx.sharedMaterials, ctx.sharedGeometries);
    group.removeFromParent();
  }
  pool.dispose();
});
