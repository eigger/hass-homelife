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
    res.writeHead(200, {"content-type": ({".js":"text/javascript", ".css":"text/css", ".webp":"image/webp"})[extname(file)] ?? "application/octet-stream"}); res.end(data);
  } catch { res.writeHead(404).end(); }
});

test("real Chromium renders panel and card, preserves quality and cleans up", async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = await chromium.launch({headless:true, args:["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]});
  try {
    for (const viewport of [{width:1280,height:900}, {width:390,height:844}]) {
      const page = await browser.newPage({viewport, reducedMotion:"reduce"});
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("response", (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
      await page.goto(`http://127.0.0.1:${server.address().port}/`);
      await page.waitForFunction(() => document.querySelector("homelife-panel")?.diorama?.renderer && document.querySelector("homelife-card")?.renderer);
      const info = await page.evaluate(() => {
        const panel = document.querySelector("homelife-panel"), card = document.querySelector("homelife-card");
        return {panelRenderer: !!panel.diorama.renderer.renderer.getContext(), cardQuality: card.renderer.quality, cardFocus: card.renderer.focusedRoomId, cardShadows: card.renderer.renderer.shadowMap.enabled, resident: card.shadowRoot.querySelector(".residents").textContent};
      });
      assert.ok(info.panelRenderer); assert.equal(info.cardQuality, "low"); assert.equal(info.cardFocus, "kitchen"); assert.equal(info.cardShadows, false); assert.match(info.resident, /Nabi/);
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
      assert.deepEqual(await page.evaluate(() => window.fixture.calls), []);
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); await new Promise((resolve) => server.close(resolve)); }
});
