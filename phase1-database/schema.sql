-- =============================================================================
-- Phase 1: Spatial Database & ISO 19152 (LADM) Schema Setup
-- Engine: PostgreSQL 16+ with PostGIS 3.4+ (OGC Simple Features compliant)
-- Unifies Legal Cadastre (Ownership/Rights) and Fiscal Cadastre (Land/Building Tax)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE SCHEMA IF NOT EXISTS cadastre;
SET search_path TO cadastre, public;

-- -----------------------------------------------------------------------------
-- 1. Administrative Hierarchy Tables (Provinsi -> Kabupaten -> Kecamatan -> Desa)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS provinsi (
    provinsi_id   VARCHAR(10) PRIMARY KEY,
    kode_bps      VARCHAR(10) UNIQUE NOT NULL,
    nama_provinsi VARCHAR(120) NOT NULL,
    geom          geometry(MultiPolygon, 4326)
);

CREATE TABLE IF NOT EXISTS kabupaten (
    kabupaten_id   VARCHAR(10) PRIMARY KEY,
    provinsi_id    VARCHAR(10) NOT NULL REFERENCES provinsi(provinsi_id) ON DELETE RESTRICT,
    kode_bps       VARCHAR(10) UNIQUE NOT NULL,
    nama_kabupaten VARCHAR(120) NOT NULL,
    geom           geometry(MultiPolygon, 4326)
);

CREATE TABLE IF NOT EXISTS kecamatan (
    kecamatan_id   VARCHAR(12) PRIMARY KEY,
    kabupaten_id   VARCHAR(10) NOT NULL REFERENCES kabupaten(kabupaten_id) ON DELETE RESTRICT,
    kode_bps       VARCHAR(12) UNIQUE NOT NULL,
    nama_kecamatan VARCHAR(120) NOT NULL,
    geom           geometry(MultiPolygon, 4326)
);

CREATE TABLE IF NOT EXISTS desa (
    desa_id    VARCHAR(16) PRIMARY KEY,
    kecamatan_id VARCHAR(12) NOT NULL REFERENCES kecamatan(kecamatan_id) ON DELETE RESTRICT,
    kode_bps   VARCHAR(16) UNIQUE NOT NULL,
    nama_desa  VARCHAR(120) NOT NULL,
    geom       geometry(MultiPolygon, 4326)
);

-- -----------------------------------------------------------------------------
-- 2. Party / Subject Tables (Orang, Pemilik Tanah, Wajib Pajak)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS orang (
    orang_id       UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nik            VARCHAR(20) UNIQUE NOT NULL,
    nama_lengkap   VARCHAR(160) NOT NULL,
    tanggal_lahir  DATE,
    alamat         TEXT NOT NULL,
    wallet_address VARCHAR(64) UNIQUE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pemilik_tanah (
    pemilik_id     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    orang_id       UUID NOT NULL REFERENCES orang(orang_id) ON DELETE RESTRICT,
    jenis_hak      VARCHAR(40) NOT NULL CHECK (jenis_hak IN ('Hak Milik','HGB','HGU','Hak Pakai','Hak Wakaf','Adat')),
    no_sertifikat  VARCHAR(60) UNIQUE NOT NULL,
    tanggal_terbit DATE NOT NULL,
    share_fraction NUMERIC(5,4) NOT NULL DEFAULT 1.0000 CHECK (share_fraction > 0 AND share_fraction <= 1)
);

CREATE TABLE IF NOT EXISTS wajib_pajak (
    wajib_pajak_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    orang_id       UUID NOT NULL REFERENCES orang(orang_id) ON DELETE RESTRICT,
    npwp           VARCHAR(25) UNIQUE NOT NULL,
    status_pajak   VARCHAR(20) NOT NULL CHECK (status_pajak IN ('ACTIVE','ARREARS','EXEMPT','PENDING')),
    registered_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 3. Core Legal & Fiscal Spatial Table: Bidang Tanah (Land Parcel)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bidang_tanah (
    parcel_id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nib                     VARCHAR(24) UNIQUE NOT NULL, -- Parcel Identification Number (Nomor Identifikasi Bidang)
    nop                     VARCHAR(24) UNIQUE NOT NULL, -- Tax Object Number (Nomor Objek Pajak)
    desa_id                 VARCHAR(16) NOT NULL REFERENCES desa(desa_id) ON DELETE RESTRICT,
    pemilik_id              UUID NOT NULL REFERENCES pemilik_tanah(pemilik_id) ON DELETE RESTRICT,
    wajib_pajak_id          UUID NOT NULL REFERENCES wajib_pajak(wajib_pajak_id) ON DELETE RESTRICT,
    land_use                VARCHAR(60) NOT NULL,
    official_area_m2        NUMERIC(14,4) NOT NULL CHECK (official_area_m2 > 0),
    computed_area_m2        NUMERIC(14,4) NOT NULL CHECK (computed_area_m2 > 0),
    area_deviation_pct      NUMERIC(8,6) GENERATED ALWAYS AS (
                                ABS(computed_area_m2 - official_area_m2) / official_area_m2 * 100.0
                            ) STORED,
    is_invisible_boundary   BOOLEAN NOT NULL DEFAULT FALSE,
    invisible_boundary_note TEXT,
    geom                    geometry(MultiPolygon, 4326) NOT NULL,
    geom_national           geometry(MultiPolygon, 23835), -- DGN95 / Indonesia TM-3 zone 49.1
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_bidang_valid_geom CHECK (ST_IsValid(geom))
);

CREATE TABLE IF NOT EXISTS objek_pajak (
    objek_pajak_id   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id        UUID NOT NULL REFERENCES bidang_tanah(parcel_id) ON DELETE RESTRICT,
    nop              VARCHAR(24) NOT NULL,
    tahun_pajak      INTEGER NOT NULL,
    njop_bumi_idr    NUMERIC(18,2) NOT NULL CHECK (njop_bumi_idr >= 0),
    njop_bangunan_idr NUMERIC(18,2) NOT NULL DEFAULT 0 CHECK (njop_bangunan_idr >= 0),
    pbb_terutang_idr NUMERIC(18,2) NOT NULL CHECK (pbb_terutang_idr >= 0),
    status_bayar     VARCHAR(20) NOT NULL CHECK (status_bayar IN ('LUNAS','BELUM_BAYAR','KEBERATAN')),
    UNIQUE (parcel_id, tahun_pajak)
);

-- -----------------------------------------------------------------------------
-- 4. ISO 19152 (LADM) Extensions: LA_SpatialUnit, RS_Parcel, RS_Changed_Building
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cl_sourcetype (
    source_code VARCHAR(32) PRIMARY KEY,
    description TEXT NOT NULL,
    typical_accuracy_m NUMERIC(6,3)
);

INSERT INTO cl_sourcetype (source_code, description, typical_accuracy_m) VALUES
    ('DCP',                 'Digital Cadastral Plan (Official Register)', 0.050),
    ('UAV_ORTHO_DSM',       'UAV High-Res Orthophoto & DSM (0.02-0.25m GSD)', 0.040),
    ('LIDAR_AIRBORNE',      'Airborne LiDAR Point Cloud (0.3m rasterized)', 0.120),
    ('LIDAR_HANDHELD',      'Handheld SLAM LiDAR (angle <=70 deg, dist <=50m)', 0.150),
    ('VHR_SATELLITE',       'Very High Resolution RGB+NIR Satellite Imagery', 0.500),
    ('PARTICIPATORY_QPAD',  'Field Survey & Invisible Boundary Mapping (IGiS QPAD)', 0.100),
    ('LEGAL_DEED',          'Notarial Deed / Certificate Evidence', NULL)
ON CONFLICT (source_code) DO NOTHING;

CREATE TABLE IF NOT EXISTS la_baunit (
    baunit_id   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id   UUID NOT NULL UNIQUE REFERENCES bidang_tanah(parcel_id) ON DELETE RESTRICT,
    baunit_type VARCHAR(40) NOT NULL DEFAULT 'BasicPropertyUnit',
    name        VARCHAR(120)
);

CREATE TABLE IF NOT EXISTS la_rrr (
    rrr_id     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    baunit_id  UUID NOT NULL REFERENCES la_baunit(baunit_id) ON DELETE RESTRICT,
    rrr_class  VARCHAR(20) NOT NULL CHECK (rrr_class IN ('LA_Right','LA_Restriction','LA_Responsibility')),
    rrr_type   VARCHAR(60) NOT NULL,
    party_id   UUID REFERENCES orang(orang_id),
    valid_from DATE NOT NULL,
    valid_to   DATE
);

CREATE TABLE IF NOT EXISTS la_spatialunit (
    su_id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    upin            VARCHAR(32) UNIQUE NOT NULL, -- Unique Property Identification Number
    parcel_id       UUID NOT NULL UNIQUE REFERENCES bidang_tanah(parcel_id) ON DELETE RESTRICT,
    dimension       VARCHAR(10) NOT NULL DEFAULT '2D' CHECK (dimension IN ('2D','3D','liminal')),
    reference_point geometry(Point, 4326),
    surface_relation VARCHAR(20) NOT NULL DEFAULT 'onSurface'
);

CREATE TABLE IF NOT EXISTS rs_parcel (
    su_id            UUID PRIMARY KEY REFERENCES la_spatialunit(su_id) ON DELETE RESTRICT,
    source_type      VARCHAR(32) NOT NULL REFERENCES cl_sourcetype(source_code),
    date_dcp         DATE,
    date_other_source DATE,
    positional_rmse_m NUMERIC(6,4),
    cadastral_status VARCHAR(30) NOT NULL CHECK (cadastral_status IN ('VERIFIED','DISPUTED','PENDING_REVIEW','INVISIBLE_VALIDATED'))
);

CREATE TABLE IF NOT EXISTS rs_changed_building (
    change_id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    su_id             UUID NOT NULL REFERENCES la_spatialunit(su_id) ON DELETE RESTRICT,
    change_type       VARCHAR(20) NOT NULL CHECK (change_type IN ('UNCHANGED','NEW_BUILD','MODIFIED','DEMOLISHED')),
    legality_status   VARCHAR(30) NOT NULL CHECK (legality_status IN ('PERMITTED','UNPERMITTED','UNDER_AUDIT','EXEMPT')),
    detection_method  VARCHAR(40) NOT NULL CHECK (detection_method IN ('UNET_UAV','OBIA_VHR','LIDAR_DIFF','MANUAL_SURVEY')),
    confidence_score  NUMERIC(5,4) NOT NULL CHECK (confidence_score >= 0 AND confidence_score <= 1),
    epoch_before      DATE NOT NULL,
    epoch_after       DATE NOT NULL,
    footprint_area_m2 NUMERIC(12,3),
    geom              geometry(MultiPolygon, 4326) NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 5. Heritage Zones, Archeological Risk & Protection Buffers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS heritage_zone (
    zone_id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    zone_code            VARCHAR(32) UNIQUE NOT NULL,
    zone_name            VARCHAR(160) NOT NULL,
    zone_type            VARCHAR(40) NOT NULL CHECK (zone_type IN ('HERITAGE_CORE','ARCHEOLOGICAL_RISK','PROTECTION_BUFFER','WATERFRONT_SETBACK')),
    authority            VARCHAR(120) NOT NULL,
    protection_buffer_m  NUMERIC(8,2) NOT NULL DEFAULT 0,
    restriction_rule     TEXT NOT NULL,
    geom                 geometry(MultiPolygon, 4326) NOT NULL
);

CREATE TABLE IF NOT EXISTS parcel_heritage_flag (
    flag_id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id        UUID NOT NULL REFERENCES bidang_tanah(parcel_id) ON DELETE RESTRICT,
    zone_id          UUID NOT NULL REFERENCES heritage_zone(zone_id) ON DELETE RESTRICT,
    overlap_area_m2  NUMERIC(14,4) NOT NULL,
    compliance_flag  VARCHAR(32) NOT NULL CHECK (compliance_flag IN ('MANDATORY_REVIEW','RESTRICTED_BUILD','CLEAR')),
    checked_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (parcel_id, zone_id)
);

-- -----------------------------------------------------------------------------
-- 6. Phase 4 Linkage: Blockchain Evidence & ANASSA S4 Verification Audit
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS blockchain_evidence (
    evidence_id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    parcel_id            UUID NOT NULL REFERENCES bidang_tanah(parcel_id) ON DELETE RESTRICT,
    tx_hash              VARCHAR(66) UNIQUE NOT NULL,
    block_index          INTEGER NOT NULL,
    block_hash           VARCHAR(66) NOT NULL,
    sha256_deed          VARCHAR(64) NOT NULL,
    sha256_survey        VARCHAR(64) NOT NULL,
    sha256_boundary      VARCHAR(64) NOT NULL,
    offchain_uri         TEXT NOT NULL,
    owner_wallet         VARCHAR(64) NOT NULL,
    gov_verifier_wallet  VARCHAR(64),
    dual_sig_status      VARCHAR(30) NOT NULL CHECK (dual_sig_status IN ('VERIFIED_DUAL_SIG','PENDING_GOV_SIG','REJECTED_UNILATERAL')),
    anassa_s4_status     VARCHAR(30) NOT NULL CHECK (anassa_s4_status IN ('PASS_C8','ESCALATED_C7','BLOCKED')),
    anassa_s4_notes      TEXT,
    committed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 7. Spatial & Attribute Indexes (Query Latency Target: ~51.78 ms average)
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_bidang_geom          ON bidang_tanah USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_bidang_geom_nat      ON bidang_tanah USING GIST (geom_national);
CREATE INDEX IF NOT EXISTS idx_bidang_nib           ON bidang_tanah (nib);
CREATE INDEX IF NOT EXISTS idx_bidang_nop           ON bidang_tanah (nop);
CREATE INDEX IF NOT EXISTS idx_bidang_desa          ON bidang_tanah (desa_id);
CREATE INDEX IF NOT EXISTS idx_su_refpt             ON la_spatialunit USING GIST (reference_point);
CREATE INDEX IF NOT EXISTS idx_changed_bldg_geom    ON rs_changed_building USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_heritage_geom        ON heritage_zone USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_bc_parcel            ON blockchain_evidence (parcel_id, block_index DESC);

-- -----------------------------------------------------------------------------
-- 8. Automated Heritage Intersection Trigger
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_refresh_heritage_flags()
RETURNS TRIGGER AS $$
BEGIN
    DELETE FROM parcel_heritage_flag WHERE parcel_id = NEW.parcel_id;

    INSERT INTO parcel_heritage_flag (parcel_id, zone_id, overlap_area_m2, compliance_flag)
    SELECT
        NEW.parcel_id,
        hz.zone_id,
        ROUND(ST_Area(ST_Intersection(NEW.geom, hz.geom)::geography)::numeric, 4),
        CASE
            WHEN hz.zone_type IN ('HERITAGE_CORE', 'ARCHEOLOGICAL_RISK') THEN 'RESTRICTED_BUILD'
            ELSE 'MANDATORY_REVIEW'
        END
    FROM heritage_zone hz
    WHERE ST_Intersects(NEW.geom, hz.geom);

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bidang_heritage_check ON bidang_tanah;
CREATE TRIGGER trg_bidang_heritage_check
AFTER INSERT OR UPDATE OF geom ON bidang_tanah
FOR EACH ROW EXECUTE FUNCTION fn_refresh_heritage_flags();

-- -----------------------------------------------------------------------------
-- 9. Unified Info-on-Click View (WebGIS Phase 5 Endpoint Backing View)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_cadastre_unified AS
SELECT
    bt.parcel_id,
    bt.nib,
    bt.nop,
    su.upin,
    o.nama_lengkap AS owner_name,
    pt.jenis_hak,
    pt.no_sertifikat,
    wp.npwp,
    wp.status_pajak,
    d.nama_desa,
    kc.nama_kecamatan,
    kb.nama_kabupaten,
    pv.nama_provinsi,
    bt.land_use,
    bt.official_area_m2,
    bt.computed_area_m2,
    bt.area_deviation_pct,
    bt.is_invisible_boundary,
    rp.source_type,
    rp.date_dcp,
    rp.date_other_source,
    rp.cadastral_status,
    cb.change_type AS building_change_type,
    cb.legality_status AS building_legality,
    cb.confidence_score AS ai_confidence,
    COALESCE(hf.compliance_flag, 'CLEAR') AS heritage_compliance,
    be.tx_hash,
    be.block_hash,
    be.dual_sig_status,
    be.anassa_s4_status,
    bt.geom
FROM bidang_tanah bt
JOIN desa d              ON d.desa_id = bt.desa_id
JOIN kecamatan kc        ON kc.kecamatan_id = d.kecamatan_id
JOIN kabupaten kb        ON kb.kabupaten_id = kc.kabupaten_id
JOIN provinsi pv         ON pv.provinsi_id = kb.provinsi_id
JOIN pemilik_tanah pt    ON pt.pemilik_id = bt.pemilik_id
JOIN orang o             ON o.orang_id = pt.orang_id
JOIN wajib_pajak wp      ON wp.wajib_pajak_id = bt.wajib_pajak_id
LEFT JOIN la_spatialunit su ON su.parcel_id = bt.parcel_id
LEFT JOIN rs_parcel rp      ON rp.su_id = su.su_id
LEFT JOIN LATERAL (
    SELECT change_type, legality_status, confidence_score
    FROM rs_changed_building rcb
    WHERE rcb.su_id = su.su_id
    ORDER BY rcb.created_at DESC LIMIT 1
) cb ON TRUE
LEFT JOIN LATERAL (
    SELECT compliance_flag
    FROM parcel_heritage_flag phf
    WHERE phf.parcel_id = bt.parcel_id
    ORDER BY CASE phf.compliance_flag WHEN 'RESTRICTED_BUILD' THEN 1 WHEN 'MANDATORY_REVIEW' THEN 2 ELSE 3 END
    LIMIT 1
) hf ON TRUE
LEFT JOIN LATERAL (
    SELECT tx_hash, block_hash, dual_sig_status, anassa_s4_status
    FROM blockchain_evidence bce
    WHERE bce.parcel_id = bt.parcel_id
    ORDER BY bce.block_index DESC LIMIT 1
) be ON TRUE;
