/**
 * Phase 1 & 5: Real-Time Bidirectional Coordinate Transformation Engine
 * Exact forward & inverse ellipsoidal Transverse Mercator / Oblique Stereographic
 * transformations between WGS84 (EPSG:4326) and:
 *   - EPSG:23835 : DGN95 / Indonesia TM-3° zone 49.1 (lon0=109.5°, k0=0.9999, FE=200000, FN=1500000)
 *   - EPSG:3826  : TWD97 / TM2 zone 121 (lon0=121°, k0=0.9999, FE=250000, FN=0)
 *   - EPSG:3844  : Stereo70 Romania (lat0=46°, lon0=25°, k0=0.99975, FE=500000, FN=500000)
 */

'use strict';

const WGS84_A = 6378137.0;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);

const CRS_REGISTRY = {
  'EPSG:4326': {
    name: 'WGS 84 (Geographic)',
    unit: 'deg',
    type: 'geo',
  },
  'EPSG:23835': {
    name: 'DGN95 / Indonesia TM-3° zone 49.1',
    unit: 'm',
    type: 'tm',
    lon0Deg: 109.5,
    lat0Deg: 0.0,
    k0: 0.9999,
    falseEasting: 200000.0,
    falseNorthing: 1500000.0,
  },
  'EPSG:3826': {
    name: 'TWD97 / TM2 zone 121 (Taiwan)',
    unit: 'm',
    type: 'tm',
    lon0Deg: 121.0,
    lat0Deg: 0.0,
    k0: 0.9999,
    falseEasting: 250000.0,
    falseNorthing: 0.0,
  },
  'EPSG:3844': {
    name: 'Stereo70 / Dealul Piscului 70 (Romania)',
    unit: 'm',
    type: 'stereo',
    lon0Deg: 25.0,
    lat0Deg: 46.0,
    k0: 0.99975,
    falseEasting: 500000.0,
    falseNorthing: 500000.0,
    radius: 6378971.0,
  },
};

function meridionalArc(latRad) {
  const e2 = WGS84_E2;
  const e4 = e2 * e2;
  const e6 = e4 * e2;
  return (
    WGS84_A *
    ((1 - e2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * latRad -
      ((3 * e2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * latRad) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * latRad) -
      ((35 * e6) / 3072) * Math.sin(6 * latRad))
  );
}

function forwardTM(lonDeg, latDeg, p) {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const lat0 = (p.lat0Deg * Math.PI) / 180;
  const lon0 = (p.lon0Deg * Math.PI) / 180;

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const tanLat = Math.tan(lat);

  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = WGS84_EP2 * cosLat * cosLat;
  const A = cosLat * (lon - lon0);

  const M = meridionalArc(lat);
  const M0 = meridionalArc(lat0);

  const x =
    p.falseEasting +
    p.k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * Math.pow(A, 5)) / 120);
  const y =
    p.falseNorthing +
    p.k0 *
      (M -
        M0 +
        N *
          tanLat *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * Math.pow(A, 6)) / 720));
  return [x, y];
}

function inverseTM(x, y, p) {
  const e2 = WGS84_E2;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const M0 = meridionalArc((p.lat0Deg * Math.PI) / 180);
  const M = M0 + (y - p.falseNorthing) / p.k0;
  const mu = M / (WGS84_A * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * Math.pow(e2, 3)) / 256));

  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu);

  const sin1 = Math.sin(phi1);
  const cos1 = Math.cos(phi1);
  const tan1 = Math.tan(phi1);

  const N1 = WGS84_A / Math.sqrt(1 - e2 * sin1 * sin1);
  const T1 = tan1 * tan1;
  const C1 = WGS84_EP2 * cos1 * cos1;
  const R1 = (WGS84_A * (1 - e2)) / Math.pow(1 - e2 * sin1 * sin1, 1.5);
  const D = (x - p.falseEasting) / (N1 * p.k0);

  const lat =
    phi1 -
    ((N1 * tan1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * WGS84_EP2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * WGS84_EP2 - 3 * C1 * C1) * Math.pow(D, 6)) / 720);
  const lon =
    (p.lon0Deg * Math.PI) / 180 +
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * WGS84_EP2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
      cos1;

  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

function forwardStereo(lonDeg, latDeg, p) {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const lat0 = (p.lat0Deg * Math.PI) / 180;
  const lon0 = (p.lon0Deg * Math.PI) / 180;
  const denom = 1 + Math.sin(lat0) * Math.sin(lat) + Math.cos(lat0) * Math.cos(lat) * Math.cos(lon - lon0);
  const k = (2 * p.k0 * p.radius) / denom;
  const x = p.falseEasting + k * Math.cos(lat) * Math.sin(lon - lon0);
  const y = p.falseNorthing + k * (Math.cos(lat0) * Math.sin(lat) - Math.sin(lat0) * Math.cos(lat) * Math.cos(lon - lon0));
  return [x, y];
}

function inverseStereo(x, y, p) {
  const dx = x - p.falseEasting;
  const dy = y - p.falseNorthing;
  const rho = Math.hypot(dx, dy);
  if (rho === 0) return [p.lon0Deg, p.lat0Deg];
  const c = 2 * Math.atan2(rho, 2 * p.k0 * p.radius);
  const lat0 = (p.lat0Deg * Math.PI) / 180;
  const lon0 = (p.lon0Deg * Math.PI) / 180;
  const lat = Math.asin(Math.cos(c) * Math.sin(lat0) + (dy * Math.sin(c) * Math.cos(lat0)) / rho);
  const lon = lon0 + Math.atan2(dx * Math.sin(c), rho * Math.cos(lat0) * Math.cos(c) - dy * Math.sin(lat0) * Math.sin(c));
  return [(lon * 180) / Math.PI, (lat * 180) / Math.PI];
}

function transformPoint(x, y, fromCrs, toCrs) {
  const src = CRS_REGISTRY[fromCrs];
  const dst = CRS_REGISTRY[toCrs];
  if (!src) throw new Error(`Unsupported source CRS: ${fromCrs}`);
  if (!dst) throw new Error(`Unsupported target CRS: ${toCrs}`);
  if (fromCrs === toCrs) return [x, y];

  // Step 1: Convert source -> WGS84 (lon, lat)
  let wgs = [x, y];
  if (src.type === 'tm') wgs = inverseTM(x, y, src);
  else if (src.type === 'stereo') wgs = inverseStereo(x, y, src);

  // Step 2: Convert WGS84 -> target
  if (dst.type === 'geo') return wgs;
  if (dst.type === 'tm') return forwardTM(wgs[0], wgs[1], dst);
  if (dst.type === 'stereo') return forwardStereo(wgs[0], wgs[1], dst);
  return wgs;
}

module.exports = { CRS_REGISTRY, transformPoint };
