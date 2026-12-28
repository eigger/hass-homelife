// Review frames (PLAY-00): a scene of the motion audit from the front and from the side every
// 0.25 s, on one sheet. The frontend draws it; nothing here ships with the integration.
//
//   node scripts/capture-frames.mjs out                    # the scenes listed in frames.txt
//   node scripts/capture-frames.mjs out sit/cat wash_face  # these; without a kind, the first one
//
// A sheet shows resting, the change of plan, the way there, two cycles of work, the interruption
// and what comes after. HOMELIFE_ANGLE=metal (macOS), d3d11 or gl uses the GPU.
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { CYCLE } from "../tests/frontend/motion-audit/audit.mjs";
import { photoScenes, sceneResidents, sceneWorld, scenes, snackScenes } from "../tests/frontend/motion-audit/scenes.mjs";

const [out = "frames", ...asked] = process.argv.slice(2);
const list = asked.length ? asked
  : (await readFile(new URL("../tests/frontend/motion-audit/frames.txt", import.meta.url), "utf8"))
    .split("\n").map((line) => line.replace(/#.*/, "").trim()).filter(Boolean);
const wanted = list.map((entry) => {
  const [id, kind] = entry.split("/");
  const scene = [...scenes, ...photoScenes, ...snackScenes].find((one) => one.id === id);
  if (!scene) throw new Error(`Unknown scene: ${id}`);
  if (kind && !scene.kinds.includes(kind)) throw new Error(`${id} has no kind ${kind}: ${scene.kinds.join(", ")}`);
  return { scene, kind: kind ?? scene.kinds[0] };
});

const root = resolve("custom_components/homelife/frontend");
const fixture = (await readFile("tests/browser/fixture.html", "utf8")).replace("__DRAW_EVERY__", "1");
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
const angle = process.env.HOMELIFE_ANGLE ?? "swiftshader";
const browser = await chromium.launch({ headless: true, args: ["--use-gl=angle", `--use-angle=${angle}`, ...(angle === "swiftshader" ? ["--enable-unsafe-swiftshader"] : [])] });

const CELL = 240, STEP = 0.25, COLUMNS = 8;
// Seconds of rest before the change, of the way there with two cycles, and after the interruption.
const BEFORE = 1, WORK = 5 + CYCLE * 2, AFTER = 5;

async function sheet({ scene, kind }) {
  const page = await browser.newPage({ viewport: { width: CELL, height: CELL }, deviceScaleFactor: 1 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => document.querySelector("homelife-panel").diorama.renderer?.residentGroups.has("mori"));
  const staged = { world: sceneWorld(scene), rest: sceneResidents(scene, kind, false), busy: sceneResidents(scene, kind, true) };
  await page.evaluate(({ world, rest, cell }) => {
    document.querySelector("homelife-card").remove();
    const { state, publish } = window.fixture;
    const view = document.querySelector("homelife-panel").diorama;
    const named = (residents) => residents.map((one) => ({ name: one.id, ...one, player: { bond: 0, can_interact: true, ...one.player } }));
    state.season = "summer";
    state.event_time = Date.now() / 1000;
    state.lamp = { ...state.lamp, hidden: true };
    state.apartment = { ...state.apartment, ...world, bindings: {}, labels: {},
      lights: [{ id: "l1", room_id: "r", x: 92, y: 8, entity_id: null, on: true, state: "on", name: null, brightness: null, rgb_color: null }],
      residents: named(rest) };
    publish();
    const renderer = view.renderer;
    Object.assign(renderer.canvas.style, { position: "fixed", inset: 0, width: "100vw", height: "100vh", zIndex: 99999, borderRadius: 0 });
    view.wake = () => {};
    view.stop();
    renderer.noticeViewer = () => true;
    renderer.viewerGreeting = null;
    renderer.setQuality("balanced", view.room);
    renderer.resize(true);
    // A bright noon, whatever the hour of the run; the page's own missing weather does not count.
    renderer.setWeather({ sky: "day", motion: "none" });
    renderer.setCelestial({ lat: 37.5, lon: 127, date: new Date("2026-07-15T03:00:00Z"), sunState: { state: "above_horizon", attributes: { elevation: 60, azimuth: 160 } } });
    renderer.setWeather = renderer.setCelestial = () => {};
    // Only the two views of a shot are drawn to the screen. The sixty frames a second between
    // them just move everything, which keeps a sheet to about a minute on CI's software GL.
    const gl = renderer.renderer, draw = gl.render;
    let shooting = false;
    gl.render = (scene, camera) => {
      if (shooting || gl.getRenderTarget() || scene !== renderer.scene) return draw.call(gl, scene, camera);
      scene.updateMatrixWorld();
      if (camera.parent === null) camera.updateMatrixWorld();
    };
    window.stage = {
      now: performance.now(), busy: false,
      greet() {
        renderer.viewerGreeting = { id: "p", start: this.now, duration: 2500, wave: true };
      },
      plan(residents) {
        const at = renderer.photoClock + this.now / 1000;
        state.apartment.residents = named(residents).map((one) => ({
          ...one,
          ...(one.photo_pose && { photo_pose: { ...one.photo_pose, at, until: at + 2 } }),
          ...(one.snack && { snack: { ...one.snack, at, until: at + (one.snack.full ? 8 : 13) } }),
        }));
        publish();
        view.stop();
      },
      step(seconds) {
        for (let left = Math.round(seconds * 60); left > 0; left--) {
          this.now += 1000 / 60;
          renderer.render(this.now, 1 / 60, true);
        }
      },
      // One picture from the front and one from the side of the first resident, into the sheet.
      shoot(context, x, y) {
        const infos = [...renderer.residentGroups.values()].filter((info) => info.group.visible);
        const first = renderer.residentGroups.get("p") ?? infos[0];
        if (!first) return;
        const centre = infos.reduce((sum, info) => ({ x: sum.x + info.group.position.x / infos.length, z: sum.z + info.group.position.z / infos.length }), { x: 0, z: 0 });
        const apart = Math.max(0, ...infos.map((info) => Math.hypot(info.group.position.x - centre.x, info.group.position.z - centre.z)));
        for (const [row, turn] of [[0, 0], [1, Math.PI / 2]]) {
          const theta = first.group.rotation.y + turn;
          renderer.targetLookTarget.set(centre.x, 0.45, centre.z);
          renderer.lookTarget.copy(renderer.targetLookTarget);
          renderer.theta = renderer.targetTheta = theta;
          renderer.phi = renderer.targetPhi = 1.15;
          renderer.radius = renderer.targetRadius = 2.4 + apart * 2;
          renderer.renderer.shadowMap.needsUpdate = true;
          // The same moment: no time passes between the two views.
          shooting = true;
          renderer.render(this.now, 0, true);
          shooting = false;
          context.drawImage(renderer.canvas, x, y + row * cell, cell, cell);
        }
      },
    };
  }, { world: staged.world, rest: staged.rest, cell: CELL });
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1000);

  const photo = scene.extra.photo === true;
  // A snack is broken off while it is still being eaten.
  const snack = scene.extra.snack === true;
  const work = photo ? 3.75 : snack ? 7 : WORK;
  const tail = photo ? (scene.extra.next ? 3.5 : 1.5) : snack ? 2 : AFTER;
  const times = [];
  for (let at = -BEFORE; at <= work + tail + 1e-9; at += STEP) times.push(at);
  const png = await page.evaluate(({ times, staged, cell, columns, step, work, title, extra, photo }) => {
    const rows = Math.ceil(times.length / columns);
    const canvas = document.createElement("canvas");
    canvas.width = columns * cell;
    canvas.height = 24 + rows * cell * 2;
    const context = canvas.getContext("2d");
    context.fillStyle = "#202028";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#fff";
    context.font = "16px system-ui";
    context.fillText(title, 6, 17);
    // Everyone settles where they rest first.
    window.stage.step(3);
    let busy = false, left = false;
    times.forEach((at, i) => {
      if (extra.greeting && [-0.5, 1, 3.25].includes(at)) window.stage.greet();
      if (!busy && at >= 0) { window.stage.plan(staged.busy); busy = true; }
      if (photo && at === 3) window.stage.plan(staged.busy);
      if (!left && at >= work) {
        window.stage.plan(extra.next ? staged.rest.map((one) => one.id === "p"
          ? { ...one, activity: extra.next, furniture_id: "it", furniture_kind: extra.nextPiece, seat_index: 0 } : one) : staged.rest);
        left = true;
      }
      const x = (i % columns) * cell, y = 24 + Math.floor(i / columns) * cell * 2;
      window.stage.shoot(context, x, y);
      context.fillStyle = "#000a";
      context.fillRect(x, y, 132, 18);
      context.fillStyle = "#fff";
      context.font = "12px system-ui";
      context.fillText(`${at.toFixed(2)} s ${at < 0 ? "rest" : at < work ? "plan" : "interrupted"}`, x + 4, y + 13);
      context.strokeStyle = "#888";
      context.strokeRect(x, y, cell, cell * 2);
      window.stage.step(step);
    });
    return canvas.toDataURL("image/png").split(",")[1];
  }, { times, staged, cell: CELL, columns: COLUMNS, step: STEP, work, photo, extra: scene.extra,
    title: `${scene.id} / ${kind} — front above, side below, every ${STEP} s` });
  const file = join(out, `${scene.id}-${kind}.png`);
  await writeFile(file, Buffer.from(png, "base64"));
  await page.close();
  if (errors.length) throw new Error(`${scene.id}: ${errors.join("; ")}`);
  console.log(file);
}

await mkdir(out, { recursive: true });
try {
  for (const entry of wanted) await sheet(entry);
} finally {
  await browser.close();
  server.close();
}
