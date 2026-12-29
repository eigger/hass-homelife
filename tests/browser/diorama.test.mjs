import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { sharder } from "./shard.mjs";

// CI splits this file over several jobs that take about as long: BROWSER_SHARD=2/3 runs the second.
const [shard, shards] = (process.env.BROWSER_SHARD || "1/1").split("/").map(Number);
assert.ok(shard >= 1 && shard <= shards, `BROWSER_SHARD ${process.env.BROWSER_SHARD}`);
const jobOf = sharder(JSON.parse(await readFile(new URL("shard_weights.json", import.meta.url))), shards);
const test = (name, run) => nodeTest(name, { skip: jobOf(name) !== shard }, run);

// Software rendering takes most of the time here. Tests that only look at poses, places and the
// page itself draw one frame in twelve: every frame still moves the scene, and shaders still
// compile and run. Tests that read pixels, picks or GPU counters use test() and draw them all.
const wantsShots = Object.keys(process.env).some((key) => /(^|_)SHOTS?$/.test(key));
let drawEvery = 1;
const poseTest = (name, run) => test(name, async () => {
  drawEvery = wantsShots ? 1 : 12;
  try { await run(); } finally { drawEvery = 1; }
});

const root = resolve("custom_components/homelife/frontend");
const fixture = await readFile("tests/browser/fixture.html");
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (path === "/") { res.writeHead(200, {"content-type":"text/html"}); res.end(`${fixture}`.replace("__DRAW_EVERY__", drawEvery)); return; }
  const file = resolve(root, `.${path}`);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, {"content-type": ({".js":"text/javascript", ".css":"text/css", ".webp":"image/webp", ".png":"image/png", ".hdr":"image/vnd.radiance", ".gltf":"model/gltf+json", ".glb":"model/gltf-binary", ".bin":"application/octet-stream"})[extname(file)] ?? "application/octet-stream"}); res.end(data);
  } catch { res.writeHead(404).end(); }
});

// Wait until the resident stands or sits in its final pose. These tests render at small made-up
// times, so the welcome that starts a moment after the view settles would never end by itself.
async function settled(page, id) {
  await page.waitForFunction((id) => {
    const r = document.querySelector("homelife-panel").diorama.renderer;
    const actor = r.residentGroups.get(id);
    if (!actor || actor.walk || actor.arrivalTurning || actor.arrivalPose) return false;
    r.viewerGreeting = null;
    r.noticeViewer = () => true;
    return true;
  }, id);
}

test("panel keeps one startup loader in place while stylesheets settle", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    for (const first of ["room", "diorama"]) {
      const page = await browser.newPage({ reducedMotion: "reduce" });
      const gates = { room: Promise.withResolvers(), diorama: Promise.withResolvers() };
      await page.route("**/*.css", async (route) => {
        const name = new URL(route.request().url()).pathname.slice(1, -4);
        if (gates[name]) await gates[name].promise;
        await route.continue();
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`, {
        waitUntil: "domcontentloaded",
      });
      await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
      const panel = page.locator("homelife-panel");
      const card = panel.locator(".panel-loading .loading-card");
      const startBox = await card.boundingBox();
      const checkStartup = async () => {
        assert.equal(await panel.locator(".panel-loading progress").isVisible(), true);
        assert.equal(await panel.locator(".panel-loading .loading-title").innerText(), "Loading HomeLife");
        assert.equal(await panel.locator(".bar").isVisible(), false);
        assert.equal(await panel.locator(".room-content").isVisible(), false);
      };
      await checkStartup();
      gates[first].resolve();
      await page.waitForFunction((name) =>
        document.querySelector("homelife-panel").shadowRoot.querySelector(`link[href$="/${name}.css"]`).sheet,
      first);
      await checkStartup();
      gates[first === "room" ? "diorama" : "room"].resolve();
      await page.waitForLoadState();
      assert.equal(await panel.locator(".panel-startup").count(), 0);
      assert.equal(await panel.locator(".bar").isVisible(), true);
      // The same card keeps loading in the same spot instead of a second loader.
      assert.equal(await card.isVisible(), true);
      assert.deepEqual(await card.boundingBox(), startBox);
      assert.equal(await panel.locator(".diorama-loading").isVisible(), false);
      assert.equal(await panel.locator(".panel-loading progress").evaluate((el) => el.value), 20);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("panel keeps startup progress visible until the first home frame", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
    const loading = page.locator("homelife-panel").locator(".panel-loading");
    await loading.locator(".loading-label").filter({ hasText: "Connecting to your home" }).waitFor();
    assert.equal(await loading.isVisible(), true);
    assert.equal(await loading.locator("progress").evaluate((el) => el.value), 20);
    assert.equal(await page.locator("homelife-panel").locator(".diorama-loading").isVisible(), false);

    const preparing = await page.evaluate(() => {
      const panel = document.querySelector("homelife-panel");
      const view = panel.diorama;
      const loader = panel.shadowRoot.querySelector(".panel-loading");
      window.fixture.publish();
      return new Promise((resolve) => requestAnimationFrame(() => resolve({
        displayed: getComputedStyle(loader).display !== "none" && view.loadingEl.hidden,
        percent: loader.querySelector("progress").value,
        label: loader.querySelector(".loading-label").textContent,
        hasRenderer: Boolean(view.renderer),
        firstFrameRendered: view.firstFrameRendered,
      })));
    });
    assert.deepEqual(preparing, {
      displayed: true,
      percent: 60,
      label: "Preparing 3D diorama…",
      hasRenderer: false,
      firstFrameRendered: false,
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    assert.equal(await loading.count(), 0);
    assert.equal(await page.locator("homelife-panel").locator(".diorama-loading").isVisible(), false);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("all resident models walk evenly on rounded 60 Hz timestamps at 30 fps", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    const walks = await page.evaluate(async () => {
      const { Group } = await import("/vendor/three.module.min.js");
      const { PROCEDURAL_CHARACTER_KINDS, buildCharacterModel } = await import("/scene/character-models.js");
      const { SceneCharacterMethods } = await import("/scene/characters.js");
      const { applyCharacterMotion } = await import("/character-motion.js");
      const { frameDue, advanceFrameTime } = await import("/render-policy.js");
      const scene = new SceneCharacterMethods();
      scene.worldOrigin = { cx: 0, cz: 0 };
      const context = { quality: "balanced", sharedMaterials: new Set(), animatedTails: [] };
      return PROCEDURAL_CHARACTER_KINDS.map((kind) => {
        const group = new Group();
        const pet = ["cat", "dog", "dog_shiba", "dog_husky", "fox"].includes(kind);
        const rig = group.userData.rig = { legs: [], arms: [], eyes: [], leaves: [], pet, root: group };
        buildCharacterModel(context, group, kind, "#6c92b8");
        const goal = { x: 0, y: 4 };
        const info = { group, residentKind: kind, walk: { points: [goal], index: 0, goal } };
        const steps = [], swings = [];
        let last, previous = 0;
        for (let tick = 0; tick <= 180; tick++) {
          const time = Math.round(tick * 10000 / 60) / 10;
          if (!frameDue(time, last, 30)) continue;
          last = advanceFrameTime(time, last, 30);
          const z = group.position.z;
          const leg = rig.legs[0];
          const angle = leg?.rotation.x;
          scene.advanceResidentWalk(info, (time - previous) / 1000, true);
          previous = time;
          applyCharacterMotion(rig, { walking: true, residentKind: kind, time: time / 1000,
            gaitPhase: info.gaitPhase, gaitStrength: info.gaitStrength });
          if (time <= 500) continue; // Skip acceleration.
          steps.push(group.position.z - z);
          if (leg) swings.push(Math.abs(leg.rotation.x - angle));
        }
        return { kind, steps, maxSwing: Math.max(0, ...swings) };
      });
    });
    assert.equal(walks.length, 15);
    for (const { kind, steps, maxSwing } of walks) {
      assert.equal(steps.length, 75, kind);
      assert.ok(steps.every((step) => Math.abs(step - 0.85 / 30) < 0.0001), kind);
      if (kind !== "mori") assert.ok(maxSwing > 0 && maxSwing < 0.17, `${kind}: ${maxSwing}`);
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("Mori's projects follow the desk and clear on handover and completion", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes = { desk: [32, 19] };
      world.furniture = [{ id: "desk", kind: "desk", room_id: "home", x: 50, y: 45 }];
      const mori = world.residents[1];
      world.residents = [mori];
      Object.assign(mori, {
        activity: "create", x: 50, y: 45, furniture_kind: "desk", furniture_id: "desk",
        project: { interest: { writing: 70, art: 30 }, unlocked: ["diary"], goal: { desk: "desk", kind: "memo", stage: "notes", topic: "home" } },
      });
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-diorama-action="select-live-resident"][data-resident-id="mori"]').click();
    assert.match(await panel.locator(".live-resident-project").textContent(), /Writing 70.*Memo.*Taking notes.*Diary/s);
    const result = await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const world = state.apartment;
      const mori = world.residents[0];
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const desk = () => renderer.furnitureGroups.get("desk")?.group;
      const paper = () => desk()?.userData.paper;
      const rows = [];
      for (const [kind, stages] of [["memo", ["notes", "draft", "proofread"]], ["watercolor", ["outline", "shade", "detail"]]]) {
        for (const stage of stages) {
          Object.assign(mori.project.goal, { kind, stage });
          publish();
          const artist = renderer.residentGroups.get("mori");
          const rig = artist.group.userData.rig;
          renderer.greetResident("mori");
          renderer.render(performance.now() + 350, 0, true);
          rows.push([paper()?.name, paper()?.children.length, rig.instrument?.parent?.parent === rig.arms[1] &&
            rig.instrument.visible && rig.arms[1].rotation.x < -1 && rig.arms[1].rotation.z === 0]);
        }
        Object.assign(mori, { activity: "rest", furniture_id: null, furniture_kind: null });
        mori.project.goal.reason = "busy";
        publish();
        rows.push(Boolean(paper()));
        world.residents.push({ ...mori, id: "visitor", activity: "read", furniture_id: "desk", furniture_kind: "desk", project: null });
        publish();
        rows.push(!paper());
        world.residents.pop();
        Object.assign(mori, { activity: "create", furniture_id: "desk", furniture_kind: "desk" });
        mori.project.goal.reason = null;
        publish();
        rows.push(Boolean(paper()));
      }
      const panel = document.querySelector("homelife-panel");
      const d = panel.diorama;
      d.setEditing(true);
      d.selectRoom("home", undefined, "desk");
      panel.shadowRoot.querySelector('[data-diorama-action="move-object"]').click();
      const editing = Boolean(d.draft);
      panel.shadowRoot.querySelector('.plan-placement [data-diorama-action="cancel"]').click();
      d.setEditing(false);
      const cancelled = editing && !d.draft && paper()?.parent === desk();
      const oldX = desk().position.x;
      world.furniture[0].x = mori.x = 60;
      world.rotations.desk = 90;
      publish();
      const moved = desk().position.x !== oldX && Math.abs(desk().rotation.y) > 1 && paper()?.parent === desk();
      mori.project.goal = null;
      mori.project.last = "watercolor";
      mori.activity = "read";
      publish();
      const cleared = !paper() && desk().userData.deskItems.every(item => item.visible);
      world.furniture = [];
      publish();
      return { rows, moved, cleared, cancelled, deleted: !desk() };
    });
    for (const [i, prefix] of [[0, "memo"], [6, "watercolor"]]) {
      assert.ok(result.rows[i][0].startsWith(prefix));
      assert.ok(result.rows[i][1] < result.rows[i+1][1] && result.rows[i+1][1] < result.rows[i+2][1]);
      assert.ok(result.rows.slice(i, i+3).every(row => row[2]));
      assert.deepEqual(result.rows.slice(i+3, i+6), [true, true, true]);
    }
    assert.ok(result.moved && result.cleared && result.deleted && result.cancelled, JSON.stringify(result));
    assert.match(await panel.locator(".live-resident-project").textContent(), /Last completed Watercolor/);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a resident walks to an off-center window and faces it", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    const goal = await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const { apartment } = state;
      apartment.openings = [{ id: "rain-window", room_id: "kitchen", side: "east", offset: 0, kind: "window" }];
      Object.assign(apartment.residents[0], {
        activity: "window", opening_id: "rain-window", x: 100 - 100 * 0.55 / 2, y: 100 * 0.5 / 3,
      });
      publish();
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("cat1");
      return info.walk?.goal;
    });
    assert.ok(Math.abs(goal?.x - 4.45) < 1e-6);
    assert.ok(Math.abs(goal?.y - 0.5) < 1e-6);
    const yaw = await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("cat1");
      return !info?.walk && !info?.arrivalTurning && info?.activity === "window" && info.group.rotation.y;
    });
    assert.ok(Math.abs(await yaw.jsonValue() - Math.PI / 2) < 1e-6);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a resident's pose cross-fades between washbasin steps instead of snapping", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const { apartment } = window.fixture.state;
      apartment.furniture.push({ id: "f_wb", kind: "washbasin", room_id: "home", x: 80, y: 10 });
      apartment.furniture_sizes.washbasin = [16, 12];
      apartment.residents.push({
        id: "p_washer", kind: "person_casual", name: "Dae", current_room_id: "home", activity: "wash", wash_step: "face",
        furniture_id: "f_wb", furniture_kind: "washbasin", x: 80, y: 26, seat_index: null, color: "#6c92b8", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_washer");
      return info && !info.walk && !info.arrivalTurning && info.washStep === "face";
    });
    // Sample the head's bow every frame across the step change: face (bent over the bowl, 0.62 or
    // more) to teeth (looking ahead, 0.04). The splash beat sways it a little. The test steps the
    // frames itself, one frame interval of render time each, so a slow software-rendered runner
    // still sees the 0.3 s blend frame by frame (a gap over 0.5 s starts a pose without a blend).
    const samples = await page.evaluate(async () => {
      const view = document.querySelector("homelife-panel").diorama;
      const { renderer } = view;
      const realFrame = () => new Promise((done) => requestAnimationFrame(() => done()));
      for (let i = 0; i < 20; i++) await realFrame();
      const queue = [];
      const { requestAnimationFrame: raf, cancelAnimationFrame: caf } = window;
      window.requestAnimationFrame = (callback) => queue.push(callback);
      window.cancelAnimationFrame = () => {};
      caf(view.frame);
      view.frame = undefined;
      let time = (view.prevTime ?? performance.now()) + 1;
      const step = async () => {
        await new Promise((done) => setTimeout(done));
        if (view.frame === undefined) view.wake();
        time += 1000 / view.frameRate + 0.5;
        for (const callback of queue.splice(0)) callback(time);
      };
      // How far the head is bowed: the head rides the spine, so both add up (MOT-03).
      const head = () => {
        const rig = renderer.residentGroups.get("p_washer").group.userData.rig;
        return rig.head.rotation.x + (rig.spine?.rotation.x ?? 0);
      };
      try {
        for (let i = 0; i < 5; i++) await step();
        const before = head();
        window.fixture.state.apartment.residents.find(({ id }) => id === "p_washer").wash_step = "teeth";
        window.fixture.publish();
        const during = [];
        for (let i = 0; i < 40; i++) {
          await step();
          if (renderer.residentGroups.get("p_washer").washStep === "teeth") during.push(head());
        }
        return { before, during };
      } finally {
        Object.assign(window, { requestAnimationFrame: raf, cancelAnimationFrame: caf });
        view.frame = undefined;
        view.wake();
      }
    });
    // Bent over the bowl; the spine may lean further to bring the hands toward the face.
    assert.ok(samples.before > 0.55 && samples.before < 0.9, JSON.stringify(samples));
    assert.ok(Math.abs(samples.during.at(-1) - 0.04) < 0.05, JSON.stringify(samples));
    const between = samples.during.filter((pitch) => pitch > 0.1 && pitch < samples.before - 0.05);
    assert.ok(between.length >= 2, JSON.stringify(samples));
    for (let i = 1; i < samples.during.length; i++) assert.ok(samples.during[i] <= samples.during[i - 1] + 0.01, JSON.stringify(samples));
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a person refilling a pet bowl crouches, reaches toward it and holds the bag in hand", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const { apartment } = window.fixture.state;
      apartment.furniture.push({ id: "f_bowl", kind: "pet_bowl", room_id: "home", x: 60, y: 40 });
      apartment.furniture_sizes.pet_bowl = [10, 10];
      apartment.rotations.f_bowl = 90;
      apartment.residents.push({
        id: "p_feeder", kind: "person_casual", name: "Dae", current_room_id: "home", activity: "refill_bowl",
        furniture_id: "f_bowl", furniture_kind: "pet_bowl", x: 70, y: 40, seat_index: null, color: "#6c92b8", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_feeder");
      return info && !info.walk && !info.arrivalTurning && !info.arrivalPose && info.group.userData.rig.prop;
    }, null, { timeout: 30000 });
    // Sample over a few beats: where the reaching hand points, what holds the bag, the lowest point.
    const samples = await page.evaluate(async () => {
      const THREE = await import("/vendor/three.module.min.js");
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const frame = () => new Promise((done) => requestAnimationFrame(() => done()));
      const info = renderer.residentGroups.get("p_feeder");
      const rig = info.group.userData.rig;
      const bowl = renderer.furnitureGroups.get("f_bowl").group;
      const body = info.group.children.find((child) => child.isSkinnedMesh);
      // The bag is put down after two rounds, which a slow machine may reach while still loading: count from here.
      rig.prop.userData.start = rig.prop.userData.doneAt = undefined;
      const out = [];
      const start = performance.now();
      // One whole cycle (6s), so the pour is in it wherever the shared clock happens to be.
      while (performance.now() - start < 6500) {
        await frame();
        info.group.updateMatrixWorld(true);
        const shoulder = rig.arms[1].getWorldPosition(new THREE.Vector3());
        const hand = rig.hands[1].getWorldPosition(new THREE.Vector3());
        const rim = bowl.localToWorld(new THREE.Vector3(...bowl.userData.contacts.bowl_rim));
        const toward = hand.clone().sub(shoulder).normalize().dot(rim.clone().sub(shoulder).normalize());
        // Two hands carry the bag, and one may be busy with its flap.
        const { bag } = rig.prop.userData.parts;
        const held = Math.min(...rig.hands.map((node, i) => node.getWorldPosition(new THREE.Vector3())
          .distanceTo(bag.localToWorld(new THREE.Vector3(...bag.userData.contacts.sides[i])))));
        let lowest = Infinity;
        const v = new THREE.Vector3();
        for (let i = 0; i < body.geometry.attributes.position.count; i += 3) {
          body.getVertexPosition(i, v);
          lowest = Math.min(lowest, info.group.localToWorld(v).y);
        }
        out.push({ toward, inHand: held < 0.03, lowest, floor: info.group.position.y, spine: rig.spine.rotation.x });
      }
      return out;
    });
    assert.ok(samples.length >= 3, JSON.stringify(samples));
    assert.ok(samples.every((s) => s.inHand), JSON.stringify(samples));
    assert.ok(samples.every((s) => s.spine > 0.2), JSON.stringify(samples));
    // Out on the pour, the arm points at the bowl; the feet never leave the floor or sink into it.
    assert.ok(Math.max(...samples.map((s) => s.toward)) > 0.9, JSON.stringify(samples));
    for (const s of samples) assert.ok(Math.abs(s.lowest - s.floor) < 0.012, JSON.stringify(s));
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a resident cooling off sits on the sofa and raises a hand", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.apartment.furniture_sizes = { sofa: [42, 24] };
      state.apartment.furniture = [{ id: "sofa", room_id: "home", kind: "sofa", x: 50, y: 50 }];
      state.apartment.residents = [{
        id: "anna", name: "Anna", kind: "person_casual", current_room_id: "home",
        activity: "hot_rest", coping: { kind: "hot_rest" }, furniture_id: "sofa",
        furniture_kind: "sofa", seat_index: 0, x: 50, y: 50,
      }];
      publish();
    });
    const pose = await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer?.residentGroups.get("anna");
      if (!info || info.walk) return null;
      const rig = info.group.userData.rig;
      // The fanning hand is up beside the face (MOT-04: the table pose's IK puts it there).
      const y = (node) => { node.updateWorldMatrix(true, false); return node.getWorldPosition(node.position.clone()).y; };
      return { sitting: info.sitting, furniture: info.furnitureId, leg: rig.legs[0].rotation.x, raised: y(rig.hands[1]) > y(rig.arms[1]) };
    });
    assert.deepEqual(await pose.jsonValue(), { sitting: true, furniture: "sofa", leg: -Math.PI / 2, raised: true });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("a resident's request is answered in the panel and shown read-only on the card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?requests`);
    const requests = page.locator("homelife-panel").locator(".resident-requests");
    await requests.getByText(/warm the room up a little.*17\.5°C/).waitFor();
    assert.match(await requests.textContent(), /Nabi/);
    const cardText = await page.evaluate(() => document.querySelector("homelife-card").shadowRoot.querySelector(".requests").textContent);
    assert.match(cardText, /warm the room up a little/);
    assert.match(cardText, /Open HomeLife to answer/);
    assert.equal(await page.evaluate(() => document.querySelector("homelife-card").shadowRoot.querySelectorAll(".requests button").length), 0);
    // "Do it for me" is offered only because the server said the request can be applied.
    const apply = requests.getByRole("button", { name: "Do it for me" });
    await apply.waitFor();
    await page.evaluate(() => { window.fixture.failNext = "apply_unsupported"; });
    await apply.click();
    await requests.getByRole("alert").getByText(/can’t do that safely/).waitFor();
    assert.equal(await requests.getByText("Waiting for it to change…").count(), 0);
    assert.equal(await page.evaluate(() => window.fixture.state.requests[0].state), "pending");
    await requests.getByRole("button", { name: "I will do it" }).click();
    await requests.getByText("Waiting for it to change…").waitFor();
    const call = await page.evaluate(() => window.fixture.calls.find((item) => item.type === "homelife/respond_request"));
    assert.deepEqual(call, { type: "homelife/respond_request", request_id: "rq_1", action: "accept_apply" });
    const accepted = await page.evaluate(() => window.fixture.calls.filter((item) => item.type === "homelife/respond_request").at(-1));
    assert.deepEqual(accepted, { type: "homelife/respond_request", request_id: "rq_1", action: "accept" });
    assert.equal(await requests.getByRole("button", { name: "I will do it" }).count(), 0);
    await page.evaluate(() => {
      window.fixture.state.requests[0].state = "resolved";
      window.fixture.state.requests[0].resolution = "verified";
      window.fixture.publish();
    });
    await requests.getByText(/That is much better, thank you!/).waitFor();
    await requests.getByRole("button", { name: "Dismiss request message" }).click();
    assert.equal(await requests.isHidden(), true);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("residents say what happened while the user was away, and each line can be dismissed", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?away`);
    const away = page.locator("homelife-panel").locator(".resident-away");
    await away.getByText("While you were away").waitFor();
    await away.getByText(/Nabi wanted a warmer room, and it came about on its own/).waitFor();
    await away.getByText(/Nabi had asked for some music, but it passed/).waitFor();
    await away.getByRole("button", { name: "Dismiss this message" }).first().click();
    assert.equal(await away.locator(".away-item").count(), 1);
    await away.getByRole("button", { name: "Dismiss this message" }).click();
    assert.equal(await away.isHidden(), true);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the editor offers the opt-in switch for eligible objects and the house request settings", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?requests`);
    const panel = page.locator("homelife-panel");
    await panel.locator(".resident-requests").getByText(/warm the room up/).waitFor();
    await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.setEditing(true); d.selectRoom("home", undefined, "ac"); });
    await panel.locator(".object-details > summary").click();
    const toggle = panel.locator(".object-requestable input");
    await toggle.waitFor({ state: "visible" });
    assert.equal(await toggle.isChecked(), false);
    await toggle.check();
    await page.waitForFunction(() => window.fixture.calls.some((item) => item.type === "homelife/set_requestable"));
    assert.deepEqual(
      await page.evaluate(() => window.fixture.calls.find((item) => item.type === "homelife/set_requestable")),
      { type: "homelife/set_requestable", key: "furniture:ac", kinds: ["heat", "cool"] },
    );
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.requestable["furniture:ac"]);
    assert.equal(await toggle.isChecked(), true);
    // Objects that cannot be asked about get no switch.
    await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.world.request_eligible = {}; d.refresh(); });
    assert.equal(await toggle.isVisible(), false);

    await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.editTab = "settings"; d.refresh(); });
    const form = panel.locator(".request-settings-form");
    await form.waitFor({ state: "visible" });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.requestCandidates?.length === 1);
    assert.equal(await form.locator("[name=quietFrom]").inputValue(), "23:00");
    assert.equal(await form.locator("[name=dailyLimit]").inputValue(), "3");
    assert.equal(await form.locator("[name=climateMin]").inputValue(), "18");
    assert.equal(await form.locator("[name=climateMax]").inputValue(), "26");
    await form.locator("[name=dailyLimit]").fill("2");
    await form.locator("[name=climateMax]").fill("25");
    await form.locator("[name=presenceEntity]").selectOption("person.me");
    const occupancy = form.locator("[name=roomOccupancy]");
    assert.equal(await occupancy.isChecked(), false);
    await occupancy.check();
    const welcome = form.locator("[name=welcomeHome]");
    assert.equal(await welcome.isChecked(), false);
    await welcome.check();
    const props = form.locator("[name=eventProps]");
    assert.equal(await props.isChecked(), true);
    await props.uncheck();
    await form.getByRole("button", { name: "Save request settings" }).click();
    await form.getByText("Request settings saved.").waitFor();
    assert.equal(await occupancy.isChecked(), true);
    assert.equal(await welcome.isChecked(), true);
    assert.deepEqual(
      await page.evaluate(() => window.fixture.calls.find((item) => item.type === "homelife/set_request_settings")),
      { type: "homelife/set_request_settings", quiet_hours: ["23:00", "08:00"], daily_limit: 2, presence_entity: "person.me", outdoor_pm25_entity: null, lawn_mower_entity: null, room_occupancy: true, welcome_home: true, event_props: false, climate_min: 18, climate_max: 25 },
    );
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("residents report room conditions and the editor links areas from the room list", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?home-conditions`);
    const panel = page.locator("homelife-panel");
    const notices = panel.locator(".resident-home-notices");
    await notices.getByText(/Nabi.*Rain tomorrow/).waitFor();
    await notices.getByRole("button", { name: "Dismiss resident message" }).click();
    await notices.waitFor({ state: "hidden" });
    assert.deepEqual(
      await page.evaluate(() => window.fixture.calls.find(({ type }) => type === "homelife/dismiss_notice")),
      { type: "homelife/dismiss_notice", notice_id: "nt_rain" },
    );
    assert.equal(await page.evaluate(() => localStorage.length), 0);
    await panel.getByRole("button", { name: /Nabi/ }).click();
    await panel.getByRole("button", { name: "Ask about the house" }).click();
    const answer = panel.locator(".resident-home-conditions");
    assert.equal(await answer.locator("select").inputValue(), "kitchen");
    assert.match(await answer.textContent(), /43 %/);
    assert.doesNotMatch(await answer.textContent(), /18\.5/);
    await answer.locator("select").selectOption("home");
    assert.match(await answer.textContent(), /18\.5 °C/);
    assert.doesNotMatch(await answer.textContent(), /43 %/);
    await answer.locator("select").selectOption("");
    assert.match(await answer.textContent(), /Kitchen humidity/);
    assert.match(await answer.textContent(), /Bedroom thermometer/);

    await page.evaluate(() => {
      window.fixture.state.room_sensors.kitchen[1].state = "open";
      window.fixture.state.notices.push({ id: "nt_win", kind: "window_open", resident_id: "cat1",
        params: { room_id: "kitchen", entity_id: "binary_sensor.kitchen_window", rain: false }, created_at: 2 });
      window.fixture.publish();
    });
    await notices.getByText(/Nabi.*window in Kitchen is open/i).waitFor();
    await notices.getByRole("button", { name: "Dismiss resident message" }).click();
    await page.evaluate(() => window.fixture.publish());
    await notices.waitFor({ state: "hidden" });
    assert.equal(await page.evaluate(() => window.fixture.calls.filter(({ type }) =>
      type === "homelife/tomorrow_forecast").length), 1);

    await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.setEditing(true);
      view.selectRoom("home");
      view.find(".diorama-sidebar").removeAttribute("data-collapsed");
      view.find("#edit-tab-rooms").click();
    });
    const areas = panel.locator(".room-area-list");
    await panel.locator(".room-details > summary").click();
    assert.equal(await areas.locator(".room-area-row").count(), 2);
    const bedroom = areas.locator('[data-room-id="home"]');
    const kitchen = areas.locator('[data-room-id="kitchen"]');
    assert.equal(await bedroom.locator(".room-area-status").textContent(), "Bedroom");
    assert.equal(await bedroom.locator("select").isVisible(), false);
    const bedroomSensors = bedroom.locator(".room-area-sensors");
    const bedroomCount = bedroomSensors.locator("summary");
    assert.equal(await bedroomCount.textContent(), "Sensors · 1");
    assert.equal(await bedroomSensors.locator("dl").isVisible(), false);
    await bedroomCount.click();
    await bedroomSensors.getByText("Bedroom thermometer").waitFor();
    assert.equal(await bedroomSensors.locator("dd").textContent(), "18.5 °C");
    await page.evaluate(() => {
      window.fixture.state.area_sensors.bedroom[0].state = "20";
      window.fixture.publish();
    });
    await bedroomSensors.getByText("20 °C").waitFor();
    assert.equal(await bedroomSensors.evaluate((details) => details.open), true);
    await bedroomCount.click();
    assert.equal(await bedroomSensors.locator("dl").isVisible(), false);

    assert.equal(await kitchen.locator(".room-area-status").textContent(), "No linked area");
    assert.equal(await kitchen.locator(".room-area-sensors").isVisible(), false);
    const kitchenSelect = kitchen.getByRole("combobox", { name: "Home Assistant area for Kitchen" });
    await kitchenSelect.selectOption("food_prep");
    await page.evaluate(() => window.fixture.publish());
    assert.equal(await kitchenSelect.inputValue(), "food_prep");
    await kitchen.getByRole("button", { name: "Save area link" }).click();
    await kitchen.locator(".room-area-status").filter({ hasText: /^Food prep$/ }).waitFor();
    assert.equal(await kitchenSelect.isVisible(), false);
    await kitchen.getByText("Sensors · 0", { exact: true }).click();
    await kitchen.getByText("No sensors in this area.").waitFor();
    assert.equal(await panel.locator("#diorama-room").inputValue(), "home");
    assert.deepEqual(await page.evaluate(() => window.fixture.calls.find(({ type }) =>
      type === "homelife/set_room_area")), {
      type: "homelife/set_room_area", room_id: "kitchen", area_id: "food_prep", expected_area_id: null,
    });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("real Chromium renders panel and card, preserves quality and cleans up", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({headless:true, args:["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]});
  try {
    for (const viewport of [{width:1280,height:900}, {width:390,height:844}]) {
      const page = await browser.newPage({viewport, reducedMotion:"reduce"});
      const errors = []; let phase = "initial";
      page.on("pageerror", (error) => errors.push(`${phase}: ${error.stack || error.message}`));
      page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer && document.querySelector("homelife-card")?.renderer);
      const info = await page.evaluate(() => {
        const panel = document.querySelector("homelife-panel"), card = document.querySelector("homelife-card");
        return {panelRenderer: !!panel.diorama.renderer.renderer.getContext(), cardQuality: card.renderer.quality, cardFocus: card.renderer.focusedRoomId, cardShadows: card.renderer.renderer.shadowMap.enabled, resident: card.shadowRoot.querySelector(".residents").textContent};
      });
      assert.ok(info.panelRenderer); assert.equal(info.cardQuality, "low"); assert.equal(info.cardFocus, "kitchen"); assert.equal(info.cardShadows, false); assert.match(info.resident, /Nabi/);
      phase = "sky and shadows";
      const sky = await page.evaluate(async () => {
        const { Box3, Vector3 } = await import("/vendor/three.module.min.js");
        const { CAP_H, WALL_H, WALL_T } = await import("/scene/shared.js");
        const scene = document.querySelector("homelife-panel").diorama.renderer;
        const weather = scene.weather;
        const celestial = { ...scene.celestial };
        const sunlight = { attributes: { elevation: 29, azimuth: 180 } };
        const lightAlignment = (body) => {
          const target = scene.dirLight.target.position;
          const light = scene.dirLight.position.clone().sub(target).setY(0).normalize();
          const bearing = body.position.clone().sub(target).setY(0).normalize();
          return light.dot(bearing);
        };
        scene.setWeather({ sky: "day" });
        scene.setCelestial({ heading: "south", sunState: sunlight });
        scene.render(performance.now(), 1, false);
        const cat = scene.residentGroups.get("cat1");
        const contactY = cat.contactShadow.getWorldPosition(new Vector3()).y;
        const projectY = (x, y, z) => new Vector3(x, y, z).project(scene.camera).y;
        const backWallZ = Math.min(...window.fixture.state.apartment.spaces.map(({ y }) => y)) - scene.worldOrigin.cz - WALL_T / 2;
        const backWallTop = projectY(0, WALL_H + CAP_H, backWallZ);
        const gapInPixels = (projectedY) => (projectedY - backWallTop) * scene.canvas.clientHeight / 2;
        const cloudGap = gapInPixels(Math.min(...scene.cloudMeshes.filter(({ mesh }) => mesh.visible).map(({ mesh }) => {
          const { min, max } = new Box3().setFromObject(mesh);
          return projectY(0, min.y, max.z);
        })));
        const diskGap = (body, radius) => gapInPixels(projectY(body.position.x, body.position.y - radius, body.position.z));
        const sunGap = diskGap(scene.sunGroup, 0.28);
        const backEdge = scene.bounds.baseZ - scene.bounds.depth / 2;
        const sunBehindYard = scene.sunGroup.visible && scene.sunGroup.position.z < backEdge;
        const cloudsBehindYard = scene.cloudGroup.visible && scene.cloudMeshes.every(({ mesh }) => (
          scene.cloudGroup.position.z + mesh.position.z < backEdge
        ));
        const sunAligned = lightAlignment(scene.sunGroup);
        scene.setCelestial({ sunState: { attributes: { elevation: 29, azimuth: 0 } } });
        const foregroundSunHidden = !scene.sunGroup.visible;
        scene.setWeather({ sky: "night" });
        scene.setCelestial({ lat: 37.5665, lon: 126.978, date: new Date("2026-12-15T08:00:00Z") });
        const moonBehindYard = scene.moonGroup.visible && scene.moonGroup.position.z < backEdge;
        const moonAligned = lightAlignment(scene.moonGroup);
        const moonGap = diskGap(scene.moonGroup, 0.30);
        scene.setCelestial(celestial);
        scene.setWeather(weather);
        return { contactY, sunBehindYard, cloudsBehindYard, foregroundSunHidden, moonBehindYard, sunAligned, moonAligned, cloudGap, sunGap, moonGap };
      });
      assert.ok(sky.contactY > 0.016 && sky.contactY < 0.02);
      assert.ok(sky.sunBehindYard && sky.cloudsBehindYard && sky.foregroundSunHidden && sky.moonBehindYard, JSON.stringify(sky));
      assert.ok(sky.sunAligned > 0.9999 && sky.moonAligned > 0.9999, JSON.stringify(sky));
      assert.ok(Math.min(sky.cloudGap, sky.sunGap, sky.moonGap) >= 12, JSON.stringify(sky));
      // Exercise UI state before losing real WebGL contexts.
      await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; window.fixture.state.season = "autumn"; window.fixture.publish(); d.selectRoom("kitchen"); d.focusRoomView("kitchen"); d.topView = true; d.renderer.setTopView(true); d.setEditing(true); });
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.editing);
      await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; window.oldPanelRenderer = d.renderer; window.panelContext = d.renderer.renderer.getContext().getExtension("WEBGL_lose_context"); if (!window.panelContext) throw Error("WEBGL_lose_context unavailable"); window.panelContext.loseContext(); });
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.contextLost);
      assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.fallbackEl.hidden), false);
      phase = "panel-restore";
      await page.evaluate(() => window.panelContext.restoreContext());
      await page.waitForFunction(() => { const d = document.querySelector("homelife-panel").diorama; return !d.contextLost && d.renderer === window.oldPanelRenderer; });
      const restored = await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; return { edit:d.renderer.editMode, focus:d.renderer.focusedRoomId, top:d.renderer.isTopView, season:d.renderer.season, fallback:d.fallbackEl.hidden }; });
      assert.deepEqual(restored, {edit:true, focus:"kitchen", top:true, season:"autumn", fallback:true});
      await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(false));
      phase = "card-loss";
      await page.evaluate(() => { const c = document.querySelector("homelife-card"); window.oldCardRenderer = c.renderer; window.cardContext = c.renderer.renderer.getContext().getExtension("WEBGL_lose_context"); if (!window.cardContext) throw Error("WEBGL_lose_context unavailable"); window.cardContext.loseContext(); });
      await page.waitForFunction(() => document.querySelector("homelife-card").contextLost);
      phase = "card-restore";
      await page.evaluate(() => window.cardContext.restoreContext());
      await page.waitForFunction(() => { const c = document.querySelector("homelife-card"); return !c.contextLost && c.renderer === window.oldCardRenderer; });
      assert.equal(await page.evaluate(() => document.querySelector("homelife-card").renderer.focusedRoomId), "kitchen");
      await page.evaluate(() => window.fixture.publish(null));
      assert.equal(await page.evaluate(() => document.querySelector("homelife-card").shadowRoot.querySelector(".stage").hidden), true);
      await page.evaluate(() => window.fixture.publish());
      assert.equal(await page.evaluate(() => document.querySelector("homelife-card").shadowRoot.querySelector(".stage").hidden), false);
      phase = "interactions";
      const interactions = await page.evaluate(async () => {
        const panel = document.querySelector("homelife-panel"), d = panel.diorama, canvas = d.canvas;
        const resident = panel.shadowRoot.querySelector('[data-resident-id="cat1"]'); resident.click();
        const residentOpen = !panel.shadowRoot.querySelector("#resident-card").hidden;
        panel.shadowRoot.querySelector('[data-diorama-action="journal"]').click();
        const journalOpen = !panel.shadowRoot.querySelector(".diorama-journal-drawer").hidden;
        panel.shadowRoot.querySelector('[data-diorama-action="close-journal"]').click();
        window.fixture.state.lamp.entity_id = "light.example"; window.fixture.publish();
        let taps = 0, details = 0;
        const oldPick = d.renderer.pickAt, oldTap = d.handleCanvasTap;
        d.renderer.pickAt = () => ({type:"lamp"}); d.handleCanvasTap = () => { taps++; };
        panel.addEventListener("hass-more-info", () => { details++; });
        const send = (type, id, x = 40) => canvas.dispatchEvent(new PointerEvent(type, {pointerId:id, button:0, clientX:x, clientY:40, bubbles:true}));
        send("pointerdown", 1); await new Promise((resolve) => setTimeout(resolve, 680)); send("pointerup", 1);
        send("pointerdown", 2); send("lostpointercapture", 2); send("pointerup", 2);
        send("pointerdown", 3); send("pointerup", 3);
        d.renderer.pickAt = oldPick; d.handleCanvasTap = oldTap;
        return {residentOpen, journalOpen, taps, details};
      });
      assert.deepEqual(interactions, {residentOpen:true, journalOpen:true, taps:1, details:1});
      phase = "settings";
      const settings = page.locator("homelife-panel").locator(".camera-settings");
      await settings.locator("summary").click();
      await settings.locator(".quality-select").selectOption("high");
      assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer.quality), "high");
      assert.equal(await page.evaluate(() => localStorage.getItem("homelife.quality")), "high");
      const high = await page.evaluate(() => { const scene = document.querySelector("homelife-panel").diorama.renderer; scene.setWeather({sky:"rain", motion:"rain"}); return {particles:scene.rainSystem.visible, shadows:scene.renderer.shadowMap.enabled}; });
      assert.deepEqual(high, {particles:true, shadows:true});
      await settings.locator(".quality-select").selectOption("low");
      const low = await page.evaluate(() => { const scene = document.querySelector("homelife-panel").diorama.renderer; return {particles:scene.rainSystem.visible, shadows:scene.renderer.shadowMap.enabled, ratio:scene.renderer.getPixelRatio()}; });
      assert.deepEqual(low, {particles:false, shadows:false, ratio:1});
      // The fixture has residents but no furniture to trigger a model rebuild.
      const moriShaded = () => page.evaluate(() => {
        const scene = document.querySelector("homelife-panel").diorama.renderer;
        return scene.residentGroups.get("mori").group.userData.rig.trunk.children.some(child => child.material?.vertexColors);
      });
      assert.equal(await moriShaded(), false);
      await settings.locator(".quality-select").selectOption("high");
      assert.equal(await moriShaded(), true);
      phase = "reload";
      // The saved high quality makes the first frames slow in software WebGL, and on a busy CI runner
      // they held the load event back for over 30 s. Only the restored renderer matters here.
      await page.reload({ waitUntil: "commit" });
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer, null, { timeout: 90_000 });
      assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer.quality), "high");
      await page.evaluate(() => { document.querySelector("homelife-card").style.display = "none"; });
      await page.waitForFunction(() => window.fixture.callbacks.size === 1);
      await page.evaluate(() => { document.querySelector("homelife-card").style.display = "block"; });
      await page.locator("homelife-card").scrollIntoViewIfNeeded();
      await page.waitForFunction(() => window.fixture.callbacks.size === 2);
      await page.evaluate(() => { const card = document.querySelector("homelife-card"); window.removedCard = card; card.remove(); });
      await page.waitForFunction(() => !window.removedCard.renderer && window.fixture.callbacks.size === 1);
      assert.ok((await page.evaluate(() => window.fixture.calls)).every((call) => ["homelife/areas", "homelife/away_summary"].includes(call.type)));
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});

test("real Chromium renders procedural furniture, preserves edit selects, uses confirm dialog, and auto-expands mobile inspector", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const errors = [];
    const assetRequests = [];
    page.on("pageerror", (error) => errors.push(error.stack || error.message));
    page.on("response", (response) => {
      if (response.url().includes("/assets/")) assetRequests.push(response.url());
      if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.firstFrameRendered);

    // Seed procedural furniture, non-first-side window, light, and resident room_id.
    await page.evaluate(() => {
      const s = window.fixture.state;
      s.apartment.furniture = [
        { id: "f_sofa", room_id: "home", kind: "sofa", x: 35, y: 65 },
        { id: "f_bed", room_id: "home", kind: "bed", x: 80, y: 40 },
      ];
      s.apartment.furniture_sizes = { sofa: [42, 24], bed: [28, 42] };
      s.apartment.openings = [
        { id: "op_win", room_id: "kitchen", side: "east", offset: 1, kind: "window" },
        { id: "op_entry", room_id: "home", side: "north", offset: 1, kind: "entry_door" },
      ];
      s.apartment.opening_kinds = ["window", "door"];
      s.apartment.lights = [
        { id: "l_kit", room_id: "kitchen", x: 50, y: 50, state: "off", entity_id: null },
      ];
      s.apartment.residents[0].room_id = "kitchen";
      window.fixture.publish();
    });

    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      const p = d?.renderer?.getAssetProgress?.();
      const fg = d?.renderer?.furnitureGroups;
      return p && p.pending === 0 && d.loadingEl?.hidden && d.assetProgressEl?.hidden && fg?.has("f_sofa") && fg?.has("f_bed");
    });

    const furnitureMeshCounts = await page.evaluate(() => {
      const fg = document.querySelector("homelife-panel").diorama.renderer.furnitureGroups;
      const count = (id) => {
        let meshes = 0;
        fg.get(id)?.group?.traverse((o) => { if (o.isMesh) meshes++; });
        return meshes;
      };
      return { sofa: count("f_sofa"), bed: count("f_bed") };
    });
    assert.ok(furnitureMeshCounts.sofa > 0);
    assert.ok(furnitureMeshCounts.bed > 0);
    assert.ok(assetRequests.every((url) => /\/assets\/(textures|env|sprites|models)\/.*\.(webp|png|glb)$/.test(url)), JSON.stringify(assetRequests));

    const quality = page.locator("homelife-panel .camera-settings");
    await quality.locator("summary").click();
    for (const level of ["low", "balanced"]) {
      await quality.locator(".quality-select").selectOption(level);
      const details = await page.evaluate(() => {
        const scene = document.querySelector("homelife-panel").diorama.renderer;
        const bed = scene.furnitureGroups.get("f_bed").group;
        const entry = scene.openingGroups.get("op_entry").group;
        const windowGroup = scene.openingGroups.get("op_win").group;
        return {
          quilt: bed.children.some(mesh => mesh.geometry === scene.pool.getCushion(true)),
          curtains: windowGroup.getObjectsByProperty("name", "linen-curtain").length,
          plaster: Boolean((scene.kit.matPlaster.normalMap || scene.kit.matPlaster.bumpMap) && scene.kit.matPlaster.vertexColors),
          upright: entry.scale.y === 1 && !scene.cutawayWalls.some(wall => wall.group === entry),
        };
      });
      assert.deepEqual(details, {
        quilt: level !== "low", curtains: level === "low" ? 0 : 2, plaster: level !== "low", upright: true,
      });
    }
    await quality.locator("summary").click();

    const checks = await page.evaluate(async () => {
      const panel = document.querySelector("homelife-panel");
      const d = panel.diorama;
      const sr = panel.shadowRoot;
      d.setEditing(true);
      sr.querySelector(".object-add-entry").click();
      const picker = sr.querySelector(".furniture-picker");
      const category = picker.querySelector(".furniture-category");
      category.value = "openings";
      category.dispatchEvent(new Event("change"));
      const filteredCatalog = [...picker.querySelectorAll(".furniture-option")].map((button) =>
        [button.dataset.dioramaAction, button.dataset.kind]);

      // 1. Resident edit preserves kind ("cat") and room_id ("kitchen") on first open.
      sr.querySelector('[data-diorama-action="edit-tab"][data-edit-tab="residents"]').click();
      sr.querySelector('[data-diorama-action="edit-resident"][data-resident-id="cat1"]').click();
      const resForm = sr.querySelector(".plan-resident-form");
      resForm.querySelector('[data-color="#ffffff"]').click();
      const residentSelects = {
        kind: resForm.elements.resKind.value, room: resForm.elements.resRoom.value,
        color: d.residentColor, label: resForm.querySelector('.color-swatch-btn[aria-pressed="true"]').getAttribute("aria-label"),
      };
      sr.querySelector('[data-diorama-action="cancel-resident"]').click();

      // 2. Opening move preserves room ("kitchen"), side ("east"), offset ("1") on first open.
      sr.querySelector('[data-diorama-action="edit-tab"][data-edit-tab="objects"]').click();
      d.selectRoom("kitchen", undefined, undefined, "op_win");
      sr.querySelector('[data-diorama-action="move-object"]').click();
      const opForm = sr.querySelector(".opening-placement");
      const openingSelects = {
        room: opForm.elements.room.value,
        side: opForm.elements.side.value,
        offset: opForm.elements.offset.value,
      };
      const openingMoveHasDelete = Boolean(opForm.querySelector('[data-diorama-text="deleteObject"]:not([hidden])'));
      sr.querySelector(".diorama-workspace").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      const cancelledByEsc = d.openingDraftKind === null;

      // 3. Delete confirmation opens non-blocking <dialog class="confirm-dialog"> and cancels cleanly.
      d.selectRoom("home", undefined, "f_sofa");
      sr.querySelector('[data-diorama-action="delete-object"]').click();
      const dialog = sr.querySelector(".confirm-dialog");
      const dialogOpened = dialog.open === true;
      sr.querySelector('[data-diorama-action="confirm-cancel"]').click();
      const dialogClosed = dialog.open === false;

      // 4. Mobile tap on 3D furniture in Edit mode auto-expands collapsed sidebar.
      const sidebar = sr.querySelector(".diorama-sidebar");
      sidebar.setAttribute("data-collapsed", "");
      sr.querySelector(".object-add-entry").click();
      const oldPick = d.renderer.pickAt;
      d.renderer.pickAt = () => ({ type: "furniture", id: "f_sofa", roomId: "home" });
      d.handleCanvasTap(100, 100);
      d.renderer.pickAt = oldPick;
      const expandedOnMobile = !sidebar.hasAttribute("data-collapsed");
      const editOpenedFromCatalog = picker.hidden && !sr.querySelector(".object-inspector").hidden;

      const placement = sr.querySelector(".plan-placement");
      const cancelPlacement = placement.querySelector('[data-diorama-action="cancel"]');
      const deleteObject = sr.querySelector('[data-diorama-action="delete-object"]');
      const callsBeforePlacement = window.fixture.calls.length;

      sr.querySelector(".object-add-entry").click();
      category.value = "furniture";
      category.dispatchEvent(new Event("change"));
      sr.querySelector('[data-diorama-action="furniture-kind"][data-kind="sofa"]').click();
      const addPreview = !placement.hidden && d.draft?.mode === "add-furniture" && !d.draft.objectId;
      const addHasDelete = Boolean(deleteObject.getClientRects().length);
      const cancelPlacementLabel = cancelPlacement.textContent;
      cancelPlacement.click();
      const addCancelled = placement.hidden && d.draft === null;

      d.selectRoom("home", undefined, "f_sofa");
      sr.querySelector('[data-diorama-action="move-object"]').click();
      const moveHasDelete = Boolean(placement.querySelector('[data-diorama-text="deleteObject"]:not([hidden])'))
        || Boolean(deleteObject.getClientRects().length);
      cancelPlacement.click();
      const deleteAvailableAfterCancel = Boolean(deleteObject.getClientRects().length) && d.furniture?.id === "f_sofa";

      return {
        filteredCatalog, residentSelects, openingSelects, openingMoveHasDelete, cancelledByEsc, dialogOpened, dialogClosed, expandedOnMobile, editOpenedFromCatalog,
        addPreview, addHasDelete, cancelPlacementLabel, addCancelled, moveHasDelete, deleteAvailableAfterCancel,
        placementCalls: window.fixture.calls.slice(callsBeforePlacement),
      };
    });

    assert.deepEqual(checks, {
      filteredCatalog: [["opening-kind", "window"], ["opening-kind", "door"]],
      residentSelects: { kind: "cat", room: "kitchen", color: "#ffffff", label: "White" },
      openingSelects: { room: "kitchen", side: "east", offset: "1" },
      openingMoveHasDelete: false,
      cancelledByEsc: true,
      dialogOpened: true,
      dialogClosed: true,
      expandedOnMobile: true,
      editOpenedFromCatalog: true,
      addPreview: true,
      addHasDelete: false,
      cancelPlacementLabel: "Cancel placement",
      addCancelled: true,
      moveHasDelete: false,
      deleteAvailableAfterCancel: true,
      placementCalls: [],
    });

    const panel = page.locator("homelife-panel");
    const pickedSlot = await page.evaluate(() => {
      const d = document.querySelector("homelife-panel").diorama;
      d.selectRoom("kitchen", undefined, undefined, "op_win");
      d.find('[data-diorama-action="move-object"]').click();
      d.renderer.scene.updateMatrixWorld(true);
      const slot = d.renderer.pickWallSlotTargets.find(({ userData: { pick }, visible }) =>
        visible && pick.roomId === "kitchen" && pick.side === "south" && pick.offset === 1);
      const point = slot.position.clone().project(d.renderer.camera);
      const rect = d.canvas.getBoundingClientRect();
      const x = rect.left + (point.x + 1) * rect.width / 2;
      const y = rect.top + (1 - point.y) * rect.height / 2;
      const hit = d.renderer.pickAt(x, y);
      d.handleCanvasTap(x, y);
      return hit;
    });
    assert.deepEqual(pickedSlot, { type: "wall_slot", roomId: "kitchen", side: "south", offset: 1, kind: "window" });
    assert.equal(await panel.locator(".opening-placement [name=side]").inputValue(), "south");
    assert.deepEqual(await windowCalls(page, "homelife/move_opening"), []);
    await panel.locator(".opening-placement button[type=submit]").click();
    await panel.locator(".opening-placement").waitFor({ state: "hidden" });
    assert.deepEqual(await windowCalls(page, "homelife/move_opening"), [
      { type: "homelife/move_opening", opening_id: "op_win", room_id: "kitchen", side: "south", offset: 1 },
    ]);
    await page.evaluate(() => {
      const d = document.querySelector("homelife-panel").diorama;
      d.selectRoom("kitchen", undefined, undefined, undefined, {
        key: "vertical,3.00,1.50", rooms: ["home", "kitchen"], x: 3, y: 1.5, axis: "vertical",
      });
    });
    await panel.locator('[data-diorama-action="delete-object"]').click();
    await panel.locator(".confirm-dialog-ok").click();
    await panel.getByText(
      "That change to the door would cut off a room from the rest of the home.",
      { exact: true },
    ).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

poseTest("a resident walks out into the yard, and the editor offers only what may stand there", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "no-preference" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      Object.assign(state.apartment, {
        spaces: [
          { id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 },
          { id: "out", kind: "yard", x: 0, y: 3, width: 3, height: 3 },
        ],
        doors: [{ rooms: ["home", "out"], x: 1.5, y: 3, axis: "horizontal" }],
        openings: [], lights: [], works: [], display_slots: [], bowls: {},
        furniture: [{ id: "bench", room_id: "out", kind: "chair", x: 30, y: 60 }],
        furniture_sizes: { chair: [20, 20], sofa: [42, 24] },
        yard_furniture: ["chair"],
        residents: [{ id: "anna", name: "Anna", kind: "person_casual", current_room_id: "home", activity: "rest", x: 50, y: 50 }],
      });
      publish();
    });
    await settled(page, "anna");
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      Object.assign(state.apartment.residents[0], { current_room_id: "out", activity: "sit", furniture_id: "bench", furniture_kind: "chair", x: 30, y: 60 });
      publish();
    });
    const walking = await page.evaluate(() => Boolean(document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("anna").walk));
    assert.equal(walking, true);
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("anna");
      return !info.walk && info.currentRoomId === "out" && info.furnitureId === "bench";
    }, undefined, { timeout: 60000 });
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-action="edit-mode"]').click();
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.selectRoom("out"));
    await panel.locator(".room-lighting").waitFor({ state: "hidden" });
    // A front door on the doorway to the yard stands as itself, once.
    const front = await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.apartment.openings = [{ id: "front", room_id: "home", side: "south", offset: 1, kind: "entry_door", color: "default" }];
      publish();
      const { renderer } = document.querySelector("homelife-panel").diorama;
      const shade = renderer.entryShadows;
      return {
        drawn: renderer.openingGroups.has("front"), doorways: renderer.doorGroups.size,
        path: shade.contacts.length, mailboxOnGrass: shade.mailbox.position.y > 0,
      };
    });
    // The path and mailbox stay as they are without a yard, up on its grass.
    assert.deepEqual(front, { drawn: true, doorways: 0, path: 4, mailboxOnGrass: true });
    const shot = async (name) => {
      if (!process.env.YARD_SHOTS) return;
      await page.waitForTimeout(1500);
      await panel.screenshot({ path: `${process.env.YARD_SHOTS}/${name}.png` });
    };
    await shot("yard-front");
    // The largest room and yard still fit the view and the shadow.
    const fits = await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const [home, out] = state.apartment.spaces;
      Object.assign(home, { width: 20, height: 20 });
      Object.assign(out, { y: 20, width: 20, height: 20 });
      state.apartment.doors[0] = { rooms: ["home", "out"], x: 9.5, y: 20, axis: "horizontal" };
      state.apartment.openings[0].offset = 9;
      publish();
      const { renderer } = document.querySelector("homelife-panel").diorama;
      renderer.resetCamera();
      const { bounds, camera, defaultRadius, dirLight } = renderer;
      const span = Math.hypot(bounds.width, bounds.depth);
      return camera.far >= defaultRadius * 1.65 + span / 2
        && dirLight.shadow.camera.far - dirLight.shadow.camera.near >= span;
    });
    assert.equal(fits, true);
    await shot("yard-large");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("yard pieces are used outdoors, show rain and snow, and the list says where they go", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    const option = panel.locator('.furniture-option[data-kind="jangdokdae"]');
    const openCatalog = async (room) => {
      await page.evaluate((room) => document.querySelector("homelife-panel").diorama.selectRoom(room), room);
      if (!await option.isVisible()) await panel.locator(".object-add-entry").click();
    };
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const kinds = ["jangdokdae", "pyeongsang", "hammock", "plant"];
      Object.assign(state.apartment, {
        spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }],
        doors: [], openings: [], lights: [], works: [], display_slots: [], bowls: {}, residents: [], furniture: [],
        furniture_sizes: { jangdokdae: [30, 20], pyeongsang: [40, 30], hammock: [46, 28], plant: [16, 16] },
        yard_only_furniture: kinds.slice(0, 3),
      });
      publish();
    });
    await panel.locator('[data-action="edit-mode"]').click();
    await openCatalog("home");
    assert.equal(await option.isDisabled(), true);
    assert.match(await option.innerText(), /마당을 추가하면 놓을 수 있어요/);
    assert.equal(await panel.locator('.furniture-option[data-kind="plant"]').isDisabled(), false);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.apartment.spaces.push({ id: "out", kind: "yard", x: 0, y: 3, width: 6, height: 3 });
      Object.assign(state.apartment, {
        doors: [{ rooms: ["home", "out"], x: 1.5, y: 3, axis: "horizontal" }],
        yard_furniture: ["jangdokdae", "pyeongsang", "hammock", "plant"],
        furniture: [
          { id: "jar", room_id: "out", kind: "jangdokdae", x: 15, y: 30, lid_open: true },
          { id: "bench", room_id: "out", kind: "pyeongsang", x: 45, y: 60 },
          { id: "swing", room_id: "out", kind: "hammock", x: 80, y: 40 },
        ],
        residents: [
          { id: "anna", name: "Anna", kind: "person_casual", current_room_id: "out", activity: "play", furniture_id: "bench", furniture_kind: "pyeongsang", shared_step: "pyeongsang_fan", shared_id: "bench", seat_index: 0, x: 45, y: 60, in_yard: true },
          { id: "ben", name: "Ben", kind: "person_casual", current_room_id: "out", activity: "watch_stray", x: 70, y: 75, stray_at: [88, 75], in_yard: true },
        ],
      });
      publish();
    });
    await openCatalog("home");
    assert.match(await option.innerText(), /마당에 놓을 수 있어요/);
    await openCatalog("out");
    assert.equal(await option.isDisabled(), false);
    await settled(page, "anna");
    await settled(page, "ben");
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(false));
    for (const sky of ["day", "rain", "snow"]) {
      const shown = await page.evaluate((sky) => {
        const scene = document.querySelector("homelife-panel").diorama.renderer;
        scene.setWeather({ sky, motion: sky === "day" ? "none" : sky });
        scene.renderer.render(scene.scene, scene.camera);
        const patches = (group) => group.children.filter((node) => node.isInstancedMesh && node.geometry.type === "SphereGeometry");
        return { snow: scene.snowGroup.visible, wet: scene.puddleGroup.visible, caps: patches(scene.snowGroup).length, films: patches(scene.puddleGroup).length,
          seated: scene.residentGroups.get("anna").furnitureId };
      }, sky);
      assert.deepEqual(shown, { snow: sky === "snow", wet: sky === "rain", caps: 3, films: 3, seated: "bench" });
      if (process.env.YARD_SHOTS) await panel.screenshot({ path: `${process.env.YARD_SHOTS}/yard-${sky}.png` });
    }
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.events = { ...state.events, active: [{ id: "cat", kind: "stray", seed: 1, level: 1, target: "none", started: 0, ends: 1e12, offset: [0, 0], yard: { room_id: "out", x: 88, y: 75 } }] };
      publish();
    });
    await page.waitForFunction(() => Boolean(document.querySelector("homelife-panel").diorama.renderer.strayCat));
    assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer.strayCat.group.position.y), 0);
    if (process.env.YARD_SHOTS) await panel.screenshot({ path: `${process.env.YARD_SHOTS}/yard-cat.png` });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("yard rain gear, snowball partners and broom appear and clear on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      Object.assign(state.apartment, {
        spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }, { id: "out", kind: "yard", x: 0, y: 3, width: 4, height: 3 }],
        doors: [{ rooms: ["home", "out"], x: 1.5, y: 3, axis: "horizontal" }],
        openings: [], lights: [], works: [], display_slots: [], bowls: {}, furniture: [],
      });
      window.showYard = (step) => {
        const snow = step.startsWith("snow_");
        const condition = snow ? "snowy" : step === "rain_walk" ? "rainy" : "sunny";
        for (const ui of document.querySelectorAll("homelife-panel, homelife-card")) {
          ui.hass = { ...ui._hass, states: { "weather.home": { state: condition, attributes: {} } } };
        }
        state.apartment.residents = (snow ? ["anna", "ben"] : ["anna"]).map((id, i) => ({
          id, name: id, kind: "person_casual", current_room_id: "out", in_yard: true, x: i ? 70 : 30, y: 50,
          player: { bond: 0 }, activity: ["sweep", "fresh_air"].includes(step) ? step : "play",
          yard_step: snow && i ? (step === "snow_throw" ? "snow_dodge" : "snow_throw") : snow || step === "rain_walk" ? step : null,
          yard_peer_id: snow ? (i ? "anna" : "ben") : null,
        }));
        publish();
      };
    });
    for (const step of ["rain_walk", "snow_throw", "snow_dodge", "sweep", "fresh_air"]) {
      await page.evaluate((value) => window.showYard(value), step);
      await page.waitForFunction((value) => [document.querySelector("homelife-panel").diorama.renderer,
        document.querySelector("homelife-card").renderer].every((r) => {
        const anna = r?.residentGroups.get("anna"), ben = r?.residentGroups.get("ben");
        const rig = anna?.group.userData.rig;
        if (!rig || anna.walk || anna.arrivalTurning || anna.arrivalPose) return false;
        if (value === "rain_walk") return rig.yardUmbrella?.visible && r.weather.sky === "rain";
        if (value.startsWith("snow_")) {
          const ball = (value === "snow_throw" ? anna : ben)?.group.userData.rig.yardSnowball;
          return r.weather.sky === "snow" && rig.yardStep === value && anna.yardPeer === "ben" && ben?.yardPeer === "anna" && ball?.visible && !rig.yardUmbrella;
        }
        if (value === "sweep") return rig.yardLeaves?.visible && rig.prop.getObjectByName("broom-straw") && !rig.yardStep;
        return anna.activity === value && !rig.yardLeaves && !rig.yardStep;
      }), step, { timeout: 15000 });
      if (process.env.YARD_SHOTS) {
        const clip = await page.evaluate(() => {
          const diorama = document.querySelector("homelife-panel").diorama;
          diorama.showThoughts = false;
          diorama.thoughtEl.hidden = true;
          const r = diorama.renderer;
          const residents = [...r.residentGroups.values()];
          r.focusRoom("out");
          r.targetLookTarget.copy(residents[0].group.position);
          if (residents.length > 1) r.targetLookTarget.lerp(residents[1].group.position, 0.5);
          r.targetLookTarget.y = residents[0].group.userData.rig.yardUmbrella ? 0.53 : 0.35;
          r.targetRadius = residents.length > 1 ? 3.9 : 3.45;
          r.targetPhi = 1.16;
          r.render(83060, 1, true);
          const { x, y, width, height } = r.canvas.getBoundingClientRect();
          return { x: x + (width - 640) / 2, y: y + (height - 360) / 2, width: 640, height: 360 };
        });
        await page.screenshot({ path: `${process.env.YARD_SHOTS}/${step}.png`, clip });
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a yard planter is gardened as a project, and the soil of a real one is checked from its front", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      window.garden = (activity, extra) => {
        Object.assign(state.apartment, {
          spaces: [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }, { id: "out", kind: "yard", x: 0, y: 3, width: 4, height: 3 }],
          doors: [{ rooms: ["home", "out"], x: 1.5, y: 3, axis: "horizontal" }],
          openings: [], lights: [], works: [], display_slots: [], bowls: {},
          yard_furniture: ["planter_box"],
          furniture_sizes: { planter_box: [18, 12] },
          furniture: [{ id: "bed", room_id: "out", kind: "planter_box", x: 50, y: 40 }],
          residents: [{ id: "anna", name: "Anna", kind: "person_casual", color: "#99cbe4", current_room_id: "out", in_yard: true, activity,
            furniture_id: "bed", furniture_kind: "planter_box", x: 50, y: 54, player: { bond: 0, can_interact: true }, ...extra }],
        });
        publish();
      };
      window.yardViews = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    });
    const arrived = (activity) => page.waitForFunction((activity) => window.yardViews().every((r) => {
      const v = r?.residentGroups.get("anna");
      return v?.activity === activity && !v.walk && !v.arrivalTurning && !v.arrivalPose && r.furnitureGroups.get("bed");
    }), activity);
    const read = () => page.evaluate(() => window.yardViews().map((r) => {
      r.viewerGreeting = null;
      r.noticeViewer = () => true;
      const info = r.residentGroups.get("anna");
      const rig = info.group.userData.rig;
      const bed = r.furnitureGroups.get("bed").group;
      const spot = bed.localToWorld(bed.position.clone().set(...bed.userData.contacts.soil));
      const hand = rig.hands?.[1] ?? rig.handSockets?.[1] ?? rig.elbows[1];
      let reach = Infinity;
      for (let time = 80000; time < 86000; time += 200) {
        r.render(time, 0.2, true);
        info.group.updateWorldMatrix(true, true);
        reach = Math.min(reach, hand.getWorldPosition(bed.position.clone()).distanceTo(spot));
      }
      const toward = bed.position.clone().sub(info.group.position);
      return { reach, crop: bed.userData.crop?.name ?? null, dist: Math.hypot(toward.x, toward.z),
        facing: Math.cos(info.group.rotation.y - Math.atan2(toward.x, toward.z)) };
    }));
    await page.evaluate(() => window.garden("create", { household_step: "water",
      project: { interest: {}, unlocked: [], last: null, goal: { kind: "herbs", topic: "none", stage: "watering", desk: "bed", reason: null } } }));
    await arrived("household_water");
    for (const view of await read()) assert.ok(view.crop === "herbs/watering" && view.facing > 0.9 && view.dist < 0.6, JSON.stringify(view));
    if (process.env.YARD_SHOTS) await page.screenshot({ path: `${process.env.YARD_SHOTS}/garden.png`, fullPage: true });
    for (const activity of ["check_soil", "plant_cheer"]) {
      await page.evaluate((activity) => window.garden(activity), activity);
      await arrived(activity);
      const views = await read();
      for (const view of views) {
        assert.ok(view.facing > 0.9 && view.dist < 0.6 && view.crop === null, JSON.stringify(view));
        if (activity === "check_soil") assert.ok(view.reach < 0.16, JSON.stringify(view));
      }
      if (process.env.YARD_SHOTS) await page.screenshot({ path: `${process.env.YARD_SHOTS}/${activity}.png`, fullPage: true });
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("the editor confirms room, resident, and object deletions", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    const confirm = panel.locator(".confirm-dialog");
    const confirmDelete = confirm.getByRole("button", { name: "Delete", exact: true });

    await panel.locator('[data-action="edit-mode"]').click();
    await page.evaluate(() => {
      window.fixture.state.apartment.furniture = [{ id: "sofa", room_id: "home", kind: "sofa", x: 50, y: 50 }];
      window.fixture.publish();
      document.querySelector("homelife-panel").diorama.selectRoom("home", undefined, "sofa");
    });
    const deleteObject = panel.locator('[data-diorama-action="delete-object"]');
    await deleteObject.click();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await confirm.waitFor({ state: "hidden" });
    assert.deepEqual(await windowCalls(page, "homelife/apply_furniture_history"), []);
    await deleteObject.click();
    await confirmDelete.click();
    await confirm.waitFor({ state: "hidden" });
    await deleteObject.waitFor({ state: "hidden" });

    await panel.locator("#edit-tab-residents").click();
    const deleteResident = panel.locator('[data-diorama-action="remove-resident"][data-resident-id="cat1"]');
    const contrast = await panel.evaluate((host) => {
      host.style.cssText += "--primary-text-color:#212121;--secondary-background-color:#eff1f3;--card-background-color:#fff;--accent-color:#03a9f4;--text-accent-color:#fff;";
      const root = host.shadowRoot;
      const canvas = document.createElement("canvas").getContext("2d");
      function luminance(color) {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
        return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).reduce((sum, value, i) => {
          const c = value / 255;
          return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        }, 0);
      }
      return [".resident-item", ".resident-item .danger", "#edit-tab-residents", ".player-actions button", ".journal-close"].map(selector => {
        const style = getComputedStyle(root.querySelector(selector));
        const a = luminance(style.color), b = luminance(style.backgroundColor);
        return [selector, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)];
      });
    });
    for (const [selector, ratio] of contrast) assert.ok(ratio >= 4.5, selector + " contrast " + ratio);
    await deleteResident.click();
    await confirmDelete.click();
    await deleteResident.waitFor({ state: "detached" });

    await panel.locator("#edit-tab-rooms").click();
    await panel.locator("#diorama-room").selectOption("kitchen");
    await panel.locator('[data-diorama-action="remove-space"]').click();
    await confirmDelete.click();
    await panel.locator('#diorama-room option[value="kitchen"]').waitFor({ state: "detached" });

    const [object] = await windowCalls(page, "homelife/apply_furniture_history");
    assert.equal(object.item_id, "sofa");
    assert.equal(object.desired, null);
    assert.deepEqual(await windowCalls(page, "homelife/remove_resident"), [
      { type: "homelife/remove_resident", resident_id: "cat1" },
    ]);
    assert.deepEqual(await windowCalls(page, "homelife/remove_space"), [
      { type: "homelife/remove_space", room_id: "kitchen" },
    ]);
    assert.deepEqual(await windowCalls(page, "homelife/bind"), []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

function windowCalls(page, command) {
  return page.evaluate((type) => window.fixture.calls.filter((call) => call.type === type), command);
}

test("resetting the home selects a preset and restores the living room name", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    const mainRoom = panel.locator('#diorama-room option[value="home"]');
    assert.equal(await mainRoom.textContent(), "거실");
    const card = page.locator("homelife-card");
    await card.scrollIntoViewIfNeeded();
    assert.equal(await card.locator('#room option[value="home"]').textContent(), "거실");
    await page.evaluate(() => {
      window.fixture.state.apartment.spaces[0].name = "우리 집";
      window.fixture.publish();
      document.querySelector("homelife-panel").diorama.focusRoomView("home");
    });
    assert.equal(await panel.locator("h1").textContent(), "우리 집");

    const edit = panel.locator('[data-action="edit-mode"]');
    const settings = panel.locator("#edit-tab-settings");
    const reset = panel.locator('[data-diorama-action="reset-world"]');
    const confirm = panel.locator(".confirm-dialog");
    const preset = panel.locator(".world-reset-preset");
    await edit.click();
    await settings.click();
    await preset.selectOption("minimal");
    await reset.click();
    assert.match(await confirm.textContent(), /최소 구성/);
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "hidden" });
    assert.deepEqual(await windowCalls(page, "homelife/reset_world"), []);
    await reset.click();
    await confirm.getByRole("button", { name: "집 초기화", exact: true }).click();
    await panel.locator('[data-action="live-mode"][aria-pressed="true"]').waitFor();
    assert.equal(await mainRoom.textContent(), "거실");
    assert.equal(await panel.locator(".onboarding").isHidden(), true);
    assert.equal(await panel.locator('#diorama-room option[value="kitchen"]').count(), 0);

    await edit.click();
    await settings.click();
    await preset.selectOption("tutorial");
    await reset.click();
    assert.match(await confirm.textContent(), /튜토리얼/);
    await confirm.getByRole("button", { name: "집 초기화", exact: true }).click();
    await panel.locator(".onboarding").waitFor({ state: "visible" });
    assert.equal(await panel.locator('#diorama-room option[value="kitchen"]').count(), 1);
    assert.deepEqual(await windowCalls(page, "homelife/reset_world"), [
      { type: "homelife/reset_world", preset: "minimal" },
      { type: "homelife/reset_world", preset: "tutorial" },
    ]);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("keyboard camera controls follow focus and leave settings and shortcuts alone", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const panel = page.locator("homelife-panel");
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const camera = () => panel.evaluate(({ diorama: { renderer: scene } }) => ({
      x: scene.targetLookTarget.x, z: scene.targetLookTarget.z,
      theta: scene.targetTheta, phi: scene.targetPhi,
    }));
    await panel.locator(".diorama-stage > canvas").click({ position: { x: 300, y: 50 } });
    const press = key => page.keyboard.press(key);
    const checkDirection = async (key, axis, sign) => {
      const before = await camera();
      await press(key);
      assert.ok(((await camera())[axis] - before[axis]) * sign > 0, key);
    };
    await checkDirection("w", "z", -1);
    await checkDirection("s", "z", 1);
    await checkDirection("a", "x", -1);
    await checkDirection("d", "x", 1);
    await checkDirection("ArrowLeft", "theta", -1);
    await checkDirection("e", "theta", 1);
    await checkDirection("ArrowUp", "phi", -1);
    await checkDirection("ArrowDown", "phi", 1);
    await panel.locator('[data-direction="panLeft"]').focus();
    await checkDirection("ArrowRight", "theta", 1);
    await checkDirection("q", "theta", -1);

    // A single keydown must keep driving frames without OS repeat events.
    await page.keyboard.down("ArrowLeft");
    await page.keyboard.down("w");
    const held = await camera();
    await page.waitForFunction(start => {
      const scene = document.querySelector("homelife-panel").diorama.renderer;
      return scene.targetTheta < start.theta - 0.18 && scene.targetLookTarget.z < start.z;
    }, held);
    await page.keyboard.up("w");
    await page.keyboard.up("ArrowLeft");
    const restored = await camera();
    await press("Shift+ArrowLeft");
    await panel.locator(".camera-settings summary").click();
    await panel.locator(".quality-select").focus();
    await press("w");
    await press("ArrowUp");
    assert.deepEqual(await camera(), restored);
    await press("Escape");
    await panel.locator(".viewing-toggle").click();
    const auto = panel.locator(".auto-camera");
    await auto.click();
    assert.equal(await auto.getAttribute("aria-pressed"), "true");
    await panel.locator(".diorama-stage > canvas").focus();
    await press("ArrowLeft");
    assert.equal(await auto.getAttribute("aria-pressed"), "false");
    assert.equal(await panel.evaluate(({ diorama }) => Boolean(diorama.renderer.cameraMove)), false);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("camera directions and resident thought markers stay separate on mobile", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const panel = page.locator("homelife-panel");
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    await panel.getByRole("button", { name: /^Nabi/ }).click();
    assert.match(await panel.locator(".live-resident-thought").textContent(), /\S/);
    const portrait = await panel.locator('.resident-portrait[aria-expanded="true"]').boundingBox();
    const rail = await panel.locator(".resident-portraits").boundingBox();
    assert.ok(portrait.x - rail.x >= 5 && portrait.y - rail.y >= 5);
    const marker = await panel.locator(".diorama-thought").evaluate((el) => ({ text: el.textContent, pointer: getComputedStyle(el).pointerEvents }));
    assert.match(marker.text, /^[?!]$/);
    assert.equal(marker.pointer, "none");
    await panel.getByRole("button", { name: "Close resident details" }).click();
    const pad = panel.getByRole("group", { name: "Move and rotate the camera" });
    await panel.getByRole("button", { name: "Direction buttons" }).click();
    assert.equal(await pad.getByRole("button").count(), 6);
    assert.equal(await panel.locator(".camera-menu .camera-direction-pad").count(), 0);
    const [padBox, toggleBox] = await Promise.all([pad.boundingBox(), panel.locator(".viewing-toggle").boundingBox()]);
    assert.ok(padBox.y >= toggleBox.y + toggleBox.height, "pad stays clear of the viewing toggle");
    for (const box of await pad.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))) {
      assert.ok(box.width >= 40 && box.height >= 40);
    }
    const camera = () => page.evaluate(() => {
      const { targetLookTarget, targetTheta } = document.querySelector("homelife-panel").diorama.renderer;
      return { x: targetLookTarget.x, z: targetLookTarget.z, theta: targetTheta };
    });
    const initial = await camera();
    await pad.getByRole("button", { name: "Move view right" }).click();
    assert.ok((await camera()).x > initial.x);
    await pad.getByRole("button", { name: "Rotate view left" }).click();
    assert.ok((await camera()).theta < initial.theta);
    const rotate = pad.getByRole("button", { name: "Rotate view left" });
    await rotate.hover();
    await page.mouse.down();
    const held = await camera();
    await page.waitForFunction(theta =>
      document.querySelector("homelife-panel").diorama.renderer.targetTheta < theta - 0.18, held.theta);
    await page.mouse.up();
    const released = await camera();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await camera(), released);

    await page.evaluate(() => {
      const { apartment } = window.fixture.state;
      apartment.furniture_sizes.chair = [22, 22];
      apartment.furniture.push({ id: "chair", kind: "chair", room_id: "home", x: 50, y: 50 });
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world?.furniture.some((item) => item.id === "chair"));
    await page.evaluate(() => {
      const { diorama } = document.querySelector("homelife-panel");
      diorama.setEditing(true);
      diorama.selectRoom("home");
      diorama.beginPlacement("add-furniture", "chair");
    });
    const placement = panel.locator(".plan-placement");
    const mobileEditor = panel.locator(".mobile-editor-toggle");
    if (await mobileEditor.getAttribute("aria-expanded") === "false") await mobileEditor.click();
    assert.equal(await placement.locator(".confirm-placement").isDisabled(), true);
    assert.match(await placement.getByRole("status").textContent(), /away from the other object/);
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setDraft(20, 75, false));
    assert.equal(await placement.locator(".confirm-placement").isEnabled(), true);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("real Chromium renders all custom Stage 1-3 resident models without external character assets", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const errors = [];
    const charAssetRequests = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
    page.on("request", (req) => {
      if (req.url().includes("/assets/characters/")) charAssetRequests.push(req.url());
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.firstFrameRendered);

    await page.evaluate(() => {
      const s = structuredClone(window.fixture.state);
      s.apartment.spaces = [
        { id: "home", kind: "living", x: 0, y: 0, width: 4, height: 3, lit: true, wallpaper: "cream", floor: "oak" },
        { id: "kitchen", kind: "bedroom", x: 4, y: 0, width: 3, height: 3, lit: true, wallpaper: "sage", floor: "oak" },
      ];
      s.apartment.doors = [{ rooms: ["home", "kitchen"], x: 4, y: 1.5, axis: "vertical" }];
      s.apartment.furniture = [
        { id: "f_sofa", kind: "sofa", room_id: "home", x: 25, y: 24 },
        { id: "f_chair", kind: "chair", room_id: "home", x: 74, y: 20 },
        { id: "f_table", kind: "table", room_id: "home", x: 39, y: 45 },
        { id: "f_lamp", kind: "floor_lamp", room_id: "home", x: 12, y: 78 },
        { id: "f_desk", kind: "desk", room_id: "home", x: 65, y: 76 },
        { id: "f_bed", kind: "bed", room_id: "kitchen", x: 70, y: 35 },
        { id: "f_dining", kind: "dining_table", room_id: "kitchen", x: 51, y: 77 },
      ];
      s.apartment.furniture_sizes = { sofa: [42, 24], chair: [22, 22], table: [31, 26], floor_lamp: [14, 14], desk: [32, 19], bed: [28, 42], dining_table: [34, 25] };
      s.apartment.rotations = { f_bed: 90, f_desk: 90, f_sofa: 180 };
      s.apartment.residents = [
        { id: "p_casual", kind: "person_casual", name: "Min", current_room_id: "home", activity: "rest", x: 85, y: 70, color: "#6c92b8", player: { bond: 0, can_interact: true } },
        { id: "p_cozy", kind: "person_cozy", name: "Sora", current_room_id: "home", activity: "read", comfort: "cold", x: 74, y: 34, furniture_id: "f_chair", color: "#d57a62", player: { bond: 0, can_interact: true } },
        { id: "p_glasses", kind: "person_glasses", name: "Joon", current_room_id: "home", activity: "sit", x: 25, y: 28, furniture_id: "f_sofa", color: "#5ea49c", player: { bond: 0, can_interact: true } },
        { id: "r_cat", kind: "cat", name: "Nabi", current_room_id: "home", activity: "play", x: 52, y: 74, color: "#e5a365", player: { bond: 0, can_interact: true } },
        { id: "r_dog", kind: "dog", name: "Bori", current_room_id: "home", activity: "rest", x: 18, y: 72, color: "#c98b55", player: { bond: 0, can_interact: true } },
        { id: "r_shiba", kind: "dog_shiba", name: "Mochi", current_room_id: "kitchen", activity: "rest", x: 25, y: 72, color: "#d89252", player: { bond: 0, can_interact: true } },
        { id: "r_fox", kind: "fox", name: "Kitsune", current_room_id: "kitchen", activity: "play", x: 58, y: 74, color: "#d97343", player: { bond: 0, can_interact: true } },
        { id: "r_robot", kind: "robot", name: "Beeps", current_room_id: "kitchen", activity: "sit", x: 45, y: 70, furniture_id: "f_dining", color: "#6bb7d8", player: { bond: 0, can_interact: true } },
      ];
      Object.assign(window.fixture.state, s);
      window.fixture.publish();
    });

    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      const groups = d?.renderer?.residentGroups;
      return groups && ["p_casual", "p_cozy", "p_glasses", "r_cat", "r_dog", "r_shiba", "r_fox", "r_robot"]
        .every((id) => Boolean(groups.get(id)?.group?.userData?.rig));
    }, null, { timeout: 15000 });

    const info = await page.evaluate(() => {
      const d = document.querySelector("homelife-panel").diorama;
      const summary = {};
      for (const [id, entry] of d.renderer.residentGroups) {
        let meshes = 0;
        entry.group.traverse((o) => { if (o.isMesh) meshes++; });
        summary[id] = {
          eyes: entry.group.userData.rig?.eyes?.length ?? 0,
          legs: entry.group.userData.rig?.legs?.length ?? 0,
          outfit: entry.group.userData.rig.outfit,
          book: Boolean(entry.group.userData.rig?.book),
          meshes,
          clay: entry.group.children.some((part) => part.isSkinnedMesh && part.material.vertexColors),
        };
      }
      return summary;
    });

    assert.equal(info.p_casual.eyes, 2);
    assert.equal(info.p_casual.legs, 2);
    // Humans and pets are one skinned clay body plus a few face parts (props such as books add more).
    for (const id of ["p_casual", "p_cozy", "p_glasses", "r_cat", "r_dog", "r_shiba", "r_fox"]) {
      assert.equal(info[id].clay, true, id);
      assert.ok(info[id].meshes >= 5 && info[id].meshes <= 24, `${id}: ${info[id].meshes}`);
    }
    assert.equal(info.p_cozy.book, true);
    assert.equal(info.p_cozy.outfit, "coat");
    assert.equal(info.r_shiba.legs, 4);
    assert.equal(info.r_fox.legs, 4);
    assert.equal(info.r_robot.legs, 2);

    await page.evaluate(() => {
      const residents = window.fixture.state.apartment.residents;
      Object.assign(residents.find(({ id }) => id === "p_casual"), {
        current_room_id: "kitchen", activity: "sleep", furniture_id: "f_bed", furniture_kind: "bed", x: 40, y: 62,
      });
      Object.assign(residents.find(({ id }) => id === "p_cozy"), {
        furniture_id: "f_desk", furniture_kind: "desk", x: 45, y: 48,
      });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const groups = document.querySelector("homelife-panel").diorama.renderer.residentGroups;
      return groups.get("p_casual").sleeping && ![...groups.values()].some((entry) => entry.walk);
    });
    const positions = await page.evaluate(async () => {
      const { Vector3, Box3 } = await import("/vendor/three.module.min.js");
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const position = (resident, furniture) => {
        const { group } = renderer.residentGroups.get(resident);
        const model = renderer.furnitureGroups.get(furniture).group;
        return group.position.clone().sub(model.position).toArray();
      };
      const bed = renderer.residentGroups.get("p_casual").group;
      const visibleBounds = new Box3();
      bed.updateMatrixWorld(true);
      bed.traverse((node) => {
        if (node.isMesh && node.material.visible && !node.userData.ignoreSleepBounds) visibleBounds.union(new Box3().setFromObject(node, true));
      });
      return {
        outfit: bed.userData.rig.outfit,
        sleepingHeight: visibleBounds.min.y,
        sleepingCenter: visibleBounds.getCenter(new Vector3()).sub(renderer.furnitureGroups.get("f_bed").group.position).toArray(),
        headDirection: new Vector3(0, 1, 0).applyQuaternion(bed.quaternion).toArray(),
        sofa: position("p_glasses", "f_sofa"),
        dining: position("r_robot", "f_dining"),
        desk: position("p_cozy", "f_desk"),
      };
    });
    assert.equal(positions.outfit, "pajamas");
    assert.ok(positions.sleepingHeight > 0.28 && positions.sleepingHeight < 0.30, JSON.stringify(positions));
    assert.ok(Math.abs(positions.sleepingCenter[0]) < 0.03 && Math.abs(positions.sleepingCenter[2]) < 0.05, JSON.stringify(positions));
    assert.ok(positions.headDirection[0] > 0.98 && positions.headDirection[1] > 0.1, JSON.stringify(positions));
    assert.ok(positions.sofa[0] < -0.18 && positions.sofa[1] > 0.10, JSON.stringify(positions));
    assert.ok(positions.dining[0] > 0.34 && positions.dining[1] > 0.10, JSON.stringify(positions));
    assert.ok(positions.desk[0] < -0.35 && positions.desk[1] < 0.03, JSON.stringify(positions));
    // Two residents share the sofa on different seats; the first keeps the single-seat spot.
    await page.evaluate(() => {
      const residents = window.fixture.state.apartment.residents;
      Object.assign(residents.find(({ id }) => id === "p_glasses"), { seat_index: 0 });
      residents.push({
        id: "p_guest", kind: "person_casual", name: "Guest", current_room_id: "home", activity: "tv", furniture_id: "f_sofa",
        furniture_kind: "sofa", x: 25, y: 28, seat_index: 1, color: "#6c92b8", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const groups = document.querySelector("homelife-panel").diorama.renderer.residentGroups;
      return groups.get("p_guest")?.furnitureId === "f_sofa" && ![...groups.values()].some((entry) => entry.walk);
    });
    const seats = await page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const sofa = renderer.furnitureGroups.get("f_sofa").group;
      const at = (id) => renderer.residentGroups.get(id).group.position.clone().sub(sofa.position).toArray();
      return { first: at("p_glasses"), second: at("p_guest") };
    });
    assert.ok(seats.first[0] < -0.18 && Math.abs(seats.first[0] + seats.second[0]) < 1e-6, JSON.stringify(seats));
    assert.ok(Math.abs(seats.first[0] - seats.second[0]) > 0.3 && Math.abs(seats.first[1] - seats.second[1]) < 1e-6, JSON.stringify(seats));
    // A resident at a computer sits on its stool facing the monitor, and the screen follows the mode.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      // Clear the walkways around the new computer.
      state.furniture = state.furniture.filter(({ id }) => !["f_table", "f_chair"].includes(id));
      state.furniture.push({ id: "f_pc", kind: "computer", room_id: "home", x: 50, y: 50 });
      state.furniture_sizes.computer = [30, 18];
      Object.assign(state.residents.find(({ id }) => id === "p_guest"), {
        activity: "computer", computer_mode: "game", furniture_id: "f_pc", furniture_kind: "computer", x: 50, y: 50, seat_index: null,
      });
      window.fixture.publish();
    });
    const screenState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const pc = renderer.furnitureGroups.get("f_pc")?.group;
      const layers = [];
      pc?.traverse((node) => { if (node.name?.startsWith("screen_") && node.visible) layers.push(node.name); });
      const guest = renderer.residentGroups.get("p_guest");
      return { layers, furnitureId: guest?.furnitureId, walking: Boolean(guest?.walk), sitting: guest?.sitting, mode: guest?.computerMode };
    });
    await page.waitForFunction(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const guest = renderer.residentGroups.get("p_guest");
      return guest?.furnitureId === "f_pc" && !guest.walk;
    });
    let screen = await screenState();
    assert.deepEqual(screen.layers, ["screen_game"], JSON.stringify(screen));
    assert.ok(screen.sitting && screen.mode === "game", JSON.stringify(screen));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest").computer_mode = "video";
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest")?.computerMode === "video");
    screen = await screenState();
    assert.deepEqual(screen.layers, ["screen_video"], JSON.stringify(screen));
    await page.evaluate(() => {
      Object.assign(window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest"), { activity: "rest", furniture_id: null, furniture_kind: null, computer_mode: null });
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest")?.computerMode === null);
    assert.deepEqual((await screenState()).layers, ["screen_off"]);
    // Coffee: brewing shows the cup and steam on the machine, then the cup is carried and sipped in hand.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_cm", kind: "coffee_machine", room_id: "home", x: 72, y: 22 });
      state.furniture_sizes.coffee_machine = [16, 14];
      Object.assign(state.residents.find(({ id }) => id === "p_guest"), {
        activity: "coffee", coffee_stage: "brew", furniture_id: "f_cm", furniture_kind: "coffee_machine", x: 72, y: 36, seat_index: null,
      });
      window.fixture.publish();
    });
    const coffeeState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const machine = renderer.furnitureGroups.get("f_cm")?.group.getObjectByName("tabletop");
      const hiddenFx = [];
      const walkFx = (node) => {
        if (node.userData?.glbModel) return;
        if (node.isGroup && node !== machine) hiddenFx.push(node.visible);
        for (const child of node.children ?? []) walkFx(child);
      };
      if (machine) walkFx(machine);
      const guest = renderer.residentGroups.get("p_guest");
      return { fx: hiddenFx, stage: guest?.coffeeStage, walking: Boolean(guest?.walk), sitting: guest?.sitting, furnitureId: guest?.furnitureId, prop: guest?.group.userData.rig.prop?.visible ?? null, propParts: guest?.group.userData.rig.prop?.children.length ?? 0 };
    });
    await page.waitForFunction(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest");
      return guest?.coffeeStage === "brew" && !guest.walk;
    });
    let coffee = await coffeeState();
    assert.deepEqual(coffee.fx, [true, true], JSON.stringify(coffee));
    assert.equal(coffee.prop, null, "nothing in hand while the coffee brews");
    assert.equal(coffee.sitting, false);
    await page.evaluate(() => {
      Object.assign(window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest"), {
        coffee_stage: "sip", furniture_id: "f_sofa", furniture_kind: "sofa", x: 35, y: 24, seat_index: 1,
      });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest");
      return guest?.coffeeStage === "sip" && guest.furnitureId === "f_sofa" && !guest.walk;
    });
    coffee = await coffeeState();
    assert.deepEqual(coffee.fx, [false, false], JSON.stringify(coffee));
    assert.ok(coffee.sitting && coffee.prop === true && coffee.propParts === 1, JSON.stringify(coffee));
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer
      .residentGroups.get("p_guest").group.userData.rig.prop.children[0].userData.glbVisual);
    const drink = await page.evaluate(async () => {
      const { applyCharacterMotion } = await import("/character-motion.js");
      const { group } = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest");
      const { rig } = group.userData, cup = rig.prop;
      const point = (node, xyz) => group.worldToLocal(node.localToWorld(group.position.clone().fromArray(xyz)));
      return [[1.2], [2.06], [2.06, "greet"], [2.06], [3.6]].map(([time, reaction]) => {
        applyCharacterMotion(rig, { activity: "coffee", coffeeStage: "sip", sitting: true, time, reaction });
        const rim = point(cup, cup.userData.contacts.rim);
        const mouth = point(rig.head, rig.head.userData.contacts.mouth);
        const axis = point(cup, [0, 1, 0]).sub(point(cup, [0, 0, 0]));
        return { gap: mouth.distanceTo(rim), tilt: Math.atan2(-axis.z, axis.y),
          held: cup.parent === rig.hands[1] && cup.children[0].children.length === 1 };
      });
    });
    assert.ok(drink.every(frame => frame.held));
    assert.ok(drink[0].gap > 0.012 && Math.abs(drink[0].tilt) < 0.01);
    for (const i of [1, 3]) assert.ok(drink[i].gap < 0.01185 && drink[i].tilt > 0.43);
    for (const i of [2, 4]) assert.ok(Math.abs(drink[i].tilt) < 0.01);
    // Armchair: a dozing sitter stays upright under a blanket; a reader leans back without one.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_ac", kind: "armchair", room_id: "home", x: 30, y: 80 });
      state.furniture_sizes.armchair = [26, 24];
      Object.assign(state.residents.find(({ id }) => id === "p_guest"), {
        activity: "nap", furniture_id: "f_ac", furniture_kind: "armchair", x: 30, y: 80, seat_index: null,
      });
      window.fixture.publish();
    });
    const armchairState = () => page.evaluate(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest");
      const blanket = guest?.group.userData.rig.blanket;
      return { furnitureId: guest?.furnitureId, walking: Boolean(guest?.walk), sitting: guest?.sitting, sleeping: guest?.sleeping, reclined: guest?.reclined, blanket: blanket ? blanket.visible : null, tilt: guest?.group.rotation.x };
    });
    await page.waitForFunction(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest");
      return guest?.furnitureId === "f_ac" && !guest.walk;
    });
    let armchair = await armchairState();
    assert.ok(armchair.sitting && !armchair.sleeping && armchair.reclined && armchair.blanket === true && armchair.tilt === 0, JSON.stringify(armchair));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest").activity = "read";
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest")?.activity === "read");
    armchair = await armchairState();
    assert.ok(armchair.sitting && armchair.reclined && armchair.blanket === null, JSON.stringify(armchair));
    // Mirror: the resident stands in front of the glass facing it; the brush is in hand only while brushing.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_mr", kind: "full_length_mirror", room_id: "home", x: 10, y: 44 });
      state.furniture_sizes.full_length_mirror = [12, 6];
      Object.assign(state.residents.find(({ id }) => id === "p_guest"), {
        activity: "mirror", mirror_step: "brush", furniture_id: "f_mr", furniture_kind: "full_length_mirror", x: 10, y: 58, seat_index: null,
      });
      window.fixture.publish();
    });
    const mirrorState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const guest = renderer.residentGroups.get("p_guest");
      const mirror = renderer.furnitureGroups.get("f_mr")?.group;
      const rig = guest?.group.userData.rig;
      const toward = mirror ? Math.atan2(mirror.position.x - guest.group.position.x, mirror.position.z - guest.group.position.z) : null;
      const delta = toward === null ? null : Math.abs(Math.atan2(Math.sin(guest.group.rotation.y - toward), Math.cos(guest.group.rotation.y - toward)));
      const y = (node) => { node.updateWorldMatrix(true, false); return node.getWorldPosition(node.position.clone()).y; };
      return { step: guest?.mirrorStep, furnitureId: guest?.furnitureId, walking: Boolean(guest?.walk), sitting: guest?.sitting, prop: rig?.prop ? rig.prop.visible : null, armRaise: rig?.arms[1].rotation.x, handUp: rig ? y(rig.hands[1]) > y(rig.arms[1]) : null, headYaw: rig?.head.rotation.y, facingError: delta };
    });
    await page.waitForFunction(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest");
      return guest?.mirrorStep === "brush" && guest.furnitureId === "f_mr" && !guest.walk;
    });
    let mirror = await mirrorState();
    assert.ok(!mirror.sitting && mirror.prop === true && mirror.handUp && mirror.facingError < 0.2, JSON.stringify(mirror));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest").mirror_step = "turn";
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest")?.mirrorStep === "turn");
    mirror = await mirrorState();
    assert.ok(mirror.prop === null && mirror.armRaise > -1, JSON.stringify(mirror));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest").mirror_step = "straighten";
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest")?.mirrorStep === "straighten");
    mirror = await mirrorState();
    assert.ok(mirror.prop === null && !mirror.sitting && mirror.furnitureId === "f_mr", JSON.stringify(mirror));
    await page.evaluate(() => {
      Object.assign(window.fixture.state.apartment.residents.find(({ id }) => id === "p_guest"), { activity: "rest", furniture_id: null, furniture_kind: null });
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_guest")?.activity === "rest");
    // Washbasin: the resident stands in front of the bowl facing it; the tap runs while washing,
    // the toothbrush and the towel are in hand only for their own steps.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_wb", kind: "washbasin", room_id: "home", x: 92, y: 8 });
      state.furniture_sizes.washbasin = [16, 12];
      state.residents.push({
        id: "p_washer", kind: "person_casual", name: "Dae", current_room_id: "home", activity: "wash", wash_step: "face",
        furniture_id: "f_wb", furniture_kind: "washbasin", x: 92, y: 24, seat_index: null, color: "#6c92b8", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    const washState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const guest = renderer.residentGroups.get("p_washer");
      const basin = renderer.furnitureGroups.get("f_wb")?.group;
      const rig = guest?.group.userData.rig;
      const toward = basin ? Math.atan2(basin.position.x - guest.group.position.x, basin.position.z - guest.group.position.z) : null;
      const delta = toward === null ? null : Math.abs(Math.atan2(Math.sin(guest.group.rotation.y - toward), Math.cos(guest.group.rotation.y - toward)));
      const hands = rig.hands.map(hand => guest.group.worldToLocal(hand.getWorldPosition(guest.group.position.clone())));
      const water = basin?.children.find((node) => node.isGroup && node.children.length === 3);
      return { step: guest?.washStep, furnitureId: guest?.furnitureId, walking: Boolean(guest?.walk), sitting: guest?.sitting, prop: rig?.prop ? rig.prop.visible : null, headPitch: rig ? rig.head.rotation.x + (rig.spine?.rotation.x ?? 0) : null, armRaise: rig?.arms[0].rotation.x, running: water?.visible ?? null, turn: delta, hands };
    });
    const showWashStep = async (step) => {
      await page.evaluate((next) => {
        window.fixture.state.apartment.residents.find(({ id }) => id === "p_washer").wash_step = next;
        window.fixture.publish();
      }, step);
      await page.waitForFunction((next) => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_washer")?.washStep === next, step);
      return washState();
    };
    await page.waitForFunction(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_washer");
      return guest?.washStep === "face" && guest.furnitureId === "f_wb" && !guest.walk;
    });
    let wash = await washState();
    assert.ok(!wash.sitting && wash.prop === null && wash.running === true && wash.armRaise < -1.8 && wash.headPitch > 0.4 && wash.turn <= Math.PI / 6 + 1e-6, JSON.stringify(wash));
    wash = await showWashStep("teeth");
    assert.ok(wash.prop === true && wash.running === true && wash.turn <= Math.PI / 6 + 1e-6, JSON.stringify(wash));
    wash = await showWashStep("dry");
    assert.ok(wash.prop === true && wash.running === false && !wash.sitting && wash.furnitureId === "f_wb", JSON.stringify(wash));
    wash = await showWashStep("hands");
    assert.ok(wash.prop === null && wash.running === true && wash.hands.every(hand => Math.abs(hand.y - 0.217) < 0.015 && hand.z > 0), JSON.stringify(wash));
    await page.evaluate(() => {
      Object.assign(window.fixture.state.apartment.residents.find(({ id }) => id === "p_washer"), { activity: "rest", wash_step: null, furniture_id: null, furniture_kind: null });
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_washer")?.activity === "rest");
    assert.equal(await page.evaluate(() => {
      const basin = document.querySelector("homelife-panel").diorama.renderer.furnitureGroups.get("f_wb")?.group;
      return basin?.children.find((node) => node.isGroup && node.children.length === 3)?.visible;
    }), false, "the tap is off again once nobody washes");
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "p_washer");
      state.furniture = state.furniture.filter(({ id }) => id !== "f_wb");
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("p_washer"));
    // The resident hides on arrival and reappears outside with a towel.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.spaces.push({ id: "shower_room", kind: "bathroom", x: 7, y: 0, width: 3, height: 3, lit: true });
      state.furniture.push({ id: "f_shower", kind: "shower_booth", room_id: "shower_room", x: 50, y: 35 });
      state.furniture_sizes.shower_booth = [24, 24];
      state.residents.push({ id: "p_shower", kind: "person_casual", name: "Dae", current_room_id: "shower_room", activity: "shower", shower_step: "shower", furniture_id: "f_shower", furniture_kind: "shower_booth", x: 92, y: 24, seat_index: null, color: "#6c92b8", player: { bond: 0, can_interact: true } });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const scene = document.querySelector("homelife-panel").diorama.renderer;
      const info = scene.residentGroups.get("p_shower");
      return info?.showerStep === "shower" && info.furnitureId === "f_shower" && !info.walk && !info.group.visible;
    });
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "p_shower").shower_step = "dry";
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_shower");
      return info?.showerStep === "dry" && !info.walk && info.group.visible && info.group.userData.rig.prop?.visible;
    });
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "p_shower");
      state.furniture = state.furniture.filter(({ id }) => id !== "f_shower");
      state.spaces = state.spaces.filter(({ id }) => id !== "shower_room");
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("p_shower"));
    // Toilet: private use is followed by a flush and hand washing outside.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.spaces.push({ id: "toilet_room", kind: "bathroom", x: 7, y: 0, width: 4, height: 4, lit: true });
      state.furniture.push({ id: "f_toilet", kind: "toilet", room_id: "toilet_room", x: 30, y: 30 }, { id: "f_toilet_basin", kind: "washbasin", room_id: "toilet_room", x: 72, y: 36 });
      state.furniture_sizes.toilet = [24, 24]; state.furniture_sizes.washbasin = [16, 12];
      state.residents.push({ id: "p_toilet", kind: "person_casual", name: "Dae", current_room_id: "toilet_room", activity: "toilet", toilet_step: "use", furniture_id: "f_toilet", furniture_kind: "toilet", x: 30, y: 30, seat_index: null, color: "#6c92b8", player: { bond: 0, can_interact: true } });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_toilet");
      return info?.toiletStep === "use" && !info.walk && !info.group.visible && info.toiletUsed;
    });
    await page.evaluate(() => { window.fixture.state.apartment.residents.find(({id}) => id === "p_toilet").toilet_step = "flush"; window.fixture.publish(); });
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_toilet");
      return info?.toiletStep === "flush" && !info.group.visible && info.toiletFlushed;
    });
    await page.evaluate(() => {
      Object.assign(window.fixture.state.apartment.residents.find(({id}) => id === "p_toilet"), {toilet_step: "hands", furniture_id: "f_toilet_basin", furniture_kind: "washbasin"});
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const info = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_toilet");
      return info?.toiletStep === "hands" && !info.walk && info.group.visible && info.furnitureId === "f_toilet_basin";
    });
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({id}) => id !== "p_toilet");
      state.furniture = state.furniture.filter(({id}) => !["f_toilet", "f_toilet_basin"].includes(id));
      state.spaces = state.spaces.filter(({id}) => id !== "toilet_room");
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("p_toilet"));
    // Pet bowl: the food follows the saved level live, the cat eats with its head down, a person pours from a bag.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_bowl", kind: "pet_bowl", room_id: "home", x: 86, y: 46 });
      state.furniture_sizes.pet_bowl = [10, 8];
      state.bowls = { f_bowl: 80 };
      state.residents.push({
        id: "r_eater", kind: "dog", name: "Bori", current_room_id: "home", activity: "eat_bowl", furniture_id: "f_bowl",
        furniture_kind: "pet_bowl", x: 86, y: 58, seat_index: null, color: "#c98b55", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    const bowlState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const bowl = renderer.furnitureGroups.get("f_bowl")?.group;
      let food = bowl?.userData?.glbRoles?.movable?.food ?? null;
      if (!food) bowl?.traverse((node) => { if (node.isMesh && node.material.color.getHexString() === "a2663a") food = node; });
      const info = (id) => renderer.residentGroups.get(id);
      const facing = (id) => {
        const body = info(id)?.group;
        if (!bowl || !body) return null;
        const toward = Math.atan2(bowl.position.x - body.position.x, bowl.position.z - body.position.z);
        return Math.abs(Math.atan2(Math.sin(body.rotation.y - toward), Math.cos(body.rotation.y - toward)));
      };
      const rig = (id) => info(id)?.group.userData.rig;
      return {
        food: food ? { visible: food.visible, height: food.scale.y } : null,
        dog: { furnitureId: info("r_eater")?.furnitureId, walking: Boolean(info("r_eater")?.walk), headDown: rig("r_eater")?.petPose.head.rotation.x, headY: rig("r_eater")?.petPose.head.position.y, facing: facing("r_eater") },
        pourer: { furnitureId: info("p_pourer")?.furnitureId, walking: Boolean(info("p_pourer")?.walk), prop: rig("p_pourer")?.prop ? { visible: rig("p_pourer").prop.visible, tilt: rig("p_pourer").prop.userData.parts.bag.rotation.x } : null, facing: facing("p_pourer") },
      };
    });
    await page.waitForFunction(() => {
      const cat = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("r_eater");
      return cat?.activity === "eat_bowl" && cat.furnitureId === "f_bowl" && !cat.walk;
    });
    let bowl = await bowlState();
    assert.ok(bowl.food?.visible && bowl.dog.headDown > 0.8 && bowl.dog.headY < 0.15 && bowl.dog.facing < 0.35, JSON.stringify(bowl));
    const eightyPercent = bowl.food.height;
    // The level drops without any rebuild of the room or the resident: only the mound shrinks.
    await page.evaluate(() => { window.fixture.state.apartment.bowls = { f_bowl: 20 }; window.fixture.publish(); });
    await page.waitForFunction((height) => {
      const bowlGroup = document.querySelector("homelife-panel").diorama.renderer.furnitureGroups.get("f_bowl")?.group;
      let food = bowlGroup?.userData?.glbRoles?.movable?.food ?? null;
      if (!food) bowlGroup?.traverse((node) => { if (node.isMesh && node.material.color.getHexString() === "a2663a") food = node; });
      return food && food.scale.y < height * 0.6;
    }, eightyPercent);
    await page.evaluate(() => { window.fixture.state.apartment.bowls = { f_bowl: 0 }; window.fixture.publish(); });
    await page.waitForFunction(() => {
      const bowlGroup = document.querySelector("homelife-panel").diorama.renderer.furnitureGroups.get("f_bowl")?.group;
      let food = bowlGroup?.userData?.glbRoles?.movable?.food ?? null;
      if (!food) bowlGroup?.traverse((node) => { if (node.isMesh && node.material.color.getHexString() === "a2663a") food = node; });
      return food && !food.visible;
    });
    // A person fills the empty bowl from a bag, leaning over it; the cat has gone off to rest.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "r_eater");
      state.residents.push({
        id: "p_pourer", kind: "person_casual", name: "Pourer", current_room_id: "home", activity: "refill_bowl", furniture_id: "f_bowl",
        furniture_kind: "pet_bowl", x: 86, y: 58, seat_index: null, color: "#6c92b8", player: { bond: 0, can_interact: true },
      });
      state.bowls = {};
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const guest = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("p_pourer");
      return guest?.activity === "refill_bowl" && guest.furnitureId === "f_bowl" && !guest.walk;
    });
    bowl = await bowlState();
    assert.ok(bowl.food?.visible && bowl.food.height > eightyPercent, JSON.stringify(bowl));
    assert.ok(bowl.pourer.prop?.visible && bowl.pourer.prop.tilt > 0.6 && bowl.pourer.facing < 0.35, JSON.stringify(bowl));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "p_pourer");
      state.furniture = state.furniture.filter(({ id }) => id !== "f_bowl");
      state.bowls = {};
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("p_pourer"));
    // Pet bed: the cat circles on the cushion, curls up in the middle of it, then stretches.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_petbed", kind: "pet_bed", room_id: "home", x: 86, y: 56 });
      state.furniture_sizes.pet_bed = [14, 14];
      state.residents.push({
        id: "r_sleeper", kind: "cat", name: "Nabi", current_room_id: "home", activity: "sleep", furniture_id: "f_petbed",
        furniture_kind: "pet_bed", pet_bed_step: "circle", x: 86, y: 56, seat_index: null, color: "#c9a27a", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    const bedState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const bed = renderer.furnitureGroups.get("f_petbed")?.group;
      const info = renderer.residentGroups.get("r_sleeper");
      const rig = info?.group.userData.rig;
      return info && bed ? {
        step: info.petBedStep, sleeping: info.sleeping, walking: Boolean(info.walk), furnitureId: info.furnitureId,
        offset: Math.hypot(info.group.position.x - bed.position.x, info.group.position.z - bed.position.z),
        height: info.group.position.y, bedY: bed.position.y,
        bodyYaw: rig.petPose.body.rotation.y, bodyPitch: rig.petPose.body.rotation.x, headY: rig.petPose.head.position.y, frontLeg: rig.legs[0].rotation.x,
      } : null;
    });
    const waitForStep = (step) => page.waitForFunction((wanted) => {
      const sleeper = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("r_sleeper");
      return sleeper?.petBedStep === wanted && sleeper.furnitureId === "f_petbed" && !sleeper.walk;
    }, step);
    await waitForStep("circle");
    let petBed = await bedState();
    assert.ok(!petBed.sleeping && petBed.offset < 0.08 && Math.abs(petBed.bodyYaw) > 0.3, JSON.stringify(petBed));
    await page.evaluate(() => {
      const sleeper = window.fixture.state.apartment.residents.find(({ id }) => id === "r_sleeper");
      sleeper.pet_bed_step = "curl";
      window.fixture.publish();
    });
    await waitForStep("curl");
    const curled = await bedState();
    assert.ok(curled.sleeping && curled.offset < 0.12 && curled.headY < 0.15 && curled.bodyYaw === 0, JSON.stringify(curled));
    await page.evaluate(() => {
      const sleeper = window.fixture.state.apartment.residents.find(({ id }) => id === "r_sleeper");
      Object.assign(sleeper, { activity: "rest", pet_bed_step: "stretch" });
      window.fixture.publish();
    });
    await waitForStep("stretch");
    const stretched = await bedState();
    assert.ok(!stretched.sleeping && stretched.bodyPitch > 0.25 && stretched.frontLeg < -0.8 && stretched.offset < 0.12, JSON.stringify(stretched));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "r_sleeper");
      state.furniture = state.furniture.filter(({ id }) => id !== "f_petbed");
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("r_sleeper"));
    // Cat tree: the cat stands on the middle platform climbing, on the top one perching, and back down.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_tree", kind: "cat_tree", room_id: "home", x: 86, y: 56 });
      state.furniture_sizes.cat_tree = [12, 12];
      state.residents.push({
        id: "r_climber", kind: "cat", name: "Nabi", current_room_id: "home", activity: "play", furniture_id: "f_tree",
        furniture_kind: "cat_tree", cat_tree_step: "climb", x: 86, y: 56, seat_index: null, color: "#c9a27a", player: { bond: 0, can_interact: true },
      });
      window.fixture.publish();
    });
    const treeState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const tree = renderer.furnitureGroups.get("f_tree")?.group;
      const info = renderer.residentGroups.get("r_climber");
      const rig = info?.group.userData.rig;
      return info && tree ? {
        step: info.catTreeStep, walking: Boolean(info.walk), furnitureId: info.furnitureId,
        offset: Math.hypot(info.group.position.x - tree.position.x, info.group.position.z - tree.position.z),
        height: info.group.position.y - tree.position.y,
        bodyPitch: rig.petPose.body.rotation.x, headYaw: rig.petPose.head.rotation.y, headPitch: rig.petPose.head.rotation.x,
      } : null;
    });
    const waitForTreeStep = (step) => page.waitForFunction((wanted) => {
      const climber = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("r_climber");
      return climber?.catTreeStep === wanted && climber.furnitureId === "f_tree" && !climber.walk;
    }, step);
    await waitForTreeStep("climb");
    const climbing = await treeState();
    assert.ok(climbing.offset < 0.3 && climbing.height > 0.3 && climbing.height < 0.75 && climbing.bodyPitch < -0.3, JSON.stringify(climbing));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "r_climber").cat_tree_step = "perch";
      window.fixture.publish();
    });
    await waitForTreeStep("perch");
    const perched = await treeState();
    assert.ok(perched.height > climbing.height + 0.25 && perched.height > 0.7 && Math.abs(perched.headYaw) > 0.4, JSON.stringify(perched));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.find(({ id }) => id === "r_climber").cat_tree_step = "descend";
      window.fixture.publish();
    });
    await waitForTreeStep("descend");
    const descending = await treeState();
    assert.ok(descending.height < perched.height - 0.25 && descending.bodyPitch > 0.4 && descending.headPitch > 0.7, JSON.stringify(descending));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "r_climber");
      state.furniture = state.furniture.filter(({ id }) => id !== "f_tree");
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("r_climber"));
    // Toy ball: a person throws, a dog chases and brings it back; alone it nudges the ball.
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_ball", kind: "pet_ball", room_id: "home", x: 80, y: 30 });
      state.furniture_sizes.pet_ball = [6, 6];
      const base = { current_room_id: "home", activity: "play", furniture_id: "f_ball", furniture_kind: "pet_ball", seat_index: null, player: { bond: 0, can_interact: true } };
      state.residents.push(
        { ...base, id: "r_thrower", kind: "person_casual", name: "Thrower", color: "#6c92b8", x: 80, y: 30, ball_step: "throw", ball_partner_id: "r_fetcher" },
        { ...base, id: "r_fetcher", kind: "dog", name: "Bori", color: "#c98b55", x: 80, y: 30, ball_step: "chase", ball_partner_id: "r_thrower" },
      );
      window.fixture.publish();
    });
    const ballState = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const ball = renderer.furnitureGroups.get("f_ball")?.group;
      const thrower = renderer.residentGroups.get("r_thrower");
      const dog = renderer.residentGroups.get("r_fetcher");
      if (!ball || !thrower || !dog) return null;
      const world = ball.userData.ballMesh.getWorldPosition(new ball.position.constructor());
      return {
        ball: { y: world.y, toDog: Math.hypot(world.x - dog.group.position.x, world.z - dog.group.position.z), toHand: Math.hypot(world.x - thrower.group.position.x, world.z - thrower.group.position.z) },
        arm: thrower.group.userData.rig.arms[1].rotation.x, headPitch: dog.group.userData.rig.petPose.head.rotation.x, headY: dog.group.userData.rig.petPose.head.position.y,
        apart: Math.hypot(thrower.group.position.x - dog.group.position.x, thrower.group.position.z - dog.group.position.z),
      };
    });
    const waitForBall = (thrower, dog) => page.waitForFunction(([a, b]) => {
      const { residentGroups } = document.querySelector("homelife-panel").diorama.renderer;
      const person = residentGroups.get("r_thrower");
      const pet = residentGroups.get("r_fetcher");
      return person?.ballStep === a && pet?.ballStep === b && !person.walk && !pet.walk;
    }, [thrower, dog]);
    await waitForBall("throw", "chase");
    const thrown = await ballState();
    assert.ok(thrown.arm < -1.5 && thrown.apart > 0.5, JSON.stringify(thrown));
    await page.evaluate(() => {
      const residents = window.fixture.state.apartment.residents;
      Object.assign(residents.find(({ id }) => id === "r_thrower"), { ball_step: "wait" });
      Object.assign(residents.find(({ id }) => id === "r_fetcher"), { ball_step: "fetch" });
      window.fixture.publish();
    });
    await waitForBall("wait", "fetch");
    const fetched = await ballState();
    assert.ok(fetched.ball.toDog < 0.4 && fetched.ball.y > 0.1 && fetched.ball.y < 0.3 && fetched.headPitch < 0, JSON.stringify(fetched));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "r_thrower");
      Object.assign(state.residents.find(({ id }) => id === "r_fetcher"), { ball_step: "roll", ball_partner_id: null });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const { residentGroups } = document.querySelector("homelife-panel").diorama.renderer;
      return !residentGroups.has("r_thrower") && residentGroups.get("r_fetcher")?.ballStep === "roll" && !residentGroups.get("r_fetcher").walk;
    });
    const rolled = await page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const dog = renderer.residentGroups.get("r_fetcher");
      return { headPitch: dog.group.userData.rig.petPose.head.rotation.x, ballY: renderer.furnitureGroups.get("f_ball").group.userData.ballMesh.position.y };
    });
    assert.ok(rolled.headPitch > 0.4 && rolled.ballY < 0.1, JSON.stringify(rolled));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.residents = state.residents.filter(({ id }) => id !== "r_fetcher");
      state.furniture = state.furniture.filter(({ id }) => id !== "f_ball");
      window.fixture.publish();
    });
    await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("r_fetcher"));
    // A reader keeps the book and pose until the viewer ends the interaction.
    const panel = page.locator("homelife-panel");
    await panel.locator('.resident-portrait[data-resident-id="p_cozy"]').click();
    await page.evaluate(() => {
      const members = window.fixture.state.apartment.residents;
      Object.assign(members.find((m) => m.id === "p_cozy"), {
        activity: "sweep", furniture_id: null, furniture_kind: null, x: 86, y: 59,
      });
      members.find((m) => m.id === "p_glasses").activity = "nap";
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      return renderer.residentGroups.get("p_glasses").sleeping;
    });
    assert.ok(await page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      return renderer.residentFocus?.id === "p_cozy" &&
        renderer.residentGroups.get("p_cozy").group.userData.rig.book?.visible;
    }));
    await panel.locator('[data-diorama-action="close-resident"]').click();
    await page.waitForFunction(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const info = renderer.residentGroups.get("p_cozy");
      return !renderer.residentFocus && info.activity === "sweep" && info.group.userData.rig.prop?.visible;
    });
    const sweep = await page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const info = renderer.residentGroups.get("p_cozy");
      const floorPosition = () => info.group.position.clone().setY(0);
      const start = floorPosition();
      info.cleaning.delay = 0;
      renderer.render(1000, 0.1, true);
      const moved = floorPosition().distanceTo(start);
      renderer.focusResident("p_cozy", () => {});
      const paused = floorPosition();
      renderer.render(1100, 0.1, true);
      const still = paused.distanceTo(floorPosition());
      const visible = info.group.userData.rig.prop.visible;
      renderer.focusResident(null);
      renderer.render(1200, 0.1, true);
      return { moved, still, visible, resumed: paused.distanceTo(floorPosition()) };
    });
    assert.ok(sweep.visible && sweep.moved > 0 && sweep.still === 0 && sweep.resumed > 0, JSON.stringify(sweep));
    assert.deepEqual(charAssetRequests, []);
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a window's curtain is chosen in the editor and each layer moves on its own", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.stack || error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.firstFrameRendered);
    await page.evaluate(() => {
      window.fixture.state.apartment.openings = [
        { id: "op_win", room_id: "home", side: "north", offset: 1, kind: "window" },
      ];
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.openingGroups?.has("op_win"));

    await page.evaluate(() => {
      const panel = document.querySelector("homelife-panel");
      panel.diorama.setEditing(true);
      panel.diorama.selectRoom("home", undefined, undefined, "op_win");
    });
    const form = page.locator("homelife-panel .window-shade-form");
    await page.locator("homelife-panel .object-details > summary").click();
    await form.locator('select[name="type"]').selectOption("double");
    await form.locator('button[type="submit"]').click();
    await page.waitForFunction(() => window.fixture.calls.some(
      (call) => call.type === "homelife/set_window_shade" && call.shade === "double" && call.opening_id === "op_win"));
    await form.locator(".window-shade-part").waitFor();
    assert.deepEqual(await form.locator('select[name="part"] option').evaluateAll((items) => items.map((item) => item.value)),
      ["", "sheer", "blackout"]);

    // A layer is part of the same selection: the section stays open and its button works it.
    await page.evaluate(() => {
      window.fixture.state.apartment.bindings["shade:op_win:sheer"] = { name: "Sheer", state: "open", domain: "cover", entity_id: "cover.sheer" };
      window.fixture.publish();
    });
    await form.locator('select[name="part"]').selectOption("sheer");
    assert.equal(await page.locator("homelife-panel .object-details").evaluate((el) => el.open), true);
    await page.locator('homelife-panel [data-diorama-action="toggle-linked"]').click();
    await page.waitForFunction(() => window.fixture.calls.some((call) => call.type === "homelife/toggle_object"));
    assert.deepEqual(await page.evaluate(() => window.fixture.calls.filter((call) => call.type === "homelife/toggle_object")
      .map((call) => [call.target_type, call.target_id])), [["shade", "op_win:sheer"]]);

    const widths = () => page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer
      .openingGroups.get("op_win").group.getObjectsByProperty("name", "shade-panel").map((mesh) => mesh.scale.x));
    const open = await widths();
    assert.equal(open.length, 4);
    await page.evaluate(() => {
      window.fixture.state.apartment.openings[0].shade.layers.blackout.position = 0;
      window.fixture.publish();
    });
    await page.waitForFunction((width) => document.querySelector("homelife-panel").diorama.renderer
      .openingGroups.get("op_win").group.getObjectsByProperty("name", "shade-panel")[2].scale.x > width, open[2]);
    const half = await widths();
    assert.deepEqual(half.slice(0, 2), open.slice(0, 2));
    await page.screenshot({ path: process.env.SHADE_SHOT || "/dev/null", type: "png" });

    await form.locator('select[name="type"]').selectOption("blinds");
    await form.locator('button[type="submit"]').click();
    // The linked sheer would be lost, so it asks first.
    await page.locator('homelife-panel .confirm-dialog button:not([data-diorama-action="confirm-cancel"])').click();
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer
      .openingGroups.get("op_win").group.getObjectByName("shade-slat"));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("room dragging previews placement and applies or cancels it", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-action="edit-mode"]').click();
    await panel.locator('#edit-tab-rooms').click();
    await panel.locator('[data-diorama-action="create-room"]').click();
    assert.equal(await panel.locator('.room-details').isVisible(), false);
    assert.equal(await panel.locator('.plan-navigation').isVisible(), false);
    assert.equal(await panel.locator('.remove-room').isVisible(), false);
    const projectRoomCoordinates = (from, to) => page.evaluate(async ({ from, to }) => {
      const { Vector3 } = await import('/vendor/three.module.min.js');
      const d = document.querySelector('homelife-panel').diorama;
      const scene = d.renderer, rect = d.canvas.getBoundingClientRect();
      const point = (x, y) => {
        const v = new Vector3(x - scene.worldOrigin.cx, 0, y - scene.worldOrigin.cz).project(scene.camera);
        return { x: rect.left + (v.x + 1) * rect.width / 2, y: rect.top + (1 - v.y) * rect.height / 2 };
      };
      return { from: point(...from), to: point(...to) };
    }, { from, to });
    const coords = await projectRoomCoordinates([1.5, 1.5], [1.5, -1.5]);
    await page.mouse.move(coords.from.x, coords.from.y);
    await page.mouse.down();
    await page.mouse.move(coords.to.x, coords.to.y, { steps: 8 });
    await page.mouse.up();
    const preview = await page.evaluate(() => document.querySelector('homelife-panel').diorama.preview);
    assert.equal(preview.y, -3);
    await page.keyboard.press("Escape");
    assert.equal(await panel.locator(".plan-add-room").isVisible(), false);
    assert.deepEqual(await windowCalls(page, 'homelife/add_space'), []);
    await panel.locator('[data-diorama-action="create-room"]').click();
    await page.evaluate(({ from }) => {
      const canvas = document.querySelector("homelife-panel").diorama.canvas;
      for (const [type, x, y] of [
        ["pointerdown", from.x, from.y],
        ["pointermove", -1000, from.y + 200],
        ["pointerup", -1000, from.y + 200],
      ]) {
        canvas.dispatchEvent(new PointerEvent(type, { pointerId: 9, clientX: x, clientY: y }));
      }
    }, coords);
    const apply = panel.locator('.plan-add-room button[type="submit"]');
    assert.equal(await apply.isDisabled(), true);
    await page.mouse.move(coords.from.x, coords.from.y);
    await page.mouse.down();
    await page.mouse.move(coords.to.x, coords.to.y, { steps: 8 });
    await page.mouse.up();
    await apply.click();
    const calls = await windowCalls(page, 'homelife/add_space');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].side, 'north');
    assert.equal(calls[0].offset, 0);
    await apply.waitFor({ state: "hidden" });
    await panel.locator('#diorama-room option[value="new-room"]').waitFor({ state: "attached" });
    const move = await projectRoomCoordinates([4, 1.5], [-1, 1.5]);
    await page.mouse.move(move.from.x, move.from.y);
    await page.mouse.down();
    await page.mouse.move(move.to.x, move.to.y, { steps: 8 });
    await page.mouse.up();
    const moves = async () => (await windowCalls(page, "homelife/move_space")).filter((call) => !call.dry_run);
    assert.deepEqual(await moves(), []);
    await apply.click();
    assert.deepEqual(await moves(), [
      { type: "homelife/move_space", room_id: "kitchen", anchor: "home", side: "west", offset: 0,
        expected_x: 3, expected_y: 0, target_x: -2, target_y: 0 },
    ]);
    await apply.waitFor({ state: "hidden" });
    // The first room moves too; what the server says would go is told before it is applied.
    await page.evaluate(() => {
      window.fixture.moveAnswer = { cut_off: [], lost_openings: [], lost_doors: [{ x: 0, y: 1.5, axis: "vertical", rooms: ["home", "kitchen"] }] };
    });
    // The first room is between the other two here, so moving it would cut one off.
    await panel.locator('#diorama-room').selectOption("home");
    assert.equal(await panel.locator('[data-diorama-action="move-space"]').isDisabled(), true);
    assert.match(await panel.locator(".move-room-reason").textContent(), /would cut off/);
    await panel.locator('#diorama-room').selectOption("kitchen");
    await panel.locator('[data-diorama-action="move-space"]').click();
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.preview?.lost?.length === 1);
    assert.match(await panel.locator(".room-preview-status").textContent(), /Applying removes: the door between/);
    await page.evaluate(() => { window.fixture.moveAnswer = { error: "room_move_cuts_off", cut_off: ["kitchen"], lost_doors: [], lost_openings: [] }; });
    await panel.locator('[data-diorama-action="offset-up"]').evaluate((button) => button.click());
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.preview?.occupied);
    assert.match(await panel.locator(".room-preview-status").textContent(), /would cut off/);
    assert.equal(await apply.isDisabled(), true);
    await page.keyboard.press("Escape");
    await panel.locator('#diorama-room').selectOption("new-room");
    assert.equal(await panel.locator(".move-room-reason").textContent(), "");
    await page.evaluate(() => {
      const d = document.querySelector("homelife-panel").diorama;
      d.world.doors = d.world.doors.filter((door) => !door.rooms.includes("kitchen") || !door.rooms.includes("home"));
      d.world.spaces = d.world.spaces.filter((space) => space.id !== "kitchen");
      d.selectRoom("home");
    });
    assert.equal(await panel.locator('[data-diorama-action="move-space"]').isDisabled(), false);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("object add catalog and placement exclude editing controls", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-action="edit-mode"]').click();
    assert.equal(await panel.locator('.furniture-picker').isVisible(), false);
    await panel.locator('.object-add-entry').click();
    assert.equal(await panel.locator('.furniture-picker').isVisible(), true);
    assert.equal(await panel.locator('.object-inspector').isVisible(), false);
    assert.equal(await panel.locator('.room-lighting').isVisible(), false);
    await panel.locator('.furniture-option').first().click();
    assert.equal(await panel.locator('.plan-placement').isVisible(), true);
    assert.equal(await panel.locator('.furniture-picker').isVisible(), false);
    assert.equal(await panel.locator('.object-add-back').isVisible(), false);
    await page.keyboard.press('Escape');
    assert.equal(await panel.locator('.furniture-picker').isVisible(), true);
    assert.equal(await panel.locator('.plan-placement').isVisible(), false);
    await page.keyboard.press("Escape");
    assert.equal(await panel.locator('.furniture-picker').isVisible(), false);
    assert.equal(await panel.locator('.object-add-entry').isVisible(), true);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

poseTest("a robot vacuum leaves its dock while the bound vacuum cleans and returns when it docks", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_vac", kind: "robot_vacuum", room_id: "home", x: 20, y: 20 });
      state.furniture_sizes.robot_vacuum = [14, 14];
      state.bindings["furniture:f_vac"] = { entity_id: "vacuum.robot", domain: "vacuum", name: "Robot", state: "cleaning", last_changed: 100, changed_age: 4 };
      window.fixture.publish();
    });
    const away = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const ctl = renderer.furnitureGroups.get("f_vac")?.group.userData.robotVacuum;
      if (!ctl) return null;
      const dock = renderer.furnitureGroups.get("f_vac").group.position;
      const body = ctl.body.getWorldPosition(new ctl.body.position.constructor());
      return { distance: Math.hypot(body.x - dock.x, body.z - dock.z), moving: renderer.robotVacuumMoving };
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.furnitureGroups.get("f_vac")?.group.userData.robotVacuum?.mode === "cleaning");
    await page.waitForTimeout(4500);
    const cleaning = await away();
    assert.ok(cleaning.distance > 0.3 && cleaning.moving, JSON.stringify(cleaning));
    await page.evaluate(() => {
      window.fixture.state.apartment.bindings["furniture:f_vac"] = { entity_id: "vacuum.robot", domain: "vacuum", name: "Robot", state: "docked", last_changed: 200, changed_age: 0 };
      window.fixture.publish();
    });
    // It drives home rather than appearing there.
    assert.ok((await away()).distance > 0.2, "still on its way");
    await page.waitForFunction(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const ctl = renderer.furnitureGroups.get("f_vac")?.group.userData.robotVacuum;
      const dock = renderer.furnitureGroups.get("f_vac").group.position;
      const body = ctl.body.getWorldPosition(new ctl.body.position.constructor());
      return Math.hypot(body.x - dock.x, body.z - dock.z) < 0.02 && !renderer.robotVacuumMoving;
    }, null, { timeout: 30000 });
    const docked = await away();
    assert.ok(docked.distance < 0.02 && !docked.moving, JSON.stringify(docked));

    // Later in the same clean it is in the next room, reached through the door.
    await page.evaluate(async () => {
      const { planCleaning, poseAt } = await import("/scene/robot-vacuum-path.js");
      const world = window.fixture.state.apartment, plan = planCleaning(world, "f_vac"), pose = {};
      let age = 0;
      while (age < plan.preamble && !(poseAt(plan, age, pose).x > 3.8 && pose.cleaning)) age += 1;
      document.querySelector("homelife-panel").diorama.renderer.robotVacuumMemory.delete("f_vac");
      world.bindings["furniture:f_vac"] = { entity_id: "vacuum.robot", domain: "vacuum", name: "Robot", state: "cleaning", last_changed: 300, changed_age: age, actions: ["start", "pause", "return"], clean_rooms: null };
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const body = renderer.furnitureGroups.get("f_vac").group.userData.robotVacuum.body;
      return body.getWorldPosition(new body.position.constructor()).x + renderer.worldOrigin.cx > 3.3;
    });
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/kitchen.png` });

    // The controls sit beside the link of the selected vacuum and send one checked command.
    await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.setEditing(true);
      view.selectRoom("home");
      view.itemId = "f_vac";
      view.refresh();
      view.find(".object-details").open = true;
    });
    const control = (name) => page.locator(`homelife-panel [data-vacuum-action="${name}"]`);
    await control("pause").waitFor();
    assert.equal(await control("start").isDisabled(), true);
    if (process.env.SHOT) { await control("pause").scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOT}/controls.png` }); }
    await control("pause").click();
    assert.deepEqual(await page.evaluate(() => window.fixture.calls.filter(({ type }) => type === "homelife/control_vacuum")),
      [{ type: "homelife/control_vacuum", item_id: "f_vac", entity_id: "vacuum.robot", control: "pause" }]);
    await page.evaluate(() => {
      window.fixture.state.apartment.bindings["furniture:f_vac"].actions = ["start"];
      window.fixture.publish();
    });
    await control("pause").waitFor({ state: "hidden" });
    assert.equal(await control("start").isVisible(), true);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

poseTest("a dog follows a cleaning robot vacuum and a cat keeps away from it between server updates", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture = [{ id: "f_vac", kind: "robot_vacuum", room_id: "home", x: 20, y: 20 }];
      state.furniture_sizes.robot_vacuum = [14, 14];
      state.bindings = { "furniture:f_vac": { entity_id: "vacuum.robot", domain: "vacuum", name: "Robot", state: "cleaning", last_changed: 100, changed_age: 4 } };
      const base = { current_room_id: "home", color: "#99cbe4", player: { bond: 0, can_interact: true } };
      state.residents = [
        { ...base, id: "dog9", name: "Dog", kind: "dog", activity: "chase_vacuum", furniture_id: "f_vac", furniture_kind: "robot_vacuum", x: 20, y: 34 },
        { ...base, id: "cat9", name: "Cat", kind: "cat", activity: "flee_vacuum", furniture_id: null, furniture_kind: null, x: 85, y: 85 },
      ];
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("dog9")?.vacuumPet === "chase");
    // One published state; everything after this is the scene on its own. The robot follows the
    // wall clock, but a frame moves a pet by 0.1 s at most, so a slow software renderer would
    // leave the dog behind. Step both clocks together, without drawing: 12 s in 0.1 s frames.
    const samples = await page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      const ctl = renderer.furnitureGroups.get("f_vac").group.userData.robotVacuum;
      const { body } = ctl;
      const out = [];
      const wallNow = Date.now;
      const gl = renderer.renderer;
      const draw = gl.render;
      const start = performance.now();
      let elapsed = 0;
      // ``changed_age``: it had been cleaning for 4 s when the state was published.
      Date.now = () => ctl.startMs + 4000 + elapsed;
      gl.render = () => {};
      try {
        for (let i = 0; i < 24; i++) {
          for (let step = 0; step < 5; step++) {
            elapsed += 100;
            renderer.render(start + elapsed, 0.1, true);
          }
          const robot = body.getWorldPosition(new body.position.constructor());
          const gap = (id) => { const p = renderer.residentGroups.get(id).group.position; return Math.hypot(p.x - robot.x, p.z - robot.z); };
          out.push({ x: robot.x, z: robot.z, dog: gap("dog9"), cat: gap("cat9") });
        }
      } finally {
        Date.now = wallNow;
        gl.render = draw;
      }
      return out;
    });
    const settled = samples.slice(6);
    const driven = Math.max(...settled.map((s) => Math.hypot(s.x - settled[0].x, s.z - settled[0].z)));
    assert.ok(driven > 1, `the robot drove ${driven}`);
    assert.ok(settled.every((s) => s.dog < 1.5), JSON.stringify(settled));
    assert.ok(settled.every((s) => s.cat > 0.4), JSON.stringify(settled));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

poseTest("the panel and card place residents at their leisure objects and release them on removal", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture = [];
      world.residents = [];
      for (const [kind, x, species, action, response] of [
        ["cat_wand", 30, "cat", "wave", "pounce"],
        ["dog_cushion", 70, "dog_husky", "stroke", "nuzzle"],
      ]) {
        world.furniture.push({ id: kind, room_id: "home", kind, x, y: 50 });
        world.furniture_sizes[kind] = kind === "cat_wand" ? [12, 12] : [14, 14];
        world.rotations[kind] = 90;
        const base = { current_room_id: "home", activity: "play", furniture_id: kind, furniture_kind: kind,
          x, y: 50, color: "#99cbe4", player: { bond: 0, can_interact: true } };
        world.residents.push(
          { ...base, id: action, name: action, kind: "person_casual", pet_step: action, pet_partner_id: response },
          { ...base, id: response, name: response, kind: species, pet_step: response, pet_partner_id: action });
      }
      window.fixture.publish();
    });
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
      const group = renderer.residentGroups;
      const cat = group.get("pounce");
      const dog = group.get("nuzzle");
      return cat && dog && cat.group.userData.rig.playing && !dog.sleeping
        && dog.group.userData.rig.petPose.head.rotation.z > .1
        && group.get("stroke").group.userData.rig.arms[1].rotation.x < -1.5
        && renderer.furnitureGroups.get("cat_wand").group.userData.wand.position.y > .2;
    }));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents = [];
      window.fixture.publish();
    });
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
      renderer.furnitureGroups.get("cat_wand").group.userData.wand.position.y === .035));
    const scenes = [
      [
        ["dog_cushion", [14, 14], "dog_shiba", "play"],
        ["scratching_post", [12, 12], "cat", "play", {"cat_prop_step":"scratch"}],
        ["cardboard_box", [14, 14], "cat", "play", {"cat_prop_step":"peek"}],
      ],
      [
        ["dumbbells", [12, 12], "person_active", "play", {"exercise_step":"lift"}],
        ["treadmill", [14, 20], "person_active", "play", {"exercise_step":"run"}],
        ["exercise_mat", [18, 12], "person_casual", "play", {"exercise_step":"yoga"}],
      ],
      [
        ["piano", [20, 10], "person_active", "play", {"household_step":"piano"}],
        ["guitar", [10, 10], "person_casual", "play", {"household_step":"guitar"}],
        ["easel", [14, 10], "person_relaxed", "play", {"household_step":"paint"}],
      ],
      [
        ["aquarium", [18, 10], "person_active", "play", {"household_step":"feed_fish"}],
        ["planter_box", [18, 12], "person_casual", "play", {"household_step":"water"}],
      ],
      [
        ["vacuum_stand", [10, 8], "person_active", "rest", {household_step:"clean_floor"}],
        ["laundry_basket", [10, 10], "person_casual", "rest", {household_step:"collect"}],
        ["washer", [16, 16], "person_relaxed", "rest", {household_step:"load"}],
      ],
      [
        ["drying_rack", [18, 10], "person_active", "rest", {household_step:"hang"}],
        ["wardrobe", [18, 12], "person_casual", "rest", {household_step:"store"}],
      ],
      [
        ["shoe_cabinet", [14, 8], "person_casual", "play", {"household_step":"shoes"}],
        ["trash_bin", [8, 8], "person_active", "play", {"household_step":"bag"}],
        ["turntable", [12, 10], "person_relaxed", "play", {"household_step":"music"}],
      ],
      [
        ["comic_shelf", [16, 10], "person_casual", "play", {"household_step":"comic"}],
        ["telescope", [12, 12], "person_active", "play", {"household_step":"stargaze"}],
        ["sewing_machine", [18, 12], "person_relaxed", "play", {"household_step":"sew"}],
      ],
      [
        ["camera", [16, 18], "person_casual", "play", {"household_step":"take_photo"}],
        ["headphone_stand", [10, 10], "person_active", "play", {"household_step":"headphones"}],
        ["ice_cream_freezer", [20, 14], "person_relaxed", "play", {"household_step":"ice_cream"}],
      ],
      [
        ["blender", [14, 12], "person_casual", "play", {"household_step":"blend"}],
        ["food_waste_bin", [8, 8], "person_active", "rest", {"household_step":"scrape_plate"}],
        ["ironing_board", [22, 10], "person_relaxed", "rest", {"household_step":"iron"}],
      ],
      [
        ["storage_box", [16, 12], "person_casual", "rest", {"household_step":"found_item"}],
        ["cleaning_cabinet", [16, 12], "person_active", "rest", {"household_step":"take_cloth"}],
        ["robot_vacuum", [14, 14], "person_relaxed", "rest", {"household_step":"take_dustbin"}],
        ["dresser", [25, 19], "person_active", "rest", {"household_step":"wipe","household_source_id":"cleaning_cabinet"}],
      ],
      [
        ["dog_chew", [10, 8], "dog_shiba", "play", {"pet_care_step":"toss"}],
        ["pet_feeder", [14, 14], "dog_husky", "eat_bowl", {"pet_care_step":"feed"}],
        ["litter_box", [18, 14], "cat", "play", {"pet_care_step":"cover"}],
      ],
      [
        ["litter_box", [18, 14], "person_casual", "rest", {"household_step":"scoop_litter"}],
        ["pet_brush", [8, 8], "cat", "play", {"pet_step":"brushed"}, ["person_active", "brush"]],
        ["leash_stand", [10, 10], "dog_shiba", "play", {"pet_step":"leash_sit"}, ["person_relaxed", "clip_leash"]],
      ],
    ];
    for (const batch of scenes) {
      await page.evaluate((batch) => {
        const world = window.fixture.state.apartment;
        world.furniture = [];
        world.residents = [];
        world.spaces[0].lit = true;
        for (const [index, [kind, size, species, activity, extra, partner]] of batch.entries()) {
          const x = index % 2 ? 73 : 25;
          const y = index < 2 ? 23 : 69;
          world.furniture.push({ id: kind, room_id: "home", kind, x, y });
          world.furniture_sizes[kind] = size;
          world.rotations[kind] = index % 2 ? 90 : 0;
          world.residents.push({ id: "user_" + kind, name: kind, kind: species, current_room_id: "home",
            activity, furniture_id: kind, furniture_kind: kind, x, y, color: "#99cbe4",
            player: { bond: 0, can_interact: true }, ...extra, ...(partner ? { pet_partner_id: "with_" + kind } : {}) });
          if (partner) world.residents.push({ id: "with_" + kind, name: kind, kind: partner[0], current_room_id: "home",
            activity: "play", furniture_id: kind, furniture_kind: kind, x, y, color: "#e4b199",
            player: { bond: 0, can_interact: true }, pet_step: partner[1], pet_partner_id: "user_" + kind });
        }
        window.fixture.publish();
      }, batch);
      await page.waitForFunction((batch) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
        batch.every(([kind]) => renderer.furnitureGroups.has(kind) && renderer.residentGroups.get("user_" + kind)?.furnitureId === kind)), batch);
      if (batch.some(([kind]) => kind === "dumbbells")) {
        await page.waitForFunction(() => {
          const renderer = document.querySelector("homelife-panel").diorama.renderer;
          const rig = renderer.residentGroups.get("user_dumbbells").group.userData.rig;
          return rig.weights?.length === 2 && rig.weights.every((weight, i) => weight.visible && weight.parent === rig.hands[i])
            && !renderer.furnitureGroups.get("dumbbells").group.userData.floorWeights.visible;
        });
      }
      if (batch.some(([kind]) => kind === "drying_rack")) {
        await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
          renderer.furnitureGroups.get("drying_rack").group.userData.towels.every(towel => towel.visible)));
      }
      if (batch.some(([kind]) => kind === "vacuum_stand")) {
        const clean = await page.evaluate(() => {
          const renderer = document.querySelector("homelife-panel").diorama.renderer;
          renderer.render(0, 0.016, false);
          const info = renderer.residentGroups.get("user_vacuum_stand");
          return info.cleaning?.path.length > 1 && info.group.userData.rig.prop?.visible
            && renderer.furnitureGroups.get("vacuum_stand").group.userData.tool.every(part => !part.visible);
        });
        assert.ok(clean);
      }
      if (batch.some(([kind]) => kind === "turntable")) {
        const motion = await page.evaluate(() => {
          const renderer = document.querySelector("homelife-panel").diorama.renderer;
          const record = renderer.furnitureGroups.get("turntable").group.userData.turntableDisc;
          const props = ["shoe_cabinet", "trash_bin"].map((kind) =>
            renderer.residentGroups.get("user_" + kind).group.userData.rig.prop);
          function frame(time, animate) {
            renderer.render(time, 0.016, animate);
            return { angle: record.rotation.y, held: props.every((prop) => prop?.visible) };
          }
          return [frame(1000, true), frame(1600, true), frame(2000, false), frame(2500, false)];
        });
        assert.notEqual(motion[0].angle, motion[1].angle);
        assert.equal(motion[2].angle, motion[3].angle);
        assert.ok(motion.some((frame) => frame.held));
      }
      if (batch.some(([kind]) => kind === "telescope")) {
        await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const data = (kind) => renderer.furnitureGroups.get(kind).group.userData.pastime;
          return !data("comic_shelf").book.visible && data("telescope").stars.visible && data("sewing_machine").cloth.visible
            && renderer.residentGroups.get("user_comic_shelf").group.userData.rig.prop?.visible;
        }));
      }
      if (batch.some(([kind]) => kind === "storage_box")) {
        await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const data = (kind) => renderer.furnitureGroups.get(kind).group.userData;
          const held = (kind) => Boolean(renderer.residentGroups.get("user_" + kind).group.userData.rig.prop?.visible);
          return !data("storage_box").upkeep.bear.visible && held("storage_box") && held("dresser") && !held("robot_vacuum")
            && !data("cleaning_cabinet").upkeep.cloth.visible && data("robot_vacuum").robotVacuum.flap.rotation.x < -1.5;
        }));
      }
      if (batch.some(([kind]) => kind === "pet_feeder")) {
        await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const data = (kind) => renderer.furnitureGroups.get(kind).group.userData.petCare;
          return data("dog_chew").chew.position.y > 0.3 && data("pet_feeder").food.visible && data("litter_box").mound.visible;
        }));
      }
      if (batch.some(([kind]) => kind === "pet_brush")) {
        await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const data = (kind) => renderer.furnitureGroups.get(kind).group.userData.petCare;
          const rig = (id) => renderer.residentGroups.get(id).group.userData.rig;
          return !data("litter_box").scoop.visible && rig("user_litter_box").prop?.visible
            && data("pet_brush").brush.position.distanceTo({ x: data("pet_brush").rest[0], y: data("pet_brush").rest[1], z: data("pet_brush").rest[2] }) > 0.1
            && data("leash_stand").grip.position.distanceTo(data("leash_stand").pegs[0]) > 0.1
            && rig("user_pet_brush").social === "brushed" && rig("user_leash_stand").social === "still";
        }));
      }
      const poses = await page.evaluate((batch) => {
        const renderer = document.querySelector("homelife-panel").diorama.renderer;
        return batch.map(([kind]) => {
          const info = renderer.residentGroups.get("user_" + kind);
          const { x, y, z } = info.group.position;
          return [kind, [x, y, z, info.finalRotation].every(Number.isFinite), info.sleeping, info.catTreeStep, info.activity];
        });
      }, batch);
      for (const [kind, finite, sleeping, step, activity] of poses) {
        assert.ok(finite, kind);
        const expected = batch.find(([id]) => id === kind)[4]?.household_step;
        if (expected) assert.equal(activity, "household_" + expected);
        if (kind === "shoe_cabinet") assert.equal(activity, "household_shoes");
        if (kind === "trash_bin") assert.equal(activity, "household_bag");
        if (kind === "treadmill") assert.equal(activity, "exercise_run");
        if (kind === "exercise_mat") assert.equal(activity, "exercise_yoga");
        if (kind === "dog_cushion") assert.equal(sleeping, true);
        if (kind === "scratching_post") assert.equal(step, "scratch");
        if (kind === "cardboard_box") assert.equal(step, "peek");
      }
      await page.evaluate(() => {
        const world = window.fixture.state.apartment;
        world.furniture = [];
        for (const member of world.residents) Object.assign(member, { activity: "rest", furniture_id: null, furniture_kind: null, cat_prop_step: null, exercise_step: null, household_step: null, pet_care_step: null, pet_step: null, pet_partner_id: null });
        window.fixture.publish();
      });
      await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
        !renderer.furnitureGroups.size && [...renderer.residentGroups.values()].every((entry) => !entry.furnitureId && !entry.group.userData.rig.weights)));
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("friends share the booth, a film, darts, a puzzle and karaoke on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    // Kind, the steps of the two, who holds something and what the object shows.
    for (const [kind, steps, held, shows] of [
      ["photo_booth", ["booth_pose", "booth_pose"], [true, true], "lights"],
      ["photo_booth", ["booth_heart", "booth_heart"], [true, true], "strip"],
      ["photo_booth", ["booth_print", "booth_look"], [true, false], "lights"],
      ["home_theater", ["popcorn_share", "popcorn_take"], [true, true], "title"],
      ["home_theater", ["movie", "movie"], [false, false], "movie"],
      ["home_theater", ["movie_scare", "movie_scare"], [false, false], "scare"],
      ["home_theater", ["movie_clap", "movie_clap"], [false, false], "end"],
      ["dartboard", ["dart_throw", "dart_watch"], [true, false], "0"],
      ["dartboard", ["lose", "win"], [false, false], "1"],
      ["karaoke", ["karaoke_sing", "karaoke_clap"], [true, false], "singing"],
      ["karaoke", ["karaoke_bow", "karaoke_bow"], [false, false], ""],
      ["puzzle_table", ["puzzle_sort", "puzzle_sort"], [false, false], "5"],
      ["puzzle_table", ["puzzle_find", "puzzle_place"], [true, true], "8"],
      ["puzzle_table", ["puzzle_done", "puzzle_done"], [false, false], "12"],
    ]) {
      await page.evaluate(({ kind, steps }) => {
        const world = window.fixture.state.apartment;
        const film = kind === "home_theater", seat = film ? "sofa" : kind;
        Object.assign(world.furniture_sizes, { dartboard: [24, 26], karaoke: [30, 24], puzzle_table: [34, 26], photo_booth: [32, 24], home_theater: [32, 12], sofa: [42, 24] });
        world.furniture = [{ id: seat, kind: seat, room_id: "home", x: 50, y: 40 }];
        if (film) world.furniture.push({ id: kind, kind, room_id: "home", x: 50, y: 85 });
        world.rotations[kind] = film ? 180 : 0;
        world.rotations.sofa = 0;
        world.residents = steps.map((step, i) => ({
          id: "friend" + i, name: "Friend " + i, kind: "person_casual", color: "#99cbe4", activity: "play",
          x: 50, y: 40, current_room_id: "home", shared_step: step, shared_id: kind, shared_peer_id: "friend" + (1 - i),
          furniture_id: seat, furniture_kind: seat, seat_index: i, tv_id: film ? kind : null,
          player: { bond: 0, can_interact: true },
        }));
        window.fixture.publish();
      }, { kind, steps });
      await page.waitForFunction(({ kind, steps, held, shows }) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const pair = steps.map((_, i) => renderer.residentGroups.get("friend" + i));
        if (!pair.every((r, i) => r && !r.walk && r.activity === "shared_" + steps[i] && r.sitting === ["home_theater", "puzzle_table"].includes(kind)
          && Boolean(r.group.userData.rig.prop?.visible) === held[i])) return false;
        if (pair[0].group.position.distanceTo(pair[1].group.position) < 0.25) return false;
        const { party, pastime: data } = renderer.furnitureGroups.get(kind).group.userData;
        if (party?.darts) return party.darts.every((dart) => dart.visible) && party.lamps.every((lamp, seat) => lamp.visible === (seat === Number(shows)));
        if (party?.song) return party.song.visible && party.notes.every((note) => note.visible === (shows === "singing"));
        if (party) return party.count === Number(shows);
        if (data.film) return Object.entries(data.film).every(([name, layer]) => layer.visible === (name === shows));
        return data.bulbs.visible && !data.flash.visible && data.strip.visible === (shows === "strip");
      }), { kind, steps, held, shows }, { timeout: 8000 });
    }
    // Everybody gets up: the puzzle waits as it was started and nothing stays in a hand.
    await page.evaluate(() => {
      for (const member of window.fixture.state.apartment.residents) Object.assign(member, { activity: "rest", furniture_id: null, furniture_kind: null,
        shared_step: null, shared_id: null, shared_peer_id: null, seat_index: null, tv_id: null });
      window.fixture.publish();
    });
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
      renderer.furnitureGroups.get("puzzle_table").group.userData.party.count === 5
        && [...renderer.residentGroups.values()].every((r) => !r.sharedStep && !r.group.userData.rig.prop)));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("shared tables and console games use separate seats on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    for (const [kind, activity, steps] of [
      ["dining_table", "snack", ["meal", "meal"]],
      ["tea_table", "drink", ["tea", "tea"]],
      ["board_game", "play", ["move", "think"]],
      ["game_console", "play", ["console", "console"]],
    ]) {
      await page.evaluate(({ kind, activity, steps }) => {
        const world = window.fixture.state.apartment;
        const game = kind === "game_console";
        const seat = game ? "sofa" : kind;
        Object.assign(world.furniture_sizes, { [kind]: [34, 26], sofa: [42, 24], tv: [30, 12], game_console: [12, 8] });
        world.furniture = [{ id: seat, kind: seat, room_id: "home", x: 50, y: 55 }];
        world.rotations[seat] = game ? 0 : 90;
        if (game) world.furniture.push({ id: kind, kind, room_id: "home", x: 15, y: 80 },
          { id: "tv", kind: "tv", room_id: "home", x: 50, y: 83 });
        world.residents = steps.map((step, i) => ({
          id: kind + i, name: "Player " + i, kind: "person_casual", color: "#99cbe4", activity,
          x: 50, y: 55, current_room_id: "home", shared_step: step, shared_id: kind, shared_peer_id: kind + (1 - i),
          furniture_id: seat, furniture_kind: seat, seat_index: i, tv_id: game ? "tv" : null,
          player: { bond: 0, can_interact: true },
        }));
        window.fixture.publish();
      }, { kind, activity, steps });
      await page.waitForFunction(({ kind, steps }) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const pair = steps.map((_, i) => renderer.residentGroups.get(kind + i));
        if (!pair.every((r, i) => r?.sitting && !r.walk && r.sharedStep === steps[i])) return false;
        if (pair[0].group.position.distanceTo(pair[1].group.position) < 0.25) return false;
        if (kind === "game_console") return renderer.furnitureGroups.get("tv").group.userData.game.visible && pair.every(r => r.group.userData.rig.prop?.visible);
        if (Math.cos(pair[0].finalRotation - pair[1].finalRotation) > -0.99) return false;
        if (kind === "board_game") return renderer.furnitureGroups.get(kind).group.userData.pawns[0].position.x === 0;
        return pair.every(r => r.group.userData.rig.prop?.visible);
      }), { kind, steps }, { timeout: 8000 });
      if (kind === "tea_table") {
        await page.evaluate(() => {
          for (const member of window.fixture.state.apartment.residents) Object.assign(member, { activity: "sit", shared_step: "clear" });
          window.fixture.publish();
        });
        await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
          [...renderer.residentGroups.values()].every(r => r.activity === "shared_clear" && r.group.userData.rig.prop?.visible)));
      }
      await page.evaluate(() => {
        const world = window.fixture.state.apartment;
        world.furniture = world.furniture.filter(item => item.kind === "tv");
        for (const member of world.residents) Object.assign(member, { activity: "rest", furniture_id: null, furniture_kind: null,
          shared_step: null, shared_id: null, shared_peer_id: null, seat_index: null, tv_id: null });
        window.fixture.publish();
      });
      await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
        !renderer.furnitureGroups.get("tv")?.group.userData.game.visible && [...renderer.residentGroups.values()].every(r => !r.sharedStep && !r.group.userData.rig.prop)));
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("kimjang shows its props and pair on panel and card and clears them away", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, { kimjang_mat: [34, 26], kimchi_fridge: [20, 18], dining_table: [34, 26] });
      world.furniture = [["kimjang_mat", 50, 70], ["kimchi_fridge", 82, 15], ["dining_table", 25, 20]].map(([kind, x, y]) => ({ id: kind, kind, room_id: "home", x, y }));
      window.show = (members) => {
        world.residents = members.map((member, i) => {
          const at = world.furniture.find(({ id }) => id === member.furniture_id);
          return { id: "maker" + i, name: "Maker " + i, kind: "person_casual", color: "#99cbe4", current_room_id: "home", activity: "play",
            x: at?.x ?? 50, y: at?.y ?? 45, furniture_kind: at?.kind ?? null, player: { bond: 0, can_interact: true },
            ...(member.shared_step ? { shared_id: "kimjang_mat", shared_peer_id: "maker" + (1 - i) } : {}), ...member };
        });
        window.fixture.publish();
      };
      window.both = (check) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const makers = [0, 1].map((i) => renderer.residentGroups.get("maker" + i));
        if (makers.some((maker) => maker?.walk || maker?.arrivalTurning)) return false;
        return check({ makers, rigs: makers.map((maker) => maker?.group.userData.rig), mat: renderer.furnitureGroups.get("kimjang_mat").group.userData.kimjang,
          fridge: renderer.furnitureGroups.get("kimchi_fridge").group.userData.kimjang });
      });
    });
    const show = (members) => page.evaluate((members) => window.show(members), members);
    const onMat = (...steps) => steps.map((step, seat_index) => ({ furniture_id: "kimjang_mat", seat_index, shared_step: "kimjang_" + step }));
    for (const [steps, prop] of [[["salt", "season"], "strainer"], [["rub", "rub"], "tub"], [["feed", "taste"], "tub"], [["pack", "pack"], "crate"]]) {
      await show(onMat(...steps));
      await page.waitForFunction(({ steps, prop }) => window.both(({ makers, rigs, mat }) => makers.every((maker, i) => maker?.sitting && maker.sharedStep === "kimjang_" + steps[i])
        && Math.cos(makers[0].finalRotation - makers[1].finalRotation) < -0.99 && mat.work.visible && mat[prop].visible
        && rigs.every((rig) => rig.knees.every((knee) => knee.rotation.x > 2))), { steps, prop }, { timeout: 8000 });
    }
    // One takes the box to the refrigerator; the other washes up.
    await show([{ furniture_id: "kimchi_fridge", seat_index: null, shared_step: "kimjang_store" }, onMat("tidy", "tidy")[1]]);
    await page.waitForFunction(() => window.both(({ makers, rigs, mat, fridge }) => makers[0]?.furnitureId === "kimchi_fridge" && makers[1]?.sitting
      && rigs[0].prop?.visible && !mat.crate.visible && mat.bowl.visible && fridge.drawer.position.z > 0.15), null, { timeout: 8000 });
    // Back to the usual: nothing on the mat, the drawer shut, empty and bare hands.
    await show([{ activity: "rest", furniture_id: null }, { activity: "rest", furniture_id: null, x: 25, y: 50 }]);
    await page.waitForFunction(() => window.both(({ makers, rigs, mat, fridge }) => makers.every((maker) => maker && !maker.sharedStep && !maker.sitting)
      && rigs.every((rig) => !rig.prop && rig.hands.every((hand) => !hand.children.length)) && !mat.work.visible && fridge.drawer.position.z === 0), null, { timeout: 8000 });
    await show([{ activity: "cook", meal_kind: "kimchi_fridge", furniture_id: "kimchi_fridge" }]);
    await page.waitForFunction(() => window.both(({ rigs, fridge }) => rigs[0]?.prop?.userData.tongs && fridge.drawer.position.z > 0.15), null, { timeout: 8000 });
    await show([{ activity: "snack", meal_kind: "kimchi_fridge", kimchi: true, furniture_id: "dining_table", seat_index: 0 }]);
    await page.waitForFunction(() => window.both(({ makers, rigs, fridge }) => makers[0]?.sitting && rigs[0].prop?.userData.side?.visible && fridge.drawer.position.z === 0), null, { timeout: 8000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("the pyeongsang shows its props and nap on panel and card and clears them away", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes.pyeongsang = [40, 30];
      world.furniture = [{ id: "bench", kind: "pyeongsang", room_id: "home", x: 50, y: 65 }];
      window.show = (steps) => {
        world.residents = [0, 1].map((i) => ({ id: "friend" + i, name: "Friend " + i, kind: "person_casual", color: "#99cbe4", current_room_id: "home",
          player: { bond: 0, can_interact: true }, ...(steps
            ? { activity: ["nap", "stretch"].includes(steps[i]) ? "rest" : "play", x: 50, y: 65, furniture_id: "bench", furniture_kind: "pyeongsang", seat_index: i,
              shared_step: "pyeongsang_" + steps[i], shared_id: "bench", shared_peer_id: "friend" + (1 - i) }
            : { activity: "rest", x: 30 + i * 40, y: 25, furniture_id: null }) }));
        window.fixture.publish();
      };
      window.both = (check) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const friends = [0, 1].map((i) => renderer.residentGroups.get("friend" + i));
        if (friends.some((friend) => !friend || friend.walk || friend.arrivalTurning)) return false;
        const bench = renderer.furnitureGroups.get("bench").group;
        return check({ friends, rigs: friends.map((friend) => friend.group.userData.rig), bench, data: bench.userData.pyeongsang });
      });
    });
    const show = (steps) => page.evaluate((steps) => window.show(steps), steps);
    for (const [steps, part] of [[["slice", "wait"], "melon"], [["eat", "eat"], "tray"], [["fan", "cool"], "tray"]]) {
      await show(steps);
      await page.waitForFunction(({ steps, part }) => window.both(({ friends, rigs, data }) => friends.every((friend, i) => friend.sitting && friend.sharedStep === "pyeongsang_" + steps[i])
        && Math.cos(friends[0].finalRotation - friends[1].finalRotation) < -0.99 && data.work.visible && data[part].visible && !data.pillow.visible
        && rigs.every((rig) => rig.knees.every((knee) => knee.rotation.x > 2))), { steps, part }, { timeout: 8000 });
    }
    // One lies down on the bench beside the friend, who fans on, and sits up again.
    await show(["nap", "lull"]);
    await page.waitForFunction(() => window.both(({ friends, rigs, bench, data }) => friends[0].sleeping && !friends[0].sitting && friends[0].furnitureId === "bench"
      && friends[0].group.rotation.x < -1 && friends[0].group.position.y > data.top && friends[1].sitting && rigs[1].prop?.visible && data.pillow.visible
      && Math.hypot(friends[0].group.position.x - bench.position.x, friends[0].group.position.z - bench.position.z) < 0.75), null, { timeout: 8000 });
    await show(["stretch", "tidy"]);
    await page.waitForFunction(() => window.both(({ friends, rigs, data }) => friends.every((friend) => friend.sitting && !friend.sleeping)
      && Math.abs(friends[0].group.rotation.x) < 0.01 && !data.tray.visible && rigs[1].prop?.visible), null, { timeout: 8000 });
    await show(null);
    await page.waitForFunction(() => window.both(({ friends, rigs, data }) => friends.every((friend) => !friend.sharedStep && !friend.sitting && !friend.sleeping)
      && rigs.every((rig) => !rig.prop) && !data.work.visible), null, { timeout: 8000 });
    // Called away in the middle of the nap.
    await show(["nap", "lull"]);
    await page.waitForFunction(() => window.both(({ friends }) => friends[0].sleeping), null, { timeout: 8000 });
    await show(null);
    await page.waitForFunction(() => window.both(({ friends, data }) => friends.every((friend) => !friend.sleeping && friend.group.position.y < 0.1) && !data.work.visible), null, { timeout: 8000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("the holidays show hanbok, the bow and the table on panel and card and end in everyday clothes", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes.holiday_table = [42, 34];
      world.furniture = [{ id: "table", kind: "holiday_table", room_id: "home", x: 50, y: 60 }];
      window.show = (steps) => {
        world.residents = [0, 1].map((i) => ({ id: "friend" + i, name: "Friend " + i, kind: i ? "person_cozy" : "person_casual", color: "#99cbe4", current_room_id: "home", comfort: "cold",
          player: { bond: 0, can_interact: true }, ...(steps
            ? { activity: "play", x: 50, y: 60, furniture_id: "table", furniture_kind: "holiday_table", seat_index: i, shared_step: steps[i], shared_id: "table", shared_peer_id: "friend" + (1 - i) }
            : { activity: "rest", x: 30 + i * 40, y: 25, furniture_id: null }) }));
        window.fixture.publish();
      };
      window.both = (check) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const friends = [0, 1].map((i) => renderer.residentGroups.get("friend" + i));
        if (friends.some((friend) => !friend || friend.walk || friend.arrivalTurning)) return false;
        return check({ friends, rigs: friends.map((friend) => friend.group.userData.rig), data: renderer.furnitureGroups.get("table").group.userData.holiday });
      });
    });
    const steps = [["seollal_bow", "seollal_receive"], ["seollal_thank", "seollal_give"], ["seollal_eat", "seollal_eat"], ["chuseok_fill", "chuseok_shape"],
      ["chuseok_laugh", "chuseok_show"], ["chuseok_feed", "chuseok_taste"], ["holiday_clear", "holiday_wipe"]];
    for (const pair of steps) {
      await page.evaluate((pair) => window.show(pair), pair);
      await page.waitForFunction((pair) => window.both(({ friends, rigs, data }) => friends.every((friend, i) => friend.sitting && friend.sharedStep === pair[i])
        && Math.cos(friends[0].finalRotation - friends[1].finalRotation) < -0.99 && rigs.every((rig) => rig.outfit === "hanbok" && rig.knees.every((knee) => knee.rotation.x > 2))
        && data.work.visible && (data.table.position.z === 0) === !["seollal_bow", "seollal_thank"].includes(pair[0])
        && (pair[0] !== "seollal_bow" || rigs[0].pelvis.rotation.x > 0.5)), pair, { timeout: 8000 });
    }
    await page.evaluate(() => window.show(null));
    await page.waitForFunction(() => window.both(({ friends, rigs, data }) => friends.every((friend) => !friend.sharedStep && !friend.sitting)
      && rigs.every((rig) => !rig.prop && rig.outfit === "coat") && !data.work.visible && data.table.position.z < 0), null, { timeout: 8000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a jar is opened, left open and covered again without building the room anew, also without motion", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const reducedMotion of ["reduce", "no-preference"]) {
      const page = await browser.newPage({ reducedMotion, viewport: { width: 720, height: 540 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
        && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
      await page.evaluate(() => {
        const world = window.fixture.state.apartment;
        world.furniture_sizes.jangdokdae = [30, 20];
        window.show = (step, open, x = 50, y = 45) => {
          world.furniture = [{ id: "jars", kind: "jangdokdae", room_id: "home", x: 50, y: 45, lid_open: open }];
          world.residents = [{ id: "keeper", name: "Keeper", kind: "person_casual", color: "#99cbe4", current_room_id: "home", activity: "rest",
            player: { bond: 0, can_interact: true }, x, y, ...(step ? { furniture_id: "jars", furniture_kind: "jangdokdae", household_step: step } : { furniture_id: null }) }];
          window.fixture.publish();
        };
        window.views = () => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].map(({ renderer }) => ({
          keeper: renderer.residentGroups.get("keeper"), model: renderer.furnitureGroups.get("jars")?.group }));
        // Where the lid is: 0 on the jar, 1 beside it.
        window.lid = (model) => { const { lid, shut, aside } = model.userData.jangdok; return lid.position.distanceTo(shut) / aside.distanceTo(shut); };
        // Shows a step and notes the lid in every frame until the keeper is there. It starts in the
        // same task as the step, so a slow machine cannot finish the walk before the first look.
        window.showAndWatch = (step, open) => {
          window.show(step, open);
          window.onTheWay = window.views().map(() => []);
          const look = () => {
            const walking = window.views().map(({ keeper, model }, i) => keeper.walk && window.onTheWay[i].push(window.lid(model)));
            if (walking.some(Boolean)) requestAnimationFrame(look);
          };
          look();
        };
        window.show(null, false, 80, 85);
      });
      const settled = (step, at, tool) => page.waitForFunction(([step, at, tool]) => window.views().every(({ keeper, model }) => model && keeper && !keeper.walk && !keeper.arrivalTurning
        && keeper.householdStep === step && Math.abs(window.lid(model) - at) < 0.001 && Boolean(keeper.group.userData.rig.prop?.visible) === tool), [step, at, tool], { timeout: 45000 });
      await settled(null, 0, false);
      await page.evaluate(() => { window.models = window.views().map(({ model }) => model); window.showAndWatch("check_jars", true); });
      await settled("check_jars", 1, true);
      // The lid waited for whoever was still on the way, on panel and card.
      const early = await page.evaluate(() => window.onTheWay);
      assert.ok(early.every((seen) => seen.length && seen.every((at) => at === 0)), JSON.stringify(early));
      await page.evaluate(() => window.show(null, true, 80, 85));
      await settled(null, 1, false);
      await page.evaluate(() => window.showAndWatch("cover_jars", false));
      await settled("cover_jars", 0, false);
      const waiting = await page.evaluate(() => window.onTheWay);
      assert.ok(waiting.every((seen) => seen.length && seen.every((at) => Math.abs(at - 1) < 1e-6)), JSON.stringify(waiting));
      assert.ok(await page.evaluate(() => window.views().every(({ model }, i) => model === window.models[i])), "the room was built again");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("stew and pork are cooked, shared and cleared away at the floor table, also alone and without motion", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const reducedMotion of ["reduce", "no-preference"]) {
      const page = await browser.newPage({ reducedMotion, viewport: { width: 720, height: 540 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
        && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
      await page.evaluate(() => {
        const world = window.fixture.state.apartment;
        world.furniture_sizes.floor_table = [40, 30];
        world.furniture = [{ id: "table", kind: "floor_table", room_id: "home", x: 50, y: 60 }];
        // The steps of one or two, or null for two who stand about.
        window.show = (steps) => {
          world.residents = (steps ?? [null, null]).map((step, i, all) => ({ id: "friend" + i, name: "Friend " + i, kind: i ? "person_cozy" : "person_casual", color: "#99cbe4", current_room_id: "home",
            player: { bond: 0, can_interact: true }, ...(step
              ? { activity: /eat|feed|taste/.test(step) ? "snack" : /^floor/.test(step) ? "sit" : "play", x: 50, y: 60, furniture_id: "table", furniture_kind: "floor_table", seat_index: i,
                shared_step: step, shared_id: "table", shared_peer_id: all.length > 1 ? "friend" + (1 - i) : null }
              : { activity: "rest", x: 30 + i * 40, y: 25, furniture_id: null }) }));
          window.fixture.publish();
        };
        window.settled = (steps) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const friends = (steps ?? [null, null]).map((_, i) => renderer.residentGroups.get("friend" + i));
          if (friends.some((friend) => !friend || friend.walk || friend.arrivalTurning)) return false;
          const data = renderer.furnitureGroups.get("table").group.userData.floorTable, rigs = friends.map((friend) => friend.group.userData.rig);
          if (!steps) return !data.work.visible && friends.every((friend) => !friend.sharedStep && !friend.sitting) && rigs.every((rig) => !rig.prop);
          const clearing = steps[0].startsWith("floor"), pork = steps[0].startsWith("pork");
          return data.work.visible && data.stew.visible === (!clearing && !pork) && data.grill.visible === (!clearing && pork)
            && data.flames.every((flame) => flame.visible !== clearing)
            && friends.every((friend, i) => friend.sitting && friend.sharedStep === steps[i] && rigs[i].knees.every((knee) => knee.rotation.x > 2)
              && Boolean(rigs[i].prop?.visible) === !/wait|taste/.test(steps[i].replace("pork_wait", "")))
            && (friends.length === 1 || Math.cos(friends[0].finalRotation - friends[1].finalRotation) < -0.99);
        });
      });
      const meals = [["stew_cook", "stew_wait"], ["stew_eat", "stew_eat"], ["floor_clear", "floor_wipe"], ["pork_grill", "pork_wait"], ["pork_feed", "pork_taste"], ["floor_clear", "floor_wipe"], null,
        ["stew_cook"], ["stew_eat"], ["pork_grill"], ["pork_eat"], ["floor_clear"], null];
      for (const [index, steps] of meals.entries()) {
        await page.evaluate((steps) => window.show(steps), steps);
        // Software rendering slows the walk both to and from the table on the two views.
        const timeout = !steps || !meals[index - 1] ? 45000 : 15000;
        await page.waitForFunction((steps) => window.settled(steps), steps, { timeout }).catch((error) => { throw new Error(`${reducedMotion} ${steps}: ${error.message}`); });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("birthday soup and a first birthday are celebrated, also alone and without motion", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const reducedMotion of ["reduce", "no-preference"]) {
      const page = await browser.newPage({ reducedMotion, viewport: { width: 720, height: 540 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
        && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
      await page.evaluate(() => {
        const world = window.fixture.state.apartment;
        world.furniture_sizes.dol_table = [40, 34];
        world.furniture = [{ id: "table", kind: "dol_table", room_id: "home", x: 50, y: 60 }];
        // The steps of one or two, or null for two who stand about.
        window.show = (steps) => {
          world.residents = (steps ?? [null, null]).map((step, i, all) => ({ id: "friend" + i, name: "Friend " + i, kind: i ? "person_cozy" : "person_casual", color: "#99cbe4", current_room_id: "home",
            player: { bond: 0, can_interact: true }, ...(step
              ? { activity: step === "birthday_soup" ? "snack" : "play", x: 50, y: 60, furniture_id: "table", furniture_kind: "dol_table", seat_index: i, shared_step: step, shared_id: "table",
                shared_peer_id: all.length > 1 ? "friend" + (1 - i) : null, ...(step.startsWith("dol") ? { dol_pick: "ball" } : {}) }
              : { activity: "rest", x: 30 + i * 40, y: 25, furniture_id: null }) }));
          window.fixture.publish();
        };
        window.settled = (steps) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const friends = (steps ?? [null, null]).map((_, i) => renderer.residentGroups.get("friend" + i));
          if (friends.some((friend) => !friend || friend.walk || friend.arrivalTurning)) return false;
          const data = renderer.furnitureGroups.get("table").group.userData.birthday, rigs = friends.map((friend) => friend.group.userData.rig);
          if (!steps) return !data.work.visible && friends.every((friend) => !friend.sharedStep && !friend.sitting) && rigs.every((rig) => !rig.prop && !rig.outfit);
          const first = steps[0].startsWith("dol"), clearing = /_(clear|wipe)$/.test(steps[0]);
          return data.work.visible && data.breakfast.visible === (!clearing && !first) && data.feast.visible === (!clearing && first)
            && rigs.every((rig) => (rig.outfit === "hanbok") === first)
            // The ball is in the hands or on the table.
            && (steps[0] !== "dol_raise" || (rigs[0].prop.userData.birthday.thing.visible && !data.things[4].visible))
            && friends.every((friend, i) => friend.sitting && friend.sharedStep === steps[i] && rigs[i].knees.every((knee) => knee.rotation.x > 2)
              && Boolean(rigs[i].prop?.visible) === !/wait|look|offer|cheer|clap|taste/.test(steps[i]))
            && (friends.length === 1 || Math.cos(friends[0].finalRotation - friends[1].finalRotation) < -0.99);
        });
      });
      const day = [["birthday_wait", "birthday_serve"], ["birthday_soup", "birthday_soup"], ["birthday_wipe", "birthday_clear"], null,
        ["dol_look", "dol_offer"], ["dol_pick", "dol_cheer"], ["dol_raise", "dol_clap"], ["dol_taste", "dol_feed"], ["dol_wipe", "dol_clear"], null,
        ["birthday_serve"], ["birthday_soup"], ["birthday_clear"], ["dol_look"], ["dol_pick"], ["dol_raise"], ["dol_eat"], ["dol_clear"], null];
      for (const [index, steps] of day.entries()) {
        await page.evaluate((steps) => window.show(steps), steps);
        // Software rendering slows the walk both to and from the table on the two views.
        const timeout = !steps || !day[index - 1] ? 45000 : 15000;
        await page.waitForFunction((steps) => window.settled(steps), steps, { timeout }).catch((error) => { throw new Error(`${reducedMotion} ${steps}: ${error.message}`); });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

// The evening cake, the tree and the presents share how they are shown: `day` is a list of steps for one
// or two, or null for two who stand about, and `check` tells whether the model fits the step.
async function seasonalDay({ kind, size, day, check, furniture = {} }) {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const reducedMotion of ["reduce", "no-preference"]) {
      const page = await browser.newPage({ reducedMotion, viewport: { width: 720, height: 540 } });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
        && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
      await page.evaluate(({ kind, size, furniture, source }) => {
        const world = window.fixture.state.apartment, check = (0, eval)(`(${source})`);
        world.furniture_sizes[kind] = size;
        window.show = (steps, extra = {}) => {
          world.furniture = [{ id: "table", kind, room_id: "home", x: 50, y: 60, ...furniture, ...extra }];
          world.residents = (steps ?? [null, null]).map((step, i, all) => ({ id: "friend" + i, name: "Friend " + i, kind: i ? "person_cozy" : "person_casual", color: "#99cbe4", current_room_id: "home",
            player: { bond: 0, can_interact: true }, ...(step
              ? { activity: step === "cake_eat" ? "snack" : "play", x: 50, y: 60, furniture_id: "table", furniture_kind: kind, seat_index: i, shared_step: step, shared_id: "table",
                shared_peer_id: all.length > 1 ? "friend" + (1 - i) : null, ...(step.startsWith("gift") ? { present: i ? "globe" : "bear" } : {}), ...(step.startsWith("frame") && !i ? { memory_recall: "first_snow" } : {}) }
              : { activity: "rest", x: 30 + i * 40, y: 25, furniture_id: null }) }));
          window.fixture.publish();
        };
        window.settled = (steps) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
          const friends = (steps ?? [null, null]).map((_, i) => renderer.residentGroups.get("friend" + i));
          if (friends.some((friend) => !friend || friend.walk || friend.arrivalTurning)) return false;
          const rigs = friends.map((friend) => friend.group.userData.rig), low = !["christmas_tree", "hammock", "photo_frame"].includes(kind);
          if (!friends.every((friend, i) => (friend.sharedStep ?? null) === (steps?.[i] ?? null) && Boolean(friend.sitting) === Boolean(steps && low))) return false;
          if (steps && low && !rigs.every((rig) => rig.knees.every((knee) => knee.rotation.x > 2))) return false;
          if (!steps && !rigs.every((rig) => !rig.prop)) return false;
          return check(renderer.furnitureGroups.get("table").group.userData, steps, rigs, friends);
        });
      }, { kind, size, furniture, source: check.toString() });
      for (const [index, entry] of day.entries()) {
        const { steps, extra } = Array.isArray(entry) || !entry ? { steps: entry } : entry;
        await page.evaluate(({ steps, extra }) => window.show(steps, extra), { steps, extra });
        // Software rendering slows the walk both to and from it on the two views.
        const timeout = !steps || !day[index - 1] || day[index - 1].extra ? 45000 : 20000;
        await page.waitForFunction((steps) => window.settled(steps), steps, { timeout }).catch((error) => { throw new Error(`${reducedMotion} ${kind} ${steps}: ${error.message}`); });
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
}

poseTest("the birthday cake is lit, blown out and eaten on panel and card, also alone", async () => {
  await seasonalDay({
    kind: "dol_table", size: [40, 34],
    day: [["cake_wait", "cake_light"], ["cake_blow", "cake_sing"], ["cake_eat", "cake_eat"], ["cake_wipe", "cake_clear"], null, ["cake_light"], ["cake_blow"], ["cake_eat"], ["cake_clear"]],
    check: ({ birthday: data }, steps, rigs) => {
      if (!steps) return !data.work.visible;
      const clearing = /_(clear|wipe)$/.test(steps[0]), eating = steps[0] === "cake_eat";
      const lit = data.candles.filter(({ group, flame }) => group.visible && flame.visible).length;
      return data.work.visible && !data.breakfast.visible && !data.feast.visible && data.evening.visible === !clearing
        && (clearing || data.slices.filter((one) => one.visible).length === (eating ? 8 - steps.length : 8))
        && (clearing || eating || (steps.includes("cake_light") ? lit > 0 : lit < 5))
        && steps.every((step, i) => Boolean(rigs[i].prop?.visible) === !/wait|blow|sing/.test(step));
    },
  });
});

poseTest("the tree is trimmed and lit on panel and card, and stays as the server says", async () => {
  await seasonalDay({
    kind: "christmas_tree", size: [34, 30], furniture: { trimmed: false },
    day: [null, ["tree_hang", "tree_pass"], ["tree_pass", "tree_hang"], ["tree_star", "tree_cheer"], ["tree_light", "tree_admire"], { steps: null, extra: { trimmed: true } }, ["tree_hang"], ["tree_star"], ["tree_light"]],
    check: ({ christmasTree: data }, steps, rigs) => {
      const hung = data.ornaments.filter((one) => one.visible).length, lit = data.lights.some((one) => one.visible);
      if (!steps) return hung === (data.trimmed ? 12 : 0) && data.star.visible === data.trimmed && lit === data.trimmed;
      if (steps.includes("tree_hang")) {
        const [from, to] = steps.length === 1 ? [0, 12] : steps[0] === "tree_hang" ? [0, 6] : [6, 12];
        return hung > from && hung <= to && !data.star.visible && !lit && rigs.every((rig) => rig.prop?.visible);
      }
      return hung === 12 && data.star.visible && lit === (steps[0] === "tree_light");
    },
  });
});

poseTest("Christmas presents are swapped, opened and hugged on panel and card", async () => {
  await seasonalDay({
    kind: "gift_boxes", size: [40, 30],
    day: [["gift_give", "gift_give"], ["gift_open", "gift_open"], ["gift_show", "gift_clap"], ["gift_hug", "gift_tidy"], null],
    check: ({ gifts: data }, steps, rigs) => {
      const open = steps?.[0] === "gift_open" || steps?.[0] === "gift_show";
      return data.places.every(({ group }) => group.visible === open)
        && (!open || data.places.every(({ things, inside }, i) => things.visible === (steps[i] !== "gift_show") && inside[i ? 3 : 0].visible))
        && (!steps || steps.every((step, i) => Boolean(rigs[i].prop?.visible) === !/open|clap/.test(step)));
    },
  });
});

poseTest("the warm floor is shared and packed up on panel and card", async () => {
  await seasonalDay({
    kind: "ondol_nook", size: [40, 30],
    day: [["ondol_tuck", "ondol_tuck"], ["ondol_peel", "ondol_peel"], ["ondol_feed", "ondol_taste"], ["ondol_doze", "ondol_warm"], ["ondol_fold", "ondol_gather"], null],
    check: ({ ondol: data }, steps, rigs) => {
      const out = Boolean(steps) && steps[0] !== "ondol_fold";
      return data.work.visible === out && data.folded.visible === !steps
        && (!steps || steps.every((step, i) => Boolean(rigs[i].prop?.visible) === /peel|feed|fold|gather/.test(step)));
    },
  });
});

poseTest("the fire is lit, watched and goes down on panel and card, also alone", async () => {
  await seasonalDay({
    kind: "fireplace", size: [40, 32],
    day: [null, ["fire_light", "fire_wait"], ["fire_gaze", "fire_gaze"], ["fire_gaze", "fire_warm"], ["fire_bank", "fire_drowse"], null, ["fire_light"], ["fire_gaze"], ["fire_warm"], ["fire_bank"]],
    check: ({ fire: data }, steps, rigs) => {
      if (!steps) return data.level === 0 && data.flames.every((one) => !one.visible) && !data.light.visible;
      return (/gaze|warm/.test(steps[0]) ? data.level === 1 : data.level < 1)
        && steps.every((step, i) => Boolean(rigs[i].prop?.visible) === /light|bank/.test(step));
    },
  });
});

poseTest("the azaleas are looked at, smelled and watered on panel and card, also alone", async () => {
  await seasonalDay({
    kind: "azalea_pot", size: [34, 28],
    day: [["azalea_look", "azalea_look"], ["azalea_smell", "azalea_point"], ["azalea_water", "azalea_admire"], null, ["azalea_look"], ["azalea_smell"], ["azalea_water"]],
    check: ({ azalea: data }, steps, rigs) => data.blooming && data.flowers.every((one) => one.visible) && !data.leaves.visible
      && (!steps || steps.every((step, i) => Boolean(rigs[i].prop?.visible) === (step === "azalea_water"))),
  });
});

poseTest("one naps in the hammock while a friend pushes on panel and card, also alone", async () => {
  await seasonalDay({
    kind: "hammock", size: [46, 28],
    day: [["hammock_sway", "hammock_push"], ["hammock_nap", "hammock_push"], ["hammock_nap", "hammock_hum"], ["hammock_stretch", "hammock_greet"], null, ["hammock_sway"], ["hammock_nap"], ["hammock_stretch"]],
    check: ({ hammock: data }, steps, rigs, friends) => friends.every((friend, i) => {
      const lies = /sway|nap/.test(steps?.[i] ?? "");
      return Boolean(friend.sleeping) === lies && (!lies || friend.group.position.y > 0.1);
    }) && Math.abs(data.swing) < 0.12,
  });
});

poseTest("the lantern is lit, shadows are made and the tent is packed up on panel and card, also alone", async () => {
  await seasonalDay({
    kind: "play_tent", size: [40, 34],
    day: [["camp_lamp", "camp_unroll"], ["camp_shadow", "camp_guess"], ["camp_cocoa", "camp_cocoa"], ["camp_dim", "camp_roll"], null, ["camp_lamp"], ["camp_shadow"], ["camp_cocoa"], ["camp_dim"]],
    check: ({ tent: data }, steps, rigs) => {
      const out = Boolean(steps) && steps[0] !== "camp_dim", rolled = data.rolls.filter((one) => one.visible).length;
      return data.bags.every((one) => one.visible === out) && rolled === (out ? 0 : steps?.includes("camp_roll") ? 1 : 2)
        && data.screen.visible === Boolean(steps?.includes("camp_shadow")) && (Boolean(steps) || data.level === 0)
        && (!steps || steps.every((step, i) => Boolean(rigs[i].prop?.visible) === /cocoa|_roll$/.test(step)));
    },
  });
});

poseTest("a photo is looked at, taken up and wiped on panel and card, also alone", async () => {
  await seasonalDay({
    kind: "photo_frame", size: [28, 26],
    day: [null, ["frame_look", "frame_look"], ["frame_hold", "frame_listen"], ["frame_return", "frame_smile"], null, ["frame_look"], ["frame_hold"], ["frame_return"]],
    check: ({ frame: data }, steps, rigs) => data.main.visible === (steps?.[0] !== "frame_hold")
      && Object.entries(data.pictures).every(([name, one]) => one.visible === (name === (steps ? "snow" : "hills")))
      && (!steps || steps.every((step, i) => Boolean(rigs[i].prop?.visible) === /hold|return/.test(step))),
  });
});

poseTest("a game of yut is thrown, moved, won and packed up in hanbok on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes.yut_mat = [40, 30];
      world.furniture = [{ id: "mat", kind: "yut_mat", room_id: "home", x: 50, y: 60 }];
      window.show = (steps) => {
        world.residents = [0, 1].map((i) => ({ id: "friend" + i, name: "Friend " + i, kind: i ? "person_cozy" : "person_casual", color: "#99cbe4", current_room_id: "home", comfort: "cold",
          player: { bond: 0, can_interact: true }, ...(steps
            ? { activity: "play", x: 50, y: 60, furniture_id: "mat", furniture_kind: "yut_mat", seat_index: i, shared_step: steps[i], shared_id: "mat", shared_peer_id: "friend" + (1 - i) }
            : { activity: "rest", x: 30 + i * 40, y: 25, furniture_id: null }) }));
        window.fixture.publish();
      };
      window.both = (check) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const friends = [0, 1].map((i) => renderer.residentGroups.get("friend" + i));
        if (friends.some((friend) => !friend || friend.walk || friend.arrivalTurning)) return false;
        return check({ friends, rigs: friends.map((friend) => friend.group.userData.rig), data: renderer.furnitureGroups.get("mat").group.userData.yut });
      });
    });
    const steps = [["yut_throw", "yut_watch"], ["yut_watch", "yut_throw"], ["yut_move", "yut_point"], ["yut_cheer", "yut_groan"], ["yut_groan", "yut_cheer"], ["yut_gather", "yut_tidy"]];
    for (const pair of steps) {
      await page.evaluate((pair) => window.show(pair), pair);
      // The sticks are in somebody's hands or on the blanket, and so is the pouch.
      await page.waitForFunction((pair) => window.both(({ friends, rigs, data }) => friends.every((friend, i) => friend.sitting && friend.sharedStep === pair[i])
        && Math.cos(friends[0].finalRotation - friends[1].finalRotation) < -0.99 && rigs.every((rig) => rig.outfit === "hanbok" && rig.knees.every((knee) => knee.rotation.x > 2))
        && data.sticks[0].visible === !pair.some((step) => step === "yut_throw" || step === "yut_gather") && data.pouch.visible === !pair.includes("yut_tidy")), pair, { timeout: 8000 });
    }
    await page.evaluate(() => window.show(null));
    await page.waitForFunction(() => window.both(({ friends, rigs, data }) => friends.every((friend) => !friend.sharedStep && !friend.sitting)
      && rigs.every((rig) => !rig.prop && rig.outfit === "coat") && data.pouch.visible && [...data.sticks, ...data.pieces.flat()].every((one) => one.visible)), null, { timeout: 8000 });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("event props are laid out, used, never picked and put away on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    const kinds = { yut_mat: [40, 30], holiday_table: [42, 34], dol_table: [40, 34], gift_boxes: [40, 30], kimjang_mat: [34, 26] };
    await page.evaluate((kinds) => {
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, kinds);
      world.furniture = [];
      window.lay = (names) => {
        const spots = [[22, 25], [78, 25], [22, 75], [78, 75], [50, 50]];
        world.event_props = names.map((kind) => ({ id: "event_prop_" + kind, kind, room_id: "home", ...Object.fromEntries(["x", "y"].map((axis, i) => [axis, spots[Object.keys(kinds).indexOf(kind)][i]])) }));
        window.fixture.publish();
      };
      window.scenes = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    }, kinds);
    await page.evaluate((names) => window.lay(names), Object.keys(kinds));
    await page.waitForFunction((names) => window.scenes().every((renderer) => names.every((kind) => renderer.furnitureGroups.has("event_prop_" + kind))), Object.keys(kinds));
    // Drawn, but nothing to select: not in the editable world and not under the pointer.
    assert.ok(await page.evaluate(() => window.scenes().every((renderer) => !renderer.pickFurnitureTargets.length)));
    assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.world.furniture.length), 0);
    await page.evaluate(() => window.lay([]));
    await page.waitForFunction(() => window.scenes().every((renderer) => !renderer.furnitureGroups.size));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("Mori notices the viewer on the sofa before a separate local selection", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.apartment.furniture_sizes = { sofa: [42, 24] };
      state.apartment.furniture = [{ id: "sofa", room_id: "home", kind: "sofa", x: 50, y: 50 }];
      state.apartment.residents = [{
        id: "mori", name: "Mori", kind: "mori", current_room_id: "home", activity: "sit",
        furniture_id: "sofa", furniture_kind: "sofa", seat_index: 0, x: 50, y: 50,
      }];
      publish();
    });
    await page.waitForFunction(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      return renderer?.viewerGreeting?.automatic && !renderer.residentFocus && renderer.residentGroups.get("mori").sitting;
    }, null, { timeout: 12000 });
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-diorama-action="select-live-resident"][data-resident-id="mori"]').click();
    assert.ok(await page.evaluate(() => {
      const { renderer } = document.querySelector("homelife-panel").diorama;
      return renderer.residentFocus?.id === "mori" && renderer.viewerGreeting?.automatic === false;
    }));
    await panel.locator('[data-diorama-action="close-resident"]').click();
    assert.ok(await page.evaluate(() => {
      const { renderer } = document.querySelector("homelife-panel").diorama;
      return !renderer.residentFocus && !renderer.viewerGreeting && !JSON.stringify(window.fixture.calls).includes("interact_resident");
    }));
    await page.evaluate(() => {
      const card = document.querySelector("homelife-card");
      // Stop the panel's WebGL loop before measuring the separate card visit.
      document.querySelector("homelife-panel").remove();
      card.focus = "home";
      card.scrollIntoView();
    });
    await page.waitForFunction(() => document.querySelector("homelife-card").subscription);
    await page.evaluate(() => {
      window.fixture.publish();
      document.querySelector("homelife-card").applyFocus();
    });
    // The two-second visit only starts after the camera settles. On software
    // WebGL the camera can take many seconds because frame deltas are capped.
    await page.waitForFunction(() => {
      const card = document.querySelector("homelife-card");
      return card.firstFrameRendered && card.visit.ratio >= 0.5 &&
        card.renderer.focusedRoomId === "home" && !card.renderer.isSettling();
    });
    const greeting = await page.waitForFunction(() => {
      const { visit, renderer } = document.querySelector("homelife-card");
      if (visit.used == null) return false;
      const current = renderer.viewerGreeting;
      return { id: current?.id, card: current?.card, automatic: current?.automatic,
        wave: current?.wave, focused: Boolean(renderer.residentFocus) };
    }, null, { timeout: 12000 });
    assert.deepEqual(await greeting.jsonValue(), {
      id: "mori", card: true, automatic: true, wave: false, focused: false,
    });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("bird visit follows the window and a feather consumes the bound window tap", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const result = await page.evaluate(() => {
      const { state, publish, calls } = window.fixture;
      const view = document.querySelector("homelife-panel").diorama;
      const scene = view.renderer;
      const { apartment } = state;
      const visit = { kind: "bird", id: "v", room: "kitchen", target: "w", witnesses: { cat1: 149 }, started: 100, transition: 105, ends: 400, seed: 12 };
      apartment.openings = [{ id: "w", room_id: "kitchen", side: "north", offset: 0, kind: "window" }];
      apartment.bindings["opening:w"] = { domain: "switch", entity_id: "switch.test", state: "off" };
      Object.assign(apartment.residents[0], { activity: "window", opening_id: "w", event_id: "v", x: 25, y: 18 });
      state.event_time = 150;
      state.events = { active: [visit], traces: [] };
      publish();
      const frame = () => scene.render(performance.now(), 0, false);
      frame();
      const bird = scene.windowEvents.get("birdv").group;
      const outside = bird.position.z < 0 && bird.visible && scene.windowEvents.get("birdv").magpie;
      const cat = scene.residentGroups.get("cat1").group.userData.rig;
      const watching = cat.watchingBird;
      const alert = cat.eyes[0].mesh.scale.y;
      scene.render(performance.now() + 4000, 0, false);
      const noticed = alert > cat.eyes[0].mesh.scale.y;
      scene.render(performance.now() + 260000, 0, false);
      const expired = !cat.watchingBird && cat.ears[0].scale.y === 1;
      state.event_time = 410;
      state.events = { active: [], traces: [{ id: "v", room: "kitchen", target: "w", started: 100, kind: "feather", witnesses: { cat1: 110 }, expires: 22000 }] };
      publish();
      frame();
      const feather = scene.windowEvents.get("featherv").group;
      const pos = scene._projectWorldPoint(feather.getWorldPosition(scene._scratchWorldVec));
      const rect = view.canvas.getBoundingClientRect();
      view.handleCanvasTap(rect.left + pos.x, rect.top + pos.y);
      const badge = view.entityBadgeEl.textContent;
      const selected = view.liveEntityTarget?.type;
      apartment.openings[0].side = "east";
      publish();
      frame();
      const moved = scene.windowEvents.get("featherv").group;
      const rotated = moved.parent.rotation.y === -Math.PI / 2 && moved.position.z > 0;
      moved.parent.scale.y = .15;
      frame();
      const hidden = !moved.visible;
      apartment.openings = [];
      state.events.traces = [];
      publish();
      return { outside, watching, noticed, expired, selected, badge, rotated, hidden, cleaned: !bird.parent && !scene.windowEvents.size,
        toggled: calls.some(({ type }) => type === "homelife/toggle_object") };
    });
    assert.match(result.badge, /Bird at the window.*Nabi/);
    assert.deepEqual(result, { outside: true, watching: true, noticed: true, expired: true, selected: "feather", badge: result.badge,
      rotated: true, hidden: true, cleaned: true, toggled: false });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("virtual parcel opens, a cat settles in and expiry removes only the parcel", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const result = await page.evaluate(() => {
      const { state, publish, calls } = window.fixture;
      const view = document.querySelector("homelife-panel").diorama;
      const scene = view.renderer;
      const [cat, mori] = state.apartment.residents;
      state.apartment.spaces[1].kind = "living";
      const parcel = { kind: "parcel", id: "p", room: "kitchen", offset: [1.5, .4], seed: 7,
        phase: "opened", opened: 120, transition: 128, ends: 218 };
      Object.assign(mori, { activity: "rest", current_room_id: "kitchen", x: 75, y: 31, event_id: "p", event_role: "lead" });
      state.events = { active: [parcel], traces: [] };
      const frame = (time) => {
        state.event_time = time;
        publish();
        scene.render(performance.now(), 0, false);
      };
      frame(125);
      const { gift } = scene.parcel;
      const opened = gift.visible && scene.residentGroups.get("mori").group.userData.rig.parcelPose === "open";
      const pos = scene._projectWorldPoint(scene.parcel.hinges[1].hinge.children[0].getWorldPosition(scene._scratchWorldVec));
      const rect = view.canvas.getBoundingClientRect();
      const picked = scene.pickAt(rect.left + pos.x, rect.top + pos.y)?.type;
      view.handleCanvasTap(rect.left + pos.x, rect.top + pos.y);
      Object.assign(mori, { event_id: null, event_role: null, x: 35, y: 70 });
      Object.assign(cat, { activity: "rest", event_id: "p", event_role: "companion", x: 75, y: 100 * .4 / 3 });
      parcel.phase = "playing";
      frame(148);
      const { group } = scene.parcel;
      const curled = !scene.parcel.gift.visible && scene.residentGroups.get("cat1").group.userData.rig.parcelPose === "curl";
      state.events.active = [];
      cat.event_id = null;
      frame(218);
      return { opened, picked, curled, cleaned: !group.parent && !scene.parcel && scene.residentGroups.size === 2,
        commands: calls.filter(({ type }) => /toggle|interact|notify/.test(type)) };
    });
    assert.deepEqual(result, { opened: true, picked: "parcel", curled: true, cleaned: true, commands: [] });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("the same toy ball moves under the sofa and returns without moving its anchor", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const result = await page.evaluate(() => {
      const { state, publish, calls } = window.fixture;
      const scene = document.querySelector("homelife-panel").diorama.renderer;
      const initialCalls = calls.length;
      const world = state.apartment;
      world.furniture_sizes = { sofa: [42, 24], pet_ball: [6, 6] };
      world.furniture = [
        { id: "sofa", kind: "sofa", room_id: "home", x: 50, y: 20 },
        { id: "toy", kind: "pet_ball", room_id: "home", x: 50, y: 85 },
      ];
      const [cat, mori] = world.residents;
      for (const member of [cat, mori]) Object.assign(member, { activity: "rest", current_room_id: "home",
        furniture_id: null, furniture_kind: null, event_id: "rescue", event_role: member === cat ? "companion" : "lead" });
      const event = { id: "rescue", kind: "ball", room: "home", target: "toy",
        phase: "active", started: 100, ends: 400, offset: [2, .94] };
      state.events = { active: [event], traces: [] };
      state.event_time = 110;
      const draw = () => { publish(); scene.render(performance.now(), 0, false); };
      draw();
      const ball = () => scene.furnitureGroups.get("toy").group;
      const mesh = ball().userData.ballMesh;
      const origin = ball().position.clone();
      const under = Math.abs(mesh.position.z + 1.61) < .001;
      const pose = () => scene.residentGroups.get(cat.id).group.userData.rig.parcelPose;
      const paw = pose();
      event.phase = "returning";
      event.ends = 113;
      draw();
      const cheer = pose();
      state.events.active = [];
      for (const member of [cat, mori]) member.event_id = member.event_role = null;
      draw();
      return { under, paw, cheer, restored: mesh === ball().userData.ballMesh && mesh.position.z === 0 &&
        origin.equals(ball().position) && !pose(), calls: calls.length - initialCalls };
    });
    assert.deepEqual(result, { under: true, paw: "paw", cheer: "cheer", restored: true, calls: 0 });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("a windblown note leaves the manuscript and lights-out book intact", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const result = await page.evaluate(() => {
      const { state, publish, calls } = window.fixture;
      const view = document.querySelector("homelife-panel").diorama;
      const scene = view.renderer;
      const initialCalls = calls.length;
      const world = state.apartment;
      world.furniture_sizes = { desk: [30, 18] };
      world.furniture = [{ id: "desk", kind: "desk", room_id: "home", x: 50, y: 45 }];
      const [cat, mori] = world.residents;
      Object.assign(mori, { activity: "create", current_room_id: "home", furniture_kind: "desk", furniture_id: "desk",
        project: { goal: { desk: "desk", kind: "memo", stage: "notes", topic: "home" } } });
      Object.assign(cat, { activity: "rest", current_room_id: "home", event_id: "note", event_role: "companion" });
      state.traces = [{ furniture_id: "desk", resident_id: "mori", room_id: "home" }];
      const note = { id: "note", kind: "paper", room: "home", target: "desk", seed: 4,
        phase: "active", started: 100, ends: 700, offset: [2.27, 1.35] };
      state.events = { active: [note], traces: [] };
      state.event_time = 110;
      publish();
      scene.render(performance.now(), 0, false);
      const group = scene.paper.group;
      const pos = scene._projectWorldPoint(group.getWorldPosition(scene._scratchWorldVec));
      const rect = view.canvas.getBoundingClientRect();
      const picked = scene.pickAt(rect.left + pos.x, rect.top + pos.y)?.type;
      view.handleCanvasTap(rect.left + pos.x, rect.top + pos.y);
      const intact = () => !!scene.furnitureGroups.get("desk").group.userData.paper && scene.bookWorldPos.has("mori");
      const during = intact() && group.visible && group.position.y < .03;
      const paw = scene.residentGroups.get("cat1").group.userData.rig.parcelPose;
      state.events.active = [];
      cat.event_id = cat.event_role = null;
      publish();
      return { during, picked, paw, after: intact() && !scene.paper && !group.parent, commands: calls.slice(initialCalls).map(call => call.type) };
    });
    assert.deepEqual(result, { during: true, picked: "paper", paw: "paw", after: true, commands: [] });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("works survive storage and redisplay with the same print on panel and card", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const ko of [false, true]) {
      const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: ko ? 390 : 1100, height: 800 } });
      await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state${ko ? "&ko" : ""}`);
      await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
      await page.evaluate(() => {
        const { state, publish } = window.fixture;
        state.event_time = 45001;
        state.local_date = "1970-01-01";
        // First completion from creative_home / find_work at t=45000.
        const work = { id: "mori:1", author: "mori", name: "Mori", created_at: 45000, kind: "memo",
          result: "text", topic: "evening", cause: "daily", version: 1, seed: 158494477751416,
          first: true, display: "starter_desk" };
        Object.assign(state.apartment, { works: [work], auto_display: true, display_slots: [],
          furniture_sizes: { desk: [30, 18] },
          furniture: [{ id: work.display, kind: "desk", room_id: "home", x: 50, y: 45 }] });
        state.journal = [{ at: work.created_at, event: "resident_work_finished", resident_id: "mori",
          resident_name: work.name, work_id: work.id, detail: work.kind }];
        publish();
      });
      const panel = page.locator("homelife-panel");
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.furnitureGroups?.get("starter_desk"));
      await page.waitForFunction(() => document.querySelector("homelife-card").renderer?.furnitureGroups?.get("starter_desk"));
      // Allow both WebGL scenes their normal startup time before timing interactions.
      page.setDefaultTimeout(8000);
      const reactions = await page.evaluate(() => {
        const before = JSON.stringify(window.fixture.state.apartment.residents);
        const scenes = [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
        const smiles = scenes.map(scene => {
          scene.viewerGreeting = null;
          const rig = scene.residentGroups.get("mori").group.userData.rig;
          const now = (45001 - scene.expressionClock) * 1000;
          scene.render(now, 0, false);
          const happy = rig.smile.visible && scene.expressionActive;
          scene.setResidents(window.fixture.state);
          scene.render(now + 60000, 0, false);
          return happy && !rig.smile.visible;
        });
        return [...smiles, before === JSON.stringify(window.fixture.state.apartment.residents)];
      });
      assert.deepEqual(reactions, [true, true, true]);
      const hit = await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        const scene = d.renderer;
        const frame = scene.furnitureGroups.get("starter_desk").group.userData.display;
        const point = frame.getWorldPosition(frame.position.clone()).project(scene.camera);
        const rect = scene.canvas.getBoundingClientRect();
        const x = rect.left + (1 + point.x) * rect.width / 2;
        const y = rect.top + (1 - point.y) * rect.height / 2;
        const pick = scene.pickAt(x, y);
        if (pick?.type === "work") d.handleCanvasTap(x, y);
        return pick?.type;
      });
      assert.equal(hit, "work");
      await panel.locator(".work-gallery canvas").waitFor();
      await panel.locator(".highlights summary").click();
      const moments = panel.locator(".highlight-list");
      assert.match(await moments.textContent(), ko ? /작품을 완성/ : /finished a work/);
      await moments.locator("button").click();
      assert.equal(await moments.isVisible(), false);
      await panel.locator(".journal-list button").click();
      const gallery = panel.locator(".work-gallery");
      assert.match(await gallery.textContent(), ko ? /첫 작품/ : /First work/);
      const print = () => page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        const mesh = d.renderer.furnitureGroups.get("starter_desk").group.userData.display;
        if (!mesh) return null;
        const pick = mesh.userData.pick;
        if (pick.type !== "work" || pick.id !== "mori:1") throw Error("wrong target");
        const card = document.querySelector("homelife-card").renderer.furnitureGroups.get("starter_desk");
        const preview = d.find(".work-gallery canvas").toDataURL();
        return [mesh, card.group.userData.display].every(frame => frame.material.map.image.toDataURL() === preview);
      });
      assert.equal(await print(), true);
      await gallery.locator("button").click();
      await gallery.locator("select").nth(1).waitFor();
      assert.equal(await print(), null);
      await gallery.locator("button").click();
      assert.equal(await print(), true);
      await gallery.locator("input").uncheck();
      assert.deepEqual(await page.evaluate(() => window.fixture.calls.map(c => c.type)
        .filter(t => /place_work|auto_display|toggle_object/.test(t))),
        ["homelife/place_work", "homelife/place_work", "homelife/set_auto_display"]);
      assert.equal(await page.locator("homelife-card .work-gallery").count(), 0);
      const memoPrint = await gallery.locator("canvas").evaluate(canvas => canvas.toDataURL());
      await page.evaluate(() => {
        window.fixture.state.apartment.works.push({
          id: "anna:2", author: "anna", name: "Anna", created_at: 44999, kind: "mini_game",
          result: "software", topic: "bird", cause: "bird1", version: 1, seed: 15, display: null,
        });
        window.fixture.publish();
      });
      await gallery.locator("select").first().selectOption("anna:2");
      assert.match(await gallery.textContent(), ko ? /Anna · 새 찾기 게임 〈새〉/ : /Anna · Find the bird 〈Bird〉/);
      assert.notEqual(await gallery.locator("canvas").evaluate(canvas => canvas.toDataURL()), memoPrint);
      await page.evaluate(() => {
        window.fixture.state.apartment.works = [];
        window.fixture.publish();
      });
      assert.equal(await panel.locator(".journal-list button").count(), 0);
      await panel.locator(".highlights summary").click();
      assert.equal(await moments.locator("button").count(), 0);
      assert.equal(await moments.locator("li").count(), 1);
      await page.evaluate(() => {
        window.fixture.state.journal = [];
        window.fixture.publish();
      });
      await panel.locator(".highlights-empty").waitFor();
      assert.equal(await moments.locator("li").count(), 0);
      assert.equal(await page.evaluate(async () => {
        const { workArt } = await import("/work-art.js");
        return workArt({version: 99}).toDataURL() === workArt({version: 42}).toDataURL();
      }), true);
      assert.equal(await gallery.locator("canvas").count(), 0);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("rainbow keeps its server deadline through rotation and reconnect", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const time of [150, 398]) {
      const page = await browser.newPage({ reducedMotion: "reduce" });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
      const result = await page.evaluate(time => {
        const { state, publish } = window.fixture;
        const scene = document.querySelector("homelife-panel").diorama.renderer;
        state.event_time = time;
        state.events = { active: [{ kind: "rainbow", id: "arc", started: 100, ends: 400 }], traces: [] };
        publish();
        const arc = scene.rainbow;
        const frame = (angle, at, motion = false) => {
          scene.theta = scene.targetTheta = angle;
          scene.render((at - scene.eventClock) * 1000, 0, motion);
          return arc.visible;
        };
        const front = frame(0, time) && arc.parent === scene.skyFxGroup && arc.material.opacity > 0;
        const crest = arc.position.clone().set(0, 1, 0).applyMatrix4(arc.matrixWorld).project(scene.camera);
        const inFrame = Math.abs(crest.y) < 1;
        const back = frame(Math.PI, time);
        frame(0, 398, true);
        const fading = arc.material.opacity > 0 && arc.material.opacity < .25;
        const expired = !frame(0, 400);
        state.events.active = [];
        state.event_time = 401;
        publish();
        return { front, inFrame, back, fading, expired, cleared: !arc.parent && !scene.rainbow };
      }, time);
      assert.deepEqual(result, { front: true, inFrame: true, back: false, fading: true, expired: true, cleared: true });
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("panel auto camera frames a bird, hands off mid-flight and respects reduced motion", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    const auto = panel.locator(".auto-camera");
    assert.equal(await auto.isVisible(), false);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.apartment.openings = [{ id: "w", room_id: "kitchen", side: "north", offset: 0, kind: "window" }];
      state.event_time = 150;
      state.events = { active: [{ kind: "bird", id: "v", room: "kitchen", target: "w", witnesses: { cat1: 149 }, started: 100, transition: 105, ends: 400, seed: 12 }], traces: [] };
      publish();
    });
    await panel.locator(".viewing-toggle").click();
    assert.equal(await auto.getAttribute("aria-pressed"), "false");
    await auto.click();
    const handoff = await page.evaluate(() => {
      const v = document.querySelector("homelife-panel").diorama;
      const s = v.renderer;
      const key = v.director.history[0]?.key;
      const start = s.cameraMove?.start;
      if (!start) return { key };
      s.render(start + 1000, .016, true);
      const radius = s.radius;
      v.canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 50 }));
      const zoomed = Math.abs(s.targetRadius - radius - .3) < .001;
      return { key, zoomed, stopped: !v.director && !s.cameraMove, selected: !!s.residentFocus || !!s.viewerGreeting };
    });
    assert.deepEqual(handoff, { key: "event/v", zoomed: true, stopped: true, selected: false });
    const manual = await page.evaluate(() => {
      const v = document.querySelector("homelife-panel").diorama;
      const s = v.renderer;
      const pointer = (type, pointerId, clientX) => v.canvas.dispatchEvent(
        new PointerEvent(type, { pointerId, clientX, clientY: 130, button: 0, pointerType: "touch" }));
      v.startDirection();
      pointer("pointerdown", 1, 100);
      pointer("pointermove", 1, 125);
      const drag = !v.director && !s.cameraMove;
      pointer("pointerup", 1, 125);
      v.startDirection();
      pointer("pointerdown", 2, 100);
      pointer("pointerdown", 3, 200);
      pointer("pointermove", 3, 220);
      pointer("pointerup", 2, 100);
      pointer("pointerup", 3, 220);
      const pinch = !v.director && !s.cameraMove;
      const { state, publish } = window.fixture;
      state.events.active[0].witnesses = {};
      publish();
      s.showWholeHome();
      v.startDirection();
      const bird = s.windowEvents.get("birdv").group;
      if (!s.cameraMove) return { drag, pinch };
      s.render(s.cameraMove.start + 2100, .1, true);
      s.render(performance.now(), .1, false);
      const visible = bird.visible && bird.parent.scale.y > .95;
      v.endDirection();
      v.startDirection();
      const moving = !!s.cameraMove;
      state.events.active = [];
      publish();
      const cancelled = !s.cameraMove && !s.isSettling();
      v.endDirection();
      return { drag, pinch, visible, moving, cancelled };
    });
    assert.deepEqual(manual, { drag: true, pinch: true, visible: true, moving: true, cancelled: true });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.evaluate(() => {
      const v = document.querySelector("homelife-panel").diorama;
      v.renderer.focusRoom("home");
      v.renderer.setAutoCutaway(false);
      v.renderer.setTopView(true);
    });
    await auto.click();
    await page.waitForFunction(() => {
      const s = document.querySelector("homelife-panel").diorama.renderer;
      return s.focusedRoomId === "kitchen" && !s.isSettling() && !s.cameraMove;
    });
    await auto.click();
    await page.waitForFunction(() => {
      const s = document.querySelector("homelife-panel").diorama.renderer;
      return s.focusedRoomId === "home" && s.isTopView && !s.autoCutaway && !s.isSettling();
    });
    await auto.click();
    await panel.locator(".viewing-toggle").click();
    assert.equal(await auto.isVisible(), false);
    assert.equal(await auto.getAttribute("aria-pressed"), "false");
    await panel.locator(".viewing-toggle").click();
    await auto.click();
    assert.equal(await page.evaluate(() => {
      const v = document.querySelector("homelife-panel").diorama;
      v.setEditing(true);
      return !v.director && !v.viewingMode && !v.renderer.cameraMove;
    }), true);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test("resident conversation joins mid-reply and yields to the card", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const result = await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const view = document.querySelector("homelife-panel").diorama;
      state.event_time = 106;
      const conversation = {id:"visit", speaker:"cat1", listener:"mori", key:"talk_bird_reply", started:104, ends:108};
      for (const r of state.apartment.residents) Object.assign(r, {
        current_room_id:"kitchen", activity:"rest", name:"Nabi".repeat(20),
        social_peer_id:r.id === "cat1" ? "mori" : "cat1", conversation,
      });
      publish();
      const scene = view.renderer;
      const now = performance.now();
      scene.render(now, 0, false);
      view.updateFloatingOverlays(now);
      const el = view.thoughtEl;
      const text = el.textContent;
      const fits = !el.hidden && el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth;
      const speakers = ["cat1", "mori"].map(id => scene.residentGroups.get(id).group.userData.rig.lineSpeaker);
      view.residentCardOpen = true;
      view.updateFloatingOverlays(now);
      return {text, fits, speakers, dismissed:el.hidden || el.textContent !== text};
    });
    assert.deepEqual(result, {text:"I’d love to see it too!", fits:true, speakers:[true,false], dismissed:true});
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("panel and card show a sleeper's dream and its recall", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const publish = (at, activity, phase) => page.evaluate(([at, activity, phase]) => {
      const { state, publish } = window.fixture;
      state.event_time = at;
      Object.assign(state.apartment.residents[1], { activity,
        sleep_dream: { symbol: "snow", phase, from: at - 1, until: at + 60 } });
      publish();
    }, [at, activity, phase]);
    const bubble = (tag) => page.locator(`${tag} .sleep-dream`);
    await publish(1000, "sleep", "dream");
    const panel = page.locator("homelife-panel");
    await bubble("homelife-panel").waitFor();
    assert.equal(await bubble("homelife-panel").getAttribute("aria-label"), "모리의 잠결 꿈 · 눈");
    assert.equal(await bubble("homelife-panel").getAttribute("data-phase"), "dream");
    assert.equal(await bubble("homelife-panel").evaluate((el) => el.getAnimations({ subtree: true }).length), 0);
    await panel.locator('.resident-portrait[data-resident-id="mori"]').click();
    assert.equal(await panel.locator(".live-resident-thought").innerText(), "자면서 꾸는 꿈 · 눈");
    await panel.locator(".diorama-thought").waitFor({ state: "hidden" });
    await panel.locator(".resident-card-close").click();
    await panel.locator(".viewing-toggle").click();
    await bubble("homelife-panel").waitFor({ state: "detached" });
    await panel.locator(".viewing-toggle").click();
    await bubble("homelife-panel").waitFor();

    await page.locator("homelife-card").scrollIntoViewIfNeeded();
    await bubble("homelife-card").waitFor();
    await page.locator("homelife-card").screenshot({ path: process.env.DREAM_SHOT && `${process.env.DREAM_SHOT}-card.png` });

    await publish(2000, "read", "recall");
    await page.waitForFunction(() => document.querySelector("homelife-card").shadowRoot
      .querySelector('.sleep-dream[data-phase="recall"]'));
    await panel.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector("homelife-panel").shadowRoot
      .querySelector('.sleep-dream[data-phase="recall"]'));
    assert.match(await bubble("homelife-panel").getAttribute("aria-label"), /떠올리는 잠결 꿈/);

    // The time is up: the same record shows nothing any more.
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.event_time = 3000;
      publish();
    });
    await bubble("homelife-panel").waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("two screens share sightings and feathers but keep selection local", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const a = await browser.newPage();
    const b = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    await b.addInitScript(() => localStorage.setItem("homelife.quality", "low"));
    const screens = [a, b];
    await Promise.all(screens.map(async page => {
      await page.goto(`http://127.0.0.1:${server.address().port}/${page === a ? "?ko" : ""}`);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    }));
    const state = await a.evaluate(() => window.fixture.state);
    const bird = { kind: "bird", id: "v", room: "home", target: "w", started: 100, transition: 105,
      ends: 400, seed: 12, witnesses: { mori: 140 } };
    state.apartment.openings = [{ id: "w", room_id: "home", side: "north", offset: 0, kind: "window" }];
    state.apartment.residents[0].activity = "sleep";
    state.apartment.residents[1].activity = "rest";
    state.event_time = 150;
    state.events = { active: [bird], traces: [], recent: { mori: { id: "v", kind: "bird", at: 140 } } };
    const publish = () => Promise.all(screens.map(page => page.evaluate(snapshot => {
      window.fixture.publish(snapshot);
      const view = document.querySelector("homelife-panel").diorama;
      return [...view.renderer.windowEvents.keys()];
    }, state)));
    assert.deepEqual(await publish(), [["birdv"], ["birdv"]]);
    const select = (page, id) => page.locator(`homelife-panel [data-resident-id="${id}"].resident-portrait`).click();
    const thought = page => page.locator("homelife-panel .live-resident-thought").textContent();
    await select(a, "mori");
    assert.match(await thought(a), /새가 왔어요/);
    assert.ok(await a.evaluate(() => !!document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("mori").greetingBird));
    assert.ok(await b.evaluate(() => {
      const scene = document.querySelector("homelife-panel").diorama.renderer;
      return !scene.residentFocus && scene.quality === "low" && scene.residentGroups.get("mori").activity === "rest";
    }));
    await select(b, "cat1");
    assert.doesNotMatch(await thought(b), /bird/i);
    state.event_time = 401;
    state.local_date = "1970-01-01";
    state.journal = [{ event: "resident_saw_bird", detail: "v", resident_id: "mori", at: 140 }];
    state.events.active = [];
    state.events.traces = [{ ...bird, kind: "feather", expires: 22000 }];
    state.apartment.residents[1].activity = "read";
    assert.deepEqual(await publish(), [["featherv"], ["featherv"]]);
    assert.match(await thought(a), /아까.*새를 봤어요/);
    await a.locator('homelife-panel [data-diorama-action="close-resident"]').click();
    await select(b, "mori");
    assert.match(await thought(b), /saw a bird/);
    for (const page of screens) {
      assert.ok(await page.evaluate(() => {
        const scene = document.querySelector("homelife-panel").diorama.renderer;
        const info = scene.residentGroups.get("mori");
        return info.activity === "read" && !info.greetingBird && !JSON.stringify(window.fixture.calls).includes("interact_resident");
      }));
    }
    for (const page of screens) {
      const panel = page.locator("homelife-panel");
      await panel.locator('[data-diorama-action="journal"]').click();
      await panel.locator(".highlights summary").click();
      assert.match(await panel.locator(".highlight-list").textContent(), page === a ? /새를 봤어요/ : /saw a bird/);
    }
    await a.evaluate(() => {
      const scene = document.querySelector("homelife-panel").diorama.renderer;
      scene.theta = scene.targetTheta = Math.PI;
    });
    await a.locator("homelife-panel .highlight-list button").click();
    await a.locator("homelife-panel .diorama-entity-badge").waitFor({ timeout: 8000 });
    assert.ok(await a.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      return view.focused && !view.journalOpen && view.liveEntityTarget?.id === "v";
    }));
    assert.ok(await b.locator("homelife-panel .highlight-list button").isVisible());
    await b.evaluate(snapshot => {
      snapshot.events.traces = [];
      window.fixture.publish(snapshot);
    }, state);
    assert.equal(await b.locator("homelife-panel .highlight-list li").count(), 1);
    assert.equal(await b.locator("homelife-panel .highlight-list button").count(), 0);
    assert.ok(await a.evaluate(snapshot => {
      const view = document.querySelector("homelife-panel").diorama;
      const count = () => { let n = 0; view.renderer.scene.traverse(() => n++); return n; };
      snapshot.events.traces = [];
      window.fixture.publish(snapshot);
      const before = count();
      for (let i = 0; i < 10; i++) {
        snapshot.events.active = [{ kind: "bird", id: String(i), room: "home", target: "w", started: 400, ends: 700, seed: i }];
        window.fixture.publish(snapshot);
        snapshot.events.active = [];
        window.fixture.publish(snapshot);
      }
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
      view.wake();
      return !view.frame && !view.renderer.windowEvents.size && count() === before;
    }, state));
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("kitchen stations, carried meals and water on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    for (const kind of ["induction", "rice_cooker", "microwave", "fruit_basket", "oven", "toaster", "dining_table", "water_purifier", null]) {
      await page.evaluate((kind) => {
        const world = window.fixture.state.apartment;
        const table = kind === "dining_table", drink = kind === "water_purifier";
        if (kind) {
          world.furniture_sizes[kind] = table ? [34, 26] : [16, 12];
          world.rotations[kind] = table ? 0 : 270;
        }
        const chef = table || drink || !kind ? "toaster" : kind;
        if (!table) world.furniture = kind ? [{ id: kind, kind, room_id: "home", x: 25, y: 35 }] : [];
        else world.furniture.push({ id: kind, kind, room_id: "home", x: 67, y: 57 });
        world.residents = [{
          id: chef, name: "Chef", kind: "person_casual", color: "#99cbe4",
          activity: !kind ? "rest" : drink ? "drink" : table ? "snack" : "cook",
          meal_kind: drink ? null : table ? "toaster" : kind,
          x: 50, y: 55, current_room_id: "home", furniture_id: kind, furniture_kind: kind,
          seat_index: kind ? 0 : null, player: { bond: 0, can_interact: true },
        }];
        window.fixture.publish();
      }, kind);
      await page.waitForFunction((kind) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const chef = renderer.residentGroups.get(["water_purifier", "dining_table", null].includes(kind) ? "toaster" : kind);
        if (!chef || chef.walk) return false;
        const prop = chef.group.userData.rig.prop;
        if (!kind) return !prop && !chef.filling && !chef.mealKind;
        if (chef.furnitureId !== kind) return false;
        const data = renderer.furnitureGroups.get(kind).group.userData;
        if (kind === "water_purifier") return data.waterStream.visible && prop.visible && prop.parent === chef.group.userData.rig.hands[1];
        if (kind === "dining_table") return chef.sitting && prop?.visible && prop.userData.served && prop.userData.dish === "toaster";
        return prop?.visible && prop.userData.dish === kind && (kind !== "toaster" || data.toast.visible);
      }), kind, { timeout: 8000 });
      if (kind === "water_purifier") {
        const frames = await page.evaluate(() => {
          const r = document.querySelector("homelife-panel").diorama.renderer;
          const resident = r.residentGroups.get("toaster");
          resident.idlePhase = 0;
          const stream = r.furnitureGroups.get("water_purifier").group.userData.waterStream;
          const cup = resident.group.userData.rig.prop;
          return [0.3, 1.6, 3.1, 4.2, 6.4].map(time => {
            r.render(time * 1000, 0.016, true);
            const rim = cup.localToWorld(cup.position.clone().set(0, 0.0395, 0));
            const end = stream.localToWorld(stream.position.clone().set(0, -1, 0));
            return stream.visible ? end.distanceTo(rim) : null;
          });
        });
        for (const i of [0, 2, 3]) assert.equal(frames[i], null);
        for (const i of [1, 4]) assert.ok(frames[i] !== null && frames[i] < 0.035, JSON.stringify(frames));
      }
    }
    // Ordinary snacks have no meal_kind. Rebuild the same resident with a served bowl and back.
    for (const kind of [null, "rice_cooker", null]) {
      await page.evaluate(kind => {
        const world = window.fixture.state.apartment;
        Object.assign(world.residents[0], { activity: "snack", meal_kind: kind });
        window.fixture.publish();
      }, kind);
      await page.waitForFunction(kind => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) => {
        const chef = renderer.residentGroups.get("toaster");
        return chef?.mealKind === kind && chef.group.userData.rig.prop?.userData.spoon;
      }), kind, { timeout: 8000 });
      const frames = await page.evaluate(() => {
        const { renderer } = document.querySelector("homelife-panel").diorama;
        const chef = renderer.residentGroups.get("toaster");
        // The automatic viewer greeting uses wall time, independent of these fixed frames.
        renderer.viewerGreeting = null;
        chef.idlePhase = 0;
        const { group } = chef;
        const { rig } = group.userData, bowl = rig.prop, { spoon, contacts } = bowl.userData;
        const point = (node, xyz) => group.worldToLocal(node.localToWorld(group.position.clone().fromArray(xyz)));
        return [1.2, 2.4, 4, 8.4, 14.4].map(time => {
          renderer.residentFocus = time === 8.4 ? { id: "toaster" } : null;
          renderer.render(time * 1000, 0.016, true);
          const tip = point(spoon, spoon.userData.contacts.tip);
          return { surface: tip.distanceTo(point(bowl, contacts.surface)),
            gap: tip.distanceTo(point(rig.head, rig.head.userData.contacts.mouth)), y: bowl.position.y };
        });
      });
      assert.ok(frames[0].surface < 0.004 && frames[1].gap < 0.005 && frames[2].gap > 0.04, JSON.stringify(frames));
      assert.ok(frames[3].gap > 0.04 && frames[4].gap < 0.005);
      assert.ok(frames.every(frame => frame.y === frames[0].y));
    }
    // Two owners at a rotated table, then one leaves and finally the table disappears.
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture = [{ id: "dining_table", kind: "dining_table", room_id: "home", x: 50, y: 50 }];
      world.rotations.dining_table = 90;
      world.residents = ["toaster", "rice_cooker"].map((meal_kind, seat_index) => ({
        ...world.residents[0], id: "diner" + seat_index, meal_kind, seat_index,
        furniture_id: "dining_table", furniture_kind: "dining_table",
      }));
      window.fixture.publish();
    });
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
      .every(({ renderer }) => [0, 1].every(i => renderer.residentGroups.get("diner" + i)?.group.userData.rig.mealTable === 1)),
    null, { timeout: 8000 });
    const seats = await page.evaluate(() => {
      const { renderer } = document.querySelector("homelife-panel").diorama;
      const table = renderer.furnitureGroups.get("dining_table").group;
      renderer.viewerGreeting = null;
      const diners = [0, 1].map(i => renderer.residentGroups.get("diner" + i));
      for (const diner of diners) diner.idlePhase = 0;
      return [1.2, 2.4, 4].flatMap(time => {
        renderer.render(time * 1000, 0.016, true);
        return diners.map(({ group }, i) => {
          const { rig } = group.userData, bowl = rig.prop;
          const item = bowl.userData.handFood ?? bowl.userData.spoon;
          const point = (node, xyz) => node.localToWorld(group.position.clone().fromArray(xyz));
          const base = point(bowl, [0, -bowl.userData.contacts.base, 0]);
          const tip = point(item, item.userData.contacts.tip);
          return { time, seated: bowl.parent === group && item.parent === bowl,
            gap: tip.distanceTo(point(rig.head, rig.head.userData.contacts.mouth)),
            offset: base.distanceTo(point(table, table.userData.contacts.meals[i])) };
        });
      });
    });
    assert.ok(seats.every(s => s.seated && s.offset < 0.001 && (s.time !== 2.4 || s.gap < 0.005)), JSON.stringify(seats));
    await page.evaluate(() => {
      window.fixture.state.apartment.residents.shift();
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const { residentGroups } = document.querySelector("homelife-panel").diorama.renderer;
      return !residentGroups.has("diner0") && residentGroups.get("diner1")?.group.userData.rig.mealTable === 1;
    });
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture = [];
      Object.assign(world.residents[0], { seat_index: null, furniture_id: null, furniture_kind: null, meal_kind: "fruit_basket" });
      window.fixture.publish();
    });
    await page.waitForFunction(() => {
      const chef = document.querySelector("homelife-panel").diorama.renderer.residentGroups.get("diner1");
      const rig = chef?.group.userData.rig;
      return chef?.mealKind === "fruit_basket" && !chef.walk && !rig.mealTable && rig.prop.userData.handFood?.children.length === 2;
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("live ball drag captures the gesture and only releases on open floor", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture.push({ id: "toy", room_id: "kitchen", kind: "pet_ball", x: 20, y: 25 });
      world.furniture_sizes.pet_ball = [6, 6];
      window.fixture.publish();
    });
    const play = page.locator("homelife-panel .throw-ball");
    await play.click({ timeout: 5000 });
    const target = await page.evaluate(() => {
      const { canvas, renderer } = document.querySelector("homelife-panel").diorama;
      const bounds = canvas.getBoundingClientRect();
      for (let y = Math.round(bounds.top + 80); y < bounds.bottom - 90; y += 10) {
        for (let x = Math.round(bounds.left + 80); x < bounds.right - 80; x += 10) {
          const p = renderer.floorPointAtAny(x, y);
          if (p?.roomId === "kitchen" && p.x > 30 && p.x < 80 && p.y > 30 && p.y < 80 &&
              renderer.pickAt(x, y)?.type === "room") return { x, y, p };
        }
      }
    });
    assert.ok(target);
    const drag = async () => {
      await page.mouse.move(target.x - 40, target.y);
      await page.mouse.down();
      await page.mouse.move(target.x, target.y, { steps: 3 });
      assert.ok(await page.locator("homelife-panel .throw-preview").isVisible());
    };
    await drag();
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.equal(await play.getAttribute("aria-pressed"), "false");
    const requests = () => page.evaluate(() => window.fixture.calls.filter(c => c.type === "homelife/throw_ball"));
    assert.deepEqual(await requests(), []);
    await play.click();
    await drag();
    await page.mouse.up();
    assert.deepEqual(await requests(), [{ type: "homelife/throw_ball", room_id: "kitchen", x: Math.round(target.p.x), y: Math.round(target.p.y) }]);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.event_time = 100;
      state.apartment.throw = { target: "toy", room: "kitchen", pet: "cat1", started: 100, ends: 110, offset: [1.5, 2] };
      publish();
    });
    await page.waitForFunction(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      const group = r.furnitureGroups.get("toy").group;
      const ball = group.userData.ballMesh.getWorldPosition(group.position.clone());
      return Math.abs(ball.x + r.worldOrigin.cx - 4.5) < .01 && Math.abs(ball.z + r.worldOrigin.cz - 2) < .01;
    }, null, { timeout: 4000 });
    assert.ok(await play.isDisabled());
    await page.evaluate(() => {
      window.fixture.state.apartment.throw = null;
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer
      .furnitureGroups.get("toy").group.userData.ballMesh.position.x === 0);
    assert.ok(await play.isEnabled());
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("adjacent purifier and fridge drinkers have distinct floor space on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.spaces = [{ ...world.spaces[0], width: 5, height: 8 }];
      world.doors = [];
      world.furniture_sizes = { water_purifier: [10,10], fridge: [24,18] };
      world.furniture = [
        { id:"water", kind:"water_purifier", room_id:"home", x:95, y:87 },
        { id:"food", kind:"fridge", room_id:"home", x:92, y:80 },
      ];
      world.rotations = {water:90};
      world.residents = world.furniture.map((item, i) => ({
        id: "drinker" + i, name: "Drinker", kind: i ? "person_cozy" : "person_casual",
        activity:"drink", current_room_id:"home", furniture_id:item.id, furniture_kind:item.kind,
        x:item.x, y:84, color:"#ffbb77", player:{bond:0,can_interact:true},
      })).reverse();
      window.fixture.publish();
    });
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama,document.querySelector("homelife-card")]
      .every(view => view.renderer?.residentGroups.has("drinker1") && view.renderer.residentGroups.has("drinker0")));
    const results = await page.evaluate(() => [document.querySelector("homelife-panel").diorama,document.querySelector("homelife-card")]
      .map(({renderer}) => {
        const a = renderer.residentGroups.get("drinker0"), b = renderer.residentGroups.get("drinker1");
        const p = a.group.position, q = b.group.position;
        return [a.activity, b.activity, Math.hypot(p.x-q.x, p.z-q.z)];
      }));
    for (const [a,b,gap] of results) {
      assert.deepEqual([a,b], ["drink","drink"]);
      assert.ok(gap >= 0.5 - 1e-8, String(gap));
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("boiler thermostat and both AC models follow climate changes on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, { thermostat: [12, 4], wall_air_conditioner: [32, 9], air_conditioner: [22, 16] });
      world.furniture.push({ id: "wall", kind: "wall_air_conditioner", room_id: "home", x: 22, y: 10 },
        { id: "floor", kind: "air_conditioner", room_id: "home", x: 80, y: 10 });
      world.furniture.push({ id: "boiler", kind: "thermostat", room_id: "home", x: 50, y: 10 });
      const ac = { domain: "climate", state: "cool", hvac_action: "cooling" };
      world.bindings = { ...world.bindings,
        "furniture:wall": { ...ac, entity_id: "climate.wall" },
        "furniture:floor": { ...ac, entity_id: "climate.floor" },
        "furniture:boiler": {
          domain: "climate", entity_id: "climate.boiler", state: "heat",
          hvac_action: "heating", current_temperature: 21.5, temperature: 23,
        },
      };
      window.fixture.publish();
    });
    const check = async (color, breeze) => page.waitForFunction(expected =>
      [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
        .every(({renderer}) => renderer?.furnitureLiveTargets.get("boiler")?.target.lamp.color.getHex() === expected.color
          && renderer.furnitureGroups.get("boiler").indicatorPos[1] > 1.18
          && renderer.furnitureGroups.get("wall").indicatorPos[1] > 1.47
          && ["wall", "floor"].every(id => renderer.furnitureLiveTargets.get(id).target.breezeGroup.visible === expected.breeze)),
      { color, breeze });
    await check(0xff7d36, true);
    const display = () => page.evaluate(() => {
      const renderer = document.querySelector("homelife-panel").diorama.renderer;
      return renderer.furnitureGroups.get("boiler").group.getObjectByName("wall-fixture").children.find(child => child.material?.map?.isCanvasTexture).material.map.image.toDataURL();
    });
    const heating = await display();
    await page.evaluate(() => {
      for (const id of ["wall", "floor"]) window.fixture.state.apartment.bindings[`furniture:${id}`].hvac_action = "idle";
      Object.assign(window.fixture.state.apartment.bindings["furniture:boiler"], { hvac_action: "idle", temperature: 21 });
      window.fixture.publish();
    });
    await check(0x74daca, false);
    const idle = await display();
    assert.notEqual(heating, idle);
    await page.evaluate(() => {
      window.fixture.state.apartment.bindings["furniture:boiler"].state = "unavailable";
      window.fixture.publish();
    });
    await check(0x869299, false);
    assert.notEqual(await display(), idle);
  } finally {
    await browser.close();
    server.close();
  }
});

test("thermometer column tracks fresh, stale and disconnected readings on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes.thermometer = [6, 6];
      world.furniture.push({ id: "gauge", kind: "thermometer", room_id: "home", x: 50, y: 10 });
      world.bindings ??= {};
    });
    for (const value of [0, 38, "stale", 20, null]) {
      await page.evaluate(value => {
        const { bindings } = window.fixture.state.apartment;
        if (value === null) delete bindings["furniture:gauge"];
        else bindings["furniture:gauge"] = {
          entity_id: "sensor.room_temperature", domain: "sensor", unit: "°C",
          state: value === "stale" ? "38" : String(value),
          reading: { value: value === "stale" ? null : value, stale: value === "stale" },
        };
        window.fixture.publish();
      }, value);
      await page.waitForFunction(value => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
        .every(({renderer}) => {
          const item = renderer?.furnitureGroups.get("gauge")?.group.getObjectByName("wall-fixture");
          const column = item?.children.find(node => node.geometry?.type === "CylinderGeometry" && !node.material.transparent);
          if (!column || !column.visible) return false;
          if (!Number.isFinite(value)) return column.material.color.getHex() === 0x9aa1a8;
          return column.material.color.getHex() === 0xd9473f && Math.abs(column.scale.y - (value + 10) / 50 * 0.22) < 0.001;
        }), value);
    }
  } finally {
    await browser.close();
    server.close();
  }
});

test("wall fixture placement snaps the preview and saved model to the same wall", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    await page.evaluate(() => {
      window.fixture.state.apartment.furniture_sizes.doorbell = [8, 8];
      window.fixture.publish();
    });
    await page.locator("homelife-panel [data-action=edit-mode]").click();
    const preview = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.beginPlacement("add-furniture", "doorbell");
      view.setDraft(50, 1);
      const north = view.draft.rotation;
      view.setDraft(1, 40);
      const { x, y, rotation } = view.draft;
      const { draftGroup, worldOrigin } = view.renderer;
      return { x, y, rotation, north, position: draftGroup.position.x + worldOrigin.cx };
    });
    assert.equal(preview.north, 0);
    assert.equal(preview.rotation, 270);
    assert.equal(preview.y, 40);
    assert.ok(Math.abs(preview.position - 0.19) < 1e-6);
    await page.locator("homelife-panel .plan-placement .confirm-placement").click();
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
      .every(({renderer}) => {
        const group = renderer?.furnitureGroups.get("added-doorbell")?.group;
        return group && Math.abs(group.position.x + renderer.worldOrigin.cx - 0.19) < 1e-6
          && Math.abs(group.rotation.y + 1.5 * Math.PI) < 1e-6;
      }));
    const saved = await page.evaluate(() => window.fixture.calls.find(call => call.type === "homelife/add_furniture"));
    assert.deepEqual([saved.x, saved.y, saved.rotation], [preview.x, preview.y, 270]);
  } finally {
    await browser.close();
    server.close();
  }
});

poseTest("reading, TV, computer, sofa and sleep follow the resident clock", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));

    const cases = [
      ["armchair", [26, 24], "read", {}, 0],
      ["bookcase", [30, 15], "read", {}, 0],
      ["sofa", [42, 24], "tv", { tv_id: "screen", seat_index: 0 }, 0],
      ...["type", "game", "video"].map(computer_mode => ["computer", [30, 18], "computer", { computer_mode }, 0]),
      ["sofa", [42, 24], "sit", { seat_index: 1 }, 0],
      ["chair", [22, 22], "sit", {}, 0],
      ["armchair", [26, 24], "sit", {}, 0],
      ["dining_table", [34, 26], "sit", { seat_index: 0 }, 0],
      ["bed", [28, 42], "sleep", { toy: "tiger_plush" }, 0],
      ["bed", [28, 42], "sleep", { toy: "teddy_bear" }, 0],
      ["alarm_clock", [8, 8], "wake_alarm", {}, 0],
    ];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const entry of cases) {
      const [kind] = entry;
      await page.evaluate(([kind, size, activity, extra, rotation]) => {
        const world = window.fixture.state.apartment;
        world.furniture = [{ id: kind, room_id: "home", kind, x: 50, y: 35 }];
        if (kind === "bed") {
          world.furniture_sizes[extra.toy] = [10, 10];
          world.furniture.push({ id: "toy", room_id: "home", kind: extra.toy, x: 20, y: 75 });
        }
        if (extra.tv_id) {
          world.furniture.push({ id: "screen", kind: "tv", room_id: "home", x: 55, y: 80 });
          world.furniture_sizes.tv = [26, 10];
        }
        world.furniture_sizes[kind] = size;
        world.rotations[kind] = rotation;
        world.residents = [{ id: kind, name: "Dae", kind: "person_casual", color: "#99cbe4",
          activity, current_room_id: "home", furniture_id: kind, furniture_kind: kind,
          x: 50, y: 49, player: { bond: 0, can_interact: true }, ...extra }];
        window.fixture.publish();
      }, entry);
      await page.waitForFunction(([id, , action, extra]) => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(id);
        return actor && !actor.walk && actor.activity === action &&
          (!extra.computer_mode || actor.computerMode === extra.computer_mode);
      }, entry);
      await settled(page, kind);
      const frames = await page.evaluate(id => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(id);
        const { group } = actor, rig = group.userData.rig;
        actor.idlePhase = 0;
        const position = node => node.getWorldPosition(group.position.clone());
        const station = r.furnitureGroups.get(id).group;
        return [0.6, 1.6, 3.6, 4.6, 5.6].map(time => {
          r.render(time * 1000, 0.016, true);
          const hand = position(rig.hands[1]);
          const target = rig.tvScreen?.localToWorld(hand.clone().fromArray(rig.tvScreen.userData.tvCenter));
          const mouse = station.userData.contacts?.mouse;
          return {
            leaf: rig.book?.userData.leaf.visible, yaw: rig.head.rotation.y, tilt: rig.head.rotation.z,
            aim: target && rig.remote.getWorldDirection(hand.clone()).dot(target.sub(hand).normalize()),
            mouse: mouse && hand.distanceTo(station.localToWorld(hand.clone().fromArray(mouse))),
            lean: rig.spine.rotation.x, arm: rig.arms[1].rotation.x,
            leg: rig.knees[1].rotation.x, seat: [group.position.x, group.position.z],
            hugging: rig.plush?.visible && !rig.plushHome.visible && rig.plush.parent.visible,
            tigerX: rig.plush?.position.x,
            grip: rig.plush && rig.hands.map((hand, i) =>
              rig.plush.worldToLocal(position(hand)).distanceTo(hand.position.clone().set(i ? .45 : -.45, .8, -.06))),
            roll: rig.pelvis.rotation.y, quilt: rig.quilt?.morphTargetInfluences[0],
          };
        });
      }, kind);
      const [start, use, middle, late, end] = frames;
      if (entry[2] === "read") {
        assert.ok(start.leaf && !use.leaf && use.yaw !== middle.yaw);
      } else if (entry[2] === "tv") {
        assert.ok(start.aim > 0.999 && late.lean < -0.15);
        await page.evaluate(() => {
          const world = window.fixture.state.apartment;
          world.furniture = world.furniture.filter(item => item.id !== "screen");
          window.fixture.publish();
        });
        await page.waitForFunction(() => {
          const r = document.querySelector("homelife-panel").diorama.renderer;
          const rig = r.residentGroups.get("sofa")?.group.userData.rig;
          return !r.furnitureGroups.has("screen") && rig?.remote && !rig.remote.visible;
        });
      } else if (kind === "computer") {
        if (entry[3].computer_mode === "type") assert.ok(middle.mouse < 0.015 && start.mouse > 0.06);
        if (entry[3].computer_mode === "game") assert.ok(use.lean > start.lean + 0.07);
        if (entry[3].computer_mode === "video") assert.ok(middle.arm < -2.7 && late.arm > -1.6);
      } else if (entry[2] === "sit") {
        assert.deepEqual(start.seat, end.seat);
        const spread = Math.max(...frames.map(({ yaw, tilt, lean, arm }) => Math.max(...[[yaw, start.yaw], [tilt, start.tilt], [lean, start.lean], [arm, start.arm]].map(([a, b]) => Math.abs(a - b)))));
        assert.ok(spread > 0.15, `${kind} ${spread}`);
        if (kind === "sofa") assert.ok(middle.lean < -0.15);
      } else if (kind === "bed") {
        assert.ok(frames.every(f => f.grip.every(distance => distance < .01)));
        assert.ok(use.hugging && end.hugging && use.tigerX > 0 && end.tigerX < 0);
        assert.ok(use.roll > 0 && use.quilt > 0 && end.roll < 0 && end.quilt < 0);
      } else {
        // The alarm: a yawn with both arms up, then, once the clock is stopped, they come down
        // (MOT-11 gave the cycle a hand on the clock).
        assert.ok(start.arm < -2 && late.arm > -0.1, `${start.arm} ${late.arm}`);
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("appliances open for the hands, stay shut while they run and are watched", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    const work = async (id, kind, size, activity, state) => {
      await page.evaluate(([id, kind, size, activity, state]) => {
        const world = window.fixture.state.apartment;
        world.furniture = [{ id: "machine", room_id: "home", kind, x: 50, y: 30 }];
        world.furniture_sizes[kind] = size;
        world.bindings = state ? { "furniture:machine": { entity_id: "sensor.machine", domain: "sensor", name: "Machine", state, appliance_phase: state === "end" ? "done" : state } } : {};
        world.residents = [{ id, name: "Dae", kind: "person_casual", color: "#99cbe4", activity, current_room_id: "home",
          furniture_id: "machine", furniture_kind: kind, x: 50, y: 56, player: { bond: 0, can_interact: true } }];
        window.fixture.publish();
      }, [id, kind, size, activity, state]);
      await settled(page, id);
      return page.evaluate(id => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(id), rig = actor.group.userData.rig;
        actor.idlePhase = 0;
        const model = r.furnitureGroups.get("machine").group;
        const { dishes, washer } = model.userData.contacts;
        return [1200, 1202, 1204.2, 1205.95].map(time => {
          r.render(time * 1000, 0.016, true);
          r.render(time * 1000 + 1, 0.001, true);
          return {
            door: (dishes ?? washer).door.rotation[dishes ? "x" : "y"], spine: rig.spine.rotation.x, yaw: rig.head.rotation.y,
            plates: dishes?.plates.filter(plate => plate.visible).length,
          };
        });
      }, id);
    };
    const load = await work("load", "dishwasher", [20, 20], "load_dishwasher", null);
    assert.ok(load[0].door < 0.05 && load[1].door > 1.5 && load[2].door > 1.5 && load[3].door < 0.05, JSON.stringify(load));
    assert.ok(load[2].plates === load[1].plates + 2);
    const unload = await work("unload", "dishwasher", [20, 20], "unload_dishes", "end");
    assert.ok(unload[1].door > 1.5 && unload[2].plates === unload[1].plates - 1 && unload[3].door < 0.05, JSON.stringify(unload));
    const busy = await work("busy", "dishwasher", [20, 20], "load_dishwasher", "running");
    assert.ok(busy.every(({ door }) => door === 0), JSON.stringify(busy));
    const clothes = await work("clothes", "washer", [22, 22], "unload_laundry", "end");
    assert.ok(clothes[1].door > 1.8 && clothes[3].door < 0.05, JSON.stringify(clothes));
    const watched = await work("watch", "washer", [22, 22], "watch_machine", "running");
    assert.ok(watched.every(({ door, spine }) => door === 0 && spine > 0.3) && watched[2].spine > watched[1].spine + 0.05, JSON.stringify(watched));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("mailbox, battery drawer and wardrobe open for the hands, and the tank and basket are used", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    const act = async (kind, size, extra, seconds) => {
      await page.evaluate(([kind, size, extra]) => {
        const world = window.fixture.state.apartment;
        world.furniture = [{ id: kind, room_id: "home", kind, x: 50, y: 30 }];
        world.furniture_sizes[kind] = size;
        world.residents = [{ id: `${kind}-user`, name: "Dae", kind: "person_casual", color: "#99cbe4", current_room_id: "home",
          furniture_id: kind, furniture_kind: kind, x: 50, y: 56, player: { bond: 0, can_interact: true }, ...extra }];
        window.fixture.publish();
      }, [kind, size, extra]);
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.getAssetProgress().pending === 0);
      await settled(page, `${kind}-user`);
      return page.evaluate(([kind, seconds]) => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(`${kind}-user`), rig = actor.group.userData.rig;
        actor.idlePhase = 0;
        const { mailbox, battery, wardrobe, tank } = r.furnitureGroups.get(kind).group.userData.contacts;
        const place = node => node.getWorldPosition(actor.group.position.clone());
        // The first frame starts a full cycle.
        return [0, ...seconds].map(second => {
          r.render((1200 + second) * 1000, 0.016, true);
          r.render((1200 + second) * 1000 + 1, 0.001, true);
          r.scene.updateMatrixWorld(true);
          const parts = rig.prop?.userData.parts;
          const door = mailbox?.door ?? wardrobe?.doors[0];
          return {
            door: door && Math.abs(door.rotation.y), drawer: battery && battery.drawer.position.z - battery.in,
            held: Object.values(parts ?? {}).filter(part => part.visible).length,
            left: battery?.cells.filter(cell => cell.visible).length ?? wardrobe?.outfits.filter(shirt => shirt.visible).length,
            // Also true on the GLB body, which is scaled apart from the built door.
            gap: mailbox && place(rig.hands[0]).distanceTo(mailbox.door.localToWorld(actor.group.position.clone().set(...mailbox.knob))),
            sponge: tank && parts?.sponge && place(parts.sponge).toArray(), lean: rig.spine.rotation.x, yaw: rig.head.rotation.y,
          };
        }).slice(1);
      }, [kind, seconds]);
    };
    const mail = await act("mailbox", [10, 10], { activity: "check_mail" }, [0.02, 1.6, 2.5, 4.8, 5.8]);
    assert.ok(mail[0].door < 0.05 && mail[1].door > 1.8 && !mail[1].held && mail[2].held === 1 && mail[4].door < 0.01, JSON.stringify(mail));
    assert.ok(mail[3].gap < 0.16, JSON.stringify(mail));
    const battery = await act("battery_box", [12, 10], { activity: "check_batteries" }, [0.02, 1.6, 2.8, 4.4, 5.95]);
    assert.ok(battery[0].drawer < 0.001 && battery[2].drawer > 0.03 && battery[4].drawer < 0.005, JSON.stringify(battery));
    assert.deepEqual(battery.map(({ left }) => left), [3, 3, 2, 3, 3]);
    const step = household_step => ({ activity: "household", household_step });
    const outfit = await act("wardrobe", [18, 12], step("choose_outfit"), [0.02, 1.4, 3, 10, 12]);
    assert.ok(outfit[0].door < 0.05 && outfit[1].door > 1.7 && outfit[2].held === 2 && outfit[4].door === 0 && outfit[4].held === 1, JSON.stringify(outfit));
    const basket = await act("laundry_basket", [10, 10], step("collect"), [0.5, 3, 9]);
    assert.ok(basket[1].held === 1 && basket[2].held === 1 && basket[0].lean > basket[2].lean, JSON.stringify(basket));
    const glass = await act("aquarium", [18, 10], step("clean_tank"), [0.5, 1, 1.5, 2, 2.5, 3]);
    const span = axis => Math.max(...glass.map(({ sponge }) => sponge[axis])) - Math.min(...glass.map(({ sponge }) => sponge[axis]));
    assert.ok(Math.hypot(span(0), span(2)) > 0.04 && span(1) > 0.03, JSON.stringify(glass));
    const fish = await act("aquarium", [18, 10], step("fish"), [1, 2, 3, 4, 5]);
    const turns = fish.map(({ yaw }) => yaw);
    assert.ok(fish.every(({ lean }) => lean > 0.15) && Math.max(...turns) - Math.min(...turns) > 0.05, JSON.stringify(fish));
    const picture = await act("easel", [14, 10], step("admire"), [1.5, 4.5]);
    assert.ok(picture[1].lean > picture[0].lean + 0.1, JSON.stringify(picture));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("kitchen and grooming contacts follow the resident clock across cycle boundaries", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    const cases = [
      ["fridge", [24, 18], "peek_fridge", {}, 0],
      ...["induction", "rice_cooker", "microwave", "toaster"].map(meal_kind => [meal_kind, [16, 12], "cook", { meal_kind }, 90]),
      ["kitchen_counter", [56, 18], "wash_dishes", {}, 0],
      ...["teeth", "face"].map(wash_step => ["washbasin", [16, 12], "wash", { wash_step }, 0]),
      ["full_length_mirror", [16, 10], "mirror", { mirror_step: "brush" }, 0],
    ];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const entry of cases) {
      const [kind] = entry;
      await page.evaluate(([kind, size, activity, extra, rotation]) => {
        const world = window.fixture.state.apartment;
        world.furniture = [{ id: kind, room_id: "home", kind, x: 50, y: 35 }];
        world.furniture_sizes[kind] = size;
        world.rotations[kind] = rotation;
        world.residents = [{ id: kind, name: "Dae", kind: "person_casual", color: "#99cbe4",
          activity, current_room_id: "home", furniture_id: kind, furniture_kind: kind,
          x: 50, y: 49, player: { bond: 0, can_interact: true }, ...extra }];
        window.fixture.publish();
      }, entry);
      await page.waitForFunction(([id, , , extra]) => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(id);
        return actor && !actor.walk && (!extra.wash_step || actor.washStep === extra.wash_step)
          && (id !== "toaster" || r.furnitureGroups.get(id).group.userData.toast.name === "move_toast");
      }, entry);
      await settled(page, kind);
      const frames = await page.evaluate(id => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(id);
        const { group } = actor, rig = group.userData.rig;
        const data = r.furnitureGroups.get(id).group.userData, c = data.contacts;
        const prop = rig.prop, parts = prop?.userData;
        actor.idlePhase = 0;
        return [0.1, 1.9, 2.7, 3.6, 4.6, 5.3, 6.1].map(time => {
          r.render(time * 1000, 0.016, true);
          const hand = group.worldToLocal(rig.hands[1].getWorldPosition(group.position.clone()));
          return {
            door: c.fridge?.door.rotation.y ?? c.microwave?.door.rotation.y, lid: c.rice_cooker?.lid.rotation.x,
            visible: prop?.visible, steam: parts?.steam?.visible, food: parts?.food?.position.y,
            taste: parts?.utensil?.userData.bite.visible, paddle: parts?.paddle?.position.y,
            toast: data.toast?.visible, rise: data.toast && data.toast.position.y - data.toast.userData.restY,
            bread: parts?.handFood?.visible, tongs: parts?.tongs?.visible, height: prop?.position.y,
            sponge: parts?.sponge?.position.x, hand: hand.y, lean: rig.spine.rotation.x,
          };
        });
      }, kind);
      const [start, use, lift, wait, finish, down, again] = frames;
      const label = JSON.stringify({ kind, frames });
      if (kind === "fridge") assert.ok(use.door < -0.6 && wait.visible && !again.visible && !again.door, label);
      if (kind === "induction") assert.ok(use.steam && !lift.steam && lift.food > 0.02 && finish.taste, label);
      if (kind === "rice_cooker") assert.ok(use.lid < -1 && use.paddle < wait.paddle - 0.03 && Math.abs(again.lid - start.lid) < 1e-6, label);
      if (kind === "microwave") assert.ok(start.visible && !wait.visible && !wait.door && finish.door < -1 && down.visible, label);
      if (kind === "toaster") {
        assert.ok(start.toast && !start.bread && use.rise > start.rise && !use.tongs && lift.tongs, label);
        // Once only: the toast is not made again when the six seconds are over.
        assert.ok(wait.bread && !wait.toast && !again.toast && again.bread, label);
      }
      if (kind === "kitchen_counter") assert.ok(use.sponge !== lift.sponge && finish.height > use.height, label);
      if (kind === "washbasin") assert.ok(use.hand > down.hand + 0.02, label);
      if (kind === "full_length_mirror") assert.ok(start.lean > use.lean && use.hand > down.hand, label);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("chores, hobbies and parcels move the pieces and the furniture together", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    const step = (kind, size, household_step) => [kind, size, "play", { household_step }];
    const cases = [
      [null, null, "sweep", {}], step("washer", [22, 22], "load"), step("drying_rack", [18, 10], "hang"),
      step("drying_rack", [18, 10], "fold"), ["plant", [16, 16], "water_plant", {}], step("planter_box", [18, 12], "water"),
      ["pet_bowl", [10, 8], "refill_bowl", {}], step("aquarium", [18, 10], "feed_fish"), step("easel", [14, 10], "paint"),
      step("piano", [20, 10], "piano"), step("guitar", [10, 10], "guitar"), ["dumbbells", [12, 12], "play", { exercise_step: "lift" }],
      ["exercise_mat", [18, 12], "rest", { exercise_step: "rest" }], step("shoe_cabinet", [14, 8], "shoes"),
      step("trash_bin", [8, 8], "bag"), [null, null, "rest", { event_id: "box", event_role: "lead" }],
    ];
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    for (const [index, entry] of cases.entries()) {
      const [kind, , activity, extra] = entry;
      const id = `worker${index}`;
      await page.evaluate(([[kind, size, activity, extra], id]) => {
        const { state } = window.fixture, world = state.apartment;
        world.furniture = kind ? [{ id: "item", room_id: "home", kind, x: 50, y: 38 }] : [];
        if (kind) world.furniture_sizes[kind] = size;
        state.event_time = 0;
        state.events = { active: extra.event_id ? [{ id: "box", kind: "parcel", room: "home", seed: 0, offset: [1.5, 0.4],
          phase: "opened", opened: 0, transition: 1e9, ends: 2e9 }] : [] };
        world.residents = [{ id, name: "Dae", kind: "person_casual", color: "#99cbe4", activity, current_room_id: "home",
          furniture_id: kind && "item", furniture_kind: kind, x: 50, y: extra.event_id ? 92 / 3 : 52,
          player: { bond: 0, can_interact: true }, ...extra }];
        window.fixture.publish();
      }, [entry, id]);
      await settled(page, id);
      const result = await page.evaluate(id => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const actor = r.residentGroups.get(id), { group } = actor, rig = group.userData.rig;
        const station = r.furnitureGroups.get("item")?.group.userData, c = station?.contacts;
        const data = rig.prop?.userData, parts = data?.parts;
        actor.idlePhase = 0;
        r.eventClock = 0;
        if (actor.cleaning) actor.cleaning.delay = 1e9;
        const world = node => node.getWorldPosition(group.position.clone());
        const spot = [group.position.x, group.position.z];
        const frame = time => {
          r.render(time * 1000, 0.016, true);
          return {
            hands: rig.hands.map(world).map(p => p.toArray()), chore: data?.chore,
            shown: Object.keys(parts ?? {}).filter(name => parts[name].visible),
            floor: parts?.head && world(parts.head).y, door: c?.washer?.door.rotation.y,
            towels: station?.towels?.filter(towel => towel.visible).length,
            stream: data?.stream?.visible, bits: data?.bits?.visible, progress: c?.canvas?.progress,
            elbow: rig.elbows[0].rotation.x, folded: parts?.stack?.children.filter(cloth => cloth.visible).length,
            gift: r.parcel && rig.hands.map(hand => world(hand).distanceTo(world(r.parcel.gift))),
            bag: parts?.bag && group.worldToLocal(world(parts.bag)).z, moved: [group.position.x - spot[0], group.position.z - spot[1]],
            towel: parts?.towel && world(parts.towel).distanceTo(world(rig.head)),
          };
        };
        const frames = [0.1, 1.6, 2.6, 3.7, 4.65, 5.7, 7.6].map(frame);
        // One still picture, whatever the clock says.
        const still = [1, 4].map(time => { r.render(time * 1000, 0.016, false); return rig.hands.map(world).map(p => p.toArray()); });
        return { frames, still };
      }, id);
      const [start, use, middle, late, finish, end, again] = result.frames;
      const label = JSON.stringify({ kind, activity, extra, result });
      const travel = Math.max(...[0, 1].map(hand => Math.hypot(...use.hands[hand].map((v, i) => v - finish.hands[hand][i]))));
      assert.deepEqual(result.still[0], result.still[1], label);
      assert.ok(result.frames.every(({ moved }) => moved.every(v => Math.abs(v) < 1e-9)), label);
      if (activity === "sweep") assert.ok(result.frames.every(({ floor }) => Math.abs(floor - 0.02) < 0.002), label);
      if (kind === "washer") assert.ok(start.door < 0.1 && use.door > 1.7 && late.door > 1.7 && end.door < 0.1 && again.door > 1.7, label);
      if (extra.household_step === "hang") assert.ok(late.towels === 0 && finish.towels === 1 && again.shown.includes("cloth1"), label);
      if (extra.household_step === "fold") assert.ok(start.folded === 0 && end.folded === 1, label);
      if (kind === "plant" || kind === "planter_box") assert.ok(!start.stream && use.stream && middle.stream && !end.stream && again.stream, label);
      if (kind === "pet_bowl" || kind === "aquarium") assert.ok(!start.bits && middle.bits && !finish.bits, label);
      if (kind === "easel") assert.ok(start.progress < use.progress && use.progress < finish.progress && again.progress > finish.progress, label);
      if (["piano", "guitar"].includes(kind)) assert.ok(travel > 0.005, label);
      if (kind === "dumbbells") assert.ok(late.elbow < -1 && end.elbow > -0.6, label);
      if (kind === "exercise_mat") assert.ok(middle.towel < start.towel - 0.05, label);
      if (kind === "shoe_cabinet") assert.ok(use.shown.join() === "left" && again.shown.join() === "left,right", label);
      if (kind === "trash_bin") assert.ok(start.bag > 0.05 && late.bag < 0.03 && again.bag < 0.03, label);
      if (extra.event_id) assert.ok(end.gift.every(gap => gap < 0.15) && start.gift.some(gap => gap > 0.2), label);
    }
    // Nobody left: the last furniture shows no leftovers.
    await page.evaluate(() => { window.fixture.state.apartment.residents = []; window.fixture.publish(); });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("partners, talk, pets and feelings reach the panel and the card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    const at = (kind) => ({ furniture_id: "item", furniture_kind: kind });
    const shared = (kind, activity, steps) => ["a", "b"].map((id, i) => ({ id, activity, ...at(kind), seat_index: i,
      shared_step: steps[i], shared_id: "s", shared_peer_id: i ? "a" : "b" }));
    const talking = ["a", "b"].map((id, i) => ({ id, activity: "sit", ...at("sofa"), seat_index: i, social_peer_id: i ? "a" : "b" }));
    const cases = [
      ["dining_table", [34, 26], shared("dining_table", "snack", ["meal", "meal"]), [9.5, 21.5]],
      ["tea_table", [34, 26], shared("tea_table", "drink", ["tea", "tea"]), [1.2, 4.4, 7.7]],
      ["board_game", [34, 26], shared("board_game", "play", ["win", "lose"]), [1, 2.8]],
      ["sofa", [42, 24], talking, [1, 5]],
      ["dog_cushion", [14, 14], [{ id: "a", activity: "play", ...at("dog_cushion"), pet_step: "stroke", pet_partner_id: "b" },
        { id: "b", kind: "dog_shiba", activity: "play", ...at("dog_cushion"), pet_step: "nuzzle", pet_partner_id: "a" }], [0.4, 1.8]],
      ["pet_bowl", [10, 8], [{ id: "a", kind: "cat", activity: "eat_bowl", ...at("pet_bowl") }], [2, 4.75]],
      [null, null, [{ id: "a", activity: "hot_rest" }], [2, 5.8]],
      [null, null, [{ id: "a", activity: "cold_rest" }], [2, 7]],
      [null, null, [{ id: "a", activity: "tired_rest" }], [0.3, 6.7]],
      [null, null, [{ id: "a", activity: "rest" }], [3, 7.5]],
      ["fan", [14, 14], [{ id: "a", activity: "airflow", ...at("fan") }], [3, 7.7]],
      ["speaker", [14, 14], [{ id: "a", activity: "music", ...at("speaker") }], [0.4, 1.2]],
      ["robot_vacuum", [14, 14], [{ id: "a", activity: "vacuum", ...at("robot_vacuum") }], [1, 6]],
      ["air_purifier", [14, 14], [{ id: "a", activity: "fresh_air", ...at("air_purifier") }], [0.2, 2.3]],
      ["heater", [14, 14], [{ id: "a", activity: "warm_hands", ...at("heater") }], [1, 5]],
      [null, null, [{ id: "a", activity: "window" }], [3, 10]],
    ];
    for (const [kind, size, people, times] of cases) {
      await page.evaluate(([kind, size, people]) => {
        const world = window.fixture.state.apartment;
        world.residents = [];
        window.fixture.publish();
        world.furniture = kind ? [{ id: "item", room_id: "home", kind, x: 50, y: 50 }] : [];
        if (kind) world.furniture_sizes[kind] = size;
        world.residents = people.map((person) => ({ name: person.id, kind: "person_casual", color: "#99cbe4", current_room_id: "home",
          x: 50, y: 55, player: { bond: 0, can_interact: true }, ...person }));
        window.fixture.publish();
      }, [kind, size, people]);
      const ids = people.map(({ id }) => id);
      await page.waitForFunction((ids) => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer]
        .every((r) => {
          const ready = ids.every((id) => { const a = r.residentGroups.get(id); return a && !a.walk && !a.arrivalTurning && !a.arrivalPose; });
          if (ready) { r.viewerGreeting = null; r.noticeViewer = () => true; }
          return ready;
        }), ids);
      const views = await page.evaluate(([ids, times]) => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer]
        .map((r) => {
          const actors = ids.map((id) => r.residentGroups.get(id));
          for (const actor of actors) actor.idlePhase = 0;
          const look = ({ group }) => {
            const rig = group.userData.rig, head = rig.petPose?.head ?? rig.head;
            return { watched: Boolean(r._reachFurniture(r.residentGroups.get(ids[0]))?.userData.contacts?.top), role: rig.pairRole, social: rig.social, speaking: rig.speaking, away: rig.lookYaw, toast: rig.cupToast,
              talk: rig.mealTalk, tip: rig.cupTip, tongue: Boolean(rig.tongue?.visible), breath: Boolean(rig.breath?.visible),
              head: [...head.rotation.toArray().slice(0, 3), head.position.y], hands: (rig.hands ?? []).map((hand) =>
                group.worldToLocal(hand.getWorldPosition(group.position.clone())).toArray()) };
          };
          // Let the blend between poses finish before each picture.
          const frames = times.map((time) => { for (const t of [time - 0.35, time - 0.1, time]) r.render(t * 1000, 0.016, true); return actors.map(look); });
          r.render(1000, 0.016, false); // drops the breathing scale of the last moving frame
          const still = [1, 4].map((time) => { r.render(time * 1000, 0.016, false); return actors.map(look); });
          return { frames, still };
        }), [ids, times]);
      for (const { frames, still } of views) {
        const label = JSON.stringify({ kind, frames });
        const [[a, b], [a2, b2], third] = frames;
        const activity = people[0].activity;
        assert.deepEqual(still[0], still[1], label);
        if (kind === "dining_table") {
          assert.deepEqual([a.role, b.role], [0, 1], label);
          // One speaks in the first pause, the other in the second.
          assert.ok((a.talk > 0) !== (b.talk > 0) && (a.talk > 0) !== (a2.talk > 0) && (b.talk > 0) !== (b2.talk > 0), label);
        } else if (kind === "tea_table") {
          assert.ok(a.toast > 0.9 && b.toast > 0.9, label);
          assert.ok(a2.tip < -0.1 && Math.abs(b2.tip) < 0.05 && Math.abs(third[0].tip) < 0.05 && third[1].tip < -0.1, label);
        } else if (kind === "board_game") {
          assert.deepEqual([a.social, b.social], ["win", "lose"], label);
          assert.ok(a2.hands[1][1] > a.hands[1][1] + 0.04 && b.head[0] > 0.15, label);
        } else if (kind === "sofa") {
          assert.ok(a.social === "talk" && a.speaking !== b.speaking && a.speaking !== a2.speaking && b.speaking !== b2.speaking, label);
        } else if (kind === "dog_cushion") {
          assert.equal(a.social, "stroke", label);
          assert.ok(Math.hypot(...a.hands[1].map((v, i) => v - a2.hands[1][i])) > 0.03, label);
        } else if (kind === "robot_vacuum") {
          assert.equal(a.social, "follow", label);
          assert.ok(a.watched, label);
        } else if (kind === "heater") {
          assert.equal(a.social, "warm", label);
          // Held out side by side, then rubbed together.
          const apart = ({ hands }) => hands[1][0] - hands[0][0];
          assert.ok(apart(a) > apart(a2) + 0.03, label);
        } else if (kind === "pet_bowl") {
          assert.ok(!a.tongue && a2.tongue && a2.head[3] > a.head[3] + 0.05, label);
        } else {
          assert.equal(a.social, { hot_rest: "hot", cold_rest: "cold", tired_rest: "tired", rest: "idle",
            airflow: "breeze", music: "groove", vacuum: "follow", fresh_air: "inhale", window: "gaze" }[activity], label);
          assert.equal(a2.breath, activity === "cold_rest", label);
          assert.ok(Math.max(...a.head.map((v, i) => Math.abs(v - a2.head[i]))) > 0.08, label);
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("pets, the robot and Mori act out feelings, rest and the robot vacuum on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
      .every(({ renderer }) => renderer?.residentGroups.has("cat1")));
    // Furniture, activity, the acts of [cat, dog, robot, Mori] and two moments of them.
    const cases = [
      [null, "hot_rest", ["hot", "hot", "hot", "hot"], [2, 6]],
      [null, "cold_rest", ["cold", "cold", "cold", "cold"], [1, 6]],
      [null, "tired_rest", ["tired", "tired", "tired", "tired"], [2, 10]],
      [null, "window", [null, null, "gaze", "gaze"], [2, 10]],
      ["sofa", "sit", [null, null, "sit", "sit"], [2.5, 14]],
      ["robot_vacuum", "chase_vacuum", ["eager", "eager"], [1.3, 5.5]],
      [null, "flee_vacuum", ["wary", "wary"], [1, 5.2]],
    ];
    for (const [kind, activity, acts, times] of cases) {
      await page.evaluate(([kind, activity, count]) => {
        const world = window.fixture.state.apartment;
        world.residents = [];
        window.fixture.publish();
        world.furniture = kind ? [{ id: "item", room_id: "home", kind, x: 50, y: 50 }] : [];
        Object.assign(world.furniture_sizes, { sofa: [42, 24], robot_vacuum: [14, 14] });
        world.residents = ["cat", "dog", "robot", "mori"].slice(0, count).map((species, i) => ({ id: species, name: species, kind: species, color: "#99cbe4",
          current_room_id: "home", activity, x: 20 + 20 * i, y: 60, player: { bond: 0, can_interact: true },
          ...(kind && (activity !== "sit" || i > 1) ? { furniture_id: "item", furniture_kind: kind, seat_index: i % 2 } : {}) }));
        window.fixture.publish();
      }, [kind, activity, acts.length]);
      const ids = ["cat", "dog", "robot", "mori"].slice(0, acts.length);
      await page.waitForFunction((ids) => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer]
        .every((r) => {
          const ready = ids.every((id) => { const a = r.residentGroups.get(id); return a && !a.walk && !a.arrivalTurning && !a.arrivalPose; });
          if (ready) { r.viewerGreeting = null; r.noticeViewer = () => true; }
          return ready;
        }), ids);
      const views = await page.evaluate(([ids, times]) => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer]
        .map((r) => {
          const actors = ids.map((id) => r.residentGroups.get(id));
          for (const actor of actors) actor.idlePhase = 0;
          const look = ({ group }) => {
            const rig = group.userData.rig, pet = rig.petPose, body = pet?.body ?? rig.trunk;
            return { social: rig.social, tongue: Boolean(rig.tongue?.visible), maw: Boolean(rig.maw?.visible), tucked: Boolean(pet?.tuckedTail.visible),
              lamp: rig.lamps?.[0].material.color.getHexString() ?? null, tail: pet?.tailPivot.rotation.z,
              pose: [...(pet?.head ?? rig.head ?? body).rotation.toArray().slice(0, 3), pet?.head.position.y ?? 0, ...(body?.rotation.toArray().slice(0, 3) ?? []),
                ...rig.arms.map((arm) => arm.rotation.x), ...rig.legs.map((leg) => leg.rotation.x), ...rig.leaves.map(({ mesh }) => mesh.rotation.z)] };
          };
          const frames = times.map((time) => { for (const t of [time - 0.35, time - 0.1, time]) r.render(t * 1000, 0.016, true); return actors.map(look); });
          r.render(1000, 0.016, false);
          const still = [1, 4].map((time) => { r.render(time * 1000, 0.016, false); return actors.map(look); });
          return { frames, still };
        }), [ids, times]);
      for (const { frames: [first, second], still } of views) {
        const label = JSON.stringify({ kind, activity, first, second });
        assert.deepEqual(still[0], still[1], label);
        assert.deepEqual(first.map(({ social }) => social), acts, label);
        for (const [i, act] of acts.entries()) {
          if (act) assert.ok(Math.max(...first[i].pose.map((v, j) => Math.abs(v - second[i].pose[j]))) > 0.05, `${ids[i]} ${label}`);
        }
        const pets = first.slice(0, 2), later = second.slice(0, 2);
        if (activity === "hot_rest") assert.ok(pets.every(({ tongue }) => tongue) && later.every(({ tongue }) => !tongue) && first[2].lamp !== "8ff2be", label);
        if (activity === "cold_rest") assert.ok(pets.every(({ tucked }) => tucked), label);
        if (activity === "tired_rest") assert.ok(pets.every(({ maw }) => maw) && later.every(({ maw }) => !maw), label);
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("players think, steer the controller and put the game and the tea things away on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    // The clock below belongs to the test: the page's own loop shows stills and would pause the packing.
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
      .every(({ renderer }) => renderer?.residentGroups.has("cat1")));
    const cases = [
      ["board_game", [34, 26], "play", ["think", "move"], [0.5, 6.4]],
      ["board_game", [34, 26], "sit", ["clear", "clear"], [2.95, 7.4, 9.7, 13]],
      ["tea_table", [34, 26], "sit", ["clear", "clear"], [1, 1.5]],
      ["sofa", [42, 24], "play", ["console", "console"], [1.3, 6.2]],
      ["armchair", [24, 22], "play", ["console"], [1.3, 6.2]],
      ["chair", [18, 18], "play", ["console"], [1.3, 6.2]],
    ];
    for (const [kind, size, activity, steps, times] of cases) {
      const game = steps[0] === "console";
      await page.evaluate(({ kind, size, activity, steps, game }) => {
        const world = window.fixture.state.apartment;
        world.residents = [];
        window.fixture.publish();
        Object.assign(world.furniture_sizes, { [kind]: size, tv: [30, 12], game_console: [12, 8] });
        world.furniture = [{ id: "item", kind, room_id: "home", x: 50, y: 50 }];
        if (game) world.furniture.push({ id: "tv", kind: "tv", room_id: "home", x: 50, y: 83 }, { id: "gc", kind: "game_console", room_id: "home", x: 15, y: 80 });
        world.residents = steps.map((step, i) => ({ id: "ab"[i], name: "Player " + i, kind: "person_casual", color: "#99cbe4", activity,
          x: 50, y: 50, current_room_id: "home", furniture_id: "item", furniture_kind: kind, seat_index: i, shared_step: step, shared_id: "s",
          shared_peer_id: steps[1] ? "ba"[i] : null, tv_id: game ? "tv" : null, player: { bond: 0, can_interact: true } }));
        window.fixture.publish();
      }, { kind, size, activity, steps, game });
      const ids = steps.map((_, i) => "ab"[i]);
      await page.waitForFunction(({ ids, kind }) => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer]
        .every((r) => {
          const ready = ids.every((id) => { const a = r.residentGroups.get(id); return a?.sitting && !a.walk && !a.arrivalTurning && !a.arrivalPose; })
            && (kind !== "board_game" || r.furnitureGroups.get("item").group.userData.glbVisual);
          if (ready) { r.viewerGreeting = null; r.noticeViewer = () => true; }
          return ready;
        }), { ids, kind });
      const views = await page.evaluate(({ ids, times, game }) => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer]
        .map((r) => {
          const actors = ids.map((id) => r.residentGroups.get(id));
          const station = r.furnitureGroups.get("item").group, board = station.userData.contacts?.board;
          const world = (node, point = [0, 0, 0]) => { node.updateWorldMatrix(true, false); return node.localToWorld(r.camera.position.clone().fromArray(point)); };
          for (const actor of actors) actor.idlePhase = 0;
          const look = ({ group, seatIndex }) => {
            const rig = group.userData.rig, data = rig.prop?.userData;
            const from = (hand, node, point) => world(rig.hands[hand]).distanceTo(world(node, point)) / 1.55;
            return { play: rig.choreReady, spine: rig.spine.rotation.toArray().slice(0, 3), prop: Boolean(rig.prop),
              thumbs: data?.thumbs?.map((thumb) => thumb.position.y), chin: from(1, rig.head, [0.028, -0.092, 0.086]),
              grips: game ? [-1, 1].map((side) => from(side > 0 ? 1 : 0, rig.prop, [side * 0.066, -0.01, -0.012])) : null,
              pawn: board && from(1, board.pawns[seatIndex], board.pawnGrip), cloth: data?.tea && from(1, data.tea.cloth) };
          };
          const frames = [];
          // Only the poses count. A software renderer would still be drawing these frames when the
          // next case waits for the page, so step without drawing.
          const gl = r.renderer, draw = gl.render;
          gl.render = () => {};
          for (let i = 0, next = 0; next < times.length; i++) {
            r.render(i * 1000 / 30, 1 / 30, true);
            if (i / 30 < times[next] - 1e-6) continue;
            next++;
            /*SHOT*/
            frames.push({ actors: actors.map(look), board: board && { box: board.box.visible, lid: board.lid.rotation.x, clock: board.elapsed,
              fold: board.halves.map((half) => Math.abs(half.rotation.z)), clear: station.getObjectByName("board-right").parent === station } });
          }
          gl.render = draw;
          const screen = game && r.furnitureGroups.get("tv").group;
          const facing = game && actors.map(({ group }) => {
            const { head } = group.userData.rig, to = world(screen).sub(world(head)).setY(0).normalize();
            return world(head, [0, 0, 1]).sub(world(head)).setY(0).normalize().dot(to);
          });
          return { frames, facing, game: Boolean(screen && screen.userData.game.visible) };
        }), { ids, times, game });
      for (const { frames, facing, game: on } of views) {
        const label = JSON.stringify({ kind, steps, frames, facing, on });
        const [first, second, third, last] = frames;
        const [a] = first.actors, [a2] = second.actors;
        if (steps[0] === "think") {
          assert.ok(a.play === "think" && a.chin < 0.02 && a2.chin > 0.035, label);
        } else if (game) {
          assert.ok(on && facing.every((dot) => dot > 0.8), label);
          for (const { actors } of frames) for (const actor of actors) assert.ok(actor.play === "console" && actor.grips.every((gap) => gap < 0.014), label);
          assert.ok(a2.spine[0] > a.spine[0] + 0.15 && a.thumbs.some((y, i) => y !== a2.thumbs[i]), label);
        } else if (kind === "tea_table") {
          for (const { actors } of frames) for (const actor of actors) assert.ok(actor.play === "tea" && actor.cloth < 0.03, label);
        } else {
          assert.ok(first.board.box && first.actors[0].pawn < 0.025 && !first.actors[0].prop, label);
          assert.ok(second.board.lid < 0.05 && second.board.fold[0] === 0, label);
          assert.ok(third.board.fold[0] > 0.5 && third.board.fold[0] < 2.6, label);
          assert.ok(Math.abs(last.board.fold[0] - Math.PI) < 1e-6 && last.board.fold[1] === 0, label);
        }
      }
    }
    // The next game starts with the board laid out again.
    await page.evaluate(() => { window.fixture.state.apartment.residents = []; window.fixture.publish(); });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("wall activities turn toward the camera without moving the working spot", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    const cases = [
      ["coffee_machine", [16, 14], "coffee", { coffee_stage: "brew" }, 0],
      ["induction", [18, 14], "cook", { meal_kind: "induction" }, 90],
      ["drying_rack", [18, 10], "rest", { household_step: "hang" }, 270],
      ["washbasin", [16, 12], "wash", { wash_step: "hands" }, 0],
      ["fridge", [24, 18], "peek_fridge", {}, 0],
      ["kitchen_counter", [56, 18], "cook", {}, 0],
    ];
    for (const entry of cases) {
      const [kind] = entry;
      await page.evaluate(([kind, size, activity, extra, rotation]) => {
        const world = window.fixture.state.apartment;
        world.furniture = [{ id: kind, room_id: "home", kind, x: 50, y: 35 }];
        world.furniture_sizes[kind] = size;
        world.rotations[kind] = rotation;
        world.residents = [{ id: kind, name: "Dae", kind: "person_casual", color: "#99cbe4",
          activity, current_room_id: "home", furniture_id: kind, furniture_kind: kind,
          x: 50, y: 49, player: { bond: 0, can_interact: true }, ...extra }];
        window.fixture.publish();
      }, entry);
      await page.waitForFunction((id) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
        .every(({ renderer }) => renderer.residentGroups.has(id) && !renderer.residentGroups.get(id).walk), kind);
      const samples = await page.evaluate(async (id) => {
        const { residentRoute } = await import("/resident-routing.js");
        const { Raycaster, Vector3 } = await import("/vendor/three.module.min.js");
        const goal = residentRoute(window.fixture.state.apartment, null, { roomId: "home", x: 1.5, y: 1.47 }).at(-1);
        return [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].map(({ renderer }) => {
          const { group, finalRotation } = renderer.residentGroups.get(id);
          const model = renderer.furnitureGroups.get(id).group;
          // The fridge is looked into from beside the swing of its door (MOT-14).
          const beside = model.userData.sideAnchor;
          const anchor = beside ?? model.userData.residentAnchor;
          const spot = anchor ? model.localToWorld(model.position.clone().set(anchor.x, anchor.y, anchor.z))
            : model.position.clone().set(goal.x - renderer.worldOrigin.cx, 0, goal.y - renderer.worldOrigin.cz);
          const dx = model.position.x - group.position.x, dz = model.position.z - group.position.z;
          const yaw = Math.atan2(dx, dz);
          const front = new Vector3(0, 0, 1).applyEuler(model.rotation);
          const ahead = -(dx * front.x + dz * front.z);
          const facing = Math.sin(finalRotation) * front.x + Math.cos(finalRotation) * front.z;
          const side = (renderer.camera.position.x - group.position.x) * Math.cos(yaw)
            - (renderer.camera.position.z - group.position.z) * Math.sin(yaw);
          const rig = group.userData.rig;
          group.updateMatrixWorld(true);
          const body = group.children.find(node => node.isSkinnedMesh);
          // Sample the center and edges against the resident's head and body.
          // Stop just before the hand itself, which is part of the skinned body.
          const visible = (node, x = 0) => {
            const origin = renderer.camera.position;
            const ray = node.localToWorld(new Vector3(x, 0, 0)).sub(origin);
            const caster = new Raycaster(origin, ray.clone().normalize(), 0, ray.length() - 0.045);
            return !caster.intersectObjects([body, rig.head]).length;
          };
          return { steam: rig.prop?.userData.steam?.visible, hands: rig.hands.map(hand => [-0.02, 0, 0.02].some(x => visible(hand, x))),
            exposed: rig.prop && [-0.06, 0, 0.06].some(x => visible(rig.prop, x)),
            gap: Math.hypot(spot.x - group.position.x, spot.z - group.position.z), ahead, facing,
            across: beside && Math.cos(finalRotation - model.rotation.y - beside.yaw),
            turn: Math.atan2(Math.sin(finalRotation - yaw), Math.cos(finalRotation - yaw)), side, prop: rig.prop?.visible };
        });
      }, kind);
      for (const sample of samples) {
        if (kind === "induction" || kind === "kitchen_counter") assert.equal(sample.steam, true);
        const station = ["coffee_machine", "induction", "washbasin", "kitchen_counter"].includes(kind);
        if (station) {
          // The work is at the piece itself; the turn goes only as far as the step allows.
          assert.ok(sample.ahead > 0.15 && sample.facing < -0.85, `${kind} ${sample.ahead} ${sample.facing}`);
        } else if (kind === "fridge") {
          assert.ok(sample.gap < 1e-6 && sample.across > 1 - 1e-6, `${kind} ${sample.gap} ${sample.across}`);
        } else {
          assert.ok(sample.gap < 1e-6, kind);
          assert.ok(Math.abs(sample.turn - Math.sign(sample.side) * Math.PI / 6) < 1e-6, kind);
        }
        // Standing before the piece, their back may hide the hands and the pan from a view behind them.
        if (!station) assert.ok(sample.hands.some(Boolean), kind);
        if (kind === "drying_rack") assert.ok(sample.prop && sample.exposed, kind);
        if (kind === "induction" || kind === "kitchen_counter") assert.ok(sample.prop, kind);
      }
    }
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("panel and card show one activity icon on arrival and yield to selection, speech and reactions", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
      .every(view => view.renderer?.residentGroups.has("cat1")));
    const results = await page.evaluate(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].map(view => {
      const resident = view.renderer.residentGroups.get("cat1");
      const panel = Boolean(view.updateFloatingOverlays);
      view.selectedResidentId = null;
      view.renderer.viewerGreeting = null;
      resident.walk = null;
      resident.reaction = null;
      const sample = (time) => {
        if (panel) view.updateFloatingOverlays(time);
        else view.updateActivityIcons(time);
        const el = view.activityIcons.get("cat1")?.el;
        return el && !el.hidden && el.querySelector("svg") ? getComputedStyle(el).opacity : null;
      };
      const now = performance.now();
      resident.activity = "refill_bowl";
      const start = sample(now), held = sample(now + 1599), end = sample(now + 1600);
      resident.activity = "cook";
      view.selectedResidentId = "cat1";
      const selected = panel ? sample(now + 1700) : null;
      view.selectedResidentId = null;
      resident.activity = "wash";
      resident.reaction = "greet";
      const reaction = sample(now + 1800);
      resident.reaction = null;
      resident.activity = "read";
      resident.group.userData.rig.talking = true;
      const speaking = sample(now + 1900);
      resident.group.userData.rig.talking = false;
      resident.walk = {};
      resident.activity = "coffee";
      const walking = sample(now + 2000);
      resident.walk = null;
      const arrived = sample(now + 2100);
      return { start, held, end, selected, reaction, speaking, walking, arrived };
    }));
    for (const result of results) assert.deepEqual(result, {
      start: "1", held: "1", end: null, selected: null, reaction: null, speaking: null, walking: null, arrived: "1",
    });
    // A reduced-motion view may never receive the next animation frame.
    await page.waitForFunction(() => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")]
      .every(view => !view.activityIcons.get("cat1")?.el), null, { timeout: 5000 });
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("graphics keep picks, depth masks, seasonal limits and light state through rebuilds", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama?.firstFrameRendered);
    const result = await page.evaluate(async () => {
      const { outlineTarget } = await import("/scene/outline.js");
      const view = document.querySelector("homelife-panel").diorama;
      const s = view.renderer;
      const room = structuredClone(fixture.state);
      const world = room.apartment;
      world.residents[0].color = "#ffffff";
      world.openings = [{ id: "w", room_id: "home", kind: "window", side: "north", offset: 1 }];
      world.furniture_sizes = { sofa: [36, 22], tv: [34, 15] };
      world.furniture = ["sofa", "tv"].map((kind, i) => ({ id: kind, kind, room_id: "home", x: 28 + 45 * i, y: 35 }));
      world.bindings["furniture:tv"] = { entity_id: "media_player.tv", domain: "media_player", state: "playing" };
      world.lights = ["a", "b"].map((id, i) => ({ id, room_id: "kitchen", x: 25 + 50 * i, y: 50,
        state: "on", entity_id: "light." + id, brightness: 180, color_temp_kelvin: 3000 }));
      const frame = (motion = false) => s.render(5000, 0.016, motion);
      s.setRoom(room);
      s.setQuality("balanced", room);
      s.setWeather({ sky: "day", motion: "day" });
      s.setCelestial({ sunState: { attributes: { elevation: 30, azimuth: 95 } } });
      s.setEditMode(true);
      s.setSelection({});
      frame();
      const idle = !s.outlineMask;
      const clouds = s.cloudMeshes.map(c => c.mesh.children[0].count);
      const sofa = s.furnitureGroups.get("sofa").group;
      const point = sofa.position.clone();
      point.y += 0.25;
      point.project(s.camera);
      const rect = view.canvas.getBoundingClientRect();
      const clientX = rect.left + (point.x + 1) * rect.width / 2;
      const clientY = rect.top + (1 - point.y) * rect.height / 2;
      view.editing = true;
      const move = pointerType => view.canvas.dispatchEvent(new PointerEvent("pointermove", { pointerType, clientX, clientY }));
      move("touch");
      const touch = !s.hoverHit;
      move("mouse");
      const hover = s.hoverHit?.id;
      s.setSelection({ itemId: "sofa" });
      frame();
      const selected = outlineTarget(s).group === sofa && s.pickAt(clientX, clientY)?.id === "sofa";
      // Read pixels only in the correctness test, outside the timed frame samples.
      const THREE = await import("/vendor/three.module.min.js");
      const gl = s.renderer.getContext();
      const pixels = new Uint8Array(view.canvas.width * view.canvas.height * 4);
      const outlinedPixels = () => {
        frame();
        gl.readPixels(0, 0, view.canvas.width, view.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let n = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 255 && pixels[i + 1] === 207 && pixels[i + 2] === 101) n++;
        }
        return n;
      };
      const firstMask = s.outlineMask.previous;
      const beforeWall = outlinedPixels();
      const reused = firstMask === s.outlineMask.previous;
      sofa.position.x += 0.1;
      frame();
      const moved = firstMask !== s.outlineMask.previous;
      sofa.position.x -= 0.1;
      frame();
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), new THREE.MeshBasicMaterial());
      wall.quaternion.copy(s.camera.quaternion);
      wall.position.copy(s.camera.position);
      wall.translateZ(-1);
      s.scene.add(wall);
      const behindWall = outlinedPixels();
      wall.removeFromParent();
      wall.geometry.dispose();
      wall.material.dispose();
      const mask = s.outlineMask.target.width === view.canvas.width && s.renderer.getRenderTarget() === null;
      s.setDraft({ kind: "sofa", size: [36, 22], objectId: "sofa", roomId: "home", x: 40, y: 45 });
      s.setDraftValidity(false);
      frame();
      const invalid = outlineTarget(s).color.getHexString();
      s.setDraft(null);
      s.setSelection({ lightId: "a" });
      frame();
      const fixtureSelected = outlineTarget(s).group === s.fixtureGroups.get("a");
      s.setDraft({ objectId: "a", roomId: "kitchen", x: 40, y: 45 });
      const fixtureDraft = [false, true].map(valid => {
        s.setDraftValidity(valid);
        frame();
        const target = outlineTarget(s);
        return target.group === s.draftGroup && target.color.getHexString();
      });
      s.setDraft(null);
      s.setEditMode(false);
      const counts = () => [s.petals.geometry.drawRange.count + (s.petalsAlt?.visible ? s.petalsAlt.geometry.drawRange.count : 0), s.dust.geometry.drawRange.count,
        s.fireflyGroup.visible ? s.fireflies.filter(f => f.mesh.visible).length : 0,
        s.frostPanes.filter(f => f.visible).length, s.glows.filter(g => g.sprite.visible).length];
      const rows = [];
      const sample = (season, sky, motion = true) => {
        s.setSeason(season);
        s.setWeather({ sky, motion: sky });
        frame(motion);
        rows.push(counts());
      };
      sample("spring", "day");
      sample("autumn", "rain");
      sample("summer", "night");
      sample("spring", "day", false);
      s.setQuality("high", room);
      // A grazing sun can no longer illuminate the floor through a high-quality window.
      s.setCelestial({ sunState: { attributes: { elevation: 30, azimuth: 165 } } });
      sample("autumn", "day");
      sample("winter", "snow");
      world.lights[0].state = "off";
      world.lights[1].state = "unavailable";
      delete world.bindings["furniture:tv"];
      s.updateLiveState(room);
      sample("winter", "night");
      const memory = [];
      for (let round = 0; round < 3; round++) {
        for (const quality of ["low", "balanced", "high", "low"]) {
          s.setQuality(quality, room);
          s.renderer.setSize(300 + (quality === "high" ? 50 : 0), 220, false);
          s.setRoom(room);
          s.setEditMode(true);
          s.setSelection({ itemId: "sofa" });
          frame();
        }
        memory.push({ ...s.renderer.info.memory });
      }
      world.furniture.shift();
      s.setRoom(room);
      frame();
      return { reused, moved, beforeWall, behindWall, idle, clouds, touch, hover, selected, mask, invalid, fixtureSelected, fixtureDraft, rows, memory,
        removed: !outlineTarget(s), gl: s.renderer.getContext().getError() };
    });
    assert.deepEqual(errors, []);
    assert.ok(result.reused && result.moved);
    assert.ok(result.beforeWall > 0);
    assert.equal(result.behindWall, 0);
    assert.deepEqual(result.clouds, [5, 5, 5, 5]);
    assert.equal(result.hover, "sofa");
    assert.equal(result.invalid, "ff715e");
    assert.deepEqual(result.fixtureDraft, ["ff715e", "b6eb7a"]);
    for (const key of ["idle", "touch", "selected", "mask", "fixtureSelected", "removed"]) assert.ok(result[key], key);
    assert.deepEqual(result.rows, [
      [16, 5, 0, 0, 3], [0, 0, 0, 0, 3], [0, 0, 7, 0, 3], [0, 0, 0, 0, 3],
      [32, 10, 0, 0, 3], [0, 0, 0, 1, 3], [0, 0, 0, 1, 0],
    ]);
    assert.deepEqual(result.memory[2], result.memory[1]);
    assert.equal(result.gl, 0);

    await page.evaluate(() => {
      document.querySelector("homelife-panel").remove();
      const card = document.querySelector("homelife-card");
      card.setConfig({ type: "custom:homelife-card", mini: true });
    });
    const cards = [];
    for (let i = 0; i < 3; i++) {
      await page.waitForFunction(() => document.querySelector("homelife-card")?.firstFrameRendered);
      cards.push(await page.evaluate(() => {
        const card = document.querySelector("homelife-card");
        const scene = card.renderer;
        const memory = { ...scene.renderer.info.memory };
        card.remove();
        document.body.append(card);
        return { memory, disposed: scene._disposed, quality: scene.quality, mask: Boolean(scene.outlineMask) };
      }));
    }
    assert.deepEqual(cards[1], cards[2]);
    assert.ok(cards.every(c => c.disposed && c.quality === "balanced" && !c.mask));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("wet entry prints, grounded contacts and directional sunlight survive quality changes", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const result = await page.evaluate(() => {
      const s = document.querySelector("homelife-panel").diorama.renderer;
      const room = structuredClone(fixture.state);
      room.apartment.openings = [
        { id: "w", room_id: "home", kind: "window", side: "north", offset: 1 },
        { id: "e", room_id: "home", kind: "entry_door", side: "west", offset: 1 },
        { id: "p", room_id: "kitchen", kind: "patio_door", side: "north", offset: 0 },
      ];
      room.apartment.furniture_sizes.runner_rug = [18, 32];
      room.apartment.furniture.push({ id: "runner", kind: "runner_rug", room_id: "home", x: 20, y: 50 });
      room.apartment.rotations.runner = 90;
      let now = 5000;
      const draw = (motion = false) => s.render(now += 50, .05, motion);
      const samples = [];
      for (let i = 0; i < 3; i++) {
        s.setRoom(room);
        s.setQuality("balanced", room);
        s.setWeather({ sky: "rain", motion: "rain" });
        draw();
        const cat = s.residentGroups.get("cat1");
        const goal = { x: 1.55, y: 1.5, roomId: "home" };
        cat.group.position.set(.25 - s.worldOrigin.cx, .02, 1.5 - s.worldOrigin.cz);
        cat.walk = { points: [goal], index: 0, goal };
        for (let frame = 0; frame < 12; frame++) draw(true);
        const prints = s.footprints?.marks.length;
        const onRug = s.footprints?.marks.some(mark => mark.height === .018);
        draw();
        const cleared = !s.footprints?.mesh.visible;
        s.setQuality("high", room);
        const sun = (azimuth, elevation) => {
          s.setWeather({ sky: "day", motion: "day" });
          s.setCelestial({ sunState: { attributes: { azimuth, elevation } } });
          draw();
          const { beam, shaft } = s.windowBeams[0];
          return shaft?.visible && beam.visible ? beam.position.x : null;
        };
        const morning = sun(155, 25);
        const sunset = sun(205, 4);
        const facingAway = sun(0, 20);
        sun(155, 25);
        const shadows = s.entryShadows;
        const contact = shadows.mesh.visible && !shadows.mailbox.visible && shadows.mesh.count === 4;
        s.theta = s.targetTheta = Math.PI;
        draw();
        const cut = !s.windowBeams[0].shaft.visible;
        s.theta = s.targetTheta = 0;
        s.setWeather({ sky: "night" });
        draw();
        const dark = !s.windowBeams[0].shaft.visible && !s.windowBeams[0].beam.visible;
        s.setWeather({ sky: "snow", motion: "snow" });
        cat.baseY += .25;
        draw();
        const grounded = Math.abs(cat.contactShadow.matrixWorld.elements[13] - .018) < .001;
        const snow = !shadows.mesh.visible && shadows.mailbox.visible;
        s.setQuality("low", room);
        draw();
        samples.push({ prints, onRug, cleared, morning, sunset, facingAway, contact, cut, dark, grounded, snow,
          reset: !s.footprints && !s.entryShadows.mesh, memory: { ...s.renderer.info.memory } });
      }
      room.apartment.openings = [];
      s.setRoom(room);
      draw();
      return { samples, removed: !s.entryFloor && !s.entryShadows && !s.footprints,
        manual: !s.renderer.shadowMap.autoUpdate, gl: s.renderer.getContext().getError() };
    });
    assert.ok(result.removed && result.manual);
    assert.equal(result.gl, 0);
    for (const row of result.samples) {
      assert.ok(row.prints > 0 && row.prints <= 12);
      assert.ok(Number.isFinite(row.morning) && Number.isFinite(row.sunset) && row.morning > row.sunset);
      assert.equal(row.facingAway, null);
      for (const key of ["onRug", "cleared", "contact", "cut", "dark", "grounded", "snow", "reset"]) assert.ok(row[key], key);
    }
    assert.deepEqual(result.samples[2].memory, result.samples[1].memory);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("GFX-07~09 post-processing stays panel-high only, preserves outline occlusion, gates bloom, and avoids leaks", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 420 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));

    const result = await page.evaluate(async () => {
      const THREE = await import("/vendor/three.module.min.js");
      const view = document.querySelector("homelife-panel").diorama;
      const s = view.renderer;
      view.stop();
      const room = structuredClone(window.fixture.state);
      const world = room.apartment;
      world.furniture_sizes = { sofa: [36, 22] };
      world.furniture = [{ id: "sofa", room_id: "home", kind: "sofa", x: 50, y: 50 }];
      world.openings = [{ id: "w1", room_id: "home", side: "north", offset: 1, kind: "window" }];
      world.lights = [{ id: "l1", room_id: "home", x: 60, y: 12, state: "off", on: false, entity_id: null }];
      world.spaces.forEach(sp => { sp.lit = false; });
      s.setRoom(room);
      let now = 8000;
      const frame = () => s.render(now += 50, 0.05, true);

      s.setQuality("high", room);
      s.setWeather({ sky: "day", motion: "day" });
      s.setCelestial({ sunState: { attributes: { elevation: 30, azimuth: 210 } } });
      frame();
      const dayPost = Boolean(s.postProcess && !s.postProcess.disposed);
      const dayBloom = Boolean(s.postProcess?.bloomActive);
      const pcssRadius = s.dirLight.shadow.radius;
      const shaftSlices = s.windowBeams?.[0]?.shaft?.geometry?.index?.count ?? 0;

      // Turn on room light at night -> emissive bloom activates cleanly.
      world.lights[0].state = "on";
      world.lights[0].on = true;
      world.spaces[0].lit = true;
      s.setRoom(room);
      s.setWeather({ sky: "night", motion: "night" });
      frame();
      const nightBloom = Boolean(s.postProcess?.bloomActive);

      // Outline occlusion check with post-process depth writeback active.
      s.setEditMode(true);
      s.setSelection({ itemId: "sofa" });
      s.theta = s.targetTheta = 0;
      s.phi = s.targetPhi = 0.9;
      frame();
      const countOutline = () => {
        const gl = s.renderer.getContext();
        const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let hits = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] === 255 && pixels[i + 1] === 207 && pixels[i + 2] === 101) hits++;
        }
        return hits;
      };
      const beforeWall = countOutline();
      const wall = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), new THREE.MeshBasicMaterial());
      wall.quaternion.copy(s.camera.quaternion);
      wall.position.copy(s.camera.position);
      wall.translateZ(-1);
      s.scene.add(wall);
      frame();
      const behindWall = countOutline();
      wall.removeFromParent();
      s.setEditMode(false);
      s.setSelection({});

      // Tilt-shift toggle enables in live high mode, preserves outline occlusion, and frees gradedRT in edit mode.
      s.setTiltShift(true);
      frame();
      const tiltOn = Boolean(s.postProcess?.gradedRT);
      s.highlightResidentId = "mori";
      frame();
      const tiltBeforeWall = countOutline();
      s.scene.add(wall);
      frame();
      const tiltBehindWall = countOutline();
      wall.removeFromParent();
      wall.geometry.dispose();
      wall.material.dispose();
      s.highlightResidentId = null;
      s.setEditMode(true);
      frame();
      const tiltEditOff = !s.postProcess?.gradedRT;
      s.setEditMode(false);
      s.setTiltShift(false);

      // Quality switching frees postProcess outside high and avoids GPU resource leaks.
      const memory = [];
      for (let round = 0; round < 3; round++) {
        for (const q of ["low", "balanced", "high", "low"]) {
          s.setQuality(q, room);
          frame();
        }
        memory.push({ ...s.renderer.info.memory });
      }
      s.setQuality("balanced", room);
      const freedOnBalanced = s.postProcess === null;
      const wallTrimCount = s.houseRoot.children.filter(c => c.children?.some?.(k => k.userData?.wallTrim)).length;

      // Dashboard card must never allocate postProcess even with quality: "high".
      const card = document.querySelector("homelife-card");
      card.setConfig({ type: "custom:homelife-card", quality: "high" });
      card.renderer?.render(now += 50, 0.05, false);
      const cardAllowPost = card.renderer?.allowPostProcess;
      const cardHasPost = Boolean(card.renderer?.postProcess);

      return {
        dayPost, dayBloom, nightBloom, pcssRadius, shaftSlices, beforeWall, behindWall,
        tiltOn, tiltBeforeWall, tiltBehindWall, tiltEditOff, freedOnBalanced, wallTrimCount, cardAllowPost, cardHasPost,
        memory, gl: s.renderer.getContext().getError(),
      };
    });

    assert.deepEqual(errors, []);
    assert.equal(result.gl, 0);
    assert.ok(result.dayPost);
    assert.equal(result.dayBloom, false);
    assert.equal(result.nightBloom, true);
    assert.equal(result.pcssRadius, 3.5);
    assert.ok(result.beforeWall > 0);
    assert.equal(result.behindWall, 0);
    assert.ok(result.tiltOn && result.tiltEditOff && result.freedOnBalanced);
    assert.ok(result.tiltBeforeWall > 0 && result.tiltBehindWall === 0);
    assert.ok(result.wallTrimCount > 0);
    assert.equal(result.cardAllowPost, false);
    assert.equal(result.cardHasPost, false);
    assert.deepEqual(result.memory[2], result.memory[1]);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("AST-01 asset loader handles progress pill, 404 fallback, cache deduplication, and reconnect disposal", async () => {
  const probePng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !/404|Failed to load resource/i.test(msg.text())) {
        errors.push(msg.text());
      }
    });

    const routeHits = { probe: 0, missing: 0 };
    let releaseProbe;
    const probeGate = new Promise((resolve) => { releaseProbe = resolve; });

    await page.route("**/assets/textures/__ast01_probe.png", async (route) => {
      routeHits.probe++;
      if (routeHits.probe === 1) await probeGate;
      await route.fulfill({ status: 200, contentType: "image/png", body: probePng });
    });
    await page.route("**/assets/textures/__ast01_missing.webp", async (route) => {
      routeHits.missing++;
      await route.fulfill({ status: 404, contentType: "text/plain", body: "Not Found" });
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel").diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    });

    const pendingState = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      const r = view.renderer;
      const base = r.getAssetProgress();
      const fallbackA = r.kit.texPlaster;
      const fallbackB = r.kit.texGrass;
      const retA = r.assets.loadTexture("textures/__ast01_probe.png", {
        fallback: fallbackA,
        isSurface: true,
        onLoad: (tex) => {
          r.kit.matWallCap.map = tex;
          r.kit.matWallCap.needsUpdate = true;
        },
      });
      const retB = r.assets.loadTexture("textures/__ast01_missing.webp", {
        fallback: fallbackB,
      });
      view.updateLoadingProgress();
      return {
        base,
        returnedFallbackA: retA === fallbackA,
        returnedFallbackB: retB === fallbackB,
        progress: r.getAssetProgress(),
        pillVisible: !view.assetProgressEl.hidden,
        pillLabel: view.assetProgressEl.querySelector(".asset-progress-label")?.textContent ?? "",
      };
    });

    assert.equal(pendingState.returnedFallbackA, true);
    assert.equal(pendingState.returnedFallbackB, true);
    assert.equal(pendingState.progress.total, pendingState.base.total + 2);
    assert.ok(pendingState.progress.pending >= 1);
    assert.equal(pendingState.pillVisible, true);
    assert.match(pendingState.pillLabel, new RegExp(`/${pendingState.progress.total}\\)`));

    releaseProbe();

    await page.waitForFunction(() => {
      const view = document.querySelector("homelife-panel").diorama;
      return view.renderer.getAssetProgress().pending === 0;
    });

    const settled = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      const r = view.renderer;
      r.render(performance.now(), 0.016, false);
      const texCountAfterLoad = r.renderer.info.memory.textures;
      const hasProbeMap = Boolean(r.kit.matWallCap.map && r.kit.matWallCap.map !== r.kit.texPlaster);
      const fallbackKept = r.assets.loadTexture("textures/__ast01_missing.webp", {
        fallback: r.kit.texGrass,
      }) === r.kit.texGrass;

      // Repeated setRoom rebuilds must not trigger extra loads or leak textures.
      for (let i = 0; i < 3; i++) {
        r.assets.loadTexture("textures/__ast01_probe.png", { fallback: r.kit.texPlaster, isSurface: true });
        r.setRoom(window.fixture.state);
        r.render(performance.now(), 0.016, false);
      }

      return {
        progress: r.getAssetProgress(),
        pillHidden: view.assetProgressEl.hidden,
        hasProbeMap,
        fallbackKept,
        texCountAfterLoad,
        texCountAfterRebuild: r.renderer.info.memory.textures,
      };
    });

    assert.deepEqual(settled.progress, {
      loaded: pendingState.base.total + 2,
      total: pendingState.base.total + 2,
      pending: 0,
      failed: pendingState.base.failed + 1,
    });
    assert.equal(settled.pillHidden, true);
    assert.equal(settled.hasProbeMap, true);
    assert.equal(settled.fallbackKept, true);
    assert.equal(settled.texCountAfterRebuild, settled.texCountAfterLoad);
    assert.equal(routeHits.probe, 1);
    assert.equal(routeHits.missing, 1);

    // 3 cycles of panel disconnect/reconnect must reuse cache and avoid texture accumulation.
    const reconnectCounts = [];
    for (let i = 0; i < 3; i++) {
      const count = await page.evaluate(async () => {
        const panel = document.querySelector("homelife-panel");
        const parent = panel.parentNode;
        panel.remove();
        parent.appendChild(panel);
        window.fixture.publish();
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const r = panel.diorama.renderer;
        const tex = r.assets.loadTexture("textures/__ast01_probe.png", {
          fallback: r.kit.texPlaster,
          isSurface: true,
        });
        r.kit.matWallCap.map = tex;
        r.kit.matWallCap.needsUpdate = true;
        r.render(performance.now(), 0.016, false);
        return {
          textures: r.renderer.info.memory.textures,
          progress: r.getAssetProgress(),
        };
      });
      reconnectCounts.push(count);
    }

    assert.equal(routeHits.probe, 1, "reconnect must reuse cached valid texture without refetching");
    assert.equal(routeHits.missing, 1, "reconnect must reuse memoized 404 without refetching");
    for (const row of reconnectCounts) {
      assert.equal(row.progress.pending, 0);
      assert.equal(row.textures, reconnectCounts[0].textures);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("AST-02 loads 30 PBR textures, preserves WALL_COLORS and applyFurnitureFinish, and toggles quality without leaking", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    const textureHits = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.url().includes("/assets/textures/")) {
        textureHits.push({ url: res.url().split("/").pop(), status: res.status() });
      }
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    });

    // Seed room with WALL_COLORS ("sage"), rugs, and furniture with applyFurnitureFinish ("navy"/"satin")
    await page.evaluate(() => {
      const s = window.fixture.state;
      const w = s.apartment;
      w.spaces[0].wallpaper = "sage";
      w.furniture_sizes = { ...w.furniture_sizes, sofa: [42, 24], rug: [56, 42], runner_rug: [46, 18] };
      w.furniture = [
        { id: "f_rug", room_id: "home", kind: "rug", x: 50, y: 55 },
        { id: "f_runner", room_id: "kitchen", kind: "runner_rug", x: 50, y: 55 },
        { id: "f_sofa", room_id: "home", kind: "sofa", x: 50, y: 50, color: "navy", material: "satin" },
      ];
      window.fixture.publish();
    });

    const initial = await page.evaluate(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      r.setQuality("balanced", window.fixture.state);
      r.render(performance.now(), 0.016, false);
      const sofa = r.furnitureGroups.get("f_sofa").group;
      let sofaMat = null;
      sofa.traverse((o) => { if (!sofaMat && o.isMesh && o.material?.isMeshStandardMaterial) sofaMat = o.material; });
      const rug = r.furnitureGroups.get("f_rug").group.children[0].material;
      const wallClone = r.finishMaterials[0];
      return {
        progress: r.getAssetProgress(),
        oakColorSpace: r.kit.matOakFloor.map?.colorSpace,
        oakNormalSpace: r.kit.matOakFloor.normalMap?.colorSpace,
        oakRoughSpace: r.kit.matOakFloor.roughnessMap?.colorSpace,
        plasterNormalScale: r.kit.matPlaster.normalScale?.x,
        wallColor: wallClone?.color?.getHexString(),
        wallHasNormal: Boolean(wallClone?.normalMap),
        sofaColor: sofaMat?.color?.getHexString(),
        sofaRough: sofaMat?.roughness,
        sofaHasNormal: Boolean(sofaMat?.normalMap),
        rugHasNormal: Boolean(rug?.normalMap),
        maxAniso: r.renderer.capabilities.getMaxAnisotropy(),
        oakAniso: r.kit.matOakFloor.map?.anisotropy,
      };
    });

    assert.deepEqual(initial.progress, { loaded: 61, total: 61, pending: 0, failed: 0 });
    assert.equal(textureHits.length, 42);
    assert.ok(textureHits.every((h) => h.status === 200));
    assert.equal(initial.oakColorSpace, "srgb");
    assert.equal(initial.oakNormalSpace, "");
    assert.equal(initial.oakRoughSpace, "");
    assert.ok(initial.plasterNormalScale >= 0.2 && initial.plasterNormalScale <= 0.25);
    assert.equal(initial.wallColor, "bed0b5");
    assert.equal(initial.wallHasNormal, true);
    assert.equal(initial.sofaColor, "5c7792");
    assert.equal(initial.sofaRough, 0.4);
    assert.equal(initial.sofaHasNormal, true);
    assert.equal(initial.rugHasNormal, true);
    assert.equal(initial.oakAniso, Math.min(4, initial.maxAniso));

    // Cycle low -> balanced -> high -> low -> balanced and inspect detail maps, anisotropy & memory
    const cycle = await page.evaluate(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      const steps = [];
      for (const q of ["low", "balanced", "high", "low", "balanced"]) {
        r.setQuality(q, window.fixture.state);
        r.render(performance.now(), 0.016, false);
        const sofa = r.furnitureGroups.get("f_sofa").group;
        let sofaMat = null;
        sofa.traverse((o) => { if (!sofaMat && o.isMesh && o.material?.isMeshStandardMaterial) sofaMat = o.material; });
        const rug = r.furnitureGroups.get("f_rug").group.children[0].material;
        steps.push({
          q,
          oakNormal: Boolean(r.kit.matOakFloor.normalMap),
          oakRough: Boolean(r.kit.matOakFloor.roughnessMap),
          plasterNormal: Boolean(r.kit.matPlaster.normalMap),
          plasterVertexColors: r.kit.matPlaster.vertexColors,
          wallNormal: Boolean(r.finishMaterials[0]?.normalMap),
          sofaNormal: Boolean(sofaMat?.normalMap),
          sofaColor: sofaMat?.color?.getHexString(),
          sofaRough: sofaMat?.roughness,
          rugNormal: Boolean(rug?.normalMap),
          snowNormal: Boolean(r.kit.matSnow.normalMap),
          oakAniso: r.kit.matOakFloor.map?.anisotropy,
          geometries: r.renderer.info.memory.geometries,
          textures: r.renderer.info.memory.textures,
        });
      }
      return steps;
    });

    const maxAniso = initial.maxAniso;
    for (const s of cycle) {
      const hi = s.q !== "low";
      assert.equal(s.oakNormal, hi, s.q);
      assert.equal(s.oakRough, hi, s.q);
      assert.equal(s.plasterNormal, hi, s.q);
      assert.equal(s.plasterVertexColors, hi, s.q);
      assert.equal(s.wallNormal, hi, s.q);
      assert.equal(s.sofaNormal, hi, s.q);
      assert.equal(s.sofaColor, "5c7792", s.q);
      assert.equal(s.sofaRough, 0.4, s.q);
      assert.equal(s.rugNormal, hi, s.q);
      assert.equal(s.snowNormal, hi, s.q);
      const expectedAniso = Math.min(maxAniso, { low: 1, balanced: 4, high: 8 }[s.q]);
      assert.equal(s.oakAniso, expectedAniso, s.q);
    }
    // Second balanced pass must match first balanced pass with zero leaks
    assert.equal(cycle[4].geometries, cycle[1].geometries);
    assert.equal(cycle[4].textures, cycle[1].textures);
    assert.equal(textureHits.length, 42, "quality switching must not refetch cached textures");

    // Reconnect panel once and verify 0 extra fetches and clean cache reuse
    const afterReconnect = await page.evaluate(async () => {
      const panel = document.querySelector("homelife-panel");
      const parent = panel.parentNode;
      panel.remove();
      parent.appendChild(panel);
      window.fixture.publish();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const r = panel.diorama.renderer;
      return r.getAssetProgress();
    });
    assert.deepEqual(afterReconnect, { loaded: 61, total: 61, pending: 0, failed: 0 });
    assert.equal(textureHits.length, 42, "reconnect must reuse cached textures");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("AST-03 loads studio IBL, wall art prints, particle/decal atlases, handles seasons and 404 fallback", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    const ast03Hits = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("response", (res) => {
      const url = res.url();
      if (url.includes("/assets/env/") || url.includes("/assets/sprites/")) {
        ast03Hits.push({ path: url.split("/assets/")[1], status: res.status() });
      }
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    });

    assert.equal(ast03Hits.length, 17);
    assert.ok(ast03Hits.every((h) => h.status === 200), JSON.stringify(ast03Hits));

    const check = await page.evaluate(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      r.setQuality("balanced", window.fixture.state);
      r.render(performance.now(), 0.016, true);
      const balancedEnv = Boolean(r.scene.environment && r._studioIblTexture);
      const printMountsBalanced = r.houseRoot.getObjectsByProperty("name", "framed-prints").length;
      const printTex = r.kit.prints[0];
      const snowTex = r.snowNear?.material?.map;
      const frostIsAtlas = r.frostPanes.every((f) => f.material?.isMeshBasicMaterial && f.material.map === r.kit.texFrost);

      // Season switching checks
      r.setWeather({ sky: "day", motion: "day" });
      r.setCelestial({ lat: 37.5665, lon: 126.978, date: new Date("2026-04-15T04:00:00Z"), sunState: { elevation: 45, azimuth: 160 } });
      r.setSeason("spring");
      r.render(performance.now(), 0.016, true);
      const springPetals = r.petals.visible && !r.petalsAlt.visible;

      r.setSeason("autumn");
      r.render(performance.now(), 0.016, true);
      const autumnTwoLeaves = r.petals.visible && r.petalsAlt.visible && r.petals.material.map === r.kit.texLeaf && r.petalsAlt.material.map === r.kit.texLeafAlt;

      r.setQuality("high", window.fixture.state);
      r.setSeason("winter");
      r.setWeather({ sky: "snow", motion: "snow" });
      r.render(performance.now(), 0.016, true);
      const winterSnow = r.snowGroupFX.visible && r.frostPanes.every((f) => f.visible);

      r.setSeason("summer");
      r.setWeather({ sky: "night", motion: "night" });
      r.setCelestial({ lat: 37.5665, lon: 126.978, date: new Date("2026-07-15T14:00:00Z"), sunState: { elevation: -20, azimuth: 300 } });
      r.render(performance.now(), 0.016, true);
      const summerFireflies = r.fireflyGroup.visible;

      // Cycle low -> balanced -> high -> low -> balanced for leaks & quality rules
      const cycle = [];
      for (const q of ["low", "balanced", "high", "low", "balanced"]) {
        r.setQuality(q, window.fixture.state);
        r.render(performance.now(), 0.016, false);
        cycle.push({
          q,
          env: Boolean(r.scene.environment),
          printMounts: r.houseRoot.getObjectsByProperty("name", "framed-prints").length,
          geometries: r.renderer.info.memory.geometries,
          textures: r.renderer.info.memory.textures,
        });
      }

      return {
        progress: r.getAssetProgress(),
        balancedEnv,
        printMountsBalanced,
        printIsLoadedImage: Boolean(printTex?.image && !(printTex.image instanceof HTMLCanvasElement)),
        snowIsAtlas: Boolean(snowTex && snowTex === r.kit.texSnowflake && snowTex.repeat.x < 0.3),
        frostIsAtlas,
        springPetals,
        autumnTwoLeaves,
        winterSnow,
        summerFireflies,
        cycle,
      };
    });

    assert.deepEqual(check.progress, { loaded: 61, total: 61, pending: 0, failed: 0 });
    assert.equal(check.balancedEnv, true);
    assert.ok(check.printMountsBalanced > 0);
    assert.equal(check.printIsLoadedImage, true);
    assert.equal(check.snowIsAtlas, true);
    assert.equal(check.frostIsAtlas, true);
    assert.equal(check.springPetals, true);
    assert.equal(check.autumnTwoLeaves, true);
    assert.equal(check.winterSnow, true);
    assert.equal(check.summerFireflies, true);
    for (const s of check.cycle) {
      assert.equal(s.env, s.q !== "low", s.q);
      if (s.q === "low") assert.equal(s.printMounts, 0);
      else assert.ok(s.printMounts > 0);
    }
    assert.equal(check.cycle[4].geometries, check.cycle[1].geometries);
    assert.equal(check.cycle[4].textures, check.cycle[1].textures);
    assert.equal(ast03Hits.length, 17, "quality switching must not refetch cached AST-03 assets");

    // Reconnect panel and confirm cache reuse
    const afterReconnect = await page.evaluate(async () => {
      const panel = document.querySelector("homelife-panel");
      const parent = panel.parentNode;
      panel.remove();
      parent.appendChild(panel);
      window.fixture.publish();
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return panel.diorama.renderer.getAssetProgress();
    });
    assert.deepEqual(afterReconnect, { loaded: 61, total: 61, pending: 0, failed: 0 });
    assert.equal(ast03Hits.length, 17, "reconnect must reuse cached AST-03 assets");
    assert.deepEqual(errors, []);

    // Verify 404 fallback on studio_ibl.png and particles_atlas.png in a fresh page
    const fallbackPage = await browser.newPage({ reducedMotion: "reduce" });
    const fbErrors = [];
    fallbackPage.on("pageerror", (err) => fbErrors.push(err.message));
    fallbackPage.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("404")) fbErrors.push(msg.text());
    });
    await fallbackPage.route("**/assets/env/studio_ibl.png", (route) => route.fulfill({ status: 404, body: "" }));
    await fallbackPage.route("**/assets/sprites/particles_atlas.png", (route) => route.fulfill({ status: 404, body: "" }));
    await fallbackPage.goto(`http://127.0.0.1:${server.address().port}/`);
    await fallbackPage.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    });
    const fbState = await fallbackPage.evaluate(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      return {
        progress: r.getAssetProgress(),
        envFallbackActive: Boolean(r.scene.environment && !r._studioIblTexture),
        texFrost: r.kit.texFrost,
        frostFallbackActive: r.frostPanes.every((f) => f.material?.isShaderMaterial),
      };
    });
    assert.deepEqual(fbState.progress, { loaded: 61, total: 61, pending: 0, failed: 2 });
    assert.equal(fbState.envFallbackActive, true);
    assert.equal(fbState.texFrost, null);
    assert.equal(fbState.frostFallbackActive, true);
    assert.deepEqual(fbErrors, []);
    await fallbackPage.close();
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("AST-07 applies wallpaper patterns, night IBL, auxiliary PBR, extra particles, and memory badges with fallback", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    });

    const result = await page.evaluate(async () => {
      const s = window.fixture.state;
      const w = s.apartment;
      s.unlocks = ["blush", "lavender", "gold"];
      w.spaces[0].wallpaper = "blush";
      w.spaces[1].wallpaper = "lavender";
      w.furniture = [
        { id: "bench", room_id: "home", kind: "pyeongsang", x: 35, y: 55 },
        { id: "ondol", room_id: "home", kind: "ondol_nook", x: 75, y: 55 },
        { id: "coffee", room_id: "kitchen", kind: "coffee_machine", x: 40, y: 40 },
        { id: "fire", room_id: "home", kind: "fireplace", x: 50, y: 20 },
      ];
      window.fixture.publish();

      const panel = document.querySelector("homelife-panel");
      const r = panel.diorama.renderer;
      r.setQuality("balanced", s);
      r.render(performance.now(), 0.016, false);

      const blushMat = r.finishMaterials.find((m) => m.userData?.pbrKind === "wp_blush");
      const lavMat = r.finishMaterials.find((m) => m.userData?.pbrKind === "wp_lavender");
      const balancedWp = Boolean(blushMat?.normalMap && lavMat?.normalMap && blushMat.color.getHexString() === "ffffff" && !blushMat.vertexColors);

      // Night sky switches to dedicated nightEnvRenderTarget
      r.setWeather({ sky: "night", motion: "night" });
      r.setCelestial({ lat: 37.5665, lon: 126.978, date: new Date("2026-10-20T14:30:00Z"), sunState: { elevation: -22, azimuth: 280 } });
      const nightEnvActive = Boolean(r.nightEnvRenderTarget && r.scene.environment === r.nightEnvRenderTarget.texture);
      r.setWeather({ sky: "day", motion: "day" });
      r.setCelestial({ lat: 37.5665, lon: 126.978, date: new Date("2026-05-10T04:00:00Z"), sunState: { elevation: 40, azimuth: 180 } });
      const dayEnvRestored = Boolean(r.envRenderTarget && r.scene.environment === r.envRenderTarget.texture);

      // Quality toggle reverts wallpaper pattern cleanly without leak
      r.setQuality("low", s);
      const lowBlush = r.finishMaterials.find((m) => m.userData?.pbrKind === "wp_blush");
      const lowReverted = Boolean(lowBlush && lowBlush.normalMap === null && lowBlush.color.getHexString() === "ecc5c7");
      r.setQuality("balanced", s);
      const restoredBlush = r.finishMaterials.find((m) => m.userData?.pbrKind === "wp_blush");
      const balancedRestored = Boolean(restoredBlush?.normalMap && restoredBlush.color.getHexString() === "ffffff");

      // Open Memory Book tab and wait for badge atlas
      panel.diorama.journalOpen = true;
      panel.diorama.selectJournalTab("book");
      const bookPanel = panel.shadowRoot.querySelector("#journal-panel-book");
      const deadline = Date.now() + 5000;
      while (bookPanel.dataset.badgesReady !== "true" && Date.now() < deadline) {
        await new Promise((res) => setTimeout(res, 25));
      }
      return {
        printsCount: r.kit.prints.length,
        hasEmberTex: Boolean(r.kit.texEmber),
        hasSteamTex: Boolean(r.kit.texSteam),
        balancedWp,
        nightEnvActive,
        dayEnvRestored,
        lowReverted,
        balancedRestored,
        badgesReady: bookPanel.dataset.badgesReady === "true",
        badgeCards: bookPanel.querySelectorAll(".book-card").length,
      };
    });

    assert.equal(result.printsCount, 12);
    assert.equal(result.hasEmberTex, true);
    assert.equal(result.hasSteamTex, true);
    assert.equal(result.balancedWp, true);
    assert.equal(result.nightEnvActive, true);
    assert.equal(result.dayEnvRestored, true);
    assert.equal(result.lowReverted, true);
    assert.equal(result.balancedRestored, true);
    assert.equal(result.badgesReady, true);
    assert.equal(result.badgeCards, 45);
    assert.deepEqual(errors, []);

    // Verify 404 fallback on night IBL and memory badges atlas in a fresh page
    const fbPage = await browser.newPage({ reducedMotion: "reduce" });
    const fbErrors = [];
    fbPage.on("pageerror", (err) => fbErrors.push(err.message));
    fbPage.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("404")) fbErrors.push(msg.text());
    });
    await fbPage.route("**/assets/env/studio_ibl_night.png", (route) => route.fulfill({ status: 404, body: "" }));
    await fbPage.route("**/assets/sprites/memory_badges_atlas.webp", (route) => route.fulfill({ status: 404, body: "" }));
    await fbPage.goto(`http://127.0.0.1:${server.address().port}/`);
    await fbPage.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    });
    const fbResult = await fbPage.evaluate(async () => {
      const panel = document.querySelector("homelife-panel");
      const r = panel.diorama.renderer;
      r.setWeather({ sky: "night", motion: "night" });
      r.setCelestial({ lat: 37.5665, lon: 126.978, date: new Date("2026-10-20T14:30:00Z"), sunState: { elevation: -22, azimuth: 280 } });
      panel.diorama.journalOpen = true;
      panel.diorama.selectJournalTab("book");
      await new Promise((res) => setTimeout(res, 150));
      const bookPanel = panel.shadowRoot.querySelector("#journal-panel-book");
      return {
        nightTargetNull: r.nightEnvRenderTarget === null,
        fellBackToDayEnv: Boolean(r.envRenderTarget && r.scene.environment === r.envRenderTarget.texture),
        badgesReady: bookPanel.dataset.badgesReady === "true",
        firstGlyph: bookPanel.querySelector(".book-art")?.textContent ?? "",
      };
    });
    assert.equal(fbResult.nightTargetNull, true);
    assert.equal(fbResult.fellBackToDayEnv, true);
    assert.equal(fbResult.badgesReady, false);
    assert.ok(fbResult.firstGlyph.length > 0);
    assert.deepEqual(fbErrors, []);
    await fbPage.close();
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("AST-04 GLB loader supports swap, 404 fallback, finish isolation, edit ops, and leak-free reuse", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    // Build a spec-compliant GLB in Node (primary_body + move_lid + emissive_shade, linear COLOR_0)
    const makeBox = (w, h, d, yMin, col) => {
      const hw = w / 2, hd = d / 2, y0 = yMin, y1 = yMin + h;
      const positions = new Float32Array([
        -hw, y0, hd, hw, y0, hd, hw, y1, hd, -hw, y1, hd,
        hw, y0, -hd, -hw, y0, -hd, -hw, y1, -hd, hw, y1, -hd,
        hw, y0, hd, hw, y0, -hd, hw, y1, -hd, hw, y1, hd,
        -hw, y0, -hd, -hw, y0, hd, -hw, y1, hd, -hw, y1, -hd,
        -hw, y1, hd, hw, y1, hd, hw, y1, -hd, -hw, y1, -hd,
        -hw, y0, -hd, hw, y0, -hd, hw, y0, hd, -hw, y0, hd,
      ]);
      const normals = new Float32Array([
        0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
        0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
        1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
        -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
        0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
        0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
      ]);
      const colors = new Float32Array(24 * 3);
      for (let i = 0; i < 24; i++) colors.set(col, i * 3);
      const indices = new Uint16Array(36);
      for (let f = 0; f < 6; f++) {
        const v = f * 4;
        indices.set([v, v + 1, v + 2, v, v + 2, v + 3], f * 6);
      }
      return { positions, normals, colors, indices };
    };
    const binChunks = [];
    const bufferViews = [];
    const accessors = [];
    let binOffset = 0;
    const pushAcc = (arr, type, componentType, target) => {
      const pad = (4 - (binOffset % 4)) % 4;
      if (pad) { binChunks.push(new Uint8Array(pad)); binOffset += pad; }
      const bv = bufferViews.length;
      bufferViews.push({ buffer: 0, byteOffset: binOffset, byteLength: arr.byteLength, target });
      binChunks.push(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
      binOffset += arr.byteLength;
      const count = type === "SCALAR" ? arr.length : arr.length / 3;
      const acc = accessors.length;
      accessors.push({ bufferView: bv, componentType, count, type });
      return acc;
    };
    const addMesh = (geo, matIdx, name) => ({
      name,
      primitives: [{
        attributes: {
          POSITION: pushAcc(geo.positions, "VEC3", 5126, 34962),
          NORMAL: pushAcc(geo.normals, "VEC3", 5126, 34962),
          COLOR_0: pushAcc(geo.colors, "VEC3", 5126, 34962),
        },
        indices: pushAcc(geo.indices, "SCALAR", 5123, 34963),
        material: matIdx,
      }],
    });
    const gltf = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0, 1, 2] }],
      nodes: [
        { name: "primary_body", mesh: 0 },
        { name: "move_lid", mesh: 1, translation: [0, 0.45, 0] },
        { name: "emissive_shade", mesh: 2, translation: [0, 0.56, 0.08] },
      ],
      meshes: [
        addMesh(makeBox(0.55, 0.45, 0.5, 0, [0.9, 0.85, 0.78]), 0, "primary_body"),
        addMesh(makeBox(0.5, 0.08, 0.46, 0, [0.5, 0.35, 0.2]), 1, "move_lid"),
        addMesh(makeBox(0.14, 0.14, 0.14, 0, [1, 0.9, 0.7]), 2, "emissive_shade"),
      ],
      materials: [
        { name: "primary", pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.75 } },
        { name: "lid", pbrMetallicRoughness: { baseColorFactor: [0.85, 0.7, 0.5, 1], metallicFactor: 0.05, roughnessFactor: 0.65 } },
        { name: "glow", pbrMetallicRoughness: { baseColorFactor: [1, 0.92, 0.72, 1], metallicFactor: 0, roughnessFactor: 0.4 }, emissiveFactor: [1, 0.75, 0.35], extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1.2 } } },
      ],
      accessors,
      bufferViews,
      buffers: [{ byteLength: binOffset }],
    };
    const binPad = (4 - (binOffset % 4)) % 4;
    const binLen = binOffset + binPad;
    const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
    const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
    const jsonLen = jsonBytes.byteLength + jsonPad;
    const glbBuf = Buffer.alloc(12 + 8 + jsonLen + 8 + binLen);
    glbBuf.writeUInt32LE(0x46546c67, 0);
    glbBuf.writeUInt32LE(2, 4);
    glbBuf.writeUInt32LE(glbBuf.byteLength, 8);
    glbBuf.writeUInt32LE(jsonLen, 12);
    glbBuf.writeUInt32LE(0x4e4f534a, 16);
    Buffer.from(jsonBytes).copy(glbBuf, 20);
    glbBuf.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLen);
    glbBuf.writeUInt32LE(binLen, 20 + jsonLen);
    glbBuf.writeUInt32LE(0x004e4942, 24 + jsonLen);
    let writeOff = 28 + jsonLen;
    for (const c of binChunks) { Buffer.from(c).copy(glbBuf, writeOff); writeOff += c.byteLength; }

    const glbHits = [];
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !msg.text().includes("404")) errors.push(msg.text());
    });
    await page.route("**/assets/models/_test_chair.glb", (route) => {
      glbHits.push(route.request().url());
      route.fulfill({ status: 200, contentType: "model/gltf-binary", body: glbBuf });
    });
    await page.route("**/assets/models/_test_missing.glb", (route) => {
      route.fulfill({ status: 404, body: "" });
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
    await page.evaluate(() => {
      const w = window.fixture.state.apartment;
      w.furniture_sizes = { ...w.furniture_sizes, armchair: [20, 20], side_table: [16, 16] };
      w.furniture = [
        { id: "c1", kind: "armchair", room_id: "home", x: 30, y: 55, color: "sage", material: "matte" },
        { id: "c2", kind: "armchair", room_id: "home", x: 65, y: 55 },
        { id: "t1", kind: "side_table", room_id: "home", x: 50, y: 30 },
      ];
      w.rotations = {};
      window.fixture.publish();
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.furnitureGroups.has("c1"));

    await page.evaluate(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      r.setGlbModelOverrides({
        armchair: { path: "models/_test_chair.glb", category: "small" },
        side_table: { path: "models/_test_missing.glb", category: "small" },
      });
      r.setRoom(window.fixture.state);
    });
    await page.waitForFunction(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      const p = r.getAssetProgress();
      return p.pending === 0 && r.furnitureGroups.get("c1")?.group.userData.glbVisual && r.furnitureGroups.get("t1")?.group.userData.glbFallback === true;
    });

    const result = await page.evaluate(() => {
      const panel = document.querySelector("homelife-panel");
      const r = panel.diorama.renderer;
      const c1 = r.furnitureGroups.get("c1").group;
      const c2 = r.furnitureGroups.get("c2").group;
      const t1 = r.furnitureGroups.get("t1").group;

      const roles1 = c1.userData.glbRoles;
      const roles2 = c2.userData.glbRoles;
      const hasShadow1 = c1.children.some((c) => c.userData.floorShadow);
      const hasAnchor1 = Boolean(c1.userData.residentAnchor);
      const primaryColor1 = roles1.primary[0].material.color.getHexString();
      const primaryRough1 = roles1.primary[0].material.roughness;
      const primaryRough2 = roles2.primary[0].material.roughness;
      const primaryIsolated = roles1.primary[0].material !== roles2.primary[0].material;
      const emissiveIsolated = roles1.emissive.shade.material !== roles2.emissive.shade.material;
      const vertexColorsOn = Boolean(roles1.primary[0].material.vertexColors);
      const pickValid = roles1.primary[0].userData.pick?.id === "c1";

      // Movable & emissive animation
      roles1.movable.lid.rotation.y = 0.5;
      roles1.emissive.shade.material.emissiveIntensity = 2.0;
      const movableOk = roles1.movable.lid.rotation.y === 0.5 && roles2.movable.lid.rotation.y === 0;
      const emissiveOk = roles1.emissive.shade.material.emissiveIntensity === 2.0 && roles2.emissive.shade.material.emissiveIntensity !== 2.0;

      // Selection
      r.setSelection({ roomId: "home", itemId: "c1" });
      const selectedOk = r.objectSelectionMesh.visible === true;

      // Move draft (ghost GLB)
      r.setDraft({ objectId: "c1", roomId: "home", kind: "armchair", size: [20, 20], x: 35, y: 55, rotation: 90 });
      r.render(performance.now(), 0.016, false);
      const draftGhostOk = r.draftGroup.children.some((c) => c.userData?.glbVisual);
      r.setDraft(null);

      // Rotate 90 deg
      window.fixture.state.apartment.rotations.c1 = 90;
      r.setRoom(window.fixture.state);
      const rotatedC1 = r.furnitureGroups.get("c1").group;
      const rotatedOk = Math.abs(rotatedC1.rotation.y + Math.PI / 2) < 1e-4 && Boolean(rotatedC1.userData.glbVisual);

      // Delete c2
      window.fixture.state.apartment.furniture = window.fixture.state.apartment.furniture.filter((i) => i.id !== "c2");
      r.setRoom(window.fixture.state);
      const deletedOk = !r.furnitureGroups.has("c2") && r.furnitureGroups.has("c1");

      // Quality cycle leak check
      const cycle = [];
      for (const q of ["low", "balanced", "high", "low", "balanced"]) {
        r.setQuality(q, window.fixture.state);
        r.render(performance.now(), 0.016, false);
        cycle.push({
          q,
          geometries: r.renderer.info.memory.geometries,
          textures: r.renderer.info.memory.textures,
        });
      }

      return {
        progress: r.getAssetProgress(),
        hasShadow1,
        hasAnchor1,
        primaryColor1,
        primaryRough1,
        primaryRough2,
        primaryIsolated,
        emissiveIsolated,
        vertexColorsOn,
        pickValid,
        movableOk,
        emissiveOk,
        selectedOk,
        draftGhostOk,
        rotatedOk,
        deletedOk,
        fallbackOk: t1.userData.glbFallback === true && !t1.userData.glbVisual,
        cycle,
      };
    });

    assert.equal(glbHits.length, 1, "chair GLB must be fetched only once across instances, rotation, draft, and quality cycle");
    assert.equal(result.progress.pending, 0);
    assert.equal(result.progress.failed, 1);
    assert.equal(result.hasShadow1, true);
    assert.equal(result.hasAnchor1, true);
    assert.equal(result.primaryColor1, "8ca481");
    assert.equal(result.primaryRough1, 0.95);
    assert.equal(result.primaryRough2, 0.75);
    assert.equal(result.primaryIsolated, true);
    assert.equal(result.emissiveIsolated, true);
    assert.equal(result.vertexColorsOn, true);
    assert.equal(result.pickValid, true);
    assert.equal(result.movableOk, true);
    assert.equal(result.emissiveOk, true);
    assert.equal(result.selectedOk, true);
    assert.equal(result.draftGhostOk, true);
    assert.equal(result.rotatedOk, true);
    assert.equal(result.deletedOk, true);
    assert.equal(result.fallbackOk, true);
    assert.equal(result.cycle[4].geometries, result.cycle[1].geometries);
    assert.equal(result.cycle[4].textures, result.cycle[1].textures);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("AST-05 loads 12 core GLB models, reduces drawcalls, preserves interactions/seasons, and does not leak", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const errors = [];
  const ast05Hits = [];
  const ast05Statuses = new Map();
  const ast05Names = [
    "garden_tree.glb",
    "garden_bush.glb",
    "plant.glb",
    "planter_box.glb",
    "guitar.glb",
    "piano.glb",
    "cat_tree.glb",
    "armchair.glb",
    "fruit_basket.glb",
    "bathtub.glb",
    "toilet.glb",
    "coffee_machine.glb",
  ];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("response", (res) => {
      const u = res.url();
      for (const name of ast05Names) {
        if (u.endsWith(`/assets/models/${name}`)) {
          ast05Hits.push(name);
          ast05Statuses.set(name, res.status());
        }
      }
    });

    const url = `http://127.0.0.1:${server.address().port}/`;
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    }, { timeout: 20000 });

    // Place all 10 AST-05 furniture kinds + rely on yard trees/bushes.
    await page.evaluate(() => {
      const w = window.fixture.state.apartment;
      w.spaces[0].width = 10;
      w.spaces[0].height = 8;
      w.furniture_sizes = {
        ...w.furniture_sizes,
        plant: [12, 12],
        planter_box: [16, 12],
        guitar: [10, 10],
        piano: [20, 12],
        cat_tree: [14, 14],
        armchair: [20, 18],
        fruit_basket: [10, 10],
        bathtub: [24, 20],
        toilet: [14, 16],
        coffee_machine: [12, 10],
      };
      w.furniture = [
        { id: "p1", kind: "plant", room_id: "home", x: 12, y: 20 },
        { id: "pb1", kind: "planter_box", room_id: "home", x: 28, y: 20 },
        { id: "g1", kind: "guitar", room_id: "home", x: 44, y: 20 },
        { id: "pi1", kind: "piano", room_id: "home", x: 64, y: 20 },
        { id: "ct1", kind: "cat_tree", room_id: "home", x: 84, y: 20 },
        { id: "ac1", kind: "armchair", room_id: "home", x: 16, y: 65, color: "sage", material: "matte" },
        { id: "ac2", kind: "armchair", room_id: "home", x: 38, y: 65 },
        { id: "fb1", kind: "fruit_basket", room_id: "home", x: 54, y: 65 },
        { id: "bt1", kind: "bathtub", room_id: "home", x: 74, y: 65 },
        { id: "tl1", kind: "toilet", room_id: "home", x: 90, y: 65 },
        { id: "cm1", kind: "coffee_machine", room_id: "home", x: 54, y: 42 },
      ];
      window.fixture.publish();
    });

    await page.waitForFunction(() => {
      const r = document.querySelector("homelife-panel")?.diorama?.renderer;
      if (!r) return false;
      if (r.getAssetProgress().pending !== 0) return false;
      const ids = ["p1", "pb1", "g1", "pi1", "ct1", "ac1", "ac2", "fb1", "bt1", "tl1", "cm1"];
      return ids.every((id) => Boolean(r.furnitureGroups.get(id)?.group?.userData?.glbVisual));
    }, { timeout: 20000 });

    const beforeAfter = await page.evaluate(async () => {
      const panel = document.querySelector("homelife-panel");
      const r = panel.diorama.renderer;
      const renderOnce = () => {
        const info = r.renderer.info;
        const prevAuto = info.autoReset;
        info.autoReset = false;
        info.reset();
        r.render();
        const stats = {
          calls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
        };
        info.autoReset = prevAuto;
        return stats;
      };

      r.setQuality("high");
      const glbStats = renderOnce();

      // Verify runtime hooks on mounted GLB instances
      const ac1 = r.furnitureGroups.get("ac1").group;
      const ac2 = r.furnitureGroups.get("ac2").group;
      const finishIsolated = ac1.userData.glbRoles.primary[0].material !== ac2.userData.glbRoles.primary[0].material
        && ac1.userData.glbRoles.primary[0].material.color.getHexString() === "8ca481";

      const tl1 = r.furnitureGroups.get("tl1").group;
      const lid = tl1.userData.glbRoles.movable.lid;
      const water = tl1.userData.glbRoles.movable.water;
      const lidRest = lid.rotation.x;
      const waterRest = water.position.y;
      tl1.userData.setToiletState("use");
      const toiletOpen = lid.rotation.x < lidRest - 1.0;
      tl1.userData.setToiletState("flush");
      const toiletFlush = water.position.y > waterRest + 0.03;
      tl1.userData.setToiletState(null);

      const cm1 = r.furnitureGroups.get("cm1").group;
      const lamp = cm1.userData.glbRoles.emissive.lamp;
      const hasTabletop = Boolean(cm1.getObjectByName("tabletop"));
      cm1.userData.setBrewing(true);
      const brewOn = lamp.material.emissiveIntensity > 1.0;
      cm1.userData.setBrewing(false);
      const brewOff = lamp.material.emissiveIntensity === 0;

      // Seasonal tinting on garden GLBs
      const gardenCount = r.gardenBushes.length;
      const gardenOwnerCount = new Set(r.gardenBushes.map((b) => b.owner)).size;
      r.setSeason("spring");
      const springHex = r.gardenBushes[0]?.mesh?.material?.color?.getHexString?.();
      r.setSeason("autumn");
      const autumnHex = r.gardenBushes[0]?.mesh?.material?.color?.getHexString?.();
      const flowersHiddenAutumn = r.flowerMeshes.every((fl) => !fl.visible);
      r.setSeason("winter");
      const flowersHiddenWinter = r.flowerMeshes.every((fl) => !fl.visible);
      r.setSeason("spring");
      const flowersShownSpring = r.flowerMeshes.every((fl) => fl.visible);

      // Quality toggle leak check
      const cycle = [];
      for (const q of ["low", "balanced", "high", "low", "balanced", "high"]) {
        r.setQuality(q);
        cycle.push(renderOnce());
      }

      // Measure procedural-only baseline by disabling all 12 AST-05 GLB overrides temporarily
      const disables = Object.fromEntries([
        "garden_tree", "garden_bush", "plant", "planter_box", "guitar",
        "piano", "cat_tree", "armchair", "fruit_basket", "bathtub",
        "toilet", "coffee_machine",
      ].map((k) => [k, null]));
      r.setGlbModelOverrides(disables);
      r.setRoom(window.fixture.state, true);
      const procStats = renderOnce();
      r.setGlbModelOverrides(null);
      r.setRoom(window.fixture.state, true);

      return {
        glbStats,
        procStats,
        finishIsolated,
        toiletOpen,
        toiletFlush,
        hasTabletop,
        brewOn,
        brewOff,
        gardenCount,
        gardenOwnerCount,
        springHex,
        autumnHex,
        flowersHiddenAutumn,
        flowersHiddenWinter,
        flowersShownSpring,
        cycle,
      };
    });

    for (const name of ast05Names) {
      assert.equal(ast05Statuses.get(name), 200, `expected HTTP 200 for ${name}`);
    }
    const uniqueHits = new Set(ast05Hits);
    assert.equal(uniqueHits.size, 12, `expected all 12 GLBs fetched, got ${uniqueHits.size}`);
    assert.equal(ast05Hits.length, 12, `expected each GLB fetched exactly once across rebuilds/quality switches, got ${ast05Hits.length}`);
    assert.ok(
      beforeAfter.glbStats.calls < beforeAfter.procStats.calls,
      `expected drawcall reduction with AST-05 GLBs: GLB=${beforeAfter.glbStats.calls} vs proc=${beforeAfter.procStats.calls}`,
    );
    assert.equal(beforeAfter.finishIsolated, true);
    assert.equal(beforeAfter.toiletOpen, true);
    assert.equal(beforeAfter.toiletFlush, true);
    assert.equal(beforeAfter.hasTabletop, true);
    assert.equal(beforeAfter.brewOn, true);
    assert.equal(beforeAfter.brewOff, true);
    assert.equal(beforeAfter.gardenCount, beforeAfter.gardenOwnerCount, "expected 1 foliage entry per garden tree/bush GLB");
    assert.notEqual(beforeAfter.springHex, beforeAfter.autumnHex);
    assert.equal(beforeAfter.flowersHiddenAutumn, true);
    assert.equal(beforeAfter.flowersHiddenWinter, true);
    assert.equal(beforeAfter.flowersShownSpring, true);
    assert.equal(beforeAfter.cycle[5].geometries, beforeAfter.cycle[2].geometries);
    assert.equal(beforeAfter.cycle[5].textures, beforeAfter.cycle[2].textures);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

test("AST-06 loads 13 extended/hand-prop GLB models, reduces drawcalls, preserves hooks, and does not leak", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const ast06Names = [
      "pet_bowl.glb",
      "pet_bed.glb",
      "scratching_post.glb",
      "turntable.glb",
      "board_game.glb",
      "washbasin.glb",
      "toaster.glb",
      "floor_lamp.glb",
      "fan.glb",
      "mailbox.glb",
      "umbrella_stand.glb",
      "pet_ball.glb",
      "mug_cup.glb",
    ];
    const ast06Hits = [];
    const ast06Statuses = new Map();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });
    page.on("response", (res) => {
      const u = res.url();
      for (const name of ast06Names) {
        if (u.endsWith(`/assets/models/${name}`)) {
          ast06Hits.push(name);
          ast06Statuses.set(name, res.status());
        }
      }
    });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      return d?.firstFrameRendered && d.renderer?.getAssetProgress().pending === 0;
    }, { timeout: 15000 });

    await page.evaluate(() => {
      const w = window.fixture.state.apartment;
      w.spaces[0].width = 10;
      w.spaces[0].height = 8;
      w.furniture_sizes = {
        ...w.furniture_sizes,
        pet_bowl: [10, 10],
        pet_bed: [14, 14],
        scratching_post: [12, 12],
        turntable: [12, 12],
        board_game: [20, 16],
        washbasin: [14, 12],
        toaster: [10, 10],
        floor_lamp: [10, 10],
        fan: [10, 10],
        mailbox: [10, 10],
        umbrella_stand: [10, 10],
        pet_ball: [8, 8],
      };
      w.furniture = [
        { id: "pbw1", kind: "pet_bowl", room_id: "home", x: 10, y: 20 },
        { id: "pbd1", kind: "pet_bed", room_id: "home", x: 24, y: 20 },
        { id: "sp1", kind: "scratching_post", room_id: "home", x: 40, y: 20 },
        { id: "tt1", kind: "turntable", room_id: "home", x: 56, y: 20 },
        { id: "bg1", kind: "board_game", room_id: "home", x: 78, y: 22 },
        { id: "wb1", kind: "washbasin", room_id: "home", x: 14, y: 55 },
        { id: "ts1", kind: "toaster", room_id: "home", x: 30, y: 55 },
        { id: "fl1", kind: "floor_lamp", room_id: "home", x: 44, y: 55 },
        { id: "fn1", kind: "fan", room_id: "home", x: 58, y: 55 },
        { id: "mb1", kind: "mailbox", room_id: "home", x: 72, y: 55 },
        { id: "us1", kind: "umbrella_stand", room_id: "home", x: 84, y: 55 },
        { id: "bl1", kind: "pet_ball", room_id: "home", x: 92, y: 55 },
      ];
      w.residents = [
        { id: "p1", kind: "human_1", name: "Min", current_room_id: "home", activity: "drink", x: 48, y: 76, color: "#6a9ed4", player: { bond: 0, can_interact: true } },
        ...w.residents,
      ];
      window.fixture.publish();
    });

    await page.waitForFunction(() => {
      const r = document.querySelector("homelife-panel")?.diorama?.renderer;
      if (!r || r.getAssetProgress().pending !== 0) return false;
      const ids = ["pbw1", "pbd1", "sp1", "tt1", "bg1", "wb1", "ts1", "fl1", "fn1", "mb1", "us1", "bl1"];
      const furnOk = ids.every((id) => Boolean(r.furnitureGroups.get(id)?.group?.userData?.glbVisual));
      const cupProp = r.residentGroups.get("p1")?.group?.userData?.rig?.prop;
      const cupOk = Boolean(cupProp?.children?.some((c) => c.userData?.glbVisual));
      return furnOk && cupOk;
    }, { timeout: 20000 });

    const stats = await page.evaluate(() => {
      const r = document.querySelector("homelife-panel").diorama.renderer;
      const renderOnce = () => {
        const info = r.renderer.info;
        const prevAuto = info.autoReset;
        info.autoReset = false;
        info.reset();
        r.render();
        const stats = {
          calls: info.render.calls,
          triangles: info.render.triangles,
          geometries: info.memory.geometries,
          textures: info.memory.textures,
        };
        info.autoReset = prevAuto;
        return stats;
      };

      r.setQuality("high");
      const glbStats = renderOnce();

      const pbw = r.furnitureGroups.get("pbw1").group;
      const food = pbw.userData.glbRoles.movable.food;
      pbw.userData.setLevel(0.4);
      const bowlScaled = food.visible && food.scale.y < 0.5;
      pbw.userData.setLevel(0);
      const bowlHidden = !food.visible;
      pbw.userData.setLevel(1);

      const mb = r.furnitureGroups.get("mb1").group;
      const flag = mb.userData.glbRoles.movable.flag;
      mb.userData.liveTarget.setFlag(true);
      const flagUp = flag.rotation.x === 0;
      mb.userData.liveTarget.setFlag(false);
      const flagDown = Math.abs(flag.rotation.x - Math.PI / 2) < 1e-4;

      const wb = r.furnitureGroups.get("wb1").group;
      wb.userData.setRunning(true);
      const washWaterOk = wb.children.some((c) => c.userData?.preserveOnGlbSwap && c.isGroup && c.visible);
      wb.userData.setRunning(false);

      const fl = r.furnitureGroups.get("fl1").group;
      const shadeOk = fl.userData.liveTarget.outerShadeMat === fl.userData.glbRoles.emissive.shade.material;

      const tt = r.furnitureGroups.get("tt1").group;
      const ttOk = Boolean(tt.getObjectByName("tabletop")) && tt.userData.turntableDisc === tt.userData.glbRoles.movable.disc;

      const ts = r.furnitureGroups.get("ts1").group;
      const tsOk = Boolean(ts.getObjectByName("tabletop")) && ts.userData.toast === ts.userData.glbRoles.movable.toast;

      const bg = r.furnitureGroups.get("bg1").group;
      const bgPawnsOk = bg.userData.pawns?.length === 2 && bg.userData.pawns.every((p) => p.parent === bg);

      const bl = r.furnitureGroups.get("bl1").group;
      const blOk = bl.userData.ballMesh === bl.userData.glbRoles.movable.ball;

      const cupProp = r.residentGroups.get("p1")?.group?.userData?.rig?.prop;
      const cupGlbOk = Boolean(cupProp?.children?.some((c) => c.userData?.glbVisual));

      const cycle = [];
      for (const q of ["low", "balanced", "high", "low", "balanced", "high"]) {
        r.setQuality(q);
        cycle.push(renderOnce());
      }

      // Measure procedural-only baseline by disabling all 13 AST-06 GLB overrides
      const disables = Object.fromEntries([
        "pet_bowl", "pet_bed", "scratching_post", "turntable", "board_game",
        "washbasin", "toaster", "floor_lamp", "fan", "mailbox",
        "umbrella_stand", "pet_ball", "mug_cup",
      ].map((k) => [k, null]));
      r.setGlbModelOverrides(disables);
      r.setRoom(window.fixture.state, true);
      const procStats = renderOnce();
      r.setGlbModelOverrides(null);
      r.setRoom(window.fixture.state, true);

      return {
        glbStats,
        procStats,
        bowlScaled,
        bowlHidden,
        flagUp,
        flagDown,
        washWaterOk,
        shadeOk,
        ttOk,
        tsOk,
        bgPawnsOk,
        blOk,
        cupGlbOk,
        cycle,
      };
    });

    for (const name of ast06Names) {
      assert.equal(ast06Statuses.get(name), 200, `expected HTTP 200 for ${name}`);
    }
    assert.equal(new Set(ast06Hits).size, 13, `expected all 13 AST-06 GLBs fetched, got ${new Set(ast06Hits).size}`);
    assert.equal(ast06Hits.length, 13, `expected each AST-06 GLB fetched exactly once, got ${ast06Hits.length}`);
    assert.ok(
      stats.glbStats.calls < stats.procStats.calls,
      `expected drawcall reduction with AST-06 GLBs: GLB=${stats.glbStats.calls} vs proc=${stats.procStats.calls}`,
    );
    assert.equal(stats.bowlScaled, true);
    assert.equal(stats.bowlHidden, true);
    assert.equal(stats.flagUp, true);
    assert.equal(stats.flagDown, true);
    assert.equal(stats.washWaterOk, true);
    assert.equal(stats.shadeOk, true);
    assert.equal(stats.ttOk, true);
    assert.equal(stats.tsOk, true);
    assert.equal(stats.bgPawnsOk, true);
    assert.equal(stats.blOk, true);
    assert.equal(stats.cupGlbOk, true);
    assert.equal(stats.cycle[5].geometries, stats.cycle[2].geometries);
    assert.equal(stats.cycle[5].textures, stats.cycle[2].textures);
    assert.deepEqual(errors, []);
    console.log("AST-06 browser stats:", JSON.stringify({ glb: stats.glbStats, proc: stats.procStats }));
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a garden crop, the cooking and the homegrown meal show on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));
    const scenes = () => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")];
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes = { planter_box: [18, 12], induction: [18, 14] };
      world.furniture = [{ id: "planter", kind: "planter_box", room_id: "home", x: 30, y: 40 },
        { id: "stove", kind: "induction", room_id: "home", x: 75, y: 40 }];
      // The shapes the live planner sends for a garden and a kitchen project.
      world.residents = [{ id: "cook", kind: "person_maker", name: "Ada", current_room_id: "home", color: "#99cbe4",
        player: { bond: 0, can_interact: true }, activity: "create", x: 30, y: 40,
        furniture_id: "planter", furniture_kind: "planter_box", household_step: "sow",
        project: { interest: { gardening: 70 }, goal: { desk: "planter", kind: "tomatoes", stage: "ready", topic: "daily" } } }];
      window.fixture.publish();
    });
    for (const [step, stage] of [["sow", "sowing"], ["water", "watering"], ["harvest", "harvesting"]]) {
      await page.evaluate(([step, stage]) => {
        const member = window.fixture.state.apartment.residents[0];
        member.household_step = step;
        member.project.goal.stage = stage;
        window.fixture.publish();
      }, [step, stage]);
      await page.waitForFunction(([source, step, stage]) => eval(source)().every(({ renderer }) => {
        const resident = renderer.residentGroups.get("cook");
        return resident?.activity === "household_" + step && resident.furnitureId === "planter"
          && renderer.furnitureGroups.get("planter").group.userData.crop?.name === "tomatoes/" + stage;
      }), [`(${scenes})`, step, stage]);
    }
    // Paused: the crop stays in the planter at the stage it reached.
    await page.evaluate(() => {
      const member = window.fixture.state.apartment.residents[0];
      Object.assign(member, { activity: "rest", furniture_id: null, furniture_kind: null, household_step: null });
      Object.assign(member.project.goal, { stage: "watering", reason: "rest" });
      window.fixture.publish();
    });
    await page.waitForFunction((source) => eval(source)().every(({ renderer }) => {
      const data = renderer.furnitureGroups.get("planter").group.userData;
      const model = renderer.furnitureGroups.get("planter").group.getObjectByName("move_plants");
      return data.crop?.name === "tomatoes/watering" && !data.hobby.plants.visible && model?.visible === false;
    }), `(${scenes})`);
    await page.evaluate(() => {
      const member = window.fixture.state.apartment.residents[0];
      Object.assign(member, { activity: "cook", meal_kind: "induction", furniture_id: "stove", furniture_kind: "induction", x: 75,
        project: { interest: { cooking: 60 }, goal: { desk: "stove", kind: "new_menu", stage: "simmer", topic: "daily",
          ingredient: { crop: "tomatoes", grower: "mori", grower_name: "Mori" } } } });
      window.fixture.publish();
    });
    await page.waitForFunction((source) => eval(source)().every(({ renderer }) => {
      const resident = renderer.residentGroups.get("cook");
      const data = renderer.furnitureGroups.get("planter").group.userData;
      return resident?.activity === "cook" && resident.group.userData.rig.prop?.userData.dish === "induction"
        && !data.crop && data.hobby.plants.visible
        && renderer.furnitureGroups.get("planter").group.getObjectByName("move_plants").visible;
    }), `(${scenes})`);
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-diorama-action="select-live-resident"][data-resident-id="cook"]').click();
    const card = panel.locator(".live-resident-project");
    assert.match(await card.textContent(), /새 메뉴 · 조리.*모리님이 키운 토마토 사용/s);
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const member = state.apartment.residents[0];
      Object.assign(member, { activity: "snack", furniture_id: null, furniture_kind: null,
        dish: { kind: "new_menu", cook: "cook", cook_name: "Ada", crop: "tomatoes", grower: "mori", grower_name: "Mori" },
        project: { interest: { cooking: 60 }, goal: null, last: "new_menu" } });
      state.journal = [{ at: 45000, event: "resident_ate_homegrown", resident_id: "cook", resident_name: "Ada",
        detail: "new_menu", cook: "cook", cook_name: "Ada", crop: "tomatoes", grower: "mori", grower_name: "Mori" }];
      publish();
    });
    assert.match(await card.textContent(), /모리님이 키운 토마토로 직접 만든 새 메뉴 먹는 중/);
    await page.waitForFunction((source) => eval(source)().every(({ renderer }) =>
      renderer.residentGroups.get("cook")?.group.userData.rig.prop?.userData.served), `(${scenes})`);
    assert.match(await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      return view.formatJournalEvent(window.fixture.state.journal[0]);
    }), /모리님이 키운 토마토로 직접 만든 요리/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("a shared picture book, a present and a lesson show on the panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const world = state.apartment;
      world.furniture_sizes = { desk: [20, 14] };
      world.furniture = [{ id: "desk", kind: "desk", room_id: "home", x: 25, y: 25 },
        { id: "desk2", kind: "desk", room_id: "home", x: 75, y: 25 }];
      const base = { created_at: 40000, version: 1, cause: "friend", topic: "home" };
      world.works = [
        { ...base, id: "mori:1", author: "mori", name: "Mori", kind: "picture_book", result: "text", seed: 11,
          display: "desk", first: false, coauthor: "ada", coauthor_name: "Ada" },
        { ...base, id: "ada:2", author: "ada", name: "Ada", kind: "watercolor", result: "picture", seed: 23,
          display: "desk2", first: false, owner: "mori", owner_name: "Mori",
          given: { from: "ada", from_name: "Ada", to: "mori", to_name: "Mori", at: 41000 } },
      ];
      world.display_slots = [];
      const person = { player: { bond: 0, can_interact: true }, activity: "rest", current_room_id: "home" };
      world.residents = [
        { ...person, id: "mori", kind: "mori", name: "Mori", color: "#98bd5e", x: 38, y: 68, social_peer_id: "ada",
          lesson: { field: "writing", role: "teacher", peer: "ada", peer_name: "Ada" },
          project: { interest: { writing: 80 }, goal: null, ambition: { kind: "author", progress: 12, target: 36 } } },
        { ...person, id: "ada", kind: "person_maker", name: "Ada", color: "#99cbe4", x: 62, y: 68, social_peer_id: "mori",
          lesson: { field: "writing", role: "learner", peer: "mori", peer_name: "Mori" },
          project: { interest: { art: 70 }, goal: null } },
      ];
      state.journal = [
        { at: 41000, event: "resident_gift", resident_id: "ada", resident_name: "Ada", detail: "watercolor",
          work_id: "ada:2", peer_id: "mori", peer_name: "Mori" },
      ];
      publish();
    });
    const scenes = () => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")];
    await page.waitForFunction((source) => eval(source)().every(({ renderer }) => {
      const shown = (id) => renderer.furnitureGroups.get(id)?.group.userData.display?.name ?? "";
      return shown("desk").includes("picture_book") && shown("desk2").includes("watercolor")
        && renderer.residentGroups.get("ada")?.group.userData.rig.talking;
    }), `(${scenes})`);
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-diorama-action="select-live-resident"][data-resident-id="mori"]').click();
    const card = panel.locator(".live-resident-project");
    assert.match(await card.textContent(), /Ada님에게 알려 주는 중 · 문학.*꿈 · 작가 되기 12\/36/s);
    const texts = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      const gallery = () => view.find(".work-gallery div").textContent;
      view.openWork("mori:1");
      const book = gallery();
      view.openWork("ada:2");
      return { book, gift: gallery(), journal: view.formatJournalEvent(window.fixture.state.journal[0]) };
    });
    assert.match(texts.book, /그림책.*글 모리 · 그림 Ada/);
    assert.match(texts.gift, /선물 · Ada님 → 모리님/);
    assert.match(texts.journal, /모리님에게 작품을 선물했어요 · 수채/);
    assert.equal(await page.locator("homelife-card .work-gallery, homelife-card [data-diorama-action]").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("blocked purifier and toilet show a sip or a wait, and a fresh basin view washes hands", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    for (const [kind, step, x, y, label] of [
      ["water_purifier", null, 95, 87, "act_drink"],
      ["toilet", "use", 50, 88, "act_toilet_wait"],
      ["toilet", "flush", 50, 50, "act_toilet_wait"],
      ["washbasin", "hands", 50, 50, "act_wash_hands"],
    ]) {
      const id = kind + step;
      await page.evaluate(({ id, kind, step, x, y }) => {
        const world = window.fixture.state.apartment;
        world.furniture_sizes[kind] = !step ? [10, 10] : step === "hands" ? [16, 12] : [24, 24];
        world.rotations[kind] = 0;
        world.furniture = [{ id: kind, kind, x, y, room_id: "home" }];
        const member = { id, name: "Dae", kind: "person_casual", current_room_id: "home",
          activity: "rest", x: 40, y: 40, player: { bond: 0, can_interact: true } };
        world.residents = [member];
        // Exercise the same resident changing plans as well as opening mid-step.
        if (!step || step === "use") window.fixture.publish();
        Object.assign(member, { activity: step ? "toilet" : "drink", toilet_step: step,
          coping: step ? null : { kind: "cool_drink" }, furniture_id: kind, furniture_kind: kind, x, y });
        window.fixture.publish();
      }, { id, kind, step, x, y });
      await settled(page, id);
      const result = await page.evaluate(({ id, label }) => {
        const view = document.querySelector("homelife-panel").diorama;
        const r = view.renderer, actor = r.residentGroups.get(id), rig = actor.group.userData.rig;
        actor.idlePhase = 0;
        const frames = [.1, 1.8, 3.2].map(t => {
          r.render(t * 1000, .016, true);
          return { yaw: rig.head.rotation.y, tip: rig.cupTip, cup: rig.prop?.visible };
        });
        return { visible: actor.group.visible, station: actor.furnitureId, frames, wash: actor.washStep,
          text: view.find(".live-resident-activity").textContent, expected: view.copy[label] };
      }, { id, label });
      assert.ok(result.visible && result.text.includes(result.expected), JSON.stringify(result));
      if (step === "hands") {
        assert.equal(result.wash, "hands");
        assert.equal(result.station, kind);
      } else {
        assert.equal(result.station, undefined);
        const [start, middle, end] = result.frames;
        if (step) assert.ok(Math.abs(start.yaw - end.yaw) > .2);
        else assert.ok(middle.cup && middle.tip < -.3 && end.tip === 0);
      }
    }
    // A failed new action cannot pull someone out of a private fixture.
    const hidden = await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const world = state.apartment;
      world.furniture = [
        { id: "toilet", kind: "toilet", x: 40, y: 35, room_id: "home" },
        { id: "water_purifier", kind: "water_purifier", x: 95, y: 87, room_id: "home" },
      ];
      const member = { ...world.residents[0], id: "inside", activity: "toilet", toilet_step: "use",
        furniture_id: "toilet", furniture_kind: "toilet", x: 40, y: 35 };
      world.residents = [member];
      const r = document.querySelector("homelife-panel").diorama.renderer;
      const visible = () => {
        publish();
        r.render(performance.now(), .016, false);
        return r.residentGroups.get("inside").group.visible;
      };
      const before = visible();
      Object.assign(member, { activity: "drink", toilet_step: null, furniture_id: "water_purifier",
        furniture_kind: "water_purifier", x: 95, y: 87 });
      return [before, visible(), visible()];
    });
    assert.deepEqual(hidden, [false, false, false]);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("appliance phases reach panel and card and unlocking requires confirmation", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture = [{ id: "machine", kind: "washer", room_id: "home", x: 50, y: 50 }];
      world.furniture_sizes.washer = [22,22];
      world.bindings["furniture:machine"] = { entity_id: "switch.a", name: "Machine", domain: "switch", state: "on" };
    });
    for (const [phase, color] of [[null, "89949e"], ["running", "8ff2be"], ["done", "ffd27a"]]) {
      await page.evaluate((phase) => {
        window.fixture.state.apartment.bindings["furniture:machine"].appliance_phase = phase;
        window.fixture.publish();
      }, phase);
      await page.waitForFunction((color) => [document.querySelector("homelife-panel").diorama, document.querySelector("homelife-card")].every(({ renderer }) =>
        renderer.furnitureLiveTargets.get("machine")?.target.ledMat?.color.getHexString() === color), color);
    }
    await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      const lock = { entity_id: "lock.a", name: "Front", domain: "lock", state: "locked" };
      window.fixture.state.apartment.bindings["opening:front"] = lock;
      view.world.bindings["opening:front"] = lock;
      window.unlockAttempt = view.toggleBoundObject("opening", "front");
    });
    const panel = page.locator("homelife-panel");
    await panel.locator(".confirm-dialog[open]").waitFor();
    assert.equal((await windowCalls(page, "homelife/toggle_object")).length, 0);
    await page.keyboard.press("Escape");
    // Escape hides the dialog before its queued close event settles the first request.
    await page.evaluate(() => window.unlockAttempt);
    assert.equal((await windowCalls(page, "homelife/toggle_object")).length, 0);
    await page.evaluate(() => {
      window.unlockAttempt = document.querySelector("homelife-panel").diorama.toggleBoundObject("opening", "front");
    });
    await panel.locator(".confirm-dialog-ok").click();
    await page.evaluate(() => window.unlockAttempt);
    const calls = await windowCalls(page, "homelife/toggle_object");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].confirmed_unlock, "lock.a");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-05 welcome, HA-15 device transitions, pet poses and dancing on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    for (const [kind, human, animal] of [
      ["oven", "device_start", "device_start"], ["oven", "wait_cooking", "pet_breeze"],
      ["oven", "cooking_done", "pet_bask"], ["washer", "await_finish", "pet_watch_tv"],
      ["coffee_machine", "smell_coffee", "pet_groove"], ["humidifier", "enjoy_mist", "pet_breeze"],
      ["air_purifier", "watch_cover", "watch_cover"], ["turntable", "dance_together", "pet_groove"],
      ["entry_door", "welcome_home", "pet_welcome"],
      ["turntable", "rest", "rest"],
    ]) {
      await page.evaluate(([kind, human, animal]) => {
        const world = window.fixture.state.apartment;
        const petUnit = { pet_breeze: "fan", pet_bask: "heater", pet_watch_tv: "tv", pet_groove: "turntable" }[animal] ?? kind;
        world.furniture = [{ id: "unit", room_id: "home", kind, x: 50, y: 22 }];
        if (petUnit !== kind) world.furniture.push({ id: "second", room_id: "home", kind: petUnit, x: 80, y: 22 });
        for (const item of world.furniture) world.furniture_sizes[item.kind] ??= [16, 14];
        world.residents = ["a", "b", "pet"].map((id, i) => ({
          id, name: id, kind: i === 2 ? "cat" : "person_casual", color: "#99cbe4",
          activity: i === 2 ? animal : human, current_room_id: "home", x: [41, 59, 77][i], y: 57,
          dance_peer_id: human === "dance_together" && i < 2 ? (i ? "a" : "b") : null,
          furniture_id: human === "rest" ? null : i === 2 && petUnit !== kind ? "second" : "unit",
          furniture_kind: human === "rest" ? null : i === 2 ? petUnit : kind,
          tv_id: i === 2 && petUnit === "tv" ? "second" : null,
          shade_eyes: human === "watch_cover" && i < 2,
          player: { bond: 0, can_interact: true },
        }));
        world.openings = [];
        if (human === "welcome_home") {
          world.furniture = [];
          world.openings = [{ id: "entry", room_id: "home", side: "north", offset: 1, kind }];
          world.residents.splice(1, 1);
          for (const member of world.residents) Object.assign(member, {
            opening_id: "entry", furniture_id: null, furniture_kind: null,
          });
        }
        window.views15 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
        window.fixture.publish();
      }, [kind, human, animal]);
      await page.waitForFunction(([human, animal]) => window.views15().every(r => (human === "welcome_home" ? ["a", "pet"] : ["a", "b", "pet"]).every(id => {
        const v = r?.residentGroups.get(id);
        return v?.activity === (id === "pet" ? animal : human) && !v.walk && !v.arrivalTurning && !v.arrivalPose;
      })), [human, animal]);
      const results = await page.evaluate(() => window.views15().map(r => {
        r.viewerGreeting = null;
        r.noticeViewer = () => true;
        const [a,b,p] = ["a","b","pet"].map(id => r.residentGroups.get(id)?.group.userData.rig);
        const sample = t => {
          r.render(t, 0.016, true);
          return [a.spine, a.head, ...a.arms, ...a.elbows, p.petPose.head, p.petPose.body].flatMap(v => [v.rotation.x,v.rotation.y,v.rotation.z]);
        };
        r.render(80000, 0, false);
        // Drive the pair clock from the same instant regardless of page load speed.
        const lead = r.residentGroups.get("a");
        if (lead.dancePeer) lead.danceStart = 80;
        const poses = [80200, 80900, 81600, 82700, 83900].map(sample);
        const pos = hand => hand.getWorldPosition(hand.position.clone());
        if (lead.activity === "welcome_home") {
          const door = r.openingGroups.get("entry").worldPos;
          const facing = Math.min(...[lead, r.residentGroups.get("pet")].map(info => {
            const delta = door.clone().sub(info.group.position);
            return Math.cos(info.finalRotation - Math.atan2(delta.x, delta.z));
          }));
          return { poses, facing, clearance: Math.min(...[a.head, ...a.hands].map(part => pos(part).z - door.z)) };
        }
        const gap = Math.max(...a.hands.map((hand, i) => pos(hand).distanceTo(pos(b.hands[1-i]))));
        const unit = r.furnitureGroups.get("unit").group;
        const toward = unit.position.clone().sub(lead.group.position);
        const facing = Math.cos(lead.group.rotation.y - Math.atan2(toward.x, toward.z));
        const clearance = Math.min(...[a.head, ...a.hands].map(part => {
          const point = unit.worldToLocal(pos(part));
          return Math.hypot(point.x, point.z);
        }));
        return { poses, gap, facing, clearance };
      }));
      for (const {poses, gap, facing, clearance} of results) {
        assert.ok(poses.flat().every(Number.isFinite));
        if (human === "dance_together") assert.ok(gap < 0.055, String(gap));
        // The mist is enjoyed with both hands on the humidifier and the face in it (MOT-11).
        else if (human !== "rest") assert.ok(facing > 0.9 && (human === "enjoy_mist" || clearance > 0.25), JSON.stringify({human, facing, clearance}));
        if (human !== "rest") for (const [lo, hi] of [[0,18],[18,24]]) {
          assert.ok(poses.some(p => p.slice(lo,hi).some((x,i) => Math.abs(x - poses[0][lo+i]) > 0.04)), human + "/" + animal);
        }
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("monthly newsletter shows the collected range and links to works that remain", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const ko of [false, true]) {
      const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: ko ? 390 : 1100, height: 800 } });
      await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state${ko ? "&ko" : ""}`);
      await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
      await page.evaluate(() => {
        window.fixture.state.newsletters = [];
        window.fixture.publish();
      });
      const panel = page.locator("homelife-panel");
      await panel.locator('[data-diorama-action="journal"]').click();
      const newsletter = panel.locator(".newsletter");
      await newsletter.locator("summary").click();
      await newsletter.locator(".newsletter-empty").waitFor();
      assert.equal(await newsletter.locator(".newsletter-issue").isVisible(), false);
      await page.evaluate(() => {
        const { state, publish } = window.fixture;
        const work = { id: "mori:1", author: "mori", name: "Mori", created_at: 45000, kind: "memo",
          result: "text", topic: "evening", cause: "daily", version: 1, seed: 7, first: true, display: null };
        Object.assign(state.apartment, { works: [work], auto_display: true, display_slots: [] });
        const who = { resident_id: "mori", resident_name: "Mori" };
        state.newsletters = [
          { month: "1970-02", from: 2678400, until: 2700000, final: false, partial: false,
            works: [], together: [], season: [] },
          { month: "1970-01", from: 45000, until: 2000000, final: true, partial: true,
            works: [{ ...who, at: 45000, event: "resident_work_finished", detail: "memo", work_id: work.id }],
            together: [{ ...who, at: 50000, event: "friend_memory", peer_id: "luna", peer_name: "Luna" }],
            season: [] },
        ];
        publish();
      });
      await newsletter.locator(".newsletter-quiet").waitFor();
      assert.equal(await newsletter.locator("li").count(), 0);
      await newsletter.locator(".newsletter-month").selectOption("1970-01");
      await newsletter.locator("li").first().waitFor();
      assert.equal(await newsletter.locator("li").count(), 2);
      assert.equal(await newsletter.locator('[data-section="season"]').isVisible(), false);
      assert.equal(await newsletter.locator(".newsletter-partial").isVisible(), true);
      const text = await newsletter.textContent();
      assert.match(text, ko ? /집계 범위 1970\. 1\. 1\. ~ 1970\. 1\. 24\./ : /Collected Jan 1, 1970 – Jan 24, 1970/);
      assert.match(text, ko ? /Luna님과 친구가 되었어요/ : /became friends with Luna/);
      // Nothing in the list widens the drawer on a small screen.
      assert.equal(await newsletter.evaluate(node => node.scrollWidth <= node.clientWidth), true);
      await newsletter.locator("li button").click();
      await panel.locator(".work-gallery canvas").waitFor();
      assert.equal(await newsletter.locator("li").first().isVisible(), false);
      await page.evaluate(() => {
        window.fixture.state.apartment.works = [];
        window.fixture.publish();
      });
      await newsletter.locator("summary").click();
      assert.equal(await newsletter.locator("li button").count(), 0);
      assert.equal(await newsletter.locator("li").count(), 2);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("panel and card follow a trip to the library", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const publish = (changes) => page.evaluate((changes) => {
      const { state, publish } = window.fixture;
      const mori = state.apartment.residents[1];
      for (const key of ["away", "borrowed_book", "opening_id", "furniture_id", "furniture_kind", "household_step"]) delete mori[key];
      Object.assign(state.apartment, {
        openings: [{ id: "front", room_id: "home", side: "south", offset: 1, kind: "entry_door" }],
        furniture: [{ id: "shoes", room_id: "home", kind: "shoe_cabinet", x: 30, y: 80 }, { id: "chair", room_id: "home", kind: "armchair", x: 60, y: 30 }],
        furniture_sizes: { shoe_cabinet: [14, 8], armchair: [26, 24] },
      });
      Object.assign(mori, changes);
      publish();
    }, changes);
    const panel = page.locator("homelife-panel");
    const card = page.locator("homelife-card");
    const body = (tag) => page.evaluate((tag) => {
      const el = document.querySelector(tag);
      return (el.diorama?.renderer ?? el.renderer).residentGroups.has("mori");
    }, tag);
    const until = (text, host = panel.locator(".live-resident-activity")) =>
      host.filter({ hasText: text }).waitFor();
    const shot = async (name) => {
      if (!process.env.OUTING_SHOT) return;
      await page.waitForTimeout(400);
      await panel.screenshot({ path: `${process.env.OUTING_SHOT}-${name}.png` });
    };
    await panel.locator('.resident-portrait[data-resident-id="mori"]').click();

    await publish({ activity: "outing_prepare", furniture_id: "shoes", furniture_kind: "shoe_cabinet", household_step: "shoes", x: 30, y: 80 });
    await until("외출 준비 중");
    assert.equal(await body("homelife-panel"), true);
    await shot("prepare");

    // Out: no body on either screen, and nothing on the card can be done to them.
    await publish({ activity: "outing_away", away: true, x: null, y: null });
    await until("도서관에 갔어요");
    assert.equal(await body("homelife-panel"), false);
    assert.match(await panel.locator(".live-resident-room").innerText(), /도서관 \(집 밖\)/);
    assert.match(await panel.locator(".player-dialog").innerText(), /곧 돌아와요/);
    for (const action of ["greet", "play"]) {
      assert.equal(await panel.locator(`[data-interaction="${action}"]`).isDisabled(), true);
    }
    assert.equal(await panel.locator('[data-diorama-action="focus-resident"]').isDisabled(), true);
    assert.equal(await panel.locator(".live-resident-temperature").innerText(), "");
    await shot("away");
    await card.scrollIntoViewIfNeeded();
    await until("모리: 도서관에 갔어요", card.locator(".residents span"));
    assert.equal(await body("homelife-card"), false);
    await card.screenshot({ path: process.env.OUTING_SHOT && `${process.env.OUTING_SHOT}-card-away.png` });
    await panel.scrollIntoViewIfNeeded();
    // Selecting them again is harmless.
    await panel.locator('.resident-portrait[data-resident-id="cat1"]').click();
    await panel.locator('.resident-portrait[data-resident-id="mori"]').click();
    await until("도서관에 갔어요");

    await publish({ activity: "outing_return", opening_id: "front", x: 50, y: 82 });
    await until("책을 빌려 돌아오는 중");
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("mori"));
    assert.equal(await panel.locator('[data-interaction="greet"]').isDisabled(), false);
    await shot("return");

    await publish({ activity: "read", borrowed_book: true, furniture_id: "chair", furniture_kind: "armchair", x: 60, y: 30 });
    await until("빌린 책을 읽는 중");
    await settled(page, "mori");
    await shot("read");
    await card.scrollIntoViewIfNeeded();
    await until("모리: 빌린 책을 읽는 중", card.locator(".residents span"));
    assert.equal(await body("homelife-card"), true);
    await card.screenshot({ path: process.env.OUTING_SHOT && `${process.env.OUTING_SHOT}-card-read.png` });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

// LIFE-11: a resident linked to a real person goes out and comes home with them.
poseTest("panel links a person and both screens follow them out and home", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    const card = page.locator("homelife-card");
    const shot = async (target, name) => {
      if (!process.env.FAMILY_SHOT) return;
      await page.waitForTimeout(400);
      await target.screenshot({ path: `${process.env.FAMILY_SHOT}-${name}.png` });
    };
    const settings = () => page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.setEditing(true); d.editTab = "settings"; d.refresh(); });
    await settings();
    const section = panel.locator(".family-links");
    await section.waitFor({ state: "visible" });
    // Pets and robots cannot stand for anybody, and nothing is chosen for the administrator.
    const selects = section.locator("select");
    await selects.first().waitFor();
    assert.equal(await section.locator('select[data-resident-id="cat1"]').count(), 0);
    const mori = section.locator('select[data-resident-id="mori"]');
    assert.equal(await mori.inputValue(), "");
    assert.match(await section.innerText(), /비어 보입니다/);
    assert.match(await section.innerText(), /짐작할 수 있습니다/);
    await mori.selectOption("person.anna");
    await page.waitForFunction(() => window.fixture.familyLinks?.mori === "person.anna");
    assert.equal(await mori.inputValue(), "person.anna");
    await shot(section, "settings");
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(false));

    const publish = (changes) => page.evaluate((changes) => {
      const { state, publish } = window.fixture;
      const member = state.apartment.residents.find((item) => item.id === "mori");
      for (const key of ["away", "opening_id"]) delete member[key];
      state.apartment.openings = [{ id: "front", room_id: "home", side: "south", offset: 1, kind: "entry_door" }];
      Object.assign(member, changes);
      publish();
    }, changes);
    const body = (tag) => page.evaluate((tag) => {
      const el = document.querySelector(tag);
      return (el.diorama?.renderer ?? el.renderer).residentGroups.has("mori");
    }, tag);
    const until = (text, host = panel.locator(".live-resident-activity")) => host.filter({ hasText: text }).waitFor();
    await panel.locator('.resident-portrait[data-resident-id="mori"]').click();

    await publish({ activity: "family_leave", opening_id: "front", x: 50, y: 82 });
    await until("외출 준비 중");
    assert.equal(await body("homelife-panel"), true);

    await publish({ activity: "family_away", away: true, x: null, y: null });
    await until("외출 중");
    assert.equal(await body("homelife-panel"), false);
    assert.match(await panel.locator(".live-resident-room").innerText(), /집 밖/);
    const words = await panel.locator(".live-resident-card").innerText();
    assert.doesNotMatch(words, /도서관|책|person\./);
    assert.equal(await panel.locator('[data-interaction="greet"]').isDisabled(), true);
    await shot(panel, "away");
    await card.scrollIntoViewIfNeeded();
    await until("모리: 외출 중", card.locator(".residents span"));
    assert.equal(await body("homelife-card"), false);
    await shot(card, "card-away");

    await publish({ activity: "family_return", opening_id: "front", x: 50, y: 82 });
    await until("모리: 돌아오는 중", card.locator(".residents span"));
    assert.equal(await body("homelife-card"), true);
    await shot(card, "card-return");
    await panel.scrollIntoViewIfNeeded();
    await until("돌아오는 중");
    await shot(panel, "return");

    // Unlinking clears the choice and the resident is simply there.
    await publish({ activity: "family_away", away: true, x: null, y: null });
    await settings();
    await mori.selectOption("");
    await page.waitForFunction(() => !window.fixture.familyLinks.mori);
    await publish({ activity: "rest", x: 50, y: 60 });
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(false));
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.has("mori"));
    await card.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector("homelife-card").renderer.residentGroups.has("mori"));
    await shot(card, "card-unlinked");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-06 safety notices mark the room on panel and card, and a resident steps back to point", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const { state } = window.fixture;
      const world = state.apartment;
      world.furniture = [{ id: "unit", room_id: "home", kind: "washer", x: 50, y: 22 }];
      world.furniture_sizes.washer = [16, 14];
      world.bindings = { "furniture:unit": { entity_id: "binary_sensor.probe", domain: "binary_sensor", device_class: "moisture", state: "on", name: "probe" } };
      world.residents = [{ id: "a", name: "a", kind: "person_casual", color: "#99cbe4", activity: "safety_look", current_room_id: "home",
        x: 50, y: 65, furniture_id: "unit", furniture_kind: "washer", player: { bond: 0, can_interact: true } }];
      const hazard = (id, kind, unknown, room_id) => ({ id, kind: "hazard", resident_id: null, params: { entity_id: `binary_sensor.${id}`, room_id, hazard: kind, unknown } });
      state.notices = [hazard("a", "moisture", false, "home"), hazard("b", "smoke", true, "kitchen"),
        { id: "nt_rain", kind: "rain_forecast", resident_id: null, params: { date: "2026-12-16" }, created_at: 1 }];
      window.views06 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
      window.fixture.publish();
    });
    await page.waitForFunction(() => window.views06().every(r => {
      const v = r?.residentGroups.get("a");
      return v?.activity === "safety_look" && !v.walk && !v.arrivalTurning && !v.arrivalPose && r.hazardGroup?.children.length === 2;
    }));
    const panel = page.locator("homelife-panel .resident-home-notices");
    await panel.locator(".hazard-notice").first().waitFor();
    assert.equal(await panel.locator(".hazard-notice").count(), 2);
    assert.match(await panel.innerText(), /누수 센서가 감지했어요\. 직접 확인해 주세요\./);
    assert.match(await panel.innerText(), /연기 센서를 확인할 수 없어요/);
    assert.equal(await page.locator("homelife-card .hazards p").count(), 2);
    assert.equal(await page.locator("homelife-card .hazards button").count(), 0);
    const poses = await page.evaluate(() => window.views06().map(r => {
      r.viewerGreeting = null;
      r.noticeViewer = () => true;
      const info = r.residentGroups.get("a");
      const rig = info.group.userData.rig;
      r.render(80000, 0.016, true);
      const toward = r.furnitureGroups.get("unit").group.position.clone().sub(info.group.position);
      return { arm: rig.arms[1].rotation.x, back: rig.legs[1].rotation.x,
        facing: Math.cos(info.group.rotation.y - Math.atan2(toward.x, toward.z)) };
    }));
    for (const pose of poses) assert.ok(pose.arm < -0.9 && pose.back > 0.15 && pose.facing > 0.9, JSON.stringify(pose));
    if (process.env.HA06_SHOT) {
      await page.screenshot({ path: process.env.HA06_SHOT, fullPage: true });
      await page.evaluate(() => { const r = window.views06()[0]; r.focusRoom("home"); for (let i = 0; i < 60; i += 1) { r.zoomBy?.(1.06); r.render(81000 + i * 100, 0.1, true); } });
      await page.locator("homelife-panel canvas").first().screenshot({ path: process.env.HA06_SHOT.replace(".png", "-close.png") });
    }
    await panel.locator('[data-notice-id="a"]').click();
    assert.deepEqual(await page.evaluate(() => window.fixture.calls.find(({ type }) => type === "homelife/dismiss_notice")),
      { type: "homelife/dismiss_notice", notice_id: "a" });
    await page.evaluate(() => { window.fixture.state.notices = []; window.fixture.publish(); });
    await page.waitForFunction(() => window.views06().every(r => !r.hazardGroup));
    assert.equal(await page.locator("homelife-card .hazards").isHidden(), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-07 a dry plant wilts on panel and card, one person checks its soil, and it perks up", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture = [{ id: "pot", room_id: "home", kind: "plant", x: 50, y: 40 }];
      world.furniture_sizes.plant = [16, 16];
      window.plant07 = (stage, activity) => {
        world.bindings = { "furniture:pot": { entity_id: "sensor.soil", domain: "sensor", device_class: "moisture", unit: "%", state: "9", name: "soil", soil_stage: stage, soil_threshold: 20 } };
        world.residents = [{ id: "a", name: "a", kind: "person_casual", color: "#99cbe4", activity, current_room_id: "home",
          x: 50, y: activity === "rest" ? 75 : 54, furniture_id: activity === "rest" ? null : "pot", furniture_kind: activity === "rest" ? null : "plant", player: { bond: 0, can_interact: true } }];
        window.fixture.publish();
      };
      window.views07 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
      window.plant07("parched", "check_soil");
    });
    const arrived = (activity) => page.waitForFunction((activity) => window.views07().every(r => {
      const v = r?.residentGroups.get("a");
      return v?.activity === activity && !v.walk && !v.arrivalTurning && !v.arrivalPose
        && r.furnitureGroups.get("pot")?.group.userData.glbVisual;
    }), activity);
    const read = () => page.evaluate(() => window.views07().map(r => {
      r.viewerGreeting = null;
      r.noticeViewer = () => true;
      const info = r.residentGroups.get("a");
      const rig = info.group.userData.rig;
      // The gesture moves in beats: take its furthest reach and deepest head tilt over one cycle.
      let reach = Infinity, head = 0, arm = 0;
      const pot = r.furnitureGroups.get("pot").group;
      const leaves = pot.getObjectByName("foliage_leaves");
      const soil = pot.getObjectByName("soil-overlay");
      pot.updateWorldMatrix(true, true);
      const spot = pot.localToWorld(pot.position.clone().set(...pot.userData.contacts.soil));
      const hand = rig.hands?.[1] ?? rig.handSockets?.[1] ?? rig.elbows[1];
      for (let time = 80000; time < 86000; time += 200) {
        r.render(time, 0.2, true);
        info.group.updateWorldMatrix(true, true);
        reach = Math.min(reach, hand.getWorldPosition(pot.position.clone()).distanceTo(spot));
        head = Math.max(head, Math.abs(rig.head.rotation.z));
        arm = Math.min(arm, rig.arms[1].rotation.x);
      }
      const toward = pot.position.clone().sub(info.group.position);
      leaves.geometry.computeBoundingBox();
      return { dist: info.group.position.distanceTo(pot.position), top: leaves.geometry.boundingBox.max.y, soil: Boolean(soil?.visible), arm, head, reach,
        facing: Math.cos(info.group.rotation.y - Math.atan2(toward.x, toward.z)) };
    }));
    await arrived("check_soil");
    const dry = await read();
    for (const view of dry) {
      assert.ok(view.soil && view.facing > 0.9 && view.arm < -0.6 && view.head > 0.1 && view.reach < 0.16, JSON.stringify(view));
    }
    if (process.env.HA07_SHOT) await page.screenshot({ path: process.env.HA07_SHOT, fullPage: true });
    await page.evaluate(() => window.plant07("fine", "plant_cheer"));
    await arrived("plant_cheer");
    const fine = await read();
    for (const [i, view] of fine.entries()) {
      assert.ok(!view.soil && view.facing > 0.9 && view.top > dry[i].top + 0.05, JSON.stringify([dry[i], view]));
    }
    if (process.env.HA07_SHOT) await page.screenshot({ path: process.env.HA07_SHOT.replace(".png", "-cheer.png"), fullPage: true });
    await page.evaluate(() => window.plant07(null, "rest"));
    await arrived("rest");
    for (const view of await read()) assert.ok(!view.soil && view.head < 0.1, JSON.stringify(view));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-08 stuffy air: a resident fans one hand by the face and tugs at the collar on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "no-preference", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.residents = [{ id: "a", name: "a", kind: "person_casual", color: "#99cbe4", activity: "stuffy", comfort: "stuffy",
        current_room_id: "home", x: 50, y: 60, furniture_id: null, player: { bond: 0, can_interact: true } }];
      window.views08 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
      window.fixture.publish();
    });
    await page.waitForFunction(() => window.views08().every(r => {
      const v = r?.residentGroups.get("a");
      return v?.activity === "stuffy" && !v.walk && !v.arrivalTurning && !v.arrivalPose;
    }));
    const views = await page.evaluate(() => window.views08().map(r => {
      r.viewerGreeting = null;
      r.noticeViewer = () => true;
      const info = r.residentGroups.get("a");
      const rig = info.group.userData.rig;
      const point = info.group.position.clone();
      const at = part => part.getWorldPosition(point.clone());
      const samples = [];
      for (let time = 80000; time < 90000; time += 100) {
        r.render(time, 0.1, true);
        info.group.updateWorldMatrix(true, true);
        const head = at(rig.head);
        const hands = [0, 1].map(i => at(rig.hands?.[i] ?? rig.handSockets?.[i] ?? rig.elbows[i]));
        samples.push({ fanner: hands[1].distanceTo(head), collar: hands[0].distanceTo(head), drop: head.y - hands[0].y,
          arm: rig.arms[1].rotation.x, elbow: rig.elbows[1].rotation.x });
      }
      return samples;
    }));
    for (const samples of views) {
      const span = key => Math.max(...samples.map(s => s[key])) - Math.min(...samples.map(s => s[key]));
      const least = key => Math.min(...samples.map(s => s[key]));
      // One hand swings by the face while the other stays at the collar, tugging.
      assert.ok(least("arm") < -1.2 && span("elbow") > 0.5 && least("fanner") < 0.24, JSON.stringify(samples[0]));
      assert.ok(least("collar") < 0.26 && least("drop") > 0.1 && span("collar") > 0.02, JSON.stringify(samples[0]));
    }
    if (process.env.HA08_SHOT) {
      await page.screenshot({ path: process.env.HA08_SHOT, fullPage: true });
      await page.evaluate(() => { const r = window.views08()[0]; r.focusRoom("home"); for (let i = 0; i < 60; i += 1) { r.zoomBy?.(1.08); r.render(92000 + i * 100, 0.1, true); } r.render(81000, 0.1, true); });
      await page.locator("homelife-panel canvas").first().screenshot({ path: process.env.HA08_SHOT.replace(".png", "-close.png") });
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-10 quiet music and a game: a small nod on foot, and a seated watcher who clenches a fist", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "no-preference", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, { sofa: [42, 24], tv: [38, 16] });
      world.furniture.push({ id: "sofa10", kind: "sofa", room_id: "home", x: 50, y: 35 }, { id: "tv10", kind: "tv", room_id: "home", x: 50, y: 86 });
      const person = (id, more) => ({ id, name: id, kind: "person_casual", color: "#99cbe4", current_room_id: "home", furniture_id: null,
        player: { bond: 0, can_interact: true }, ...more });
      world.residents = [person("a", { activity: "music_nod", x: 20, y: 60 }),
        person("b", { activity: "watch_game", x: 50, y: 35, furniture_id: "sofa10", seat_index: 0, tv_id: "tv10" })];
      window.views10 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
      window.fixture.publish();
    });
    await page.waitForFunction(() => window.views10().every(r => ["a", "b"].every(id => {
      const v = r?.residentGroups.get(id);
      return r.furnitureGroups?.has("tv10") && v && ["music_nod", "watch_game"].includes(v.activity) && !v.walk && !v.arrivalTurning && !v.arrivalPose;
    })));
    const views = await page.evaluate(() => window.views10().map(r => {
      r.viewerGreeting = null;
      r.noticeViewer = () => true;
      const nod = r.residentGroups.get("a"), game = r.residentGroups.get("b");
      const tv = r.furnitureGroups.get("tv10").group;
      const toTv = Math.atan2(tv.position.x - game.group.position.x, tv.position.z - game.group.position.z);
      const samples = [];
      for (let time = 80000; time < 90000; time += 100) {
        r.render(time, 0.1, true);
        const a = nod.group.userData.rig, b = game.group.userData.rig;
        samples.push({ head: a.head.rotation.x, toe: a.legs[1].rotation.x, arm: a.arms[1].rotation.x,
          fist: b.arms[1].rotation.x, elbow: b.elbows[1].rotation.x, lean: b.spine.rotation.x, leg: b.legs[1].rotation.x,
          off: Math.abs(Math.atan2(Math.sin(game.group.rotation.y - toTv), Math.cos(game.group.rotation.y - toTv))) });
      }
      return samples;
    }));
    for (const samples of views) {
      const span = key => Math.max(...samples.map(s => s[key])) - Math.min(...samples.map(s => s[key]));
      // Quiet music: head and toe keep time while the arms stay down.
      assert.ok(span("head") > 0.25 && span("toe") > 0.1 && span("arm") < 0.1, JSON.stringify(samples[0]));
      // The game: seated toward the screen, the fist comes up and pumps.
      assert.ok(span("fist") > 0.4 && span("elbow") > 0.6 && span("lean") > 0.08, JSON.stringify(samples[0]));
      assert.ok(samples.every(s => s.leg < -1 && s.off < 1), JSON.stringify(samples[0]));
    }
    if (process.env.HA10_SHOT) {
      await page.evaluate(() => { const r = window.views10()[0]; r.focusRoom("home"); for (let i = 0; i < 60; i += 1) { r.zoomBy?.(1.04); r.render(92000 + i * 100, 0.1, true); } r.render(83600, 0.1, true); });
      await page.locator("homelife-panel canvas").first().screenshot({ path: process.env.HA10_SHOT });
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("fine controls send once on release, follow HA, and never send what was cancelled", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1"));
    await page.evaluate(() => {
      const state = window.fixture.state.apartment;
      state.furniture.push({ id: "f_light", kind: "floor_lamp", room_id: "home", x: 30, y: 30 }, { id: "f_tv", kind: "tv", room_id: "home", x: 70, y: 30 });
      state.bindings["furniture:f_light"] = { entity_id: "light.floor", domain: "light", name: "Floor", state: "on", link: "aaa", controls: {
        brightness: { value: 40, min: 1, max: 100, step: 1 }, color_temp: { value: 3000, min: 2000, max: 6500, step: 50 } } };
      state.bindings["furniture:f_tv"] = { entity_id: "media_player.tv", domain: "media_player", name: "TV", state: "playing", link: "bbb", controls: {
        pause: {}, volume: { value: 20, min: 0, max: 100, step: 1 } } };
      window.fixture.publish();
      const view = document.querySelector("homelife-panel").diorama;
      view.setEditing(true);
      view.selectRoom("home");
      view.itemId = "f_light";
      view.refresh();
      view.find(".object-details").open = true;
    });
    const slider = (id) => page.locator(`homelife-panel .inspector-ha-controls input[data-control="${id}"]`);
    const sent = () => page.evaluate(() => window.fixture.calls.filter(({ type }) => type === "homelife/control_object")
      .map(({ type, ...data }) => data));
    const report = (key, id, value) => page.evaluate(([key, id, value]) => {
      window.fixture.state.apartment.bindings[key].controls[id].value = value;
      window.fixture.publish();
    }, [key, id, value]);
    const select = (itemId) => page.evaluate((itemId) => {
      const view = document.querySelector("homelife-panel").diorama;
      view.itemId = itemId;
      view.refresh();
      view.find(".object-details").open = true;
    }, itemId);
    const press = async (id, fraction) => {
      await slider(id).scrollIntoViewIfNeeded();
      const box = await slider(id).boundingBox();
      await page.mouse.move(box.x + box.width * fraction, box.y + box.height / 2);
      await page.mouse.down();
      return box;
    };
    const brightness = "furniture:f_light";

    // A drag sends nothing until the hand lets go, and a snapshot meanwhile does not move it.
    const box = await press("brightness", 0.3);
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 5 });
    const dragged = await slider("brightness").inputValue();
    await report(brightness, "brightness", 10);
    assert.equal(await slider("brightness").inputValue(), dragged);
    assert.deepEqual(await sent(), []);
    await page.mouse.up();
    assert.deepEqual(await sent(), [{ target_type: "furniture", target_id: "f_light", link: "aaa", control: "brightness", value: Number(dragged) }]);
    // Then it shows what HA reports.
    await report(brightness, "brightness", 66);
    assert.equal(await slider("brightness").inputValue(), "66");
    assert.equal(await slider("brightness").getAttribute("aria-valuetext"), "66%");
    assert.equal(await slider("brightness").getAttribute("aria-label"), "Floor lamp Brightness");

    // A failed command returns to the value HA has and says why.
    await page.evaluate(() => { window.fixture.failNext = "binding_changed"; });
    await press("brightness", 0.2);
    await page.mouse.up();
    await page.locator("homelife-panel .error").filter({ hasText: "linked device changed" }).waitFor();
    assert.equal(await slider("brightness").inputValue(), "66");
    assert.equal((await sent()).length, 2);

    // Arrow keys are gathered into one command.
    await slider("color_temp").focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    assert.equal((await sent()).length, 2);
    await page.waitForFunction(() => window.fixture.calls.filter(({ type }) => type === "homelife/control_object").length === 3);
    await page.waitForTimeout(900);
    assert.deepEqual((await sent()).slice(2), [{ target_type: "furniture", target_id: "f_light", link: "aaa", control: "color_temp", value: 3200 }]);

    // Escape, a cancelled gesture, another object and a closed editor all send nothing.
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    await press("brightness", 0.9);
    await slider("brightness").dispatchEvent("pointercancel");
    await page.mouse.up();
    assert.equal(await slider("brightness").inputValue(), "66");
    await press("brightness", 0.5);
    await select("f_tv");
    await page.mouse.up();
    await select("f_light");
    await slider("brightness").focus();
    await page.keyboard.press("ArrowLeft");
    await select("f_tv");
    await select("f_light");
    await slider("brightness").focus();
    await page.keyboard.press("ArrowLeft");
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(false));
    await page.waitForTimeout(900);
    assert.equal((await sent()).length, 3);

    // A finger sends once, when it lifts.
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(true));
    await select("f_light");
    await slider("brightness").scrollIntoViewIfNeeded();
    const track = await slider("brightness").boundingBox();
    const touch = await page.context().newCDPSession(page);
    const finger = (type, fraction) => touch.send("Input.dispatchTouchEvent", {
      type, touchPoints: fraction == null ? [] : [{ x: track.x + track.width * fraction, y: track.y + track.height / 2 }] });
    await finger("touchStart", 0.3);
    for (const fraction of [0.4, 0.55, 0.7]) await finger("touchMove", fraction);
    assert.equal((await sent()).length, 3);
    await finger("touchEnd", null);
    await page.waitForTimeout(400);
    const touched = (await sent()).slice(3);
    assert.equal(touched.length, 1, JSON.stringify(touched));
    assert.ok(touched[0].value > 60 && touched[0].value < 80, JSON.stringify(touched));

    // A value chosen while another command is out goes right after it.
    await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.objectControls.pending = true;
    });
    await press("brightness", 0.1);
    await page.mouse.up();
    await page.waitForTimeout(400);
    assert.equal((await sent()).length, 4);
    await page.evaluate(() => window.fixture.publish());
    await page.waitForFunction(() => window.fixture.calls.filter(({ type }) => type === "homelife/control_object").length === 5);

    // Only what the server offers is shown; a button is one command without a value.
    await page.evaluate(() => document.querySelector("homelife-panel").diorama.setEditing(true));
    await select("f_tv");
    assert.equal(await slider("brightness").count(), 0);
    assert.equal(await page.locator('homelife-panel [data-control="play"]').count(), 0);
    await page.locator('homelife-panel [data-control="pause"]').click();
    assert.deepEqual((await sent()).at(-1), { target_type: "furniture", target_id: "f_tv", link: "bbb", control: "pause" });

    // Playback changing under a drag swaps only that button: the slider being moved stays.
    const media = (state, names) => page.evaluate(([state, names]) => {
      const binding = window.fixture.state.apartment.bindings["furniture:f_tv"];
      const volume = binding.controls.volume ?? { value: 20, min: 0, max: 100, step: 1 };
      binding.state = state;
      binding.controls = Object.fromEntries(names.map((name) => [name, name === "volume" ? volume : {}]));
      window.fixture.publish();
    }, [state, names]);
    const count = (await sent()).length;
    await press("volume", 0.7);
    const node = await slider("volume").elementHandle();
    const chosen = await slider("volume").inputValue();
    await media("paused", ["play", "volume"]);
    assert.ok(await node.evaluate((element) => element.isConnected));
    assert.equal(await slider("volume").inputValue(), chosen);
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.deepEqual((await sent()).slice(count), [{ target_type: "furniture", target_id: "f_tv", link: "bbb", control: "volume", value: Number(chosen) }]);

    // A button pressed with the keyboard keeps the focus when it turns into the other one.
    await media("playing", ["pause", "volume"]);
    await page.locator('homelife-panel [data-control="pause"]').focus();
    await page.keyboard.press("Enter");
    await media("paused", ["play", "volume"]);
    assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").shadowRoot.activeElement?.dataset.control), "play");

    // A control that goes away while it is being moved sends nothing.
    const before = (await sent()).length;
    await press("volume", 0.4);
    await media("paused", ["play"]);
    await page.mouse.up();
    await page.waitForTimeout(900);
    assert.equal((await sent()).length, before);
    assert.equal(await slider("volume").count(), 0);

    // The read-only card has none, and a narrow screen cuts nothing off.
    assert.equal(await page.locator("homelife-card [data-control]").count(), 0);
    await page.setViewportSize({ width: 320, height: 720 });
    await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.find(".diorama-sidebar").removeAttribute("data-collapsed");
      view.itemId = "f_light";
      view.refresh();
      view.find(".object-details").open = true;
    });
    await slider("color_temp").scrollIntoViewIfNeeded();
    const fits = await page.evaluate(() => {
      const host = document.querySelector("homelife-panel").diorama.find(".inspector-ha-controls");
      const bounds = host.getBoundingClientRect();
      return bounds.width > 0 && [...host.querySelectorAll("*")].every((node) => {
        const box = node.getBoundingClientRect();
        return box.right <= Math.min(bounds.right, window.innerWidth) + 1 && node.scrollWidth <= node.clientWidth + 1 || node.tagName === "INPUT";
      });
    });
    assert.ok(fits);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/object-controls.png` });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

poseTest("HA-11 the memo board hangs notes and one person takes one, on any of the four walls", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      world.furniture_sizes.memo_board = [16, 6];
      // A room to the south, so that the fourth wall is a full one too (a low curb holds nothing).
      world.spaces.push({ id: "hall", kind: "living", x: 0, y: 3, width: 3, height: 2, lit: false });
      window.memo11 = (rotation, notes, activity) => {
        const [x, y] = { 0: [50, 7], 90: [93, 17], 180: [50, 93], 270: [7, 50] }[rotation];
        world.furniture = [{ id: "memo", room_id: "home", kind: "memo_board", x, y, memo_notes: notes }];
        world.rotations = rotation ? { memo: rotation } : {};
        const at = activity === "rest" ? [50, 50] : [x + { 90: -14, 270: 14 }[rotation] || x, y + { 0: 14, 180: -14 }[rotation] || y];
        world.residents = [{ id: "a", name: "a", kind: "person_casual", color: "#99cbe4", activity, current_room_id: "home",
          x: at[0], y: at[1], furniture_id: activity === "rest" ? null : "memo", furniture_kind: activity === "rest" ? null : "memo_board", player: { bond: 0, can_interact: true } }];
        window.fixture.publish();
      };
      window.views11 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    });
    const arrived = (activity) => page.waitForFunction((activity) => window.views11().every(r => {
      const v = r?.residentGroups.get("a");
      return v?.activity === activity && !v.walk && !v.arrivalTurning && !v.arrivalPose && r.furnitureGroups.get("memo")?.group.userData.memo;
    }), activity);
    for (const [rotation, count] of [[0, 4], [90, 0], [180, 5], [270, 2]]) {
      await page.evaluate(([rotation, count]) => window.memo11(rotation, count, "rest"), [rotation, count]);
      await arrived("rest");
      await page.evaluate(([rotation, count]) => window.memo11(rotation, count, "take_memo"), [rotation, count]);
      await arrived("take_memo");
      const views = await page.evaluate(() => window.views11().map(r => {
        r.viewerGreeting = null;
        r.noticeViewer = () => true;
        const info = r.residentGroups.get("a");
        const rig = info.group.userData.rig;
        const board = r.furnitureGroups.get("memo").group;
        board.updateWorldMatrix(true, true);
        const note = board.localToWorld(board.position.clone().set(...board.userData.contacts.memo));
        const front = board.position.clone().set(0, 0, 1).applyQuaternion(board.quaternion);
        // The gesture moves in beats: the hand reaches the note, then comes back holding paper.
        let gap = Infinity, ahead = Infinity, paper = 0, empty = 0;
        for (let time = 80000; time < 92000; time += 200) {
          r.render(time, 0.2, true);
          info.group.updateWorldMatrix(true, true);
          const hand = rig.hands[1].getWorldPosition(board.position.clone());
          gap = Math.min(gap, hand.distanceTo(note));
          ahead = Math.min(ahead, hand.clone().sub(note).dot(front));
          if (rig.prop?.visible) paper++;
          else empty++;
        }
        const toward = note.clone().sub(info.group.position);
        // Drain the GPU queue of the frames drawn here, so that the next timed wait does not.
        const gl = r.renderer.getContext();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        let shown = 0;
        board.traverse(node => { if (node.name === "memo-note" && node.visible) shown++; });
        const mounted = !board.children.some(node => node.isMesh);
        return { mounted, shown, gap, ahead, paper, empty, body: info.group.position.clone().sub(note).dot(front),
          facing: Math.cos(info.group.rotation.y - Math.atan2(toward.x, toward.z)) };
      }));
      for (const view of views) {
        const context = JSON.stringify({ rotation, ...view });
        assert.ok(view.mounted, context);
        assert.equal(view.shown, count, context);
        assert.ok(view.gap < 0.08 && view.ahead > -0.04, context);
        assert.ok(view.body > 0.14 && view.facing > 0.9 && view.paper && view.empty, context);
      }
      if (process.env.HA11_SHOT) await page.screenshot({ path: process.env.HA11_SHOT.replace(".png", `-${rotation}.png`), fullPage: true });
    }
    await page.evaluate(() => window.memo11(0, 3, "rest"));
    await arrived("rest");
    assert.deepEqual(await page.evaluate(() => window.views11().map(r => Boolean(r.residentGroups.get("a").group.userData.rig.prop))), [false, false]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-12 the meter, panel and charger show their values, and a face comes to the dial on any wall", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, { energy_meter: [12, 6], solar_panel: [30, 20], ev_charger: [12, 10] });
      world.spaces.push({ id: "hall", kind: "living", x: 0, y: 3, width: 3, height: 2, lit: false });
      window.energy12 = (rotation, activity, meter, shine, charge, bars) => {
        const [x, y] = { 0: [50, 7], 90: [93, 17], 180: [50, 93], 270: [7, 50] }[rotation];
        world.furniture = [
          { id: "meter", room_id: "home", kind: "energy_meter", x, y, energy: { needle: meter } },
          { id: "panel", room_id: "home", kind: "solar_panel", x: 24, y: 76, energy: { shine } },
          { id: "charger", room_id: "home", kind: "ev_charger", x: 76, y: 70, energy: { charge, bars } },
        ];
        world.rotations = rotation ? { meter: rotation } : {};
        const at = activity === "rest" ? [50, 72] : [x + ({ 90: -14, 270: 14 }[rotation] ?? 0), y + ({ 0: 14, 180: -14 }[rotation] ?? 0)];
        world.residents = [{ id: "a", name: "a", kind: "person_casual", color: "#99cbe4", activity, current_room_id: "home",
          x: at[0], y: at[1], furniture_id: activity === "rest" ? null : "meter", furniture_kind: activity === "rest" ? null : "energy_meter", player: { bond: 0, can_interact: true } }];
        window.fixture.publish();
      };
      window.views12 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    });
    const arrived = (activity) => page.waitForFunction((activity) => window.views12().every(r => {
      const v = r?.residentGroups.get("a");
      return v?.activity === activity && !v.walk && !v.arrivalTurning && !v.arrivalPose && r.furnitureGroups.get("meter")?.group.userData.energy;
    }), activity);
    const read = () => page.evaluate(() => window.views12().map(r => {
      const group = id => r.furnitureGroups.get(id).group;
      const named = (id, name) => { const found = []; group(id).traverse(n => { if (n.name === name) found.push(n); }); return found; };
      const needle = named("meter", "meter-needle")[0];
      return { needle: needle.visible ? needle.rotation.z : null,
        shine: named("panel", "solar-glints")[0].visible,
        stars: named("panel", "solar-glints")[0].children.length,
        bars: named("charger", "charger-bar").filter(b => b.material.color.getHexString() === "66dd8c").length,
        cable: named("charger", "charger-cable-out")[0].visible,
        stowed: named("charger", "charger-cable-stowed")[0].visible };
    }));
    for (const [rotation, needle, shine, charge, bars] of [[0, 0.5, true, "charging", 3], [90, -0.5, false, "unplugged", null], [180, null, true, "done", 5], [270, 0.2, false, null, null]]) {
      await page.evaluate(args => window.energy12(...args), [rotation, "rest", needle, shine, charge, bars]);
      await arrived("rest");
      await page.evaluate(args => window.energy12(...args), [rotation, "check_meter", needle, shine, charge, bars]);
      await arrived("check_meter");
      for (const view of await read()) {
        const context = JSON.stringify({ rotation, ...view });
        assert.ok(needle === null ? view.needle === null : Math.abs(view.needle + needle * 1.3) < 1e-6, context);
        assert.equal(view.shine, shine, context);
        assert.equal(view.stars, 3, context);
        assert.equal(view.bars, bars ?? 0, context);
        assert.equal(view.cable, charge === "charging" || charge === "done", context);
        assert.equal(view.stowed, !view.cable, context);
      }
      const faces = await page.evaluate(() => window.views12().map(r => {
        r.viewerGreeting = null;
        r.noticeViewer = () => true;
        const info = r.residentGroups.get("a");
        const rig = info.group.userData.rig;
        const meter = r.furnitureGroups.get("meter").group;
        r.render(80000, 0.2, true);
        meter.updateWorldMatrix(true, true);
        info.group.updateWorldMatrix(true, true);
        const dial = meter.localToWorld(meter.position.clone().set(...meter.userData.contacts.dial));
        const front = meter.position.clone().set(0, 0, 1).applyQuaternion(meter.quaternion);
        const eyes = rig.eyes.map(e => e.mesh.getWorldPosition(meter.position.clone()));
        const face = eyes[0].clone().add(eyes[1]).multiplyScalar(0.5);
        const off = face.clone().sub(dial);
        const toward = dial.clone().sub(info.group.position);
        const nearest = [];
        info.group.traverseVisible(node => {
          if (!node.isMesh || node.material.visible === false || node.userData.floorShadow) return;
          const at = node.geometry.attributes.position;
          const point = meter.position.clone();
          for (let i = 0; i < at.count; i++) nearest.push(point.fromBufferAttribute(at, i).applyMatrix4(node.matrixWorld).sub(dial).dot(front));
        });
        let turns = [];
        for (let time = 80000; time < 86000; time += 400) {
          r.render(time, 0.4, true);
          turns.push(rig.head.rotation.y);
        }
        return { ahead: off.dot(front), aside: off.clone().addScaledVector(front, -off.dot(front)).setY(0).length(), height: off.y,
          facing: Math.cos(info.group.rotation.y - Math.atan2(toward.x, toward.z)),
          through: nearest.reduce((a, b) => Math.min(a, b), Infinity), sweep: Math.max(...turns) - Math.min(...turns) };
      }));
      for (const face of faces) {
        const context = JSON.stringify({ rotation, ...face });
        assert.ok(face.ahead > 0.02 && face.ahead < 0.2 && face.aside < 0.06 && Math.abs(face.height) < 0.09, context);
        assert.ok(face.facing > 0.95 && face.through > -0.01 && face.sweep > 0.2, context);
      }
      if (process.env.HA12_SHOT) await page.screenshot({ path: process.env.HA12_SHOT.replace(".png", `-${rotation}.png`), fullPage: true });
    }
    // Reduced motion: the loop leaves the glints as they are.
    await page.evaluate(() => window.energy12(0, "rest", 0.3, true, "charging", 2));
    await arrived("rest");
    const still = await page.evaluate(() => window.views12().map(r => {
      const sizes = () => r.shineFX.filter(fx => fx.mesh).map(fx => fx.mesh.scale.x);
      r.render(1000, 0.1, false);
      const before = sizes();
      r.render(2500, 0.1, false);
      return { count: before.length, same: JSON.stringify(before) === JSON.stringify(sizes()) };
    }));
    assert.deepEqual(still, [{ count: 3, same: true }, { count: 3, same: true }]);
    // The object's information states the values and the sign rule, and never offers a switch.
    const told = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      const world = window.fixture.state.apartment;
      const bound = (domain, state, energy) => ({ entity_id: `${domain}.example`, domain, name: "Example", state, energy });
      world.bindings = {
        "furniture:meter": bound("sensor", "ok", { watts: -1200, flow: "export" }),
        "furniture:panel": bound("sensor", "stale", { watts: null, flow: null }),
        "furniture:charger": bound("switch", "ok", { charge: "done", battery: 80 }),
      };
      window.fixture.publish();
      return ["meter", "panel", "charger"].map((id) => {
        view.world.bindings = world.bindings;
        view.itemId = id;
        const info = view.selectedObjectInfo();
        return { text: info.haText, toggle: info.canToggle };
      });
    });
    assert.match(told[0].text, /1,200 W 내보내는 중.*음수는 내보내기/);
    assert.match(told[1].text, /오래된 값/);
    assert.match(told[2].text, /충전 완료 · 배터리 80%/);
    assert.deepEqual(told.map((item) => item.toggle), [false, false, false]);
    // Removing them leaves no glint behind.
    await page.evaluate(() => { window.fixture.state.apartment.furniture = []; window.fixture.publish(); });
    await page.waitForFunction(() => window.views12().every(r => !r.furnitureGroups.has("panel")));
    assert.deepEqual(await page.evaluate(() => window.views12().map(r => r.shineFX.length)), [0, 0]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("people resting on a warm floor sit inside the room, apart and awake, on panel and card", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 720, height: 540 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("cat1")
      && document.querySelector("homelife-card").renderer?.residentGroups.has("cat1"));
    await page.evaluate(async () => {
      const THREE = await import("/vendor/three.module.min.js");
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, { thermostat: [12, 4], rug: [40, 30], closet: [40, 90] });
      window.views = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
      window.stage = ({ width = 3, height = 3, furniture, rotation = 0, residents }) => {
        Object.assign(world.spaces[0], { width, height });
        // The neighbouring room and the door to it follow the wall.
        world.spaces[1].x = width;
        world.doors = [{ rooms: ["home", "kitchen"], x: width, y: Math.min(1.5, height / 2), axis: "vertical" }];
        world.furniture = furniture.map((item) => ({ room_id: "home", ...item }));
        world.rotations = { [furniture[0]?.id]: rotation };
        world.residents = residents.map(([id, kind, activity, x, y]) => ({ id, name: id, kind, activity, x, y, color: "#99cbe4",
          current_room_id: "home", furniture_id: furniture[0]?.id ?? null, furniture_kind: furniture[0]?.kind ?? null,
          player: { bond: 0, can_interact: true } }));
        window.fixture.publish();
      };
      // What the bodies cover on the plan, how they are posed, and their eyes.
      window.measure = (renderer, ids) => ids.map((id) => {
        const info = renderer.residentGroups.get(id), box = new THREE.Box3(), part = new THREE.Box3();
        info.group.updateMatrixWorld(true);
        info.group.traverseVisible((node) => {
          if (node.isMesh && node.material.visible !== false && !node.userData.floorShadow) box.union(part.setFromObject(node, true));
        });
        const rig = info.group.userData.rig, { cx, cz } = renderer.worldOrigin;
        return { id, x0: box.min.x + cx, x1: box.max.x + cx, z0: box.min.z + cz, z1: box.max.z + cz, bottom: box.min.y,
          sitting: info.sitting, sleeping: info.sleeping, activity: info.activity,
          legs: rig.legs.map((leg) => leg.rotation.x), eyes: (rig.eyes ?? []).map((eye) => eye.mesh.scale.y / (eye.baseScaleY ?? 1)),
          at: [info.group.position.x + cx, info.group.position.z + cz] };
      });
    });
    const people = (n, x, y, activity = "warm_floor") => Array.from({ length: n }, (_, i) => [`p${i}`, i % 2 ? "person_senior" : "person_casual", activity, x, y]);
    const thermostat = (x, y) => [{ id: "boiler", kind: "thermostat", x, y }];
    const cases = {
      north: { furniture: thermostat(50, 8), residents: people(3, 50, 22) },
      south: { furniture: thermostat(50, 92), rotation: 180, residents: people(2, 50, 84) },
      west: { furniture: thermostat(8, 50), rotation: 90, residents: people(2, 8, 64) },
      // The door to the next room is in this wall.
      door: { furniture: thermostat(92, 75), rotation: 270, residents: people(2, 92, 58) },
      narrow: { width: 1, furniture: thermostat(50, 8), residents: people(3, 50, 22) },
      rug: { furniture: [{ id: "rug", kind: "rug", x: 50, y: 60 }], residents: people(2, 50, 60) },
      // Nowhere to sit beside the door and the long closet: stands on what floor is left.
      crowded: { width: 1, height: 1, furniture: [{ id: "closet", kind: "closet", x: 10, y: 50 }], residents: people(1, 75, 50) },
      nap: { furniture: thermostat(50, 8), residents: people(2, 50, 14, "nap") },
      pets: { furniture: thermostat(50, 8), residents: [["c", "cat", "pet_bask", 50, 22], ["f", "fox", "pet_bask", 50, 22]] },
    };
    for (const [name, scene] of Object.entries(cases)) {
      const ids = scene.residents.map(([id]) => id);
      // An empty room first, so nobody stays where the case before left them.
      await page.evaluate((scene) => window.stage({ ...scene, residents: [] }), scene);
      await page.waitForFunction(() => window.views().every((r) => r.residentGroups.size === 0 && !r.fadingResidents?.length));
      await page.evaluate((scene) => window.stage(scene), scene);
      const settledAll = () => page.waitForFunction((ids) => window.views().every((r) => ids.every((id) => {
        const v = r.residentGroups.get(id);
        return v && !v.walk && !v.arrivalTurning && !v.arrivalPose && (v.appearing ?? 1) >= 1;
      })), ids);
      await settledAll();
      const views = await page.evaluate((ids) => window.views().map((r) => {
        r.viewerGreeting = null;
        r.noticeViewer = () => true;
        r.render(90000, 0.2, true);
        return window.measure(r, ids);
      }), ids);
      if (process.env.WARM_SHOT) await page.screenshot({ path: process.env.WARM_SHOT.replace(".png", `-${name}.png`), fullPage: true });
      const width = scene.width ?? 3, height = scene.height ?? 3;
      for (const bodies of views) {
        for (const [index, body] of bodies.entries()) {
          const context = `${name} ${JSON.stringify(body)}`;
          // Inside the walls, which reach 0.07 into the room from its edges.
          if (name !== "crowded") assert.ok(body.x0 > 0.06 && body.x1 < width - 0.06 && body.z0 > 0.06 && body.z1 < height - 0.06, context);
          if (name === "nap") {
            assert.ok(body.sleeping && body.eyes.every((open) => open < 0.2), context);
          } else if (name === "crowded") {
            assert.ok(!body.sleeping && !body.sitting && body.eyes.every((open) => open > 0.9), context);
          } else if (name !== "pets") {
            assert.ok(body.sitting && !body.sleeping && body.activity === "warm_floor", context);
            assert.ok(body.eyes.length && body.eyes.every((open) => open > 0.9), context);
            assert.ok(body.legs.every((leg) => leg < -1.4) && Math.abs(body.bottom - 0.02) < 0.01, context);
          }
          for (const other of bodies.slice(index + 1)) {
            // Napping bodies lie side by side; their boxes must not cross either.
            assert.ok(body.x1 <= other.x0 || other.x1 <= body.x0 || body.z1 <= other.z0 || other.z1 <= body.z0,
              `${context} ${JSON.stringify(other)}`);
          }
        }
      }
      // A later snapshot with the same plan moves nobody, nor does a nudge of where the server has them.
      if (name === "north") {
        await page.evaluate((scene) => window.stage({ ...scene, residents: scene.residents.map(([id, kind, activity, x]) => [id, kind, activity, x, 26]) }), scene);
        await settledAll();
        const after = await page.evaluate((ids) => window.views().map((r) => window.measure(r, ids).map((body) => body.at)), ids);
        assert.deepEqual(after, views.map((bodies) => bodies.map((body) => body.at)));
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((done) => server.close(done));
  }
});

poseTest("HA-13 pets gather at a feeder that fed and a cat looks into its box, on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      const world = window.fixture.state.apartment;
      Object.assign(world.furniture_sizes, { pet_feeder: [14, 14], litter_box: [18, 14] });
      window.pets13 = (rotation, active) => {
        world.furniture = [
          { id: "feeder", room_id: "home", kind: "pet_feeder", x: 30, y: 40 },
          { id: "box", room_id: "home", kind: "litter_box", x: 70, y: 40 },
        ];
        world.rotations = { feeder: rotation, box: rotation };
        const pet = (id, kind, furniture, seat, activity, x) => ({ id, name: id, kind, color: "#99cbe4", current_room_id: "home",
          activity: active ? activity : "rest", x: active ? x : 50, y: active ? 40 : 75, furniture_id: active ? furniture : null,
          furniture_kind: active ? (furniture === "feeder" ? "pet_feeder" : "litter_box") : null, seat_index: seat, player: { bond: 0, can_interact: true } });
        world.residents = [pet("cat", "cat", "feeder", 0, "pet_gather", 30), pet("dog", "dog_husky", "feeder", 1, "pet_gather", 30),
          pet("fox", "fox", "feeder", 2, "pet_gather", 30), pet("cat2", "cat", "box", null, "cat_inspect", 70)];
        window.fixture.publish();
      };
      window.views13 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    });
    for (const rotation of [0, 90, 180, 270]) {
      await page.evaluate(rotation => window.pets13(rotation, false), rotation);
      await page.evaluate(rotation => window.pets13(rotation, true), rotation);
      await page.waitForFunction(() => window.views13().every(r => ["cat", "dog", "fox", "cat2"].every(id => {
        const v = r?.residentGroups.get(id);
        return v && v.activity === (id === "cat2" ? "cat_inspect" : "pet_gather") && v.furnitureId && !v.walk && !v.arrivalTurning && !v.arrivalPose;
      })));
      const seen = await page.evaluate(() => window.views13().map(r => {
        r.viewerGreeting = null;
        r.noticeViewer = () => true;
        r.render(80000, 0.2, false);
        const at = (node, v) => { node.updateWorldMatrix(true, true); return v ? node.localToWorld(v) : node.getWorldPosition(node.position.clone()); };
        const feeder = r.furnitureGroups.get("feeder").group, box = r.furnitureGroups.get("box").group;
        const food = feeder.userData.petCare.food;
        const bowl = at(food);
        const pets = ["cat", "dog", "fox"].map(id => {
          const info = r.residentGroups.get(id), rig = info.group.userData.rig;
          const head = at(rig.petPose.head);
          return { social: rig.social, head: Math.hypot(head.x - bowl.x, head.z - bowl.z), x: info.group.position.x, z: info.group.position.z };
        });
        const cat = r.residentGroups.get("cat2"), rig = cat.group.userData.rig;
        const head = box.worldToLocal(at(rig.petPose.head));
        const edge = box.userData.residentSeats?.[1].z - 0.13;
        return { pets, pouring: food.visible, social: rig.social, head: head.toArray(), edge };
      }));
      for (const view of seen) {
        const context = JSON.stringify({ rotation, ...view });
        assert.ok(view.pouring, context);
        for (const pet of view.pets) assert.ok(pet.social === "gather" && pet.head > 0.04 && pet.head < 0.24, context);
        for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) assert.ok(Math.hypot(view.pets[a].x - view.pets[b].x, view.pets[a].z - view.pets[b].z) > 0.3, context);
        // The cat stands in front of the box with its nose just at the edge, never through the wall behind.
        assert.equal(view.social, "inspect", context);
        assert.ok(Math.abs(view.head[0]) < 0.08, context);
      }
      if (process.env.HA13_SHOT) {
        const shots = await page.evaluate(() => window.views13().map(r => ["feeder", "box"].map(id => {
          const group = r.furnitureGroups.get(id).group;
          const target = group.getWorldPosition(group.position.clone());
          target.y += 0.15;
          const camera = r.camera.clone();
          camera.zoom = 1; camera.near = 0.01;
          const half = 0.75;
          Object.assign(camera, { left: -half, right: half, top: half * 0.8, bottom: -half * 0.8 });
          if (camera.isPerspectiveCamera) camera.fov = 30;
          // From the side and well above, so no wall stands in the way at any rotation.
          const side = group.position.clone().set(1, 0, 0.45).applyQuaternion(group.quaternion).normalize();
          camera.position.copy(target).addScaledVector(side, 0.9);
          camera.position.y += 2.4;
          camera.lookAt(target);
          camera.updateProjectionMatrix();
          r.renderer.render(r.scene, camera);
          return r.renderer.domElement.toDataURL("image/png");
        })));
        const { writeFile } = await import("node:fs/promises");
        for (const [view, list] of shots.entries()) for (const [i, url] of list.entries()) {
          await writeFile(`${process.env.HA13_SHOT}/${["panel", "card"][view]}-${["feeder", "box"][i]}-${rotation}.png`, Buffer.from(url.split(",")[1], "base64"));
        }
      }
    }
    await page.evaluate(() => window.pets13(0, false));
    await page.waitForFunction(() => window.views13().every(r => ["cat", "cat2"].every(id => r.residentGroups.get(id)?.activity === "rest")
      && !r.furnitureGroups.get("feeder").group.userData.petCare.food.visible));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("HA-14 a mower works the front lawn on panel and card, and a bath shows its water in one word", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      window.views14 = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
      window.mow = data => {
        const world = window.fixture.state.apartment;
        if (data) world.mower = data;
        else delete world.mower;
        window.fixture.publish();
      };
    });
    const shot = async name => {
      if (!process.env.HA14_SHOT) return;
      const urls = await page.evaluate(() => window.views14().map(r => {
        const mower = r.lawnMower;
        const target = mower.robot.getWorldPosition(mower.robot.position.clone());
        const camera = r.camera.clone();
        camera.zoom = 1; camera.near = 0.01;
        Object.assign(camera, { left: -0.9, right: 0.9, top: 0.72, bottom: -0.72 });
        camera.position.copy(target).add(target.clone().set(0.7, 1.6, 1.8));
        camera.lookAt(target);
        camera.updateProjectionMatrix();
        r.renderer.render(r.scene, camera);
        const close = r.renderer.domElement.toDataURL("image/png");
        r.render(80000, 0.2, false);
        return [close, r.renderer.domElement.toDataURL("image/png")];
      }));
      const { writeFile } = await import("node:fs/promises");
      for (const [view, list] of urls.entries()) for (const [i, url] of list.entries()) {
        await writeFile(`${process.env.HA14_SHOT}/${["panel", "card"][view]}-${name}-${["close", "home"][i]}.png`, Buffer.from(url.split(",")[1], "base64"));
      }
    };
    await page.waitForFunction(() => window.views14().every(r => r?.mowerYard));
    assert.deepEqual(await page.evaluate(() => window.views14().map(r => Boolean(r.lawnMower))), [false, false]);
    const before = await page.evaluate(() => window.views14().map(r => r.houseRoot.children.length));
    await page.evaluate(() => window.mow({ status: "mowing" }));
    await page.waitForFunction(() => window.views14().every(r => r.lawnMower?.status === "mowing"));
    // Without motion it stands still, wherever the clock is.
    const still = await page.evaluate(() => window.views14().map(r => {
      const at = () => { r.render(80000, 0.2, false); return r.lawnMower.robot.position.toArray(); };
      return [at(), at()];
    }));
    for (const [first, second] of still) assert.deepEqual(first, second);
    await shot("mowing");
    // With motion the clock moves it, always on the lawn in front of the house.
    const moved = await page.evaluate(async () => {
      const { updateLawnMower } = await import("./scene/lawn-mower.js");
      return window.views14().map(r => {
        const spots = [];
        let wall = 1_000_000;
        updateLawnMower(r, 0, false, wall);
        r.lawnMower.placed = false;
        for (let i = 0; i < 200; i++) {
          updateLawnMower(r, 0.5, true, wall += 500);
          spots.push(r.lawnMower.robot.position.toArray());
        }
        return { spots, front: r.mowerYard.houseMaxZ };
      });
    });
    for (const { spots, front } of moved) {
      assert.ok(spots.every(([, , z]) => z > front + 0.15));
      assert.ok(Math.hypot(spots.at(-1)[0] - spots[0][0], spots.at(-1)[2] - spots[0][2]) > 0.2);
    }
    for (const status of ["docked", "returning", "paused", "error"]) {
      await page.evaluate(status => window.mow(status === "docked" ? { status } : { status, changed_age: 2 }), status);
      await page.waitForFunction(status => window.views14().every(r => r.lawnMower?.status === status), status);
      if (status === "error") await shot(status);
    }
    await page.evaluate(() => { window.mow({ status: "docked" }); });
    await page.waitForFunction(() => window.views14().every(r => r.lawnMower?.status === "docked"));
    await shot("docked");
    assert.ok(await page.evaluate(() => window.views14().every(r => r.lawnMower.robot.position.x === r.lawnMower.loop.dock[0])));
    await page.evaluate(() => window.mow(null));
    await page.waitForFunction(() => window.views14().every(r => !r.lawnMower));
    assert.deepEqual(await page.evaluate(() => window.views14().map(r => r.houseRoot.children.length)), before);
    // A bath with a heater says one word, and offers no switch.
    const info = await page.evaluate(async () => {
      const view = document.querySelector("homelife-panel").diorama;
      return ["ready", "on", "off"].map(status => view.formatEntityState({ domain: "water_heater", state: "ok", water: { status } }))
        .concat(view.formatEntityState({ domain: "water_heater", state: "unknown", water: { status: null } }));
    });
    assert.deepEqual(info, ["따뜻한 물 준비됨", "온수기 켜짐", "온수기 꺼짐", "온수기 상태를 알 수 없음"]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("STRAY-01 the stray cat visits the front lawn on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      window.strayViews = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    });
    await page.waitForFunction(() => window.strayViews().every(r => r?.mowerYard));
    const count = () => page.evaluate(() => window.strayViews().map(r => [r.houseRoot.children.length, r.animatedTails.length]));
    const visit = (level, age = 60) => page.evaluate(([level, age]) => {
      const state = window.fixture.state;
      let window_ = (state.apartment.openings ??= []).find(o => o.id === "stray-window");
      if (!window_) {
        const space = state.apartment.spaces.reduce((a, b) => (b.y + b.height > a.y + a.height ? b : a));
        window_ = { id: "stray-window", room_id: space.id, side: "south", offset: 0, kind: "window" };
        state.apartment.openings.push(window_);
      }
      const now = state.event_time ?? Date.now() / 1000;
      state.events = { traces: [], recent: {}, active: level === null ? [] : [{
        id: `visit${level}`, kind: "stray", room: window_.room_id, target: window_.id, offset: [0, 0], seed: 7,
        started: now - age, ends: now + 300, phase: "active", visit: 4, level, witnesses: {}, roles: {},
      }] };
      window.fixture.publish();
    }, [level, age]);
    await visit(null);
    await page.waitForFunction(() => window.strayViews().every(r => r.openingGroups.has("stray-window")));
    const before = await count();
    const depths = [];
    for (const level of [0, 1, 2]) {
      await visit(level);
      await page.waitForFunction(level => window.strayViews().every(r => r.strayCat?.level === level), level);
      const shown = await page.evaluate(() => window.strayViews().map(r => {
        r.render(80000, 0.2, false);
        const cat = r.strayCat;
        return { visible: cat.group.visible, z: cat.group.position.z, front: r.mowerYard.houseMaxZ, tails: r.animatedTails.filter(t => t.owner === cat.group).length };
      }));
      for (const view of shown) {
        assert.ok(view.visible && view.z > view.front + 0.2 && view.tails === 1, JSON.stringify(view));
      }
      depths.push(shown[0].z);
      if (process.env.STRAY_SHOT) {
        const urls = await page.evaluate(() => window.strayViews().map(r => {
          const target = r.strayCat.group.getWorldPosition(r.strayCat.group.position.clone());
          const camera = r.camera.clone();
          Object.assign(camera, { zoom: 1, near: 0.01, left: -0.9, right: 0.9, top: 0.72, bottom: -0.72 });
          camera.position.copy(target).add(target.clone().set(0.7, 1.2, 1.8));
          camera.lookAt(target);
          camera.updateProjectionMatrix();
          r.renderer.render(r.scene, camera);
          const close = r.renderer.domElement.toDataURL("image/png");
          r.render(80000, 0.2, false);
          return [close, r.renderer.domElement.toDataURL("image/png")];
        }));
        const { writeFile } = await import("node:fs/promises");
        for (const [view, list] of urls.entries()) for (const [i, url] of list.entries()) {
          await writeFile(`${process.env.STRAY_SHOT}/${["panel", "card"][view]}-${level}-${["close", "home"][i]}.png`, Buffer.from(url.split(",")[1], "base64"));
        }
      }
    }
    assert.ok(depths[0] > depths[2], `closer when familiar: ${depths}`);
    // A tap tells which visit this is.
    const badge = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.liveEntityTarget = { type: "stray", id: "visit2" };
      view.updateEntityBadge();
      return view.entityBadgeEl.textContent;
    });
    assert.equal(badge, "길고양이 · 4번째 방문");
    await visit(null);
    await page.waitForFunction(() => window.strayViews().every(r => !r.strayCat));
    assert.deepEqual(await count(), before);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

poseTest("NEST-01 the nest outside a window and the first flight show on panel and card", async () => {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 1000, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", msg => { if (msg.type() === "error") errors.push(msg.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => window.fixture?.callbacks.size >= 2);
    await page.evaluate(() => {
      window.nestViews = () => [document.querySelector("homelife-panel").diorama.renderer, document.querySelector("homelife-card").renderer];
    });
    const show = (stage, flying = false) => page.evaluate(([stage, flying]) => {
      const state = window.fixture.state;
      let window_ = (state.apartment.openings ??= []).find(o => o.id === "nest-window");
      if (!window_) {
        const space = state.apartment.spaces.reduce((a, b) => (b.y < a.y ? b : a));
        window_ = { id: "nest-window", room_id: space.id, side: "north", offset: 0, kind: "window" };
        state.apartment.openings.push(window_);
      }
      const now = state.event_time ?? Date.now() / 1000;
      state.events = {
        traces: [], recent: {},
        nest: stage === null ? undefined : { target: window_.id, room: window_.room_id, stage, seed: 4 },
        active: flying ? [{
          id: "first-flight", kind: "fledge", room: window_.room_id, target: window_.id, offset: [0, 0], seed: 7,
          started: now - 60, ends: now + 3.5, phase: "active", witnesses: {}, roles: {},
        }] : [],
      };
      window.fixture.publish();
    }, [stage, flying]);
    await show(null);
    await page.waitForFunction(() => window.nestViews().every(r => r?.openingGroups.has("nest-window")));
    const count = () => page.evaluate(() => window.nestViews().map(r => r.openingGroups.get("nest-window").group.children.length));
    const before = await count();
    const shot = async (name) => {
      if (!process.env.NEST_SHOT) return;
      const urls = await page.evaluate(name => window.nestViews().map(r => {
        // The flight itself, seen in motion.
        r.render(name === "flight" ? (r.fledgling.data.ends - 4 - r.eventClock) * 1000 : 80000, 0.2, name === "flight");
        const nest = (r.birdNest ?? r.fledgling).group;
        const target = nest.getWorldPosition(nest.position.clone());
        const camera = r.camera.clone();
        Object.assign(camera, { zoom: 1, near: 0.01, left: -0.5, right: 0.5, top: 0.4, bottom: -0.4 });
        camera.position.copy(target).add(target.clone().set(0.35, 0.55, 1.4));
        camera.lookAt(target);
        camera.updateProjectionMatrix();
        r.renderer.render(r.scene, camera);
        const close = r.renderer.domElement.toDataURL("image/png");
        r.render(80000, 0.2, false);
        return [close, r.renderer.domElement.toDataURL("image/png")];
      }), name);
      const { writeFile } = await import("node:fs/promises");
      for (const [view, list] of urls.entries()) for (const [i, url] of list.entries()) {
        await writeFile(`${process.env.NEST_SHOT}/${["panel", "card"][view]}-${name}-${["close", "home"][i]}.png`, Buffer.from(url.split(",")[1], "base64"));
      }
    };
    for (const stage of ["building", "eggs", "chicks", "ready", "empty"]) {
      await show(stage);
      await page.waitForFunction(stage => window.nestViews().every(r => r.birdNest?.stage === stage), stage);
      const shown = await page.evaluate(() => window.nestViews().map(r => {
        r.render(80000, 0.2, false);
        return { visible: r.birdNest.group.visible, chicks: r.birdNest.chicks.length };
      }));
      for (const view of shown) assert.deepEqual(view, { visible: true, chicks: { chicks: 3, ready: 1 }[stage] ?? 0 });
      await shot(stage);
    }
    await page.evaluate(() => {
      const { events, event_time: now = Date.now() / 1000 } = window.fixture.state;
      events.nest.stage = "eggs";
      events.active = [{ id: "parent", kind: "bird", room: events.nest.room, target: events.nest.target,
        offset: [0, 0], seed: 1, started: now - 60, ends: now + 300, transition: now - 55, phase: "active", witnesses: {}, roles: {} }];
      window.fixture.publish();
    });
    await page.waitForFunction(() => window.nestViews().every(r => r.windowEvents?.has("birdparent") && r.birdNest?.stage === "eggs"));
    await shot("parent");
    await show("empty", true);
    await page.waitForFunction(() => window.nestViews().every(r => r.fledgling));
    await shot("flight");
    // A tap tells what the nest is up to.
    const badge = () => page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      view.liveEntityTarget = { type: "nest", id: "nest" };
      view.updateEntityBadge();
      return view.entityBadgeEl.textContent;
    });
    assert.equal(await badge(), "새 둥지 · 첫 비행!");
    await show("eggs");
    await page.waitForFunction(() => window.nestViews().every(r => !r.fledgling && r.birdNest?.stage === "eggs"));
    assert.equal(await badge(), "새 둥지 · 알을 품는 중");
    await show(null);
    await page.waitForFunction(() => window.nestViews().every(r => !r.birdNest));
    assert.deepEqual(await count(), before);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("the card's climate rugs tint the faulty room and keep the top view", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-card")?.renderer);
    await page.evaluate(() => {
      document.querySelector("homelife-panel").remove();
      const sensor = (id, state) => ({ entity_id: id, name: id, device_class: "temperature", state, unit: "°C", updated_at: new Date().toISOString() });
      window.fixture.state.room_sensors = { home: [sensor("sensor.a", "17")], kitchen: [sensor("sensor.b", "23")] };
      window.fixture.publish();
      document.querySelector("homelife-card").setConfig({ type: "custom:homelife-card", view: "top", climate: "auto", show_residents: false });
    });
    const read = () => page.evaluate(() => {
      const card = document.querySelector("homelife-card"), renderer = card.renderer;
      return { rooms: [...(renderer.climate?.rooms ?? [])].map(([id, room]) => [id, Boolean(room.tint)]),
        theta: renderer.targetTheta, phi: renderer.targetPhi, top: renderer.isTopView, focus: renderer.focusedRoomId,
        list: card.shadowRoot.querySelector(".climate-list").textContent, residents: card.shadowRoot.querySelector(".residents").hidden };
    });
    const start = await read();
    assert.deepEqual(start.rooms.sort(), [["home", true], ["kitchen", false]]);
    assert.deepEqual([start.phi, start.top, start.residents], [0.001, true, true]);
    assert.equal(await page.evaluate(() => document.querySelector("homelife-card").renderer.camera.fov), 10);
    assert.match(start.list, /17\.0°C\. cold.*23\.0°C\. comfortable/);
    const box = await page.locator("homelife-card canvas").boundingBox();
    await page.mouse.move(box.x + 50, box.y + 50);
    await page.mouse.down();
    await page.mouse.move(box.x + 250, box.y + 200, { steps: 4 });
    await page.mouse.up();
    assert.deepEqual(await read(), start);
    await page.locator("homelife-card").locator("select").selectOption("kitchen");
    const focused = await read();
    assert.deepEqual([focused.focus, focused.phi, focused.theta, focused.top], ["kitchen", 0.001, 0, true]);
    await page.locator("homelife-card").locator(".reset").click();
    assert.equal((await read()).phi, 0.001);
    await page.evaluate(() => document.querySelector("homelife-card").setConfig({ type: "custom:homelife-card" }));
    const off = await read();
    assert.deepEqual([off.rooms, off.top, off.list, off.residents], [[], false, "", false]);
    assert.equal(await page.evaluate(() => document.querySelector("homelife-card").shadowRoot.querySelector(".climate-list").hidden), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});

test("the floor plan names every room, fits any home, picks furniture and gives the view back", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const narrow = viewport.width < 500;
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      await page.evaluate(() => document.querySelector("homelife-card").remove());
      // Frames until the camera has arrived, and the labels drawn for where it is.
      const frames = () => page.evaluate(async () => {
        const d = document.querySelector("homelife-panel").diorama;
        const step = async () => { d.wake(); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); };
        await step();
        for (let i = 0; i < 200 && d.renderer.isSettling(); i++) await step();
        await step();
      });
      const camera = () => page.evaluate(() => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        return { fov: r.camera.fov, phi: r.phi, radius: r.radius, focus: r.focusedRoomId, top: r.isTopView };
      });
      const topView = () => page.locator("homelife-panel").locator('[data-diorama-action="top-view"]').evaluate((button) => button.click());
      // What is drawn of each label, and where its room's middle is on the canvas.
      const labels = () => page.evaluate(async () => {
        const { Vector3 } = await import("/vendor/three.module.min.js");
        const d = document.querySelector("homelife-panel").diorama, r = d.renderer;
        const canvas = r.canvas.getBoundingClientRect();
        return Object.fromEntries([...d.planLabelsEl.children].map((el) => {
          const floor = r.interactiveFloors.find((f) => f.userData.roomId === el.dataset.room);
          const at = new Vector3(floor.position.x, 0, floor.position.z).project(r.camera);
          const box = el.firstElementChild.getBoundingClientRect();
          const text = (part) => part.getClientRects().length ? part.textContent : "";
          return [el.dataset.room, { name: text(el.querySelector("strong")), size: text(el.querySelector("small")),
            off: Math.hypot(box.x + box.width / 2 - (canvas.x + (at.x + 1) / 2 * canvas.width),
              box.y + box.height / 2 - (canvas.y + (1 - at.y) / 2 * canvas.height)) }];
        }));
      });
      // The corners of every room, at the floor and the wall tops, that fall outside the picture.
      const clipped = () => page.evaluate(async () => {
        const { Vector3 } = await import("/vendor/three.module.min.js");
        const r = document.querySelector("homelife-panel").diorama.renderer;
        return r.interactiveFloors.flatMap(({ position, userData: { space } }) => [-1, 1].flatMap((h) => [-1, 1].flatMap((v) => [0, 1.6].map((y) => {
          const at = new Vector3(position.x + h * space.width / 2, y, position.z + v * space.height / 2).project(r.camera);
          return Math.max(Math.abs(at.x), Math.abs(at.y)) > 1 ? `${space.id} ${at.x.toFixed(2)},${at.y.toFixed(2)}` : null;
        })))).filter(Boolean);
      });

      await page.evaluate(() => document.querySelector("homelife-panel").diorama.focusRoomView("main"));
      await frames();
      const before = await camera();
      assert.deepEqual([before.fov, before.focus, before.top], [34, "main", false]);
      assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.planLabelsEl.hidden), true);
      await topView();
      await frames();
      const plan = await camera();
      assert.deepEqual([plan.fov, plan.focus], [10, "main"]);
      assert.ok(Math.abs(plan.phi - 0.001) < 1e-6 && Math.abs(plan.radius - before.radius) < 0.01, JSON.stringify({ before, plan }));
      // A drag from straight above tilts on from there instead of jumping to the usual lowest tilt.
      assert.ok(await page.evaluate(() => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        r.orbit(0, -1);
        const phi = r.targetPhi;
        r.targetPhi = 0.001;
        return r.isTopView && phi < 0.01;
      }));
      await topView();
      await frames();
      const back = await camera();
      assert.deepEqual([back.fov, back.focus, back.top], [34, "main", false]);
      assert.ok(Math.abs(back.phi - before.phi) < 0.01 && Math.abs(back.radius - before.radius) < 0.01, JSON.stringify({ before, back }));

      await page.evaluate(() => document.querySelector("homelife-panel").diorama.showWholeHomeView());
      await frames();
      await topView();
      await frames();
      const live = await labels();
      for (const [id, name] of [["home", "거실 겸 주방"], ["main", "안방"], ["utility", "다용도실"], ["yard", "마당"]]) {
        assert.deepEqual([live[id].name, live[id].size], [name, ""], `${viewport.width} ${id}`);
        assert.ok(live[id].off < 3, `${viewport.width} ${id} is ${live[id].off}px from its room`);
      }
      assert.deepEqual(await clipped(), [], `${viewport.width} plan`);

      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(true);
        d.selectRoom("main");
      });
      await frames();
      const editing = await labels();
      assert.equal(editing.home.size, "5 × 8칸");
      if (narrow) {
        const width = await page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer.projectRoomPlan("home").width);
        assert.ok(width > 78, `home is drawn ${width}px wide`);
      }
      assert.equal(editing.yard.size, "11 × 4칸");
      // A narrow room loses the size before the name, and the selected room keeps its name.
      if (narrow) {
        assert.deepEqual([editing.entry.name, editing.bath.name, editing.bath.size], ["", "욕실", ""]);
        await page.evaluate(() => document.querySelector("homelife-panel").diorama.selectRoom("entry"));
        await frames();
        assert.equal((await labels()).entry.name, "현관");
      }

      // The sofa is picked where it is drawn, through its room's label, and dropped under the pointer.
      await page.evaluate(() => document.querySelector("homelife-panel").diorama.selectRoom("home"));
      await frames();
      await page.locator("homelife-panel canvas").first().scrollIntoViewIfNeeded();
      const screen = (x, y, height) => page.evaluate(async ([x, y, height]) => {
        const { Vector3 } = await import("/vendor/three.module.min.js");
        const r = document.querySelector("homelife-panel").diorama.renderer;
        const at = new Vector3(x - r.worldOrigin.cx, height, y - r.worldOrigin.cz).project(r.camera);
        const canvas = r.canvas.getBoundingClientRect();
        return { x: canvas.x + (at.x + 1) / 2 * canvas.width, y: canvas.y + (1 - at.y) / 2 * canvas.height };
      }, [x, y, height]);
      const from = await screen(0.3 * 5, 0.3 * 8, 0.2);
      assert.deepEqual(await page.evaluate(({ x, y }) => {
        const pick = document.querySelector("homelife-panel").diorama.renderer.pickAt(x, y);
        return [pick?.type, pick?.id];
      }, from), ["furniture", "sofa"]);
      const to = await screen(0.62 * 5, 0.45 * 8, 0);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      await page.mouse.up();
      await frames();
      const draft = await page.evaluate(() => {
        const { draft } = document.querySelector("homelife-panel").diorama;
        return draft && { id: draft.objectId, x: draft.x, y: draft.y };
      });
      assert.equal(draft?.id, "sofa");
      // The camera moved to the placement view as the drag began; the drop is under the pointer in it.
      const dropped = await screen(draft.x / 100 * 5, draft.y / 100 * 8, 0);
      const under = await page.evaluate(({ x, y }) => document.querySelector("homelife-panel").diorama.renderer.floorPointAtAny(x, y), to);
      assert.ok(Math.hypot(draft.x - under.x, draft.y - under.y) < 3, JSON.stringify({ draft, under }));
      assert.ok(Math.hypot(dropped.x - to.x, dropped.y - to.y) < 8, `${viewport.width} ${JSON.stringify({ dropped, to })}`);
      assert.equal((await camera()).fov, 10);

      // One room, the starter home and a 20 × 20 room all stay whole.
      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(false);
        d.showWholeHomeView();
      });
      const starter = [{ id: "home", kind: "bedroom", x: 0, y: 0, width: 3, height: 3 }, { id: "kitchen", kind: "kitchen", x: 3, y: 0, width: 2, height: 3 }];
      for (const spaces of [starter.slice(0, 1), starter, [{ ...starter[0], width: 20, height: 20 }, { ...starter[1], x: 20 }]]) {
        await page.evaluate((spaces) => {
          Object.assign(window.fixture.state.apartment, { spaces, doors: [], furniture: [] });
          window.fixture.publish();
          const d = document.querySelector("homelife-panel").diorama;
          d.showWholeHomeView();
        }, spaces);
        await page.waitForFunction((count) => document.querySelector("homelife-panel").diorama.renderer.interactiveFloors.length === count, spaces.length);
        if (!(await camera()).top) await topView();
        await frames();
        assert.deepEqual(await clipped(), [], `${viewport.width} ${spaces.length} ${spaces[0].width}`);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});

test("resizing a room names the wall, outlines the answer and refuses what is in the way", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      await page.evaluate(() => {
        document.querySelector("homelife-card").remove();
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(true);
        d.selectRoom("home");
        d.find(".diorama-sidebar").removeAttribute("data-collapsed");
        d.find("#edit-tab-rooms").click();
      });
      const panel = page.locator("homelife-panel");
      await panel.locator(".room-details > summary").click();
      const form = panel.locator(".plan-resize-room");
      const status = form.locator(".resize-status");
      const submit = form.locator("[type=submit]");
      const outline = () => page.evaluate(() => {
        const { activePreview: preview } = document.querySelector("homelife-panel").diorama.renderer;
        return preview && [preview.x, preview.y, preview.width, preview.height, preview.occupied];
      });
      assert.equal(await submit.isDisabled(), true);

      await form.locator("[name=sideX]").selectOption("west");
      await form.locator("[name=width]").fill("2");
      await status.filter({ hasText: "먼저 옮겨 주세요: 소파" }).waitFor();
      assert.deepEqual(await outline(), [3, 0, 2, 8, true]);
      assert.equal(await submit.isDisabled(), true);

      await form.locator("[name=width]").fill("4");
      await status.filter({ hasText: "가구는 지금 자리에" }).waitFor();
      assert.deepEqual(await outline(), [1, 0, 4, 8, false]);
      if (process.env.SPACE_SHOTS) await page.screenshot({ path: `${process.env.SPACE_SHOTS}/resize-${viewport.width}.png` });
      await submit.click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.activePreview === null);
      const applied = await page.evaluate(() => window.fixture.calls.filter((call) => !call.dry_run).at(-1));
      assert.deepEqual([applied.width, applied.height, applied.sides], [4, 8, ["west", "south"]]);

      // The same list as furniture edits, reachable from the room tab.
      const width = () => page.evaluate(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").width);
      const undo = panel.locator('[data-diorama-action="undo-move"]');
      const redo = panel.locator('[data-diorama-action="redo-move"]');
      await undo.waitFor();
      assert.equal(await redo.isDisabled(), true);
      if (process.env.SPACE_SHOTS) await page.screenshot({ path: `${process.env.SPACE_SHOTS}/undo-${viewport.width}.png` });
      await undo.click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").width === 5);
      await redo.click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").width === 4);
      assert.equal(await width(), 4);
      assert.equal(await undo.isDisabled(), false);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});

test("the folded direction buttons and the edit hint leave every room in sight", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
      const narrow = viewport.width < 768;
      const page = await browser.newPage({ viewport, reducedMotion: "reduce", hasTouch: narrow });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      const panel = page.locator("homelife-panel");
      const toggle = panel.locator(".camera-pad-toggle");
      const pad = panel.locator(".camera-direction-pad");
      // The card on the same page keeps its whole canvas.
      await page.waitForFunction(() => document.querySelector("homelife-card")?.renderer);
      assert.deepEqual(await page.evaluate(() => {
        const r = document.querySelector("homelife-card").renderer;
        return [r.viewInsets ?? null, r.camera.view?.enabled ?? false];
      }), [null, false]);
      await page.evaluate(() => document.querySelector("homelife-card").remove());
      const frames = () => page.evaluate(async () => {
        const d = document.querySelector("homelife-panel").diorama;
        const step = async () => { d.wake(); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); };
        await step();
        for (let i = 0; i < 200 && d.renderer.isSettling(); i++) await step();
        await step();
      });
      // Where the home is drawn: the eight corners of every room, and the names on the floor plan.
      const covered = () => page.evaluate(async () => {
        const { Vector3 } = await import("/vendor/three.module.min.js");
        const d = document.querySelector("homelife-panel").diorama, r = d.renderer;
        const canvas = r.canvas.getBoundingClientRect();
        const shown = (selector) => [...d.root.querySelectorAll(selector)]
          .filter((el) => el.getClientRects().length).map((el) => [selector, el.getBoundingClientRect()]);
        const folded = shown(".camera-pad-toggle").length > 0;
        const buttons = [...shown(".diorama-hint"), ...(folded ? [".diorama-camera-bar", ".viewing-toggle", ".diorama-weather"].flatMap(shown) : [])];
        const rooms = r.interactiveFloors.map(({ position, userData: { space } }) => {
          const points = [-1, 1].flatMap((h) => [-1, 1].flatMap((v) => [0, 1.6].map((y) => {
            const at = new Vector3(position.x + h * space.width / 2, y, position.z + v * space.height / 2).project(r.camera);
            return [canvas.x + (at.x + 1) / 2 * canvas.width, canvas.y + (1 - at.y) / 2 * canvas.height];
          })));
          const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
          return [space.id, { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }];
        });
        const labels = [...d.planLabelsEl.querySelectorAll("strong, small")].filter((el) => el.getClientRects().length)
          .map((el) => [`label ${el.textContent}`, el.getBoundingClientRect()]);
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        return [
          ...[...rooms, ...labels].flatMap(([id, box]) => buttons.filter(([, other]) => hit(box, other)).map(([name]) => `${id} under ${name}`)),
          ...rooms.filter(([, box]) => box.left < canvas.left || box.right > canvas.right || box.top < canvas.top || box.bottom > canvas.bottom)
            .map(([id]) => `${id} outside`),
        ];
      });
      const home = () => page.evaluate(() => {
        const r = document.querySelector("homelife-panel").diorama.renderer;
        r.camera.updateMatrixWorld();
        return [r.radius, r.lookTarget.toArray(), r.camera.projectionMatrix.toArray()];
      });
      for (const editing of [false, true]) {
        await page.evaluate((editing) => {
          const d = document.querySelector("homelife-panel").diorama;
          d.setEditing(editing);
          d.showWholeHomeView();
        }, editing);
        await frames();
        const where = `${viewport.width} ${editing ? "edit" : "live"}`;
        assert.equal(await toggle.isVisible(), editing || narrow, where);
        assert.equal(await pad.isVisible(), !editing && !narrow, where);
        const hint = panel.locator(".diorama-hint");
        assert.equal(await hint.isVisible(), editing, where);
        if (editing) {
          const [text, stage] = await Promise.all([hint.boundingBox(), panel.locator(".diorama-stage").boundingBox()]);
          assert.ok(text.y >= stage.y + stage.height, `${where} hint is on the canvas`);
        }
        const topView = () => panel.locator('[data-diorama-action="top-view"]').evaluate((button) => button.click());
        assert.deepEqual(await covered(), [], where);
        await topView();
        await frames();
        assert.deepEqual(await covered(), [], `${where} plan`);
        await topView();
        await frames();
        if (!editing && !narrow) continue;
        const box = await toggle.boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44, where);
        const before = await home();
        // Mouse or touch opens it, the keyboard closes it and opens it again; the home stays put.
        await (narrow ? toggle.tap() : toggle.click());
        await frames();
        assert.deepEqual([await pad.isVisible(), await toggle.getAttribute("aria-expanded")], [true, "true"], where);
        assert.deepEqual(await home(), before, where);
        await toggle.press("Enter");
        assert.deepEqual([await pad.isVisible(), await toggle.getAttribute("aria-expanded")], [false, "false"], where);
        await toggle.press("Space");
        await frames();
        assert.equal(await pad.isVisible(), true, where);
        await page.keyboard.press("Tab");
        assert.equal(await panel.evaluate((el) => el.shadowRoot.activeElement?.dataset.direction), "rotateLeft", where);
        assert.deepEqual(await home(), before, where);
        await toggle.press("Enter");
      }
      // Without its styles, as just after the panel is put back, nothing is measured.
      assert.ok(await page.evaluate(() => {
        const panel = document.querySelector("homelife-panel"), d = panel.diorama;
        const before = JSON.stringify(d.renderer.viewInsets);
        const sheets = [...panel.shadowRoot.styleSheets];
        for (const sheet of sheets) sheet.disabled = true;
        d.measureViewInsets();
        const after = JSON.stringify(d.renderer.viewInsets);
        for (const sheet of sheets) sheet.disabled = false;
        return sheets.length > 0 && before === after;
      }), `${viewport.width} unstyled`);
      // A deep home fills the height first: it is framed between the buttons, still editing.
      await page.evaluate(() => {
        const [home] = window.fixture.state.apartment.spaces;
        Object.assign(window.fixture.state.apartment, { spaces: [{ ...home, width: 6, height: 20 }], doors: [], furniture: [] });
        window.fixture.publish();
      });
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.interactiveFloors.length === 1);
      await page.evaluate(() => document.querySelector("homelife-panel").diorama.showWholeHomeView());
      await frames();
      assert.deepEqual(await covered(), [], `${viewport.width} deep`);
      await panel.locator('[data-diorama-action="top-view"]').evaluate((button) => button.click());
      await frames();
      assert.deepEqual(await covered(), [], `${viewport.width} deep plan`);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});

test("card controls: real taps send for a light and confirm a lock; drag and read-only send nothing", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-card")?.renderer);
    await page.evaluate(() => {
      document.querySelector("homelife-panel").remove();
      const { state } = window.fixture;
      state.lamp = { id: "lamp", entity_id: "light.lamp", name: "Lamp", state: "off", room_id: "home" };
      state.apartment.openings = [{ id: "front", room_id: "home", side: "north", offset: 1, kind: "entry_door" }];
      state.apartment.bindings = { "opening:front": { entity_id: "lock.front", domain: "lock", name: "Front door", state: "locked", code_required: false } };
      state.apartment.residents = [];
      document.querySelector("homelife-card").setConfig({ type: "custom:homelife-card", controls: true });
      window.fixture.publish();
    });
    // The middle of the pixels that pick the wanted object.
    const find = (type) => page.evaluate((type) => {
      const card = document.querySelector("homelife-card");
      const box = card.canvas.getBoundingClientRect();
      const found = [];
      for (let x = box.left + 2; x < box.right; x += 4) {
        for (let y = box.top + 2; y < box.bottom; y += 4) if (card.renderer.pickAt(x, y)?.type === type) found.push({ x, y });
      }
      const mean = (key) => found.reduce((sum, point) => sum + point[key], 0) / found.length;
      const centre = { x: mean("x"), y: mean("y") };
      return found.sort((a, b) => Math.hypot(a.x - centre.x, a.y - centre.y) - Math.hypot(b.x - centre.x, b.y - centre.y))[0];
    }, type);
    // A slow runner draws the published home late, so wait until the object is there and holds still.
    const spot = async (type) => {
      let last;
      for (const end = Date.now() + 20000; Date.now() < end;) {
        await page.waitForTimeout(300);
        const point = await find(type);
        if (point && last && point.x === last.x && point.y === last.y) return point;
        last = point;
      }
      return assert.fail(`no ${type} on screen`);
    };
    const sent = () => page.evaluate(() => window.fixture.calls.filter(({ type }) => ["homelife/light", "homelife/toggle_object", "homelife/set_fixture"].includes(type)));
    const tap = async (type) => { const { x, y } = await spot(type); await page.mouse.click(x, y); };
    const drag = async (type) => {
      const { x, y } = await spot(type);
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40, y, { steps: 4 }); await page.mouse.move(x, y, { steps: 4 }); await page.mouse.up();
    };
    await drag("lamp");
    assert.deepEqual(await sent(), []);
    await tap("lamp");
    assert.deepEqual(await sent(), [{ type: "homelife/light", entity_id: "light.lamp", on: true }]);
    await tap("opening");
    const dialog = page.locator("homelife-card .control-confirm");
    await dialog.getByRole("button", { name: "Unlock" }).waitFor();
    assert.equal((await sent()).length, 1);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(() => !document.querySelector("homelife-card").controls.asking);
    assert.equal((await sent()).length, 1);
    await tap("opening");
    await dialog.getByRole("button", { name: "Unlock" }).click();
    await page.waitForFunction(() => window.fixture.calls.some(({ type }) => type === "homelife/toggle_object"));
    assert.deepEqual((await sent())[1], { type: "homelife/toggle_object", target_type: "opening", target_id: "front", expected_state: "locked", confirmed_unlock: "lock.front" });
    await page.evaluate(() => { document.querySelector("homelife-card").setConfig({ type: "custom:homelife-card" }); });
    await tap("lamp");
    await tap("opening");
    assert.equal((await sent()).length, 2);
    assert.equal(await dialog.isVisible(), false);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

test("card controls on touch: the tap that opens a confirmation cannot answer it, and held keys do not repeat", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.clock.install();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-card")?.renderer);
    // Put the canvas under the place where the OK button appears, as scrolling can.
    const ok = await page.evaluate(() => {
      document.querySelector("homelife-panel").remove();
      const { state } = window.fixture;
      state.lamp = { id: "lamp", entity_id: "light.lamp", name: "Lamp", state: "off", room_id: "home" };
      state.apartment.openings = [{ id: "front", room_id: "home", side: "north", offset: 1, kind: "entry_door" }];
      state.apartment.bindings = { "opening:front": { entity_id: "lock.front", domain: "lock", name: "Front door", state: "locked", code_required: false } };
      state.apartment.residents = [];
      const card = document.querySelector("homelife-card");
      card.setConfig({ type: "custom:homelife-card", controls: true });
      window.fixture.publish();
      window.picked = { type: "opening", id: "front" };
      card.renderer.pickAt = () => window.picked;
      const dialog = card.controls.dialog;
      dialog.querySelector("p").textContent = "Unlock Front door?";
      dialog.querySelector(".ok").textContent = "Unlock";
      dialog.querySelector(".cancel").textContent = "Cancel";
      dialog.showModal();
      const button = dialog.querySelector(".ok").getBoundingClientRect();
      dialog.close();
      const offset = card.canvas.getBoundingClientRect().top - card.getBoundingClientRect().top;
      Object.assign(card.style, { position: "absolute", left: "0", right: "0", top: `${button.top - 60 - offset}px` });
      return { x: button.x + button.width / 2, y: button.y + button.height / 2 };
    });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(({ x, y }) => document.querySelector("homelife-card").shadowRoot.elementFromPoint(x, y)?.tagName, ok), "CANVAS");
    const sent = () => page.evaluate(() => window.fixture.calls.filter(({ type }) => ["homelife/light", "homelife/toggle_object"].includes(type)));
    const dialog = page.locator("homelife-card .control-confirm");
    const dismiss = async () => {
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      // The answer arrives with the dialog's close event, a frame after it hides.
      await page.waitForFunction(() => !document.querySelector("homelife-card").controls.asking);
    };
    for (const press of [() => page.touchscreen.tap(ok.x, ok.y), () => page.mouse.click(ok.x, ok.y)]) {
      await press();
      await dialog.waitFor();
      await page.waitForTimeout(700);
      assert.deepEqual([await sent(), await dialog.isVisible()], [[], true]);
      await dismiss();
    }
    // Two Playwright calls can be more than 500 ms apart on a busy runner.
    // Keep them inside the guard even if the renderer stalls between taps.
    const pause = async () => page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 10000)));
    const confirm = dialog.locator(".ok");
    for (const twice of [async () => { await page.touchscreen.tap(ok.x, ok.y); await page.touchscreen.tap(ok.x, ok.y); }, () => page.mouse.dblclick(ok.x, ok.y)]) {
      await pause();
      await twice();
      assert.ok(await confirm.isDisabled());
      await page.clock.fastForward(700);
      await page.clock.resume();
      assert.ok(await confirm.isEnabled());
      assert.deepEqual([await sent(), await dialog.isVisible()], [[], true]);
      await dismiss();
    }
    // A press started on the disabled button must not submit on a late release.
    await pause();
    await page.touchscreen.tap(ok.x, ok.y);
    await page.mouse.move(ok.x, ok.y);
    await page.mouse.down();
    assert.ok(await confirm.isDisabled());
    await page.clock.fastForward(700);
    assert.ok(await confirm.isEnabled());
    await page.mouse.up();
    await page.clock.runFor(50);
    await page.clock.resume();
    assert.deepEqual([await sent(), await dialog.isVisible()], [[], true]);
    await dismiss();
    await page.keyboard.down("Control");
    await page.mouse.click(ok.x, ok.y);
    await page.keyboard.up("Control");
    assert.deepEqual([await sent(), await dialog.isVisible()], [[], false]);
    await page.touchscreen.tap(ok.x, ok.y);
    await page.waitForTimeout(700);
    await page.touchscreen.tap(ok.x, ok.y);
    await page.waitForFunction(() => window.fixture.calls.some(({ type }) => type === "homelife/toggle_object"));
    assert.equal((await sent()).length, 1);
    // A lamp: one ordinary tap sends exactly once, by touch and by mouse.
    await page.evaluate(() => {
      window.picked = { type: "lamp", id: "lamp" };
      const card = document.querySelector("homelife-card");
      card.controls.clearResults();
      window.fixture.calls.length = 0;
    });
    await page.touchscreen.tap(ok.x, ok.y);
    await page.waitForTimeout(300);
    assert.equal((await sent()).length, 1);
    await page.evaluate(() => { document.querySelector("homelife-card").controls.clearResults(); });
    await page.mouse.click(ok.x, ok.y);
    await page.waitForTimeout(300);
    assert.equal((await sent()).length, 2);
    // The device answers at once, so only the key itself could repeat the command.
    await page.evaluate(() => {
      window.fixture.calls.length = 0;
      const card = document.querySelector("homelife-card");
      card.controls.clearResults();
      const real = card._hass.callWS;
      card._hass.callWS = async (message) => {
        await real.call(card._hass, message);
        window.fixture.state.lamp.state = message.on ? "on" : "off";
        window.fixture.publish();
      };
      card.shadowRoot.querySelector(".devices button").focus();
    });
    for (let index = 0; index < 8; index++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    assert.equal((await sent()).length, 1);
    await page.evaluate(() => { [...document.querySelector("homelife-card").shadowRoot.querySelectorAll(".devices button")].at(-1).focus(); });
    for (let index = 0; index < 8; index++) await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.waitForTimeout(700);
    assert.deepEqual([(await sent()).length, await dialog.isVisible()], [1, true]);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});

test("the memory book has its own tab with cards, rewards and the wallpapers they open", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const ko of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
      await page.goto(`http://127.0.0.1:${server.address().port}/${ko ? "?ko" : ""}`);
      const panel = page.locator("homelife-panel");
      await panel.locator('[data-diorama-action="journal"]').click();
      await page.evaluate(() => {
        window.fixture.state.unlocks = ["blush"];
        window.fixture.state.memory_book = {
          rewards: { blush: 5, lavender: 12, gold: 20 },
          cards: {
            kimjang: { count: 2, first: 1700000000, last: 1731000000, scene: true,
              who: [{ id: "mori", name: "Mori" }, { id: "cat1", name: "<b>Nabi</b>" }] },
          },
        };
        window.fixture.publish();
      });
      const drawer = panel.locator(".diorama-journal-drawer");
      const journalTab = drawer.getByRole("tab", { name: ko ? "일지" : "Journal" });
      const bookTab = drawer.getByRole("tab", { name: ko ? "추억 도감" : "Memory book" });
      const book = drawer.locator("#journal-panel-book");
      assert.equal(await journalTab.getAttribute("aria-selected"), "true");
      assert.equal(await book.isHidden(), true);
      assert.equal(await drawer.locator(".album-photos").count(), 1);

      // The arrow keys move between the two tabs and take the focus along.
      await journalTab.focus();
      await page.keyboard.press("ArrowRight");
      await book.waitFor();
      assert.equal(await bookTab.getAttribute("aria-selected"), "true");
      assert.equal(await bookTab.evaluate((tab) => tab.getRootNode().activeElement === tab), true);
      assert.equal(await drawer.locator(".journal-list").isHidden(), true);

      assert.equal(await book.locator(".book-card").count(), 45);
      assert.equal(await book.locator(".book-card.unseen").count(), 44);
      assert.match(await book.locator(".book-progress").textContent(), /1.*45|45.*1/);
      const seen = book.locator('[data-card="kimjang"]');
      assert.match(await seen.textContent(), ko ? /김장.*함께: 모리, <b>Nabi<\/b>/ : /Kimjang.*With Mori, <b>Nabi<\/b>/);
      assert.equal(await seen.locator("b").count(), 0);
      const hidden = book.locator('[data-card="fireplace"]');
      assert.match(await hidden.textContent(), ko ? /벽난로가 필요해요/ : /with a fireplace/);
      assert.doesNotMatch(await hidden.textContent(), ko ? /불멍/ : /By the fire/);
      assert.match(await book.locator(".book-rewards").textContent(), ko ? /분홍빛.*획득.*1\/12/ : /Blush.*Earned.*1\/12/);
      // Nothing spills out sideways on a phone.
      assert.equal(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth), true);

      await journalTab.click();
      assert.equal(await book.isHidden(), true);
      assert.equal(await drawer.locator(".journal-list").count(), 1);
      await drawer.locator(".journal-close").click();
      await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.setEditing(true); d.selectRoom("home"); d.refresh(); });
      const wallpapers = await panel.locator('.room-finish-form select[name="wallpaper"] option').evaluateAll((all) => all.map((option) => option.value));
      assert.ok(wallpapers.includes("blush") && !wallpapers.includes("gold"), wallpapers.join());
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("the live shutter keeps a room in the shared album and reopens it after edits", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const panel = page.locator("homelife-panel");
    const shutter = panel.getByRole("button", { name: "Take a 3D photo" });
    await shutter.waitFor();
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const panel = document.querySelector("homelife-panel");
      const card = document.querySelector("homelife-card");
      const original = panel._hass.callWS;
      const id = "test_photo";
      const actors = ["peace", "wave", "together", null].map((photo_pose, i) => ({
        id: `person_${i}`, kind: "person_casual", name: `Old name ${i}`, color: "#b38170",
        activity: i === 3 ? "sleep" : "rest", x: 18 + i * 19, y: 60, photo_pose,
      }));
      const record = {
        id, at: 1700000000, angle: 0.5, season: "winter", lit: true,
        room: { id: "kitchen", kind: "kitchen", name: "Original kitchen", width: 5, height: 4 },
        furniture: [], openings: [], actors,
      };
      window.photoRequests = [];
      panel._hass.callWS = async function (message) {
        if (message.type === "homelife/take_photo") {
          window.photoRequests.push(message);
          if (state.photos?.length) throw new Error("photo_album_full");
          state.photos = [{ id, at: record.at, name: record.room.name }];
          state.event_time = Date.now() / 1000;
          state.apartment.residents = actors.map(({ photo_pose, ...actor }) => ({
            ...actor, current_room_id: message.room_id,
            ...(photo_pose && { photo_pose: { kind: photo_pose, angle: message.angle,
              at: state.event_time, until: state.event_time + 2 } }),
          }));
          publish();
          return { id };
        }
        if (message.type === "homelife/read_photo") return structuredClone(record);
        if (message.type === "homelife/delete_photo") {
          state.photos = [];
          publish();
          return true;
        }
        return original.call(this, message);
      };
      localStorage.setItem("homelife.album.v1", JSON.stringify([{ at: 1700000000000, data: "data:image/jpeg;base64,QUJD" }]));
      panel.diorama.selectRoom("kitchen");
      panel.diorama.focusRoomView("kitchen");
      card.renderer?.setTopView(true);
    });
    await shutter.click();
    await panel.locator(".photo-shutter-status").getByText("Saved to Shared 3D photos in the Journal.").waitFor();
    const request = await page.evaluate(() => window.photoRequests[0]);
    assert.equal(request.room_id, "kitchen");
    assert.ok(Number.isFinite(request.angle));
    await page.waitForFunction(() => {
      const panel = document.querySelector("homelife-panel"), card = document.querySelector("homelife-card");
      return [panel.diorama.renderer, card.renderer].every((scene) =>
        scene?.residentGroups.get("person_0")?.photoPose?.kind === "peace");
    });
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      state.apartment.residents = [];
      state.apartment.spaces = state.apartment.spaces.filter((space) => space.id !== "kitchen");
      publish();
    });

    await shutter.click();
    await panel.locator(".shared-photo-album-status").getByText(/shared album is full/i).waitFor();
    const row = panel.locator(".shared-photo-list li").first();
    assert.match(await row.textContent(), /\d+:\d{2}:\d{2}/);
    await row.getByRole("button", { name: /Original kitchen/ }).first().click();
    const dialog = panel.locator(".replay-dialog");
    await dialog.locator(".replay-stage canvas").waitFor();
    await page.waitForFunction(() => {
      const player = document.querySelector("homelife-panel").diorama.memoryPlayer;
      return player.renderer?.residentGroups.size === 4 && player.playing === false;
    });
    assert.equal(await dialog.locator(".replay-title").textContent(), "Original kitchen");
    assert.equal(await dialog.locator(".replay-again").isHidden(), true);
    assert.match(await dialog.locator(".replay-meta").textContent(), /Old name 0, Old name 1, Old name 2, Old name 3/);
    assert.deepEqual(await page.evaluate(() => {
      const player = document.querySelector("homelife-panel").diorama.memoryPlayer;
      return [...player.renderer.residentGroups.values()].map((info) => info.photoPose?.kind ?? info.activity);
    }), ["peace", "wave", "together", "sleep"]);
    await dialog.locator(".replay-close").click();
    assert.equal(await panel.locator(".album-photos img").count(), 1);
    await row.getByRole("button", { name: /Delete photo/ }).click();
    await panel.locator(".confirm-dialog-ok").click();
    await row.waitFor({ state: "detached" });
    assert.equal(await panel.locator(".album-photos img").count(), 1);

    // A deletion from another screen may come in while a read is still in flight.
    await page.evaluate(() => {
      const { state, publish } = window.fixture;
      const hass = document.querySelector("homelife-panel")._hass;
      const original = hass.callWS.bind(hass);
      state.photos = [{ id: "test_photo", at: 1700000000, name: "Original kitchen" }];
      hass.callWS = (message) => message.type !== "homelife/read_photo" ? original(message)
        : new Promise((resolve) => { window.finishPhotoRead = () => { void original(message).then(resolve); }; });
      publish();
    });
    await row.getByRole("button", { name: /Original kitchen/ }).first().click();
    await dialog.waitFor();
    await page.waitForFunction(() => Boolean(window.finishPhotoRead));
    await page.evaluate(() => {
      window.fixture.state.photos = [];
      window.fixture.publish();
      window.finishPhotoRead();
    });
    await dialog.getByText("That photo is no longer in the shared album.").waitFor();
    assert.equal(await dialog.locator("canvas").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a memory card plays its scene apart from the live home and gives it back", async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const panel = page.locator("homelife-panel");
    await panel.locator('[data-diorama-action="journal"]').click();
    await page.evaluate(() => {
      const { state } = window.fixture;
      const who = [{ id: "mori", name: "Mori" }, { id: "p1", name: "Ada" }];
      const card = { count: 1, first: 1700000000, last: 1700000000, who };
      state.apartment.furniture_sizes = { kimjang_mat: [34, 26], kimchi_fridge: [20, 16] };
      state.memory_book = { rewards: {}, cards: { kimjang: { ...card, scene: true }, seollal: { ...card, scene: false, who: [who[0]] } } };
      const cast = (a, b, fridge) => ({ cast: [[a, "mori", "mat"], [b, "p1", fridge ?? "mat"]].map(([step, actor, piece], seat) =>
        ({ actor, step, activity: "play", furniture_id: piece, seat_index: piece === "mat" ? seat : null, x: 50, y: 50 })) });
      window.fixture.scenes = { kimjang: {
        version: 1, event: "resident_kimjang", at: 1700000000, season: "autumn", step_seconds: 55,
        room: { id: "kitchen", kind: "kitchen", name: "", width: 4, height: 3, wallpaper: "default", floor: "default", yard: false },
        actors: [{ id: "mori", name: "Mori", kind: "mori", color: "#98bd5e" }, { id: "p1", name: "Ada", kind: "person_casual", color: "#d0605e" }],
        furniture: [{ id: "mat", kind: "kimjang_mat", x: 60, y: 45, rotation: 0, color: "default", material: "default" },
          { id: "fridge", kind: "kimchi_fridge", x: 25, y: 25, rotation: 0, color: "default", material: "default" }],
        steps: [cast("kimjang_salt", "kimjang_season"), cast("kimjang_rub", "kimjang_rub"), cast("kimjang_store", "kimjang_tidy")],
        extra: {},
      } };
      window.fixture.publish();
    });
    const book = panel.locator("#journal-panel-book");
    await panel.getByRole("tab", { name: "Memory book" }).click();
    const button = book.locator('[data-replay="kimjang"]');
    const dialog = panel.locator(".replay-dialog");
    const live = () => page.evaluate(() => {
      const d = document.querySelector("homelife-panel").diorama;
      const r = d.renderer;
      return { frame: d.frame, pose: [r.targetTheta, r.targetPhi, r.targetRadius, r.focusedRoomId], clock: r.expressionClock,
        residents: [...r.residentGroups.keys()].sort(), selected: d.roomId, journal: JSON.stringify(d.room.journal),
        geometries: r.renderer.info.memory.geometries };
    });
    const playing = () => page.evaluate(() => {
      const player = document.querySelector("homelife-panel").diorama.memoryPlayer;
      return player.renderer && { index: player.index, playing: player.playing,
        steps: [...player.renderer.residentGroups.values()].map((info) => info.sharedStep),
        walking: [...player.renderer.residentGroups.values()].some((info) => info.walk) };
    });
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.residentGroups.size === 2);
    // A time of the server's, so that the live view has an expression clock to keep.
    await page.evaluate(() => { window.fixture.state.event_time = Date.now() / 1000; window.fixture.publish(); });
    const before = await live();
    assert.ok(Number.isFinite(before.clock));
    const memory = [];
    for (let round = 0; round < 3; round++) {
      await button.focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.memoryPlayer.renderer?.residentGroups.size === 2);
      assert.equal(await dialog.evaluate((el) => el.open), true);
      assert.match(await dialog.locator(".replay-badge").textContent(), /past/i);
      assert.match(await dialog.locator(".replay-meta").textContent(), /With Mori, Ada/);
      assert.equal(await dialog.locator(".replay-stage canvas").count(), 1);
      assert.deepEqual(await playing(), { index: 0, playing: true, steps: ["kimjang_salt", "kimjang_season"], walking: false });
      // The live home is not drawn meanwhile, though snapshots still arrive.
      await page.evaluate(() => { window.fixture.state.journal = [{ at: 1, event: "resident_joined", resident_id: "p9", resident_name: "Bo" }]; window.fixture.publish(); });
      assert.equal((await live()).frame, undefined);
      if (round === 0) {
        await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.memoryPlayer.index === 2, null, { timeout: 60000 });
        assert.deepEqual((await playing()).steps.sort(), ["kimjang_store", "kimjang_tidy"]);
        await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.memoryPlayer.playing, null, { timeout: 60000 });
        assert.match(await dialog.locator(".replay-caption").textContent(), /The end/);
        await dialog.locator(".replay-again").click();
        assert.equal((await playing()).index, 0);
      }
      await page.evaluate(() => {
        const player = document.querySelector("homelife-panel").diorama.memoryPlayer;
        window.replayGl = player.renderer.renderer.getContext();
        // Everything the replay draws with, some of it shared with the live view and later replays.
        const drawn = new Set(player.renderer.sharedMaterials);
        player.renderer.scene.traverse((object) => {
          if (object.geometry) drawn.add(object.geometry);
          for (const material of [object.material].flat()) if (material) drawn.add(material);
        });
        window.replayDrawn = [...drawn];
      });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => window.replayGl.isContextLost()), true);
      assert.equal(await dialog.locator("canvas").count(), 0);
      assert.equal(await button.evaluate((el) => el.getRootNode().activeElement === el), true);
      // Escape closed the replay only, not the journal under it.
      assert.equal(await panel.locator(".diorama-journal-drawer").isVisible(), true);
      // Nothing keeps a closed replay's renderer: what it drew does not gather listeners.
      memory.push(await page.evaluate(() => Math.max(...window.replayDrawn.map((item) => item._listeners?.dispose?.length ?? 0))));
    }
    assert.ok(Math.max(...memory) <= 2, memory.join());
    const after = await live();
    assert.deepEqual([after.pose, after.residents, after.selected], [before.pose, before.residents, before.selected]);
    assert.ok(after.clock >= before.clock);
    assert.match(after.journal, /Bo/);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.frame !== undefined);

    // Without motion: still pictures, one step after another. A card without a kept scene says so.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await button.click();
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.memoryPlayer.renderer?.residentGroups.size === 2);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.memoryPlayer.index === 1, null, { timeout: 60000 });
    assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.memoryPlayer.frame), undefined);
    await dialog.locator(".replay-close").click();
    // Two bow together; with one left and nothing kept there is no button to press.
    assert.equal(await book.locator('[data-replay="seollal"]').count(), 0);
    // The eight special days: every step puts both of them in its pose, and the pieces change.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const events = ["kimjang", "birthday_cake", "birthday_soup", "dol", "seollal", "chuseok", "tree_trim", "gifts"];
    await page.evaluate((ids) => {
      const { state } = window.fixture;
      const card = { count: 1, first: 1700000000, last: 1700000000, scene: false,
        who: [{ id: "mori", name: "Mori" }, { id: "p1", name: "Ada" }] };
      state.apartment.furniture_sizes = { kimjang_mat: [34, 26], kimchi_fridge: [20, 18], holiday_table: [42, 34],
        dol_table: [40, 34], christmas_tree: [34, 30], gift_boxes: [40, 30], dining_table: [34, 26] };
      window.fixture.scenes = {};
      state.memory_book = { rewards: {}, cards: Object.fromEntries(ids.map((id) => [id, card])) };
      window.fixture.publish();
    }, events);
    for (const id of events) {
      await book.locator(`[data-replay="${id}"]`).click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.memoryPlayer.playing);
      const steps = await page.evaluate(() => {
        const player = document.querySelector("homelife-panel").diorama.memoryPlayer;
        return player.replay.steps.map((step, index) => {
          player.showStep(index);
          player.cancelTimers();
          let pieces = 0;
          for (const { group } of player.renderer.furnitureGroups.values()) group.traverseVisible((o) => { if (o.isMesh) pieces++; });
          return { wanted: step.names, shown: [...player.renderer.residentGroups.values()].map((info) => info.sharedStep), pieces };
        });
      });
      assert.ok(steps.length >= 3, id);
      // The two are listed in the order they were placed, which is not always that of the step.
      for (const step of steps) assert.deepEqual([...step.shown].sort(), [...step.wanted].sort(), id);
      assert.ok(steps.every((step) => step.pieces > 0) && new Set(steps.map((step) => step.pieces)).size > 1, `${id}: ${steps.map((step) => step.pieces)}`);
      await dialog.locator(".replay-close").click();
    }
    await page.evaluate(() => { window.fixture.sceneError = true; });
    await button.click();
    await page.waitForFunction(() => document.querySelector("homelife-panel").shadowRoot.querySelector(".replay-caption").textContent.includes("could not be loaded"));
    assert.equal(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), true);
    await dialog.locator(".replay-close").click();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

// PLAY-05: the card offers this resident's snacks, sends one and says how it was taken.
test("the resident card hands over a snack and shows the answer", async () => {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/?ko`);
    await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.firstFrameRendered);
    const panel = page.locator("homelife-panel");
    await panel.locator('.resident-portrait[data-resident-id="mori"]').click();
    const snack = (kind) => panel.locator(`[data-snack="${kind}"]`);
    assert.equal(await snack("cookie").isVisible(), false);
    await panel.locator('[data-diorama-action="toggle-snacks"]').click();
    assert.equal(await snack("cookie").isVisible(), true);
    assert.equal(await snack("pet_treat").isVisible(), false);
    assert.equal(await snack("battery").isVisible(), false);
    await snack("cookie").click();
    await page.waitForFunction(() => window.fixture.calls.some((call) =>
      call.type === "homelife/give_snack" && call.resident_id === "mori" && call.snack === "cookie"));
    await snack("cookie").waitFor({ state: "hidden" });
    const publish = (changes) => page.evaluate((changes) => {
      const { state, publish } = window.fixture;
      const mori = state.apartment.residents.find((item) => item.id === "mori");
      delete mori.snack;
      Object.assign(mori, changes);
      publish();
    }, changes);
    await publish({ treats: { waiting: true } });
    await panel.locator(".player-dialog").filter({ hasText: "손이 비면 받을게요" }).waitFor();
    const at = Date.now() / 1000;
    await publish({ treats: { favorite: "cookie" }, snack: { kind: "cookie", at, until: at + 13, full: false, liked: true } });
    await panel.locator(".player-dialog").filter({ hasText: "제일 좋아하는 거예요" }).waitFor();
    assert.match(await panel.locator(".resident-snack-note").innerText(), /좋아하는 간식: 쿠키/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("a wall between two rooms is taken away and stood up again from the room tab", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      await page.evaluate(() => document.querySelector("homelife-card").remove());
      const frames = () => page.evaluate(async () => {
        const d = document.querySelector("homelife-panel").diorama;
        const step = async () => { d.wake(); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); };
        await step();
        for (let i = 0; i < 200 && d.renderer.isSettling(); i++) await step();
        await step();
      });
      // How high the house stands on the line between the living room and the main room, per cell.
      const heights = () => page.evaluate(async () => {
        const { Raycaster, Vector3 } = await import("/vendor/three.module.min.js");
        const r = document.querySelector("homelife-panel").diorama.renderer;
        r.houseRoot.updateMatrixWorld(true);
        const { cx, cz } = r.worldOrigin;
        return [0, 1, 2, 3, 4].map((offset) => {
          const ray = new Raycaster(new Vector3(5 - cx, 5, offset + 0.5 - cz), new Vector3(0, -1, 0));
          const hit = ray.intersectObject(r.houseRoot, true).find(({ object }) => object.isMesh && object.visible
            && !(object.material.transparent && object.material.opacity < 1) && object.material.colorWrite !== false);
          return hit ? Math.round(hit.point.y * 100) / 100 : null;
        });
      });
      const shoot = async (name) => {
        if (!process.env.WALL_SHOTS) return;
        await frames();
        await page.screenshot({ path: `${process.env.WALL_SHOTS}/${name}-${viewport.width}.png` });
      };
      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(true);
        d.editTab = "rooms";
        d.roomId = "home";
        d.refresh();
      });
      const panel = page.locator("homelife-panel");
      // A narrow screen keeps the editor folded away.
      const narrow = viewport.width < 500;
      const editor = () => narrow ? panel.locator(".mobile-editor-toggle").click() : null;
      await editor();
      await panel.locator(".wall-details > summary").click();
      await panel.locator(".plan-wall select").selectOption("east:main");
      assert.equal(await panel.locator(".wall-cells button").count(), 5);
      const open = panel.locator(".wall-open"), close = panel.locator(".wall-close");
      await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.find(".wall-open").disabled);
      assert.equal(await close.isDisabled(), true);
      assert.match(await panel.locator(".wall-status").innerText(), /문 1개가 함께 없어져요/);
      for (const box of await panel.locator(".wall-cells button").evaluateAll((list) => list.map((el) => el.getBoundingClientRect().toJSON()))) {
        assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
      }
      await frames();
      assert.ok((await heights()).every((height) => height > 0.3), JSON.stringify(await heights()));
      await shoot("before");
      await open.click();
      await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.find(".wall-close").disabled);
      await frames();
      const sent = await page.evaluate(() => window.fixture.calls.filter((call) => call.type === "homelife/set_wall_open" && !call.dry_run));
      assert.deepEqual(sent.map(({ side, offsets, open }) => [side, offsets, open]), [["east", [0, 1, 2, 3, 4], true]]);
      await panel.locator(".wall-details > summary").click();
      await frames();
      assert.ok((await heights()).every((height) => height < 0.05), JSON.stringify(await heights()));
      await shoot("open");
      for (const view of ["plan", "focus"]) {
        await page.evaluate((view) => {
          const d = document.querySelector("homelife-panel").diorama;
          d.setEditing(false);
          if (view === "plan") d.find('[data-diorama-action="top-view"]').click();
          else { d.find('[data-diorama-action="top-view"]').click(); d.focusRoomView("home"); }
        }, view);
        await shoot(`open-${view}`);
      }
      // Two of its cells stood up again: the others stay open, so no door is needed.
      await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.setEditing(true); d.editTab = "rooms"; d.roomId = "home"; d.refresh(); });
      await panel.locator(".wall-details > summary").click();
      for (const number of [1, 2, 3]) await panel.locator(".wall-cells button").nth(number - 1).click();
      await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.find(".wall-close").disabled);
      assert.equal(await open.isDisabled(), true);
      assert.equal(await panel.locator(".wall-status").innerText(), "");
      await close.click();
      await panel.locator(".wall-details > summary").click();
      await frames();
      const after = await heights();
      assert.deepEqual(after.map((height) => height > 0.3), [false, false, false, true, true], JSON.stringify(after));
      await shoot("partial");
      await page.evaluate(() => { const d = document.querySelector("homelife-panel").diorama; d.setEditing(false); d.find('[data-diorama-action="top-view"]').click(); });
      await shoot("partial-plan");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("a room's kind is changed from the room tab", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      await page.evaluate(() => {
        document.querySelector("homelife-card").remove();
        // A room nobody named is called by its kind, in the label and in the name field.
        window.fixture.state.apartment.spaces.find(({ id }) => id === "utility").name = "";
        window.fixture.publish();
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(true);
        d.editTab = "rooms";
        d.roomId = "utility";
        d.refresh();
      });
      const panel = page.locator("homelife-panel");
      if (viewport.width < 500) await panel.locator(".mobile-editor-toggle").click();
      await panel.locator(".room-details > summary").click();
      const kind = panel.locator(".plan-room-kind [name=spaceKind]");
      const name = panel.locator("[name=roomName]");
      assert.equal(await kind.inputValue(), "hallway");
      assert.equal(await name.inputValue(), "복도 3");
      for (const box of await panel.locator(".plan-room-kind :is(select, button)").evaluateAll((list) => list.map((el) => el.getBoundingClientRect().toJSON()))) {
        assert.ok(box.height >= 40, JSON.stringify(box));
      }
      await kind.selectOption("utility");
      await panel.locator(".plan-room-kind [type=submit]").click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.find("[name=roomName]").value === "다용도실");
      const sent = await page.evaluate(() => window.fixture.calls.filter((call) => call.type === "homelife/set_space_kind"));
      assert.deepEqual(sent.map(({ room_id, kind, name }) => [room_id, kind, name]), [["utility", "utility", undefined]]);
      // The first room says which word to take when it is made a bedroom.
      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.roomId = "home";
        d.refresh();
      });
      await kind.selectOption("bedroom");
      await panel.locator(".plan-room-kind [type=submit]").click();
      await page.waitForFunction(() => window.fixture.calls.filter((call) => call.type === "homelife/set_space_kind").length === 2);
      assert.equal(await page.evaluate(() => window.fixture.calls.at(-1).name), "침실");
      // The yard stays what it is.
      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.roomId = "yard";
        d.refresh();
      });
      assert.equal(await panel.locator(".plan-room-kind").isHidden(), true);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("a room is split in two from the room tab", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      await page.evaluate(() => document.querySelector("homelife-card").remove());
      const shoot = async (name) => {
        if (!process.env.SPLIT_SHOTS) return;
        await page.evaluate(async () => {
          const d = document.querySelector("homelife-panel").diorama;
          const step = async () => { d.wake(); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); };
          await step();
          for (let i = 0; i < 200 && d.renderer.isSettling(); i++) await step();
          await step();
        });
        await page.screenshot({ path: `${process.env.SPLIT_SHOTS}/${name}-${viewport.width}.png` });
      };
      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(true);
        d.editTab = "rooms";
        d.roomId = "home";
        d.refresh();
        d.find('[data-diorama-action="top-view"]').click();
      });
      const panel = page.locator("homelife-panel");
      // A narrow screen keeps the editor folded away.
      if (viewport.width < 500) await panel.locator(".mobile-editor-toggle").click();
      await panel.locator(".split-details > summary").click();
      const submit = panel.locator(".plan-split [type=submit]");
      await page.waitForFunction(() => !document.querySelector("homelife-panel").diorama.find(".plan-split [type=submit]").disabled);
      // The 5 x 8 room is cut across its longer side into two equal halves.
      assert.equal(await panel.locator(".plan-split [name=axis]").inputValue(), "horizontal");
      assert.equal(await panel.locator(".plan-split [name=at]").inputValue(), "4");
      assert.match(await panel.locator(".split-status").innerText(), /이 방 5×4, 새 방 5×4칸/);
      for (const box of await panel.locator(".plan-split :is(select, input[type=number], button, .split-open)").evaluateAll((list) => list.map((el) => el.getBoundingClientRect().toJSON()))) {
        assert.ok(box.height >= 40, JSON.stringify(box));
      }
      await submit.scrollIntoViewIfNeeded();
      await shoot("before");
      await submit.click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer.interactiveFloors.length === 10);
      const sent = await page.evaluate(() => window.fixture.calls.filter((call) => call.type === "homelife/split_space" && !call.dry_run));
      assert.deepEqual(sent.map(({ room_id, axis, at, new_side, kind, open }) => [room_id, axis, at, new_side, kind, open]),
        [["home", "horizontal", 4, "south", "kitchen", true]]);
      assert.equal(await panel.locator(".split-details").evaluate((node) => node.open), false);
      // Split without a wall: every shared cell is open, and no door stands in for it.
      const joined = await page.evaluate(() => {
        const world = document.querySelector("homelife-panel").diorama.world;
        return {
          open: world.openings.filter((op) => op.kind === "open").map(({ room_id, side, offset }) => [room_id, side, offset]),
          doors: world.doors.filter((door) => door.rooms.includes("split")).length,
        };
      });
      assert.deepEqual(joined, { open: [0, 1, 2, 3, 4].map((offset) => ["home", "south", offset]), doors: 0 });
      await shoot("after");
      await panel.locator(".merge-details > summary").click();
      await panel.locator(".plan-merge select").selectOption("split");
      await panel.locator(".plan-merge button").click();
      await panel.locator(".confirm-dialog-ok").click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").height === 8);
      const merge = await page.evaluate(() => window.fixture.calls.find((call) => call.type === "homelife/merge_spaces"));
      assert.equal(merge.room_id, "home");
      assert.equal(merge.other_id, "split");
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise(done => server.close(done));
  }
});

test("a wall is dragged on the floor plan with every room that ends there", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const touch = viewport.width < 500;
      const page = await browser.newPage({ viewport, reducedMotion: "reduce", hasTouch: touch });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.address().port}/?plan&ko`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer?.interactiveFloors.length === 9);
      const frames = () => page.evaluate(async () => {
        const d = document.querySelector("homelife-panel").diorama;
        const step = async () => { d.wake(); for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame); };
        await step();
        for (let i = 0; i < 200 && d.renderer.isSettling(); i++) await step();
        await step();
      });
      await page.evaluate(() => {
        document.querySelector("homelife-card").remove();
        const d = document.querySelector("homelife-panel").diorama;
        d.setEditing(true);
        d.selectRoom("home");
        d.find("#edit-tab-rooms").click();
      });
      const panel = page.locator("homelife-panel");
      const handle = (side) => panel.locator(`.wall-handle[data-side="${side}"]`);
      // Only on the floor plan.
      assert.equal(await handle("east").isVisible(), false);
      await page.evaluate(() => {
        const d = document.querySelector("homelife-panel").diorama;
        d.topView = true;
        d.renderer.setTopView(true);
        d.refresh();
      });
      await frames();
      for (const side of ["north", "east", "south", "west"]) {
        const box = await handle(side).boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44, `${side} ${JSON.stringify(box)}`);
      }

      const session = touch ? await page.context().newCDPSession(page) : null;
      const finger = (type, ...points) => session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
      // Where the pointer goes to push a wall of the living room by whole cells.
      const spots = async (side, cells) => {
        const box = await handle(side).boundingBox();
        const from = [box.x + box.width / 2, box.y + box.height / 2];
        const cell = await page.evaluate((side) => {
          const { renderer } = document.querySelector("homelife-panel").diorama;
          const origin = renderer.projectPlanPoint(0, 0);
          const next = renderer.projectPlanPoint(...(side === "east" || side === "west" ? [1, 0] : [0, 1]));
          return [next.x - origin.x, next.y - origin.y];
        }, side);
        return [from, [from[0] + cell[0] * cells, from[1] + cell[1] * cells]];
      };
      const hold = async (side, cells) => {
        const [from, to] = await spots(side, cells);
        if (touch) {
          await finger("touchStart", from);
          await finger("touchMove", to);
        } else {
          await page.mouse.move(...from);
          await page.mouse.down();
          await page.mouse.move(...to, { steps: 4 });
        }
        return to;
      };
      const release = async () => touch ? finger("touchEnd") : page.mouse.up();
      const sent = () => page.evaluate(() => window.fixture.calls.filter((call) => call.type === "homelife/move_wall" && !call.dry_run));
      const status = panel.locator(".wall-drag-status");
      const box = panel.locator(".wall-drag-box");
      const outline = () => page.evaluate(() => {
        const { activePreview } = document.querySelector("homelife-panel").diorama.renderer;
        return activePreview?.walls && [activePreview.walls.length, activePreview.occupied];
      });

      // Every room the wall takes with it is told while it is held.
      await hold("east", 1);
      await status.filter({ hasText: "거실 겸 주방 6×8" }).waitFor();
      assert.match(await status.innerText(), /안방 3×5/);
      assert.match(await status.innerText(), /욕실 1×3/);
      assert.deepEqual(await outline(), [3, false]);
      if (process.env.WALL_SHOTS) await page.screenshot({ path: `${process.env.WALL_SHOTS}/drag-${viewport.width}.png` });

      // Escape, leaving the window and a second finger send nothing.
      await page.keyboard.press("Escape");
      await box.waitFor({ state: "hidden" });
      await release();
      await frames();
      await hold("east", 1);
      await box.waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await box.waitFor({ state: "hidden" });
      await release();
      await frames();
      const held = await hold("east", 1);
      await box.waitFor();
      if (touch) {
        await finger("touchStart", held, [40, 400]);
      } else {
        await page.evaluate(() => document.querySelector("homelife-panel").diorama.canvas
          .dispatchEvent(new PointerEvent("pointerdown", { pointerId: 99, button: 0, bubbles: true, composed: true })));
      }
      await box.waitFor({ state: "hidden" });
      await release();
      assert.deepEqual(await sent(), []);
      assert.equal(await outline(), undefined);

      // Too far: it says why and offers only to close.
      await frames();
      await hold("east", 3);
      await status.filter({ hasText: "방 크기는" }).waitFor();
      assert.equal((await outline())[1], true);
      await release();
      await panel.locator(".wall-drag-cancel").click();
      await box.waitFor({ state: "hidden" });
      assert.deepEqual(await sent(), []);

      // A window that would go is named first, and applied only when asked.
      await page.evaluate(() => { window.fixture.wallAnswer = { blocked: [], lost_openings: ["gone"] }; });
      await frames();
      await hold("east", -1);
      await release();
      await status.filter({ hasText: "적용하면 없어져요" }).waitFor();
      assert.deepEqual(await sent(), []);
      if (process.env.WALL_SHOTS) await page.screenshot({ path: `${process.env.WALL_SHOTS}/confirm-${viewport.width}.png` });
      await panel.locator(".wall-drag-apply").click();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").width === 4);
      assert.deepEqual((await sent()).map(({ room_id, side, delta, expected }) => ({ room_id, side, delta, expected })), [
        { room_id: "home", side: "east", delta: -1, expected: { home: [0, 0, 5, 8], main: [5, 0, 4, 5], bath: [5, 5, 2, 3] } },
      ]);

      // Nothing to lose: letting go applies.
      await page.evaluate(() => { window.fixture.wallAnswer = null; });
      await frames();
      await hold("east", 1);
      await release();
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").width === 5);
      await box.waitFor({ state: "hidden" });
      assert.equal((await sent()).length, 2);

      // The same without dragging, from the room details.
      if (touch) await panel.locator(".mobile-editor-toggle").click();
      await panel.locator(".room-details > summary").click();
      const form = panel.locator(".plan-resize-room");
      await form.locator("[name=neighbors]").check();
      await form.locator("[name=width]").fill("6");
      await form.locator(".resize-status").filter({ hasText: "안방 3×5" }).waitFor();
      assert.deepEqual(await outline(), [3, false]);
      await form.locator("[name=height]").fill("7");
      await form.locator(".resize-status").filter({ hasText: "하나만" }).waitFor();
      assert.equal(await form.locator("[type=submit]").isDisabled(), true);
      await form.locator("[name=height]").fill("8");
      await form.locator(".resize-status").filter({ hasText: "안방 3×5" }).waitFor();
      if (process.env.WALL_SHOTS) await page.screenshot({ path: `${process.env.WALL_SHOTS}/form-${viewport.width}.png` });
      await form.locator("[type=submit]").focus();
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.world.spaces.find(({ id }) => id === "home").width === 6);
      assert.deepEqual((await sent()).map(({ delta }) => delta), [-1, 1, 1]);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
