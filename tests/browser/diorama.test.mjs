import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = resolve("custom_components/homelife/frontend");
const fixture = await readFile("tests/browser/fixture.html");
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (path === "/") { res.writeHead(200, {"content-type":"text/html"}); res.end(fixture); return; }
  const file = resolve(root, `.${path}`);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try {
    const data = await readFile(file);
    res.writeHead(200, {"content-type": ({".js":"text/javascript", ".css":"text/css", ".webp":"image/webp", ".png":"image/png", ".gltf":"model/gltf+json", ".glb":"model/gltf-binary", ".bin":"application/octet-stream"})[extname(file)] ?? "application/octet-stream"}); res.end(data);
  } catch { res.writeHead(404).end(); }
});

test("panel keeps startup progress visible until the first home frame", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:${server.address().port}/?defer-initial-state`);
    await page.waitForFunction(() => window.fixture?.callbacks.size > 0);
    const loading = page.locator("homelife-panel").locator(".diorama-loading");
    assert.equal(await loading.isVisible(), true);
    assert.equal(await loading.locator("progress").getAttribute("value"), "20");
    assert.match(await loading.textContent(), /Connecting to your home/);

    const preparing = await page.evaluate(() => {
      const view = document.querySelector("homelife-panel").diorama;
      window.fixture.publish();
      return new Promise((resolve) => requestAnimationFrame(() => resolve({
        displayed: getComputedStyle(view.loadingEl).display !== "none",
        percent: view.loadingEl.querySelector("progress").value,
        label: view.loadingEl.querySelector(".loading-label").textContent,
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
    assert.equal(await loading.isVisible(), false);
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
        return { sunBehindYard, cloudsBehindYard, foregroundSunHidden, moonBehindYard, sunAligned, moonAligned, cloudGap, sunGap, moonGap };
      });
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
      await settings.locator(".quality-select").selectOption("high");
      phase = "reload";
      await page.reload();
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer);
      assert.equal(await page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer.quality), "high");
      await page.evaluate(() => { document.querySelector("homelife-card").style.display = "none"; });
      await page.waitForFunction(() => window.fixture.callbacks.size === 1);
      await page.evaluate(() => { document.querySelector("homelife-card").style.display = "block"; });
      await page.locator("homelife-card").scrollIntoViewIfNeeded();
      await page.waitForFunction(() => window.fixture.callbacks.size === 2);
      await page.evaluate(() => { const card = document.querySelector("homelife-card"); window.removedCard = card; card.remove(); });
      await page.waitForFunction(() => !window.removedCard.renderer && window.fixture.callbacks.size === 1);
      assert.ok((await page.evaluate(() => window.fixture.calls)).every((call) => call.type === "homelife/areas"));
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});

test("real Chromium loads GLTF assets, preserves edit selects, uses confirm dialog, and auto-expands mobile inspector", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.stack || error.message));
    page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });

    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.firstFrameRendered);

    // Seed real furniture (triggers GLTF loads), non-first-side window, light, and resident room_id.
    await page.evaluate(() => {
      const s = window.fixture.state;
      s.apartment.furniture = [
        { id: "f_sofa", room_id: "home", kind: "sofa", x: 35, y: 65 },
        { id: "f_bed", room_id: "home", kind: "bed", x: 80, y: 40 },
      ];
      s.apartment.furniture_sizes = { sofa: [42, 24], bed: [28, 42] };
      s.apartment.openings = [
        { id: "op_win", room_id: "kitchen", side: "east", offset: 1, kind: "window" },
      ];
      s.apartment.lights = [
        { id: "l_kit", room_id: "kitchen", x: 50, y: 50, state: "off", entity_id: null },
      ];
      s.apartment.residents[0].room_id = "kitchen";
      window.fixture.publish();
    });

    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      const p = d?.renderer?.getAssetProgress?.();
      return p && p.total >= 2 && p.pending === 0 && d.loadingEl?.hidden && d.assetProgressEl?.hidden;
    });

    const checks = await page.evaluate(async () => {
      const panel = document.querySelector("homelife-panel");
      const d = panel.diorama;
      const sr = panel.shadowRoot;
      d.setEditing(true);

      // 1. Resident edit preserves kind ("cat") and room_id ("kitchen") on first open.
      sr.querySelector('[data-diorama-action="edit-tab"][data-edit-tab="residents"]').click();
      sr.querySelector('[data-diorama-action="edit-resident"][data-resident-id="cat1"]').click();
      const resForm = sr.querySelector(".plan-resident-form");
      const residentSelects = { kind: resForm.elements.resKind.value, room: resForm.elements.resRoom.value };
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
      const oldPick = d.renderer.pickAt;
      d.renderer.pickAt = () => ({ type: "furniture", id: "f_sofa", roomId: "home" });
      d.handleCanvasTap(100, 100);
      d.renderer.pickAt = oldPick;
      const expandedOnMobile = !sidebar.hasAttribute("data-collapsed");

      const placement = sr.querySelector(".plan-placement");
      const cancelPlacement = placement.querySelector('[data-diorama-action="cancel"]');
      const deleteObject = sr.querySelector('[data-diorama-action="delete-object"]');
      const callsBeforePlacement = window.fixture.calls.length;

      sr.querySelector('[data-category="furniture"]').click();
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
        residentSelects, openingSelects, openingMoveHasDelete, cancelledByEsc, dialogOpened, dialogClosed, expandedOnMobile,
        addPreview, addHasDelete, cancelPlacementLabel, addCancelled, moveHasDelete, deleteAvailableAfterCancel,
        placementCalls: window.fixture.calls.slice(callsBeforePlacement),
      };
    });

    assert.deepEqual(checks, {
      residentSelects: { kind: "cat", room: "kitchen" },
      openingSelects: { room: "kitchen", side: "east", offset: "1" },
      openingMoveHasDelete: false,
      cancelledByEsc: true,
      dialogOpened: true,
      dialogClosed: true,
      expandedOnMobile: true,
      addPreview: true,
      addHasDelete: false,
      cancelPlacementLabel: "Cancel placement",
      addCancelled: true,
      moveHasDelete: false,
      deleteAvailableAfterCancel: true,
      placementCalls: [],
    });
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("real Chromium loads Stage 1-3 character GLBs with SkinnedMesh instances and shared texture", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const errors = [];
    const assetRequests = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
    page.on("response", (res) => {
      if (res.url().includes("/assets/characters/")) {
        assetRequests.push({ url: res.url().split("/assets/characters/")[1], status: res.status() });
      }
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
        { id: "f_chair", kind: "chair", room_id: "home", x: 74, y: 28 },
        { id: "f_table", kind: "table", room_id: "home", x: 48, y: 45 },
        { id: "f_lamp", kind: "floor_lamp", room_id: "home", x: 14, y: 18 },
        { id: "f_bed", kind: "bed", room_id: "kitchen", x: 70, y: 35 },
      ];
      s.apartment.furniture_sizes = { sofa: [42, 24], chair: [22, 22], table: [31, 26], floor_lamp: [14, 14], bed: [28, 42] };
      s.apartment.residents = [
        { id: "p_casual", kind: "person_casual", name: "Min", current_room_id: "home", activity: "rest", x: 35, y: 68, color: "#6c92b8", player: { bond: 0, can_interact: true } },
        { id: "p_cozy", kind: "person_cozy", name: "Sora", current_room_id: "home", activity: "read", x: 74, y: 34, furniture_id: "f_chair", color: "#d57a62", player: { bond: 0, can_interact: true } },
        { id: "p_glasses", kind: "person_glasses", name: "Joon", current_room_id: "home", activity: "sit", x: 25, y: 28, furniture_id: "f_sofa", color: "#5ea49c", player: { bond: 0, can_interact: true } },
        { id: "r_cat", kind: "cat", name: "Nabi", current_room_id: "home", activity: "play", x: 52, y: 74, color: "#e5a365", player: { bond: 0, can_interact: true } },
        { id: "r_dog", kind: "dog", name: "Bori", current_room_id: "home", activity: "rest", x: 18, y: 72, color: "#c98b55", player: { bond: 0, can_interact: true } },
        { id: "r_shiba", kind: "dog_shiba", name: "Mochi", current_room_id: "kitchen", activity: "rest", x: 25, y: 72, color: "#d89252", player: { bond: 0, can_interact: true } },
        { id: "r_fox", kind: "fox", name: "Kitsune", current_room_id: "kitchen", activity: "play", x: 58, y: 74, color: "#d97343", player: { bond: 0, can_interact: true } },
        { id: "r_robot", kind: "robot", name: "Beeps", current_room_id: "kitchen", activity: "rest", x: 38, y: 38, color: "#6bb7d8", player: { bond: 0, can_interact: true } },
      ];
      window.fixture.publish(s);
    });

    await page.waitForFunction(() => {
      const d = document.querySelector("homelife-panel")?.diorama;
      const p = d?.renderer?.getAssetProgress?.();
      if (!p || p.pending > 0 || p.loaded < 10) return false;
      const groups = d.renderer.residentGroups;
      return ["p_casual", "p_cozy", "p_glasses", "r_cat", "r_dog", "r_shiba", "r_fox", "r_robot"]
        .every((id) => Boolean(groups.get(id)?.group?.userData?.rig?.mixer));
    }, null, { timeout: 15000 });

    const info = await page.evaluate(() => {
      const d = document.querySelector("homelife-panel").diorama;
      const summary = {};
      for (const [id, entry] of d.renderer.residentGroups) {
        let skinned = 0;
        let meshes = 0;
        entry.group.traverse((o) => {
          if (o.isSkinnedMesh) skinned++;
          if (o.isMesh) meshes++;
        });
        summary[id] = {
          hasMixer: Boolean(entry.group.userData.rig?.mixer),
          actions: Object.keys(entry.group.userData.rig?.actions ?? {}),
          skinned,
          meshes,
          pending: Boolean(entry.group.userData.pendingCharacterAsset),
        };
      }
      return summary;
    });

    assert.equal(info.p_casual.pending, false);
    assert.ok(info.p_casual.skinned >= 1);
    assert.ok(info.p_cozy.actions.includes("read"));
    assert.ok(info.p_glasses.actions.includes("sit"));
    assert.ok(info.r_cat.actions.includes("walk"));
    assert.ok(info.r_shiba.actions.includes("idle"));
    assert.ok(info.r_fox.actions.includes("play"));
    assert.ok(info.r_robot.actions.includes("greet"));
    assert.ok(assetRequests.some((r) => r.url === "Textures/colormap.png" && r.status === 200));
    assert.ok(assetRequests.every((r) => r.status === 200));
    assert.deepEqual(errors, []);
    await page.close();
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});
