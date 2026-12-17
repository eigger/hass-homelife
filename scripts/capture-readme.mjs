import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const out = resolve(process.argv[2] ?? "docs/images");
const root = resolve("custom_components/homelife/frontend");
const fixture = await readFile("tests/browser/fixture.html");
const starter = JSON.parse((await readFile(process.argv[3], "utf8")).replace(/^\uFEFF/, ""));
const types = { ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".glb": "model/gltf-binary" };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (path === "/") { res.writeHead(200, { "content-type": "text/html" }); res.end(fixture); return; }
  const file = resolve(root, `.${path}`);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try { const d = await readFile(file); res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); res.end(d); }
  catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 } });
const page = await ctx.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));
await page.evaluate((apartment) => {
  const { state, publish } = window.fixture;
  state.apartment = { ...apartment, residents: [
    { id: "mori", kind: "mori", name: "Mori", current_room_id: "home", activity: "read", x: 24, y: 28, color: "#98bd5e", player: { bond: 0, can_interact: true } },
    { id: "cat1", kind: "cat", name: "Nabi", current_room_id: "kitchen", activity: "play", x: 50, y: 50, color: "#ffbb77", player: { bond: 0, can_interact: true } },
  ] };
  publish();
}, starter);
await page.getByText("Dismiss guide").click();
await page.waitForTimeout(3000);
await page.screenshot({ path: out + "/hero.png" });
const panel = page.locator("homelife-panel");
const box = await panel.locator(".diorama-frame, canvas").first().boundingBox();
const clip = { x: 70, y: 145, width: 1126, height: 732 };
const FRAMES = 48;
for (let i = 0; i < FRAMES; i++) {
  // 360 degrees in total: orbit() turns 0.0085 rad per pixel.
  await page.evaluate((dx) => document.querySelector("homelife-panel").diorama.renderer.orbit(dx, 0), (2 * Math.PI / FRAMES) / 0.0085);
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${out}/_frames/f${String(i).padStart(2, "0")}.png`, clip });
}
await ctx.close();
await browser.close();
server.close();



