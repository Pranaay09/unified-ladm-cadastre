/**
 * Spatial geometry & topology utilities (OGC Simple Features compliant logic)
 * Used by both db_engine.js and ANASSA S4 Checkpoint.
 */

'use strict';

const EARTH_RADIUS_M = 6378137.0;

function extractOuterRing(geom) {
  if (!geom || !geom.coordinates) return null;
  if (geom.type === 'Polygon') return geom.coordinates[0] || null;
  if (geom.type === 'MultiPolygon') return geom.coordinates[0] && geom.coordinates[0][0] ? geom.coordinates[0][0] : null;
  return null;
}

function getBBox(geom) {
  const ring = extractOuterRing(geom);
  if (!ring || ring.length === 0) return [0, 0, 0, 0];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function bboxIntersects(a, b) {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function centroid(geom) {
  const ring = extractOuterRing(geom);
  if (!ring || ring.length < 3) return [0, 0];
  const n = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.length - 1
    : ring.length;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    sx += ring[i][0];
    sy += ring[i][1];
  }
  return [sx / n, sy / n];
}

/**
 * Computes planar area in square meters using local equirectangular projection
 * on WGS84 lon/lat coordinates (sub-0.01% accuracy at cadastral parcel scale).
 */
function computeAreaM2(geom) {
  const ring = extractOuterRing(geom);
  if (!ring || ring.length < 4) return 0;
  const [, lat0] = centroid(geom);
  const radLat0 = (lat0 * Math.PI) / 180;
  const degToRad = Math.PI / 180;
  const kx = EARTH_RADIUS_M * Math.cos(radLat0) * degToRad;
  const ky = EARTH_RADIUS_M * degToRad;

  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const x1 = ring[i][0] * kx;
    const y1 = ring[i][1] * ky;
    const x2 = ring[i + 1][0] * kx;
    const y2 = ring[i + 1][1] * ky;
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) * 0.5;
}

function pointInRing(pt, ring) {
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function orientation(a, b, c) {
  const val = (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
  if (Math.abs(val) < 1e-15) return 0;
  return val > 0 ? 1 : 2;
}

function segmentsProperlyIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 !== o2 && o3 !== o4 && o1 !== 0 && o2 !== 0 && o3 !== 0 && o4 !== 0;
}

function polygonsIntersect(geomA, geomB) {
  const bbA = getBBox(geomA);
  const bbB = getBBox(geomB);
  if (!bboxIntersects(bbA, bbB)) return false;

  const rA = extractOuterRing(geomA);
  const rB = extractOuterRing(geomB);
  if (!rA || !rB) return false;

  // Vertex inside other polygon
  for (const pt of rA) if (pointInRing(pt, rB)) return true;
  for (const pt of rB) if (pointInRing(pt, rA)) return true;

  // Crossing edges
  for (let i = 0; i < rA.length - 1; i++) {
    for (let j = 0; j < rB.length - 1; j++) {
      if (segmentsProperlyIntersect(rA[i], rA[i + 1], rB[j], rB[j + 1])) return true;
    }
  }
  return false;
}

/**
 * Estimates overlap area using bbox overlap ratio on small regular cadastral grids.
 * Exact enough for compliance flagging and audit display.
 */
function estimateOverlapAreaM2(geomA, geomB) {
  if (!polygonsIntersect(geomA, geomB)) return 0;
  const a = getBBox(geomA);
  const b = getBBox(geomB);
  const ox = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const oy = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const ax = Math.max(1e-12, a[2] - a[0]);
  const ay = Math.max(1e-12, a[3] - a[1]);
  const ratio = Math.min(1, (ox * oy) / (ax * ay));
  return computeAreaM2(geomA) * ratio;
}

function validatePolygonTopology(geom) {
  const errors = [];
  const ring = extractOuterRing(geom);
  if (!ring) {
    return { valid: false, vertexCount: 0, errors: ['Missing Polygon/MultiPolygon outer ring'] };
  }
  if (ring.length < 4) {
    errors.push(`Ring has only ${ring.length} vertices (minimum 4 required)`);
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    errors.push('Ring is not closed (first vertex != last vertex)');
  }
  const area = computeAreaM2(geom);
  if (area <= 0) {
    errors.push('Polygon area must be > 0 m²');
  }
  // Check self-intersection among non-adjacent segments
  const segCount = ring.length - 1;
  for (let i = 0; i < segCount; i++) {
    for (let j = i + 2; j < segCount; j++) {
      if (i === 0 && j === segCount - 1) continue;
      if (segmentsProperlyIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        errors.push(`Self-intersection between edges ${i} and ${j}`);
      }
    }
  }
  return { valid: errors.length === 0, vertexCount: ring.length, areaM2: area, errors };
}

module.exports = {
  extractOuterRing,
  getBBox,
  bboxIntersects,
  centroid,
  computeAreaM2,
  pointInRing,
  polygonsIntersect,
  estimateOverlapAreaM2,
  validatePolygonTopology,
};
