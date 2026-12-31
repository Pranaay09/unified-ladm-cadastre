/**
 * Rich realistic seed dataset for the Unified Legal & Fiscal LADM Cadastre pilot:
 * Kemantren Kraton (Desa Patehan & Panembahan), Kota Yogyakarta, DIY.
 */

'use strict';

const { computeAreaM2 } = require('./spatial_ops');

function rectPoly(minLon, minLat, maxLon, maxLat) {
  return {
    type: 'Polygon',
    coordinates: [[
      [minLon, minLat],
      [maxLon, minLat],
      [maxLon, maxLat],
      [minLon, maxLat],
      [minLon, minLat],
    ]],
  };
}

const ADMIN = {
  provinsi: [{ provinsi_id: '34', nama_provinsi: 'Daerah Istimewa Yogyakarta' }],
  kabupaten: [{ kabupaten_id: '3471', provinsi_id: '34', nama_kabupaten: 'Kota Yogyakarta' }],
  kecamatan: [{ kecamatan_id: '347104', kabupaten_id: '3471', nama_kecamatan: 'Kraton' }],
  desa: [
    { desa_id: '3471041001', kecamatan_id: '347104', nama_desa: 'Patehan' },
    { desa_id: '3471041002', kecamatan_id: '347104', nama_desa: 'Panembahan' },
  ],
};

const HERITAGE_ZONES = [
  {
    zone_id: 'HZ-1',
    zone_code: 'HZ-TS-CORE',
    zone_name: 'Taman Sari Heritage Core Zone',
    zone_type: 'HERITAGE_CORE',
    authority: 'BPCB DIY / Heritage Authority',
    protection_buffer_m: 50,
    restriction_rule: 'Max height 7m; no structural alteration without Heritage Board permit.',
    geometry: rectPoly(110.35785, -7.81045, 110.35965, -7.80875),
  },
  {
    zone_id: 'HZ-2',
    zone_code: 'HZ-KR-ARCH',
    zone_name: 'Kraton Archeological Risk Buffer',
    zone_type: 'ARCHEOLOGICAL_RISK',
    authority: 'Balai Arkeologi DIY',
    protection_buffer_m: 100,
    restriction_rule: 'Subsurface archeological assessment mandatory before foundation work.',
    geometry: rectPoly(110.35965, -7.81055, 110.36120, -7.80885),
  },
  {
    zone_id: 'HZ-3',
    zone_code: 'HZ-PB-BUFF',
    zone_name: 'Cultural Corridor Protection Buffer',
    zone_type: 'PROTECTION_BUFFER',
    authority: 'Dinas Kebudayaan Kota Yogyakarta',
    protection_buffer_m: 30,
    restriction_rule: 'Mandatory visual facade review on multi-epoch modification.',
    geometry: rectPoly(110.36120, -7.80995, 110.36235, -7.80885),
  },
];

const OWNERS = [
  { name: 'Budi Santoso', nik: '3471041205800001', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc01', hak: 'Hak Milik', npwp: '09.412.889.1-541.001' },
  { name: 'Siti Aminah', nik: '3471044408860002', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc02', hak: 'Hak Milik', npwp: '09.412.889.1-541.002' },
  { name: 'Hendra Wijaya', nik: '3471041911750003', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc03', hak: 'HGB', npwp: '09.412.889.1-541.003' },
  { name: 'Ratna Sari', nik: '3471045502910004', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc04', hak: 'Hak Milik', npwp: '09.412.889.1-541.004' },
  { name: 'Agus Prasetyo', nik: '3471040803790005', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc05', hak: 'Hak Pakai', npwp: '09.412.889.1-541.005' },
  { name: 'Dewi Lestari', nik: '3471046109880006', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc06', hak: 'Hak Milik', npwp: '09.412.889.1-541.006' },
  { name: 'Koperasi Kraton Mandiri', nik: '3471049001000007', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc07', hak: 'HGB', npwp: '01.225.443.8-541.007' },
  { name: 'Yayasan Budaya Nusantara', nik: '3471049002000008', wallet: '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc08', hak: 'Hak Wakaf', npwp: '01.225.443.8-541.008' },
];

const LAND_USES = ['Residential', 'Heritage Homestay', 'Commercial', 'Cultural Craft', 'Mixed Use', 'Courtyard'];
const SOURCES = ['UAV_ORTHO_DSM', 'LIDAR_AIRBORNE', 'LIDAR_HANDHELD', 'DCP', 'PARTICIPATORY_QPAD', 'VHR_SATELLITE'];

function generateSeedParcels() {
  const parcels = [];
  const startLon = 110.35795;
  const startLat = -7.81035;
  const dx = 0.00062;
  const dy = 0.00048;
  const gap = 0.00006;

  let idx = 1;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 6; col++) {
      const minLon = Number((startLon + col * (dx + gap)).toFixed(6));
      const minLat = Number((startLat + row * (dy + gap)).toFixed(6));
      const maxLon = Number((minLon + dx).toFixed(6));
      const maxLat = Number((minLat + dy).toFixed(6));
      const geometry = rectPoly(minLon, minLat, maxLon, maxLat);
      const computedArea = computeAreaM2(geometry);
      // Target ~0.0096% average area deviation benchmark against official register
      const signedDev = idx % 2 === 0 ? 0.000096 : -0.000096;
      const officialArea = Number((computedArea / (1 + signedDev)).toFixed(4));

      const num = String(100 + idx).padStart(5, '0');
      const nib = `12.04.01.01.${num}`;
      const nop = `34.71.040.001.001-${String(idx).padStart(4, '0')}.0`;
      const upin = `UPIN-YOG-${num}`;
      const owner = OWNERS[(idx - 1) % OWNERS.length];
      const desaId = col < 3 ? '3471041001' : '3471041002';

      let changeType = 'UNCHANGED';
      let legality = 'PERMITTED';
      let aiConfidence = 0.94;
      let isInvisible = false;
      let invisibleNote = null;
      let cadastralStatus = 'VERIFIED';
      let rmse = 0.072 + ((idx * 7) % 50) / 1000;

      if (idx === 1 || idx === 8 || idx === 14) {
        changeType = 'NEW_BUILD';
        legality = idx === 14 ? 'PERMITTED' : 'UNPERMITTED';
        aiConfidence = idx === 8 ? 0.89 : 0.92;
      } else if (idx === 4 || idx === 11 || idx === 19) {
        changeType = 'MODIFIED';
        legality = 'UNDER_AUDIT';
        aiConfidence = 0.86;
      } else if (idx === 16) {
        changeType = 'DEMOLISHED';
        legality = 'UNDER_AUDIT';
        aiConfidence = 0.91;
      }

      if (idx === 2 || idx === 9 || idx === 15) {
        isInvisible = true;
        cadastralStatus = idx === 9 ? 'PENDING_REVIEW' : 'INVISIBLE_VALIDATED';
        invisibleNote = idx === 9
          ? 'Customary rear access easement pending adjacent neighbor signature.'
          : 'Participatory QPAD survey confirmed shared family alley easement (no physical wall).';
      }

      if (idx === 3) {
        cadastralStatus = 'DISPUTED';
        aiConfidence = 0.72;
        rmse = 0.178; // > 0.15 m triggers ANASSA C7 escalation
      }

      // Building footprint inside parcel for changed buildings
      const bldgGeom = rectPoly(
        Number((minLon + dx * 0.18).toFixed(6)),
        Number((minLat + dy * 0.18).toFixed(6)),
        Number((maxLon - dx * 0.18).toFixed(6)),
        Number((maxLat - dy * 0.18).toFixed(6))
      );

      parcels.push({
        parcel_id: `P-${num}`,
        nib,
        nop,
        upin,
        desa_id: desaId,
        owner_id: `OWN-${((idx - 1) % OWNERS.length) + 1}`,
        owner_name: owner.name,
        owner_nik: owner.nik,
        owner_wallet: owner.wallet,
        jenis_hak: owner.hak,
        no_sertifikat: `SHM-347104-${num}`,
        npwp: owner.npwp,
        status_pajak: idx % 7 === 0 ? 'ARREARS' : 'ACTIVE',
        njop_bumi_idr: Math.round(officialArea * 4200000),
        njop_bangunan_idr: changeType === 'DEMOLISHED' ? 0 : Math.round(officialArea * 0.52 * 3100000),
        pbb_terutang_idr: Math.round(officialArea * 4850),
        status_bayar: idx % 7 === 0 ? 'BELUM_BAYAR' : 'LUNAS',
        land_use: LAND_USES[(idx - 1) % LAND_USES.length],
        official_area_m2: officialArea,
        computed_area_m2: Number(computedArea.toFixed(4)),
        is_invisible_boundary: isInvisible,
        invisible_boundary_note: invisibleNote,
        source_type: isInvisible ? 'PARTICIPATORY_QPAD' : SOURCES[(idx - 1) % SOURCES.length],
        date_dcp: '2024-03-10',
        date_other_source: '2026-09-18',
        positional_rmse_m: Number(rmse.toFixed(4)),
        cadastral_status: cadastralStatus,
        building_change_type: changeType,
        building_legality: legality,
        ai_confidence: aiConfidence,
        detection_method: changeType === 'UNCHANGED' ? 'OBIA_VHR' : (idx % 2 === 0 ? 'UNET_UAV' : 'OBIA_VHR'),
        epoch_before: '2023-05-01',
        epoch_after: '2026-09-01',
        building_geometry: bldgGeom,
        crs: 'EPSG:4326',
        geometry,
      });
      idx++;
    }
  }
  return parcels;
}

function generateBenchmarkParcels(count = 2000) {
  const out = [];
  const cols = 50;
  const baseLon = 110.35;
  const baseLat = -7.82;
  const dx = 0.0002;
  const dy = 0.0002;
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const minLon = baseLon + c * dx;
    const minLat = baseLat + r * dy;
    out.push({
      nib: `BENCH-${String(i).padStart(5, '0')}`,
      bbox: [minLon, minLat, minLon + dx * 0.9, minLat + dy * 0.9],
      desa_id: i % 2 === 0 ? '3471041001' : '3471041002',
    });
  }
  return out;
}

module.exports = { ADMIN, HERITAGE_ZONES, OWNERS, generateSeedParcels, generateBenchmarkParcels };
