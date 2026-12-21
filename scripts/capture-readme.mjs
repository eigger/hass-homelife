import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

// Run from the repository root with a temporary output directory.
// python scripts/export_starter.py > starter.json
// node scripts/capture-readme.mjs out starter.json
// ffmpeg -framerate 25/3 -i out/_frames/f%02d.png -frames:v 48 -filter_complex "scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=reserve_transparent=0[p];[b][p]paletteuse=dither=bayer:bayer_scale=5" -loop 0 out/demo.gif
const out = resolve(process.argv[2] ?? "docs/images");
await mkdir(resolve(out, "_frames"), { recursive: true });
const root = resolve("custom_components/homelife/frontend");
const fixture = await readFile("tests/browser/fixture.html");
const starter = JSON.parse((await readFile(process.argv[3], "utf8")).replace(/^\uFEFF/, ""));
const types = { ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".hdr": "image/vnd.radiance", ".gltf": "model/gltf+json", ".glb": "model/gltf-binary", ".bin": "application/octet-stream" };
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
    { id: "dae", kind: "person_casual", name: "Dae", current_room_id: "kitchen", activity: "cook",
      furniture_id: "starter_counter", furniture_kind: "kitchen_counter", x: 38, y: 33, color: "#6c92b8", player: { bond: 0, can_interact: true } },
    { id: "cat1", kind: "cat", name: "Nabi", current_room_id: "kitchen", activity: "play", x: 50, y: 50, color: "#ffbb77", player: { bond: 0, can_interact: true } },
  ] };
  publish();
}, starter);
await page.getByText("Dismiss guide").click();
await page.evaluate(() => document.querySelector("homelife-panel").diorama.renderer.orbit(-32, 12));
await page.waitForTimeout(3000);
await page.screenshot({ path: out + "/hero.png" });

// Render one full turn without the HUD. Fixed time steps keep the camera and
// residents moving at the same speed regardless of the capture machine.
const frames = 48;
const frameMs = 120;
const start = await page.evaluate(() => {
  const view = document.querySelector("homelife-panel").diorama;
  view.stop();
  return { time: performance.now(), angle: view.renderer.targetTheta };
});
for (let i = 0; i < frames; i++) {
  const png = await page.evaluate(({ time, angle, frameMs }) => {
    const renderer = document.querySelector("homelife-panel").diorama.renderer;
    renderer.targetTheta = angle;
    renderer.theta = angle;
    renderer.render(time, frameMs / 1000, true);
    return renderer.canvas.toDataURL("image/png").split(",")[1];
  }, { frameMs, time: start.time + i * frameMs, angle: start.angle - i * 2 * Math.PI / frames });
  await writeFile(resolve(out, "_frames", `f${String(i).padStart(2, "0")}.png`), Buffer.from(png, "base64"));
}
await ctx.close();
await browser.close();
server.close();
