-- =============================================================================
-- Phase 1: Seed Data (Legal/Fiscal Cadastre + LADM + Heritage Zones)
-- Location: Pilot Cadastral Block, Kemantren Kraton, Yogyakarta, Indonesia
-- =============================================================================

SET search_path TO cadastre, public;

INSERT INTO provinsi (provinsi_id, kode_bps, nama_provinsi) VALUES
    ('34', '34', 'Daerah Istimewa Yogyakarta')
ON CONFLICT DO NOTHING;

INSERT INTO kabupaten (kabupaten_id, provinsi_id, kode_bps, nama_kabupaten) VALUES
    ('3471', '34', '3471', 'Kota Yogyakarta')
ON CONFLICT DO NOTHING;

INSERT INTO kecamatan (kecamatan_id, kabupaten_id, kode_bps, nama_kecamatan) VALUES
    ('347104', '3471', '347104', 'Kraton')
ON CONFLICT DO NOTHING;

INSERT INTO desa (desa_id, kecamatan_id, kode_bps, nama_desa) VALUES
    ('3471041001', '347104', '3471041001', 'Patehan'),
    ('3471041002', '347104', '3471041002', 'Panembahan')
ON CONFLICT DO NOTHING;

-- Sample Orang / Pemilik / Wajib Pajak
WITH ins_orang AS (
    INSERT INTO orang (nik, nama_lengkap, tanggal_lahir, alamat, wallet_address) VALUES
        ('3471041205800001', 'Budi Santoso',    '1980-05-12', 'Jl. Ngasem No. 14, Patehan',     '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc01'),
        ('3471044408860002', 'Siti Aminah',     '1986-08-04', 'Jl. Taman Sari No. 8, Patehan',  '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc02'),
        ('3471041911750003', 'Hendra Wijaya',   '1975-11-19', 'Jl. Polowijan No. 22, Patehan',  '0xA1b2C3d4E5f60718293aBcDeF1234567890aBc03')
    ON CONFLICT (nik) DO NOTHING
    RETURNING orang_id, nik
)
INSERT INTO pemilik_tanah (orang_id, jenis_hak, no_sertifikat, tanggal_terbit)
SELECT orang_id, 'Hak Milik', 'SHM-347104-' || RIGHT(nik, 4), '2018-06-15'
FROM ins_orang
ON CONFLICT DO NOTHING;

INSERT INTO wajib_pajak (orang_id, npwp, status_pajak)
SELECT orang_id, '09.412.889.1-541.00' || RIGHT(nik, 1), 'ACTIVE'
FROM orang
ON CONFLICT DO NOTHING;

-- Heritage & Archeological Risk Zones
INSERT INTO heritage_zone (zone_code, zone_name, zone_type, authority, protection_buffer_m, restriction_rule, geom) VALUES
    ('HZ-TS-CORE', 'Taman Sari Heritage Core Zone', 'HERITAGE_CORE', 'BPCB DIY / Heritage Authority', 50,
     'No vertical expansion > 7m without heritage board clearance.',
     ST_Multi(ST_GeomFromText('POLYGON((110.3578 -7.8105, 110.3602 -7.8105, 110.3602 -7.8087, 110.3578 -7.8087, 110.3578 -7.8105))', 4326))),
    ('HZ-KR-ARCH', 'Kraton Archeological Risk Buffer', 'ARCHEOLOGICAL_RISK', 'Balai Arkeologi DIY', 100,
     'Mandatory subsurface archeological survey before excavation.',
     ST_Multi(ST_GeomFromText('POLYGON((110.3602 -7.8108, 110.3624 -7.8108, 110.3624 -7.8082, 110.3602 -7.8082, 110.3602 -7.8108))', 4326)))
ON CONFLICT (zone_code) DO NOTHING;

-- Sample Bidang Tanah (trigger automatically populates parcel_heritage_flag)
INSERT INTO bidang_tanah (nib, nop, desa_id, pemilik_id, wajib_pajak_id, land_use, official_area_m2, computed_area_m2, is_invisible_boundary, invisible_boundary_note, geom, geom_national)
SELECT
    '12.04.01.01.00101',
    '34.71.040.001.001-0101.0',
    '3471041001',
    pt.pemilik_id,
    wp.wajib_pajak_id,
    'Residential',
    450.0000,
    450.0432, -- 0.0096% deviation benchmark
    TRUE,
    'Participatory QPAD boundary recorded: shared family alley easement without physical wall.',
    ST_Multi(ST_GeomFromText('POLYGON((110.3581 -7.8099, 110.3583 -7.8099, 110.3583 -7.8097, 110.3581 -7.8097, 110.3581 -7.8099))', 4326)),
    ST_Transform(ST_Multi(ST_GeomFromText('POLYGON((110.3581 -7.8099, 110.3583 -7.8099, 110.3583 -7.8097, 110.3581 -7.8097, 110.3581 -7.8099))', 4326)), 23835)
FROM pemilik_tanah pt
JOIN orang o ON o.orang_id = pt.orang_id
JOIN wajib_pajak wp ON wp.orang_id = o.orang_id
WHERE o.nik = '3471041205800001'
ON CONFLICT (nib) DO NOTHING;

INSERT INTO la_spatialunit (upin, parcel_id, reference_point)
SELECT 'UPIN-YOG-00101', parcel_id, ST_Centroid(geom)
FROM bidang_tanah WHERE nib = '12.04.01.01.00101'
ON CONFLICT (upin) DO NOTHING;

INSERT INTO rs_parcel (su_id, source_type, date_dcp, date_other_source, positional_rmse_m, cadastral_status)
SELECT su_id, 'UAV_ORTHO_DSM', '2024-03-10', '2026-09-18', 0.0840, 'INVISIBLE_VALIDATED'
FROM la_spatialunit WHERE upin = 'UPIN-YOG-00101'
ON CONFLICT (su_id) DO NOTHING;

INSERT INTO rs_changed_building (su_id, change_type, legality_status, detection_method, confidence_score, epoch_before, epoch_after, footprint_area_m2, geom)
SELECT
    su_id, 'NEW_BUILD', 'UNPERMITTED', 'OBIA_VHR', 0.9120, '2023-05-01', '2026-09-01', 112.400,
    ST_Multi(ST_GeomFromText('POLYGON((110.35814 -7.80985, 110.35824 -7.80985, 110.35824 -7.80975, 110.35814 -7.80975, 110.35814 -7.80985))', 4326))
FROM la_spatialunit WHERE upin = 'UPIN-YOG-00101';
