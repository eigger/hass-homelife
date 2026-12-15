import assert from "node:assert/strict";
import { test } from "node:test";
import { STARS, CONSTELLATION_LINES } from "../../custom_components/homelife/frontend/scene/constellations.js";
import {
  localSiderealTimeRad,
  equatorialToHorizontal,
  computeSunPosition,
  resolveSunPosition,
  computeMoonState,
  horizontalToSkyVector,
  twilightFactor,
} from "../../custom_components/homelife/frontend/scene/astronomy.js";
import { skyBowlPosition, dioramaLightElevation } from "../../custom_components/homelife/frontend/scene/environment.js";

test("constellation catalog has valid unique star IDs and valid line endpoints", () => {
  const ids = new Set();
  for (const star of STARS) {
    assert.ok(!ids.has(star[0]), `Duplicate star id: ${star[0]}`);
    ids.add(star[0]);
  }
  assert.ok(STARS.length >= 100);
  assert.ok(CONSTELLATION_LINES.length >= 50);
  for (const [a, b] of CONSTELLATION_LINES) {
    assert.ok(ids.has(a), `Missing star id: ${a}`);
    assert.ok(ids.has(b), `Missing star id: ${b}`);
  }
});

test("Seoul solar noon is due South and midnight is well below horizon", () => {
  // Seoul: 37.5665 N, 126.978 E. Solar noon ~12:30 KST = 03:30 UTC
  const noon = new Date("2026-12-15T03:30:00Z");
  const sunNoon = computeSunPosition(noon, 37.5665, 126.978);
  assert.ok(sunNoon.altitudeDeg > 25 && sunNoon.altitudeDeg < 35, `Expected winter noon alt ~29, got ${sunNoon.altitudeDeg}`);
  assert.ok(Math.abs(sunNoon.azimuthDeg - 180) < 10, `Expected noon azim ~180, got ${sunNoon.azimuthDeg}`);

  const midnight = new Date("2026-12-15T15:30:00Z");
  const sunNight = computeSunPosition(midnight, 37.5665, 126.978);
  assert.ok(sunNight.altitudeDeg < -60);
});

test("Polaris remains due North at observer latitude across times of day", () => {
  const polaris = STARS.find(([id]) => id === "umi_polaris");
  const raRad = (polaris[1] * Math.PI) / 12;
  const decRad = (polaris[2] * Math.PI) / 180;
  for (const iso of ["2026-06-15T13:00:00Z", "2026-12-15T13:00:00Z", "2026-12-15T01:00:00Z"]) {
    const lst = localSiderealTimeRad(new Date(iso), 126.978);
    const hz = equatorialToHorizontal(raRad, decRad, 37.5665, lst);
    assert.ok(Math.abs(hz.altitudeDeg - 37.5665) < 1.5, `Polaris alt ${hz.altitudeDeg}`);
    const distFromNorth = Math.min(hz.azimuthDeg, 360 - hz.azimuthDeg);
    assert.ok(distFromNorth < 2.0, `Polaris azimuth ${hz.azimuthDeg}`);
  }
});

test("horizontalToSkyVector maps headings consistently", () => {
  const s = horizontalToSkyVector(0, 180, 10, "south");
  assert.ok(Math.abs(s.x) < 1e-6 && Math.abs(s.z + 10) < 1e-6);

  const n = horizontalToSkyVector(0, 0, 10, "north");
  assert.ok(Math.abs(n.x) < 1e-6 && Math.abs(n.z + 10) < 1e-6);

  const e = horizontalToSkyVector(0, 90, 10, "south");
  assert.ok(Math.abs(e.x + 10) < 1e-6 || Math.abs(e.x - 10) < 1e-6);
  // Facing south (180): East (90) is to the left (-X), West (270) is to the right (+X)
  assert.ok(e.x < -9.9);
  const w = horizontalToSkyVector(0, 270, 10, "south");
  assert.ok(w.x > 9.9);
});

test("computeMoonState, resolveSunPosition, and twilightFactor return bounded values", () => {
  const date = new Date("2026-12-15T13:00:00Z");
  const moon = computeMoonState(date, 37.5665, 126.978);
  assert.ok(Number.isFinite(moon.altitudeDeg) && Number.isFinite(moon.azimuthDeg));
  assert.ok(moon.phase >= 0 && moon.phase < 1);
  assert.ok(moon.fraction >= 0 && moon.fraction <= 1);

  const haSun = resolveSunPosition({
    sunState: { attributes: { elevation: 42.5, azimuth: 155 } },
    date,
    lat: 37.5,
    lon: 127,
  });
  assert.equal(haSun.source, "ha");
  assert.equal(haSun.altitudeDeg, 42.5);
  assert.equal(haSun.azimuthDeg, 155);

  const fbSun = resolveSunPosition({ sunState: null, date, lat: 37.5, lon: 127 });
  assert.equal(fbSun.source, "ephemeris");

  assert.equal(twilightFactor(20).mode, "day");
  assert.equal(twilightFactor(2).mode, "twilight");
  assert.equal(twilightFactor(-12).mode, "night");
});

test("skyBowlPosition keeps positive-altitude sun above house walls and within default camera frustum", () => {
  const low = skyBowlPosition(8, 180, 2.2, "south", 1.56, 1.08, 0.50);
  const winterNoon = skyBowlPosition(29, 180, 2.2, "south", 1.56, 1.08, 0.50);
  const moonMid = skyBowlPosition(45.6, 171.5, 2.2, "south", 1.56, 1.08, 0.50);
  const summerNoon = skyBowlPosition(72, 180, 2.2, "south", 1.56, 1.08, 0.50);
  assert.ok(low.y > 1.54, `Expected low sun above walls, got ${low.y}`);
  assert.ok(winterNoon.y > 2.0 && summerNoon.y > winterNoon.y);
  assert.ok(Math.hypot(summerNoon.x, summerNoon.z) < Math.hypot(winterNoon.x, winterNoon.z));
  assert.ok(Math.hypot(winterNoon.x, winterNoon.z) < Math.hypot(low.x, low.z));

  const tanHalfFov = Math.tan((34 * Math.PI) / 360);
  const phi = 0.86;
  const radius = 10.8;
  const target = { x: 0, y: 0.24, z: -0.08 };
  const cam = {
    x: 0,
    y: target.y + radius * Math.cos(phi),
    z: target.z + radius * Math.sin(phi),
  };
  const fLen = Math.hypot(target.y - cam.y, target.z - cam.z);
  const fy = (target.y - cam.y) / fLen;
  const fz = (target.z - cam.z) / fLen;
  const uy = -fz;
  const uz = fy;
  const projectNdcY = (p) => {
    const dy = p.y - cam.y;
    const dz = p.z - cam.z;
    const depth = dy * fy + dz * fz;
    const up = dy * uy + dz * uz;
    return up / (depth * tanHalfFov);
  };

  for (const [label, pt] of [
    ["low", low],
    ["winterNoon", winterNoon],
    ["moonMid", moonMid],
    ["summerNoon", summerNoon],
  ]) {
    const ndcY = projectNdcY(pt);
    assert.ok(ndcY >= 0.60 && ndcY <= 0.88, `Expected ${label} ndcY in [0.60, 0.88], got ${ndcY}`);
  }
});

test("dioramaLightElevation lifts directional light overhead to keep wall shadows compact", () => {
  const lowElev = dioramaLightElevation(5);
  const winterNoonElev = dioramaLightElevation(29);
  const summerNoonElev = dioramaLightElevation(72);

  assert.ok(lowElev >= 58 && lowElev <= 80);
  assert.ok(winterNoonElev > lowElev && winterNoonElev <= 80);
  assert.ok(summerNoonElev > winterNoonElev && summerNoonElev <= 80);

  const wallH = 1.54;
  const shadowLen = (deg) => wallH / Math.tan((deg * Math.PI) / 180);
  assert.ok(shadowLen(lowElev) < 1.0, `Expected low-sun shadow < 1.0m, got ${shadowLen(lowElev)}`);
  assert.ok(shadowLen(winterNoonElev) < 0.75, `Expected winter-noon shadow < 0.75m, got ${shadowLen(winterNoonElev)}`);
  assert.ok(shadowLen(summerNoonElev) < 0.45, `Expected summer-noon shadow < 0.45m, got ${shadowLen(summerNoonElev)}`);
});
