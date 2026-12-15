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
