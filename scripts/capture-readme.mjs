// Stage and capture the README scenes from the real frontend. Nothing here ships with the integration.
//
//   python scripts/export_starter.py > starter.json
//   node scripts/capture-readme.mjs starter.json docs/images/readme     # every scene
//   node scripts/capture-readme.mjs starter.json out cooking summer      # only these
//
// Stills are written as WebP by cwebp, clips as animated WebP by img2webp (both from libwebp).
// Clips use fixed time steps, so they play at the same speed whatever machine renders them.
// HOMELIFE_FRAMES=<dir> also keeps every PNG frame there, to check a clip frame by frame.
// A scene with `card` captures the dashboard card itself instead of the bare scene.
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { scenes } from "./readme-scenes.mjs";

const [starterFile, outDir = "docs/images/readme", ...only] = process.argv.slice(2);
if (!starterFile) throw new Error("Usage: node scripts/capture-readme.mjs starter.json [out] [scene...]");
const unknown = only.filter((name) => !scenes[name]);
if (unknown.length) throw new Error(`Unknown scene: ${unknown.join(", ")}`);
const out = resolve(outDir);
await mkdir(out, { recursive: true });
const keep = process.env.HOMELIFE_FRAMES && resolve(process.env.HOMELIFE_FRAMES);
if (keep) await mkdir(keep, { recursive: true });
const starter = JSON.parse((await readFile(starterFile, "utf8")).replace(/^\uFEFF/, ""));

const root = resolve("custom_components/homelife/frontend");
const fixture = await readFile("tests/browser/fixture.html");
const types = { ".js": "text/javascript", ".css": "text/css", ".webp": "image/webp", ".png": "image/png", ".hdr": "image/vnd.radiance", ".gltf": "model/gltf+json", ".glb": "model/gltf-binary", ".bin": "application/octet-stream" };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (path === "/") { res.writeHead(200, { "content-type": "text/html" }); res.end(fixture); return; }
  const file = resolve(root, `.${path}`);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try { const data = await readFile(file); res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); res.end(data); }
  catch { res.writeHead(404).end(); }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
// Software rendering works everywhere but takes about a minute per scene; HOMELIFE_ANGLE=metal (macOS),
// d3d11 or gl uses the GPU.
const angle = process.env.HOMELIFE_ANGLE ?? "swiftshader";
const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", `--use-angle=${angle}`, ...(angle === "swiftshader" ? ["--enable-unsafe-swiftshader"] : [])] });

// The dashboard card draws with its own clock: give it the config and the home, wait for everyone
// to arrive, then photograph the card element as a dashboard would show it.
async function captureCard(page, name, scene) {
  const { card: { config, language, sensors }, sky: { elevation, azimuth = 200 } } = scene;
  await page.evaluate(({ starter, scene, config, language, sensors }) => {
    document.querySelector("homelife-panel").remove();
    const card = document.querySelector("homelife-card");
    const { state, publish } = window.fixture;
    const updated_at = new Date().toISOString();
    Object.assign(state, { season: scene.season,
      room_sensors: Object.fromEntries(Object.entries(sensors).map(([room, values]) => [room, Object.entries(values)
        .map(([device_class, value]) => ({ entity_id: `sensor.${room}_${device_class}`, name: `${room} ${device_class}`,
          device_class, state: String(value), unit: device_class === "temperature" ? "°C" : "%", updated_at }))])) });
    state.apartment = { ...starter, bindings: {}, rotations: {}, ...scene.world,
      residents: scene.residents.map((one) => ({ color: "#6c92b8", player: { bond: 0, can_interact: true }, ...one })) };
    // A plain dashboard around the card, with the frame Home Assistant would give it.
    document.body.style.cssText = "margin:0;padding:12px;background:#fafafa;font-family:system-ui";
    card.style.cssText = "display:block;height:auto;background:#fff;border:1px solid #e0e0e0;border-radius:12px;overflow:hidden";
    card.style.setProperty("--homelife-card-height", `${scene.card.height}px`);
    card.setConfig(config);
    card.hass = { ...card._hass, locale: { language }, states: {
      "weather.home": { state: "sunny" },
      "sun.sun": { state: scene.sky.elevation > 0 ? "above_horizon" : "below_horizon", attributes: { elevation: scene.sky.elevation, azimuth: scene.sky.azimuth } },
    } };
    publish();
  }, { starter, scene: { ...scene, sky: { elevation, azimuth } }, config, language, sensors });
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => {
    const renderer = document.querySelector("homelife-card").renderer;
    return renderer && !renderer.getAssetProgress?.()?.loading
      && ![...renderer.residentGroups.values()].some((one) => one.walk || one.arrivalTurning || one.arrivalPose);
  }, null, { timeout: 60000 });
  await page.waitForTimeout(scene.lead ?? 6000);
  return page.locator("homelife-card").screenshot();
}

async function saveCard(name, scene) {
  const { size: [width, height], scale = 1 } = scene;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => document.querySelector("homelife-card")?.renderer);
  const work = await mkdtemp(join(tmpdir(), "homelife-readme-"));
  try {
    const file = join(work, "card.png");
    await writeFile(file, await captureCard(page, name, scene));
    if (keep) await copyFile(file, join(keep, `${name}.png`));
    execFileSync("cwebp", ["-quiet", "-q", "88", "-m", "6", file, "-o", join(out, `${name}.webp`)]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  await page.close();
  if (errors.length) throw new Error(`${name}: ${errors.join("; ")}`);
  console.log(name);
}

async function capture(name, scene) {
  const { size: [width, height], scale = 1, clip } = scene;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));

  await page.evaluate(({ starter, scene }) => {
    document.querySelector("homelife-card").remove();
    const { state, publish } = window.fixture;
    const view = document.querySelector("homelife-panel").diorama;
    const person = { color: "#6c92b8", player: { bond: 0, can_interact: true } };
    Object.assign(state, { season: scene.season });
    state.apartment = { ...starter, bindings: {}, rotations: {}, ...scene.world,
      residents: scene.residents.map((one) => ({ ...person, ...one })) };
    state.lamp = { ...state.lamp, hidden: true, ...scene.lamp };
    publish();
    // Fill the page with the scene alone; the capture loop below is the only clock.
    const renderer = view.renderer;
    Object.assign(renderer.canvas.style, { position: "fixed", inset: 0, width: "100vw", height: "100vh", zIndex: 99999, borderRadius: 0 });
    view.wake = () => {};
    view.stop();
    renderer.noticeViewer = () => true;
    renderer.viewerGreeting = null;
    renderer.setQuality("high", view.room);
    renderer.resize(true);
    if (scene.camera.room) renderer.focusRoom(scene.camera.room);
    const { elevation, azimuth = 200, weather = "day" } = scene.sky;
    // The page keeps offering its own (missing) weather and sun; only the scene's count here.
    const setWeather = renderer.setWeather.bind(renderer), setCelestial = renderer.setCelestial.bind(renderer);
    renderer.setWeather = renderer.setCelestial = () => {};
    const sunState = { state: elevation > 0 ? "above_horizon" : "below_horizon", attributes: { elevation, azimuth } };
    const sky = () => {
      setWeather({ sky: weather, motion: ["rain", "snow"].includes(weather) ? weather : "none" });
      setCelestial({ lat: 37.5, lon: 127, date: new Date(scene.sky.date), sunState });
    };
    sky();
    window.stage = {
      now: performance.now(),
      step(ms, count = 1) {
        const { look, theta, phi, radius } = scene.camera;
        for (let i = 0; i < count; i++) {
          this.now += ms;
          renderer.targetLookTarget.set(...look); renderer.lookTarget.set(...look);
          renderer.theta = renderer.targetTheta = theta;
          renderer.phi = renderer.targetPhi = phi;
          renderer.radius = renderer.targetRadius = radius;
          renderer.renderer.shadowMap.needsUpdate = true;
          renderer.render(this.now, ms / 1000, true);
        }
      },
      moving: () => [...renderer.residentGroups.values()].some((one) => one.walk || one.arrivalTurning || one.arrivalPose),
      shot(ms) { this.step(ms); return renderer.canvas.toDataURL("image/png").split(",")[1]; },
      // Start the chore or the cat play over, so a clip can begin at a chosen moment of it.
      restart() {
        for (const info of renderer.residentGroups.values()) {
          info.playStart = null;
          info.group.traverse(({ userData }) => { delete userData.began; delete userData.start; delete userData.doneAt; });
        }
      },
      change(patch) {
        for (const [id, values] of Object.entries(patch.residents ?? {})) Object.assign(state.apartment.residents.find((one) => one.id === id), values);
        for (const [id, values] of Object.entries(patch.spaces ?? {})) Object.assign(state.apartment.spaces.find((one) => one.id === id), values);
        for (const light of state.apartment.lights) Object.assign(light, patch.lights ?? {});
        Object.assign(state, patch.state ?? {});
        publish(); view.stop(); sky();
      },
    };
  }, { starter, scene });

  // Models and textures arrive over the network; then everyone walks to their place.
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500);
  for (let i = 0; i < 60; i++) {
    await page.evaluate(() => window.stage.step(80, 5));
    if (i > 4 && !await page.evaluate(() => window.stage.moving())) break;
    if (i === 59) throw new Error(`${name}: residents never settled`);
  }
  await page.evaluate((lead) => window.stage.step(50, Math.round(lead / 50)), scene.lead ?? 1000);

  if (clip?.from != null) {
    await page.evaluate(() => window.stage.restart());
    await page.evaluate((from) => window.stage.step(50, Math.max(1, Math.round(from * 20))), clip.from);
  }

  const work = await mkdtemp(join(tmpdir(), "homelife-readme-"));
  try {
    const frames = clip ? Math.round(clip.seconds * clip.fps) : 1;
    const ms = clip ? 1000 / clip.fps : 50;
    const files = [];
    for (let i = 0; i < frames; i++) {
      for (const change of clip?.changes ?? []) {
        if (Math.round(change.at * clip.fps) === i) await page.evaluate((patch) => window.stage.change(patch), change);
      }
      const png = await page.evaluate((ms) => window.stage.shot(ms), ms);
      files.push(join(work, `${String(i).padStart(3, "0")}.png`));
      await writeFile(files.at(-1), Buffer.from(png, "base64"));
      if (keep) await copyFile(files.at(-1), join(keep, `${name}-${String(i).padStart(3, "0")}.png`));
    }
    const target = join(out, `${name}.webp`);
    if (clip) execFileSync("img2webp", ["-loop", "0", "-min_size", "-lossy", "-q", String(clip.quality ?? 72), "-m", "6", "-d", String(Math.round(ms)), ...files, "-o", target], { stdio: "ignore" });
    else execFileSync("cwebp", ["-quiet", "-q", "88", "-m", "6", files[0], "-o", target]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  await page.close();
  if (errors.length) throw new Error(`${name}: ${errors.join("; ")}`);
  console.log(name);
}

try {
  for (const [name, scene] of Object.entries(scenes)) if (!only.length || only.includes(name)) await (scene.card ? saveCard : capture)(name, scene);
} finally {
  await browser.close();
  server.close();
}
