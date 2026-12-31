/**
 * Phase 6: ACID Transaction, Area Fidelity & Spatial Query Latency Tests
 * Mirrors phase1-database/acid_tests.sql against the live CadastreDB engine.
 */

'use strict';

const { CadastreDB } = require('../phase5-webgis/server/db_engine');
const { generateBenchmarkParcels } = require('../phase5-webgis/server/seed_data');
const { bboxIntersects } = require('../phase5-webgis/server/spatial_ops');

function runAcidAndFidelityTests(dbInstance = null) {
  const db = dbInstance || new CadastreDB();
  const results = { suite: 'Phase 6 — ACID, Geometric Fidelity & Query Latency', tests: [] };
  const baseCount = db.parcels.size;

  // TEST 1: Atomicity — Intentional NOT NULL rollback
  db.beginTransaction();
  let rolledBack = false;
  let atomicityError = '';
  try {
    db.insertParcel({
      nib: null, // Intentional NOT NULL violation
      nop: '99.99.999.999.999-9999.0',
      desa_id: '3471041001',
      owner_name: 'Rollback Test',
      official_area_m2: 100,
      geometry: { type: 'Polygon', coordinates: [[[110.35, -7.81], [110.351, -7.81], [110.351, -7.809], [110.35, -7.809], [110.35, -7.81]]] },
    });
    db.commitTransaction();
  } catch (err) {
    atomicityError = `${err.code}: ${err.message}`;
    db.rollbackTransaction();
    rolledBack = true;
  }
  const afterT1Count = db.parcels.size;
  results.tests.push({
    name: 'ACID_Atomicity_NOT_NULL_Rollback',
    passed: rolledBack && afterT1Count === baseCount,
    detail: atomicityError,
    row_count_before: baseCount,
    row_count_after: afterT1Count,
  });

  // TEST 2: Consistency — Invalid Foreign-Key Rejection
  db.beginTransaction();
  let fkRejected = false;
  let fkError = '';
  try {
    db.insertParcel({
      nib: '99.99.99.99.99999',
      nop: '99.99.999.999.999-8888.0',
      desa_id: 'INVALID_DESA_ID', // Intentional FK violation
      owner_name: 'FK Test',
      official_area_m2: 100,
      geometry: { type: 'Polygon', coordinates: [[[110.35, -7.81], [110.351, -7.81], [110.351, -7.809], [110.35, -7.809], [110.35, -7.81]]] },
    });
    db.commitTransaction();
  } catch (err) {
    fkError = `${err.code}: ${err.message}`;
    db.rollbackTransaction();
    fkRejected = err.code === '23503';
  }
  results.tests.push({
    name: 'ACID_Consistency_Invalid_FK_Rejection',
    passed: fkRejected && db.parcels.size === baseCount,
    detail: fkError,
  });

  // TEST 3: Geometric Area Fidelity vs Official Registers (benchmark ~0.0096%)
  const devs = Array.from(db.parcels.values()).map((p) => p.area_deviation_pct);
  const avgDev = devs.reduce((a, b) => a + b, 0) / Math.max(1, devs.length);
  const maxDev = Math.max(...devs);
  results.tests.push({
    name: 'Geometric_Area_Fidelity',
    passed: avgDev <= 0.05,
    avg_area_deviation_pct: Number(avgDev.toFixed(6)),
    max_area_deviation_pct: Number(maxDev.toFixed(6)),
    benchmark_target_pct: 0.0096,
  });

  // TEST 4: Spatial Query Latency across 2,000 parcels (benchmark ~51.78 ms avg)
  const benchParcels = generateBenchmarkParcels(2000);
  const queryEnvelope = [110.352, -7.817, 110.358, -7.812];
  const runs = 20;
  let totalMs = 0;
  let matched = 0;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const hits = benchParcels.filter((bp) => bboxIntersects(bp.bbox, queryEnvelope));
    totalMs += performance.now() - t0;
    matched = hits.length;
  }
  const avgQueryMs = totalMs / runs;
  results.tests.push({
    name: 'Spatial_Query_Latency_2000_Parcels',
    passed: avgQueryMs < 51.78,
    dataset_size: 2000,
    matched_parcels: matched,
    avg_latency_ms: Number(avgQueryMs.toFixed(3)),
    benchmark_target_ms: 51.78,
  });

  results.all_passed = results.tests.every((t) => t.passed);
  return results;
}

if (require.main === module) {
  const out = runAcidAndFidelityTests();
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.all_passed ? 0 : 1);
}

module.exports = { runAcidAndFidelityTests };
