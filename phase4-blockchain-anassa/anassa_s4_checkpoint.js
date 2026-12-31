/**
 * Phase 4: ANASSA S4 Agentic Hallucination & Spatial Validation Checkpoint
 * Validates AI-generated / field-submitted cadastral workflows across 6 dimensions
 * against authoritative repositories (C8), escalating ambiguous or disputed cases
 * to human experts (C7).
 */

'use strict';

const { validatePolygonTopology } = require('../phase5-webgis/server/spatial_ops');

const AUTHORITATIVE_CRS_SET = new Set(['EPSG:4326', 'EPSG:23835', 'EPSG:3844', 'EPSG:3826']);
const VALID_JURISDICTIONS = new Set(['3471041001', '3471041002']); // Desa IDs in authoritative C8 registry

function runAnassaS4Checkpoint(parcel, { heritageOverlaps = [], fieldSync = null } = {}) {
  const checks = [];
  let escalateC7 = false;
  let block = false;

  // 1. Spatial Reference Check
  const crs = parcel.crs || 'EPSG:4326';
  const crsOk = AUTHORITATIVE_CRS_SET.has(crs);
  checks.push({
    dimension: 'spatial_reference',
    status: crsOk ? 'PASS' : 'FAIL',
    detail: crsOk ? `Authorized CRS (${crs}) aligned with C8 registry.` : `Unrecognized CRS (${crs}).`,
  });
  if (!crsOk) block = true;

  // 2. Topology Check (closure, minimum vertices, non-self-intersecting, positive area)
  const topo = validatePolygonTopology(parcel.geometry);
  checks.push({
    dimension: 'topology',
    status: topo.valid ? 'PASS' : 'FAIL',
    detail: topo.valid
      ? `Closed valid polygon (${topo.vertexCount} vertices, no self-intersections).`
      : `Topology error: ${topo.errors.join('; ')}`,
  });
  if (!topo.valid) block = true;

  // 3. Positional Accuracy Check (RMSE target < 0.15 m for urban LiDAR/UAV)
  const rmse = typeof parcel.positional_rmse_m === 'number' ? parcel.positional_rmse_m : 0.08;
  let accStatus = 'PASS';
  let accDetail = `RMSE ${rmse.toFixed(3)} m meets < 0.150 m urban LiDAR/UAV benchmark.`;
  if (rmse > 0.25) {
    accStatus = 'FAIL';
    accDetail = `RMSE ${rmse.toFixed(3)} m exceeds maximum 0.250 m cadastral tolerance.`;
    block = true;
  } else if (rmse > 0.15) {
    accStatus = 'WARN';
    accDetail = `RMSE ${rmse.toFixed(3)} m exceeds 0.150 m target; routed to C7 surveyor review.`;
    escalateC7 = true;
  }
  checks.push({ dimension: 'positional_accuracy', status: accStatus, detail: accDetail });

  // 4. Temporal Validity Check (dateDCP & dateOtherSource)
  const d1 = parcel.date_dcp ? Date.parse(parcel.date_dcp) : NaN;
  const d2 = parcel.date_other_source ? Date.parse(parcel.date_other_source) : NaN;
  const temporalOk = !Number.isNaN(d1) && (!parcel.date_other_source || (!Number.isNaN(d2) && d2 >= d1));
  checks.push({
    dimension: 'temporal_validity',
    status: temporalOk ? 'PASS' : 'WARN',
    detail: temporalOk
      ? `Source dates valid (DCP: ${parcel.date_dcp}${parcel.date_other_source ? `, Latest: ${parcel.date_other_source}` : ''}).`
      : `Missing or out-of-order LADM temporal metadata (dateDCP=${parcel.date_dcp}, dateOtherSource=${parcel.date_other_source}).`,
  });
  if (!temporalOk) escalateC7 = true;

  // 5. Uncertainty & Dispute Check (AI confidence, invisible boundaries, field disputes)
  const aiConf = typeof parcel.ai_confidence === 'number' ? parcel.ai_confidence : 0.9;
  const isDisputed =
    parcel.cadastral_status === 'DISPUTED' ||
    (fieldSync && fieldSync.boundary_visibility === 'DISPUTED_MARKER') ||
    (fieldSync && Array.isArray(fieldSync.participatory_witnesses) && fieldSync.participatory_witnesses.some((w) => !w.consent_signed));
  const lowConf = aiConf < 0.78;
  let uncStatus = 'PASS';
  let uncDetail = `AI confidence ${(aiConf * 100).toFixed(1)}% & no active boundary disputes.`;
  if (isDisputed) {
    uncStatus = 'WARN';
    uncDetail = 'Disputed boundary marker or missing witness consent detected; escalating to C7 human experts.';
    escalateC7 = true;
  } else if (lowConf) {
    uncStatus = 'WARN';
    uncDetail = `AI extraction confidence ${(aiConf * 100).toFixed(1)}% below 78% threshold; escalating to C7.`;
    escalateC7 = true;
  } else if (parcel.is_invisible_boundary && parcel.cadastral_status !== 'INVISIBLE_VALIDATED') {
    uncStatus = 'WARN';
    uncDetail = 'Invisible boundary pending participatory witness sign-off (C7).';
    escalateC7 = true;
  }
  checks.push({ dimension: 'uncertainty', status: uncStatus, detail: uncDetail });

  // 6. Jurisdiction & Heritage Compliance Check
  const jurOk = VALID_JURISDICTIONS.has(parcel.desa_id);
  const restrictedHeritage = heritageOverlaps.some((o) => o.compliance_flag === 'RESTRICTED_BUILD');
  const unpermittedNew = parcel.building_change_type === 'NEW_BUILD' && parcel.building_legality === 'UNPERMITTED';
  let jurStatus = 'PASS';
  let jurDetail = `Jurisdiction Desa ${parcel.desa_id} verified against C8.`;
  if (!jurOk) {
    jurStatus = 'FAIL';
    jurDetail = `Desa ID ${parcel.desa_id} not found in authoritative C8 jurisdiction table.`;
    block = true;
  } else if (restrictedHeritage && unpermittedNew) {
    jurStatus = 'WARN';
    jurDetail = 'UNPERMITTED new construction intersects restricted heritage/archeological zone; escalating to C7.';
    escalateC7 = true;
  }
  checks.push({ dimension: 'jurisdiction', status: jurStatus, detail: jurDetail });

  let decision = 'PASS_C8';
  let routing = 'Authoritative Commit (C8) eligible';
  if (block) {
    decision = 'BLOCKED';
    routing = 'Halted at S4 — fix critical validation errors before commit';
  } else if (escalateC7) {
    decision = 'ESCALATED_C7';
    routing = 'Escalated to Human Experts / Land Board (C7)';
  }

  return {
    checkpoint: 'ANASSA_S4',
    parcel_nib: parcel.nib,
    decision,
    routing,
    checked_at: new Date().toISOString(),
    checks,
  };
}

module.exports = { runAnassaS4Checkpoint };
