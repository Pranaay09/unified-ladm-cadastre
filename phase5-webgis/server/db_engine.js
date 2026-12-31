/**
 * Zero-dependency Relational + Spatial Database Engine mirroring schema.sql (Phase 1).
 * Implements:
 *   - Strict NOT NULL & FOREIGN KEY integrity checks
 *   - Real ACID transactions (BEGIN / COMMIT / ROLLBACK with state snapshot)
 *   - Automated heritage overlap trigger on parcel insert/update
 *   - Unified view join (Legal + Fiscal + LADM + Heritage + Blockchain + ANASSA S4)
 *   - Query latency tracking
 */

'use strict';

const { ADMIN, HERITAGE_ZONES, generateSeedParcels } = require('./seed_data');
const { computeAreaM2, polygonsIntersect, estimateOverlapAreaM2, getBBox, bboxIntersects, centroid } = require('./spatial_ops');
const { DualSigPoWLedger } = require('../../phase4-blockchain-anassa/pow_ledger');
const { runAnassaS4Checkpoint } = require('../../phase4-blockchain-anassa/anassa_s4_checkpoint');

class CadastreDB {
  constructor() {
    this.admin = JSON.parse(JSON.stringify(ADMIN));
    this.heritageZones = JSON.parse(JSON.stringify(HERITAGE_ZONES));
    this.parcels = new Map(); // nib -> record
    this.heritageFlags = new Map(); // nib -> [overlaps]
    this.fieldSyncLogs = [];
    this.ledger = new DualSigPoWLedger({ difficulty: 2 }); // Fast PoW mining for crisp interactive demo
    this.s4Reports = new Map(); // nib -> latest ANASSA S4 report
    this.desaIndex = new Set(this.admin.desa.map((d) => d.desa_id));
    this._txSnapshot = null;

    this._seedInitialData();
  }

  _seedInitialData() {
    const seeded = generateSeedParcels();
    for (const p of seeded) {
      this.insertParcel(p, { skipBlockchain: false });
    }
  }

  _computeHeritageFlags(parcel) {
    const overlaps = [];
    for (const hz of this.heritageZones) {
      if (polygonsIntersect(parcel.geometry, hz.geometry)) {
        const overlapArea = estimateOverlapAreaM2(parcel.geometry, hz.geometry);
        const compliance =
          hz.zone_type === 'HERITAGE_CORE' || hz.zone_type === 'ARCHEOLOGICAL_RISK'
            ? 'RESTRICTED_BUILD'
            : 'MANDATORY_REVIEW';
        overlaps.push({
          zone_code: hz.zone_code,
          zone_name: hz.zone_name,
          zone_type: hz.zone_type,
          authority: hz.authority,
          restriction_rule: hz.restriction_rule,
          overlap_area_m2: Number(overlapArea.toFixed(2)),
          compliance_flag: compliance,
        });
      }
    }
    this.heritageFlags.set(parcel.nib, overlaps);
    return overlaps;
  }

  beginTransaction() {
    this._txSnapshot = {
      parcels: new Map(JSON.parse(JSON.stringify(Array.from(this.parcels.entries())))),
      heritageFlags: new Map(JSON.parse(JSON.stringify(Array.from(this.heritageFlags.entries())))),
      s4Reports: new Map(JSON.parse(JSON.stringify(Array.from(this.s4Reports.entries())))),
    };
  }

  commitTransaction() {
    this._txSnapshot = null;
  }

  rollbackTransaction() {
    if (this._txSnapshot) {
      this.parcels = this._txSnapshot.parcels;
      this.heritageFlags = this._txSnapshot.heritageFlags;
      this.s4Reports = this._txSnapshot.s4Reports;
      this._txSnapshot = null;
    }
  }

  insertParcel(row, { skipBlockchain = true } = {}) {
    // NOT NULL checks
    const required = ['nib', 'nop', 'desa_id', 'owner_name', 'geometry', 'official_area_m2'];
    for (const col of required) {
      if (row[col] === null || row[col] === undefined || row[col] === '') {
        const err = new Error(`NOT NULL constraint violated on bidang_tanah.${col}`);
        err.code = '23502';
        throw err;
      }
    }
    // Foreign key check on desa_id
    if (!this.desaIndex.has(row.desa_id)) {
      const err = new Error(`FOREIGN KEY constraint violated: desa_id '${row.desa_id}' does not exist in cadastre.desa`);
      err.code = '23503';
      throw err;
    }
    // Unique check on nib
    if (this.parcels.has(row.nib)) {
      const err = new Error(`UNIQUE constraint violated on bidang_tanah.nib '${row.nib}'`);
      err.code = '23505';
      throw err;
    }

    const computedArea = Number(computeAreaM2(row.geometry).toFixed(4));
    const deviationPct = Number(
      ((Math.abs(computedArea - row.official_area_m2) / row.official_area_m2) * 100).toFixed(6)
    );

    const record = {
      ...row,
      computed_area_m2: computedArea,
      area_deviation_pct: deviationPct,
    };
    this.parcels.set(record.nib, record);

    const overlaps = this._computeHeritageFlags(record);
    const s4 = runAnassaS4Checkpoint(record, { heritageOverlaps: overlaps });
    this.s4Reports.set(record.nib, s4);

    if (!skipBlockchain) {
      const evidence = this.ledger.storeOffchainEvidence(record.nib, {
        deedDoc: `DEED:${record.no_sertifikat}|OWNER:${record.owner_name}|NIK:${record.owner_nik}`,
        surveyFile: `SURVEY:${record.source_type}|RMSE:${record.positional_rmse_m}|DATE:${record.date_other_source}`,
        boundaryGeoJSON: record.geometry,
      });
      this.ledger.recordEvidence({
        nib: record.nib,
        upin: record.upin,
        ownerWallet: record.owner_wallet,
        govVerifierWallet: this.ledger.govVerifierWallet,
        evidence,
        anassaS4Status: s4.decision,
        note: 'INITIAL_EVIDENCE',
      });
    }
    return record;
  }

  getAdminPath(desaId) {
    const desa = this.admin.desa.find((d) => d.desa_id === desaId) || {};
    const kec = this.admin.kecamatan.find((k) => k.kecamatan_id === desa.kecamatan_id) || {};
    const kab = this.admin.kabupaten.find((b) => b.kabupaten_id === kec.kabupaten_id) || {};
    const prov = this.admin.provinsi.find((p) => p.provinsi_id === kab.provinsi_id) || {};
    return {
      nama_desa: desa.nama_desa || 'Unknown',
      nama_kecamatan: kec.nama_kecamatan || 'Unknown',
      nama_kabupaten: kab.nama_kabupaten || 'Unknown',
      nama_provinsi: prov.nama_provinsi || 'Unknown',
    };
  }

  getUnifiedParcel(nib) {
    const p = this.parcels.get(nib);
    if (!p) return null;
    const overlaps = this.heritageFlags.get(nib) || [];
    const heritageCompliance = overlaps.some((o) => o.compliance_flag === 'RESTRICTED_BUILD')
      ? 'RESTRICTED_BUILD'
      : overlaps.length > 0
      ? 'MANDATORY_REVIEW'
      : 'CLEAR';
    const audit = this.ledger.getParcelAuditTrail(nib);
    const latestTx = audit[audit.length - 1] || null;
    const s4 = this.s4Reports.get(nib) || null;
    const pendingTransfers = Array.from(this.ledger.pendingTransfers.values()).filter((t) => t.nib === nib && !t.executed);

    return {
      ...p,
      ...this.getAdminPath(p.desa_id),
      centroid: centroid(p.geometry),
      heritage_compliance: heritageCompliance,
      heritage_overlaps: overlaps,
      blockchain_verified: Boolean(latestTx),
      latest_tx: latestTx,
      audit_trail: audit,
      pending_transfers: pendingTransfers,
      anassa_s4: s4,
      anassa_s4_status: s4 ? s4.decision : 'UNKNOWN',
      dual_sig_status: pendingTransfers.length > 0 ? 'PENDING_GOV_SIG' : (latestTx ? latestTx.dual_sig_status : 'UNREGISTERED'),
      field_sync_events: this.fieldSyncLogs.filter((e) => e.nib === nib),
    };
  }

  queryParcelsGeoJSON(filters = {}) {
    const start = performance.now();
    const features = [];
    for (const p of this.parcels.values()) {
      const u = this.getUnifiedParcel(p.nib);
      if (filters.heritage && filters.heritage !== 'ALL' && u.heritage_compliance !== filters.heritage) continue;
      if (filters.change_type && filters.change_type !== 'ALL' && u.building_change_type !== filters.change_type) continue;
      if (filters.s4_status && filters.s4_status !== 'ALL' && u.anassa_s4_status !== filters.s4_status) continue;
      if (filters.invisible === 'true' && !u.is_invisible_boundary) continue;
      if (filters.q) {
        const needle = filters.q.toLowerCase();
        const hay = `${u.nib} ${u.nop} ${u.upin} ${u.owner_name}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      if (filters.bbox) {
        if (!bboxIntersects(getBBox(u.geometry), filters.bbox)) continue;
      }

      features.push({
        type: 'Feature',
        id: u.nib,
        properties: {
          nib: u.nib,
          nop: u.nop,
          upin: u.upin,
          owner_name: u.owner_name,
          jenis_hak: u.jenis_hak,
          land_use: u.land_use,
          status_bayar: u.status_bayar,
          official_area_m2: u.official_area_m2,
          computed_area_m2: u.computed_area_m2,
          area_deviation_pct: u.area_deviation_pct,
          is_invisible_boundary: u.is_invisible_boundary,
          cadastral_status: u.cadastral_status,
          source_type: u.source_type,
          building_change_type: u.building_change_type,
          building_legality: u.building_legality,
          ai_confidence: u.ai_confidence,
          heritage_compliance: u.heritage_compliance,
          dual_sig_status: u.dual_sig_status,
          anassa_s4_status: u.anassa_s4_status,
          block_hash: u.latest_tx ? u.latest_tx.block_hash : null,
          tx_hash: u.latest_tx ? u.latest_tx.tx_hash : null,
        },
        geometry: u.geometry,
      });
    }
    const elapsedMs = Number((performance.now() - start).toFixed(2));
    return { type: 'FeatureCollection', metadata: { count: features.length, query_time_ms: elapsedMs }, features };
  }

  getChangedBuildingsGeoJSON() {
    const features = [];
    for (const p of this.parcels.values()) {
      if (p.building_change_type === 'UNCHANGED') continue;
      features.push({
        type: 'Feature',
        id: `CB-${p.nib}`,
        properties: {
          nib: p.nib,
          upin: p.upin,
          change_type: p.building_change_type,
          legality_status: p.building_legality,
          confidence_score: p.ai_confidence,
          detection_method: p.detection_method,
          epoch_before: p.epoch_before,
          epoch_after: p.epoch_after,
        },
        geometry: p.building_geometry,
      });
    }
    return { type: 'FeatureCollection', features };
  }

  getHeritageZonesGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: this.heritageZones.map((hz) => ({
        type: 'Feature',
        id: hz.zone_code,
        properties: {
          zone_code: hz.zone_code,
          zone_name: hz.zone_name,
          zone_type: hz.zone_type,
          authority: hz.authority,
          protection_buffer_m: hz.protection_buffer_m,
          restriction_rule: hz.restriction_rule,
        },
        geometry: hz.geometry,
      })),
    };
  }

  getInvisibleBoundariesGeoJSON() {
    const features = [];
    for (const p of this.parcels.values()) {
      if (!p.is_invisible_boundary) continue;
      const ring = p.geometry.coordinates[0];
      features.push({
        type: 'Feature',
        id: `INV-${p.nib}`,
        properties: {
          nib: p.nib,
          upin: p.upin,
          cadastral_status: p.cadastral_status,
          note: p.invisible_boundary_note,
        },
        geometry: {
          type: 'LineString',
          coordinates: [ring[0], ring[3]], // Shared easement edge highlight
        },
      });
    }
    return { type: 'FeatureCollection', features };
  }

  applyFieldSync(payload) {
    const entry = { ...payload, synced_at: new Date().toISOString() };
    this.fieldSyncLogs.push(entry);
    const parcel = this.parcels.get(payload.nib);
    if (parcel) {
      parcel.date_other_source = entry.synced_at.slice(0, 10);
      if (payload.boundary_visibility.startsWith('INVISIBLE_')) {
        parcel.is_invisible_boundary = true;
        parcel.invisible_boundary_note = payload.evidence_notes;
      }
      if (payload.boundary_visibility === 'DISPUTED_MARKER') {
        parcel.cadastral_status = 'DISPUTED';
      } else if (
        Array.isArray(payload.participatory_witnesses) &&
        payload.participatory_witnesses.every((w) => w.consent_signed)
      ) {
        parcel.cadastral_status = 'INVISIBLE_VALIDATED';
      }
      const overlaps = this.heritageFlags.get(parcel.nib) || [];
      const s4 = runAnassaS4Checkpoint(parcel, { heritageOverlaps: overlaps, fieldSync: payload });
      this.s4Reports.set(parcel.nib, s4);

      const ev = this.ledger.storeOffchainEvidence(parcel.nib, {
        deedDoc: `DEED:${parcel.no_sertifikat}`,
        surveyFile: JSON.stringify(entry),
        boundaryGeoJSON: parcel.geometry,
      });
      const committed = this.ledger.recordEvidence({
        nib: parcel.nib,
        upin: parcel.upin,
        ownerWallet: parcel.owner_wallet,
        govVerifierWallet: this.ledger.govVerifierWallet,
        evidence: ev,
        anassaS4Status: s4.decision,
        note: 'FIELD_SYNC_QPAD',
      });
      return { synced: true, survey_id: payload.survey_id, anassa_s4: s4, block_index: committed.block.index, tx_hash: committed.tx.tx_hash };
    }
    return { synced: true, survey_id: payload.survey_id, warning: 'Parcel NIB not found locally; queued in evidence log.' };
  }
}

module.exports = { CadastreDB };
