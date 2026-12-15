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
