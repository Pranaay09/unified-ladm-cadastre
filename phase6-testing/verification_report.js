/**
 * Unified Phase 6 End-to-End Verification Runner
 * Validates Phases 1, 2, 4, 5, and 6 programmatically with zero external dependencies.
 */

'use strict';

const { CadastreDB } = require('../phase5-webgis/server/db_engine');
const { transformPoint } = require('../phase5-webgis/server/geo_transforms');
const { runAcidAndFidelityTests } = require('./run_acid_and_fidelity_tests');
const { DualSigPoWLedger } = require('../phase4-blockchain-anassa/pow_ledger');

function runAllChecks() {
  const report = { timestamp: new Date().toISOString(), checks: [] };
  const record = (name, passed, details) => report.checks.push({ name, passed, details });

  // 1. ACID, Area Fidelity, Query Latency
  const acid = runAcidAndFidelityTests();
  for (const t of acid.tests) record(t.name, t.passed, t);

  // 2. Bidirectional CRS Round-Trip Accuracy (WGS84 <-> DGN95 TM-3°, Stereo70, TWD97)
  const crsTests = [
    ['EPSG:23835', 110.3582, -7.8098],
    ['EPSG:3844', 26.1025, 44.4268],
    ['EPSG:3826', 121.5654, 25.0330],
  ];
  for (const [crs, lon, lat] of crsTests) {
    const [x, y] = transformPoint(lon, lat, 'EPSG:4326', crs);
    const [lon2, lat2] = transformPoint(x, y, crs, 'EPSG:4326');
    const errDeg = Math.hypot(lon2 - lon, lat2 - lat);
    record(`CRS_RoundTrip_WGS84_${crs}`, errDeg < 1e-6, { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)), err_deg: Number(errDeg.toExponential(3)) });
  }

  // 3. Blockchain Dual-Sig Enforcement & PoW Tamper Detection
  const ledger = new DualSigPoWLedger({ difficulty: 2 });
  const ev = ledger.storeOffchainEvidence('TEST-001', { deedDoc: 'DEED1', surveyFile: 'SURV1', boundaryGeoJSON: { type: 'Point', coordinates: [0, 0] } });
  const pending = ledger.proposeTransfer({
    nib: 'TEST-001', upin: 'UPIN-T1', fromOwnerWallet: '0xOWNER', toOwnerWallet: '0xBUYER', toOwnerName: 'Buyer', evidence: ev, anassaS4Status: 'PASS_C8',
  });
  let unilateralRejected = false;
  try {
    ledger.commitTransfer(pending.transferId, { approveAsVerifier: false });
  } catch (e) {
    unilateralRejected = e.message.includes('UNILATERAL_ACTION_REJECTED');
  }
  record('Blockchain_Rejects_Unilateral_Transfer', unilateralRejected, { transferId: pending.transferId });

  const committed = ledger.commitTransfer(pending.transferId, { verifierWallet: ledger.govVerifierWallet, approveAsVerifier: true });
  const validBefore = ledger.verifyChainIntegrity().valid;
  // Simulate tampering on block 1
  ledger.chain[1].transactions[0].owner_wallet = '0xATTACKER';
  const tamperedCheck = ledger.verifyChainIntegrity();
  record('Blockchain_DualSig_And_Tamper_Detection', Boolean(committed.block) && validBefore && !tamperedCheck.valid, {
    committedBlock: committed.block.index,
    validBefore,
    tamperedDetected: !tamperedCheck.valid,
    reason: tamperedCheck.reason,
  });

  // 4. Live DB Heritage Overlap, ANASSA S4 C7 Escalation & Field Sync
  const db = new CadastreDB();
  const parcel1 = db.getUnifiedParcel('12.04.01.01.00101'); // NEW_BUILD unpermitted in Heritage Core
  const parcel3 = db.getUnifiedParcel('12.04.01.01.00103'); // Disputed, RMSE > 0.15m
  record('Heritage_Overlap_Auto_Flag', parcel1.heritage_compliance === 'RESTRICTED_BUILD', {
    nib: parcel1.nib,
    heritage: parcel1.heritage_compliance,
    overlaps: parcel1.heritage_overlaps.length,
  });
  record('ANASSA_S4_Escalates_Disputed_To_C7', parcel3.anassa_s4_status === 'ESCALATED_C7' && parcel1.anassa_s4_status === 'ESCALATED_C7', {
    parcel1: parcel1.anassa_s4_status,
    parcel3: parcel3.anassa_s4_status,
  });

  const syncRes = db.applyFieldSync({
    survey_id: 'QPAD-2026-9901',
    nib: '12.04.01.01.00102',
    surveyor_id: 'SRV-01',
    captured_at: new Date().toISOString(),
    device_gnss: { lat: -7.8101, lon: 110.3588, hdop: 0.6, fix_type: 'RTK_FIXED' },
    boundary_visibility: 'INVISIBLE_EASEMENT',
    participatory_witnesses: [{ name: 'Pak RT', role: 'VILLAGE_ELDER', consent_signed: true }],
    evidence_notes: 'Shared courtyard invisible easement validated.',
  });
  record('Phase2_QPAD_Field_Sync_Updates_PoW', syncRes.synced && Boolean(syncRes.tx_hash), syncRes);

  // 5. Phase 5 GeoJSON endpoints payload check
  const fc = db.queryParcelsGeoJSON({ heritage: 'RESTRICTED_BUILD' });
  record('Phase5_GeoJSON_Filtered_Query', fc.type === 'FeatureCollection' && fc.features.length > 0, {
    filtered_count: fc.features.length,
    query_time_ms: fc.metadata.query_time_ms,
  });

  report.total_checks = report.checks.length;
  report.passed_checks = report.checks.filter((c) => c.passed).length;
  report.all_passed = report.passed_checks === report.total_checks;
  return report;
}

if (require.main === module) {
  const report = runAllChecks();
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.all_passed ? 0 : 1);
}

module.exports = { runAllChecks };
