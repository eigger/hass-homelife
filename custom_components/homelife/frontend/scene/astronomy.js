const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const OBLIQUITY = 23.4397 * RAD;

export const SKY_HEADING_DEG = {
  north: 0,
  east: 90,
  south: 180,
  west: 270,
};

export function toJulianDays(date = new Date()) {
  return date.getTime() / 86400000 - 10957.5;
}

export function localSiderealTimeRad(date, lonDeg = 0) {
  const d = toJulianDays(date);
  return (280.16 + 360.9856235 * d + lonDeg) * RAD;
}

function eclipticToEquatorial(lambdaRad, betaRad) {
  const sinDec = Math.sin(betaRad) * Math.cos(OBLIQUITY) + Math.cos(betaRad) * Math.sin(OBLIQUITY) * Math.sin(lambdaRad);
  const decRad = Math.asin(Math.max(-1, Math.min(1, sinDec)));
  const y = Math.sin(lambdaRad) * Math.cos(OBLIQUITY) - Math.tan(betaRad) * Math.sin(OBLIQUITY);
  const x = Math.cos(lambdaRad);
  const raRad = Math.atan2(y, x);
  return { raRad, decRad };
}

// Returns azimuthDeg in [0, 360) where 0=North, 90=East, 180=South, 270=West.
export function equatorialToHorizontal(raRad, decRad, latDeg, lstRad) {
  const lat = latDeg * RAD;
  const ha = lstRad - raRad;
  const sinAlt = Math.sin(lat) * Math.sin(decRad) + Math.cos(lat) * Math.cos(decRad) * Math.cos(ha);
  const altitudeDeg = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * DEG;

  const y = -Math.sin(ha);
  const x = Math.tan(decRad) * Math.cos(lat) - Math.sin(lat) * Math.cos(ha);
  const azimuthDeg = ((Math.atan2(y, x) * DEG) % 360 + 360) % 360;
  return { altitudeDeg, azimuthDeg };
}

function sunCoords(d) {
  const M = (357.5291 + 0.98560028 * d) * RAD;
  const C = (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) * RAD;
  const P = 102.9372 * RAD;
  const L = M + C + P + Math.PI;
  return { ...eclipticToEquatorial(L, 0), eclipticLon: L, meanAnomaly: M };
}

export function computeSunPosition(date = new Date(), latDeg = 37.5665, lonDeg = 126.978) {
  const d = toJulianDays(date);
  const c = sunCoords(d);
  const lst = localSiderealTimeRad(date, lonDeg);
  const { altitudeDeg, azimuthDeg } = equatorialToHorizontal(c.raRad, c.decRad, latDeg, lst);
  return { altitudeDeg, azimuthDeg, raRad: c.raRad, decRad: c.decRad };
}

export function resolveSunPosition({ sunState, date = new Date(), lat = 37.5665, lon = 126.978 } = {}) {
  const elev = sunState?.attributes?.elevation;
  const azim = sunState?.attributes?.azimuth;
  if (Number.isFinite(elev) && Number.isFinite(azim)) {
    return {
      altitudeDeg: elev,
      azimuthDeg: ((azim % 360) + 360) % 360,
      source: "ha",
    };
  }
  return { ...computeSunPosition(date, lat, lon), source: "ephemeris" };
}

export function computeMoonState(date = new Date(), latDeg = 37.5665, lonDeg = 126.978) {
  const d = toJulianDays(date);
  const L = (218.316 + 13.176396 * d) * RAD;
  const M = (134.963 + 13.064993 * d) * RAD;
  const F = (93.272 + 13.22935 * d) * RAD;
  const l = L + 6.289 * RAD * Math.sin(M);
  const b = 5.128 * RAD * Math.sin(F);
  const moonEq = eclipticToEquatorial(l, b);
  const lst = localSiderealTimeRad(date, lonDeg);
  const { altitudeDeg, azimuthDeg } = equatorialToHorizontal(moonEq.raRad, moonEq.decRad, latDeg, lst);

  const sunEq = sunCoords(d);
  const cosPhi = Math.sin(sunEq.decRad) * Math.sin(moonEq.decRad)
    + Math.cos(sunEq.decRad) * Math.cos(moonEq.decRad) * Math.cos(sunEq.raRad - moonEq.raRad);
  const phi = Math.acos(Math.max(-1, Math.min(1, cosPhi)));
  const fraction = (1 - Math.cos(phi)) / 2;
  const diffLon = ((l - sunEq.eclipticLon) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
  const phase = diffLon / (2 * Math.PI);
  const waxing = phase < 0.5;

  return { altitudeDeg, azimuthDeg, phase, fraction, waxing };
}

export function horizontalToSkyVector(altitudeDeg, azimuthDeg, radius, heading = "south") {
  const facingDeg = SKY_HEADING_DEG[heading] ?? 180;
  const rel = (azimuthDeg - facingDeg) * RAD;
  const alt = altitudeDeg * RAD;
  const cosAlt = Math.cos(alt);
  return {
    x: radius * cosAlt * Math.sin(rel),
    y: radius * Math.sin(alt),
    z: -radius * cosAlt * Math.cos(rel),
  };
}

export function twilightFactor(sunAltitudeDeg) {
  if (sunAltitudeDeg >= 10) return { mode: "day", warmth: 0, daylight: 1 };
  if (sunAltitudeDeg <= -8) return { mode: "night", warmth: 0, daylight: 0 };
  if (sunAltitudeDeg >= 0) {
    const t = sunAltitudeDeg / 10;
    return { mode: "twilight", warmth: 1 - t, daylight: 0.45 + 0.55 * t };
  }
  const t = (sunAltitudeDeg + 8) / 8;
  return { mode: "twilight", warmth: t * 0.85, daylight: 0.45 * t };
}
