-- =============================================================================
-- Phase 6: PostgreSQL/PostGIS ACID Transaction, Fidelity & Latency Tests
-- =============================================================================

SET search_path TO cadastre, public;

-- TEST 1: Atomicity — Intentional NOT NULL violation triggers full rollback
DO $$
BEGIN
    BEGIN
        INSERT INTO bidang_tanah (nib, nop, desa_id, pemilik_id, wajib_pajak_id, land_use, official_area_m2, computed_area_m2, geom)
        VALUES (NULL, '99.99.999.999.999-9999.0', '3471041001',
                (SELECT pemilik_id FROM pemilik_tanah LIMIT 1),
                (SELECT wajib_pajak_id FROM wajib_pajak LIMIT 1),
                'Commercial', 100.0, 100.0,
                ST_Multi(ST_GeomFromText('POLYGON((110.35 -7.81, 110.351 -7.81, 110.351 -7.809, 110.35 -7.809, 110.35 -7.81))', 4326)));
        RAISE EXCEPTION 'TEST 1 FAILED: NOT NULL violation was not caught';
    EXCEPTION WHEN not_null_violation THEN
        RAISE NOTICE 'TEST 1 PASSED (Atomicity): NOT NULL violation rolled back cleanly.';
    END;
END $$;

-- TEST 2: Consistency — Invalid foreign-key rejection
DO $$
BEGIN
    BEGIN
        INSERT INTO bidang_tanah (nib, nop, desa_id, pemilik_id, wajib_pajak_id, land_use, official_area_m2, computed_area_m2, geom)
        VALUES ('99.99.99.99.99999', '99.99.999.999.999-8888.0', 'INVALID_DESA',
                '00000000-0000-0000-0000-000000000000',
                '00000000-0000-0000-0000-000000000000',
                'Residential', 100.0, 100.0,
                ST_Multi(ST_GeomFromText('POLYGON((110.35 -7.81, 110.351 -7.81, 110.351 -7.809, 110.35 -7.809, 110.35 -7.81))', 4326)));
        RAISE EXCEPTION 'TEST 2 FAILED: Invalid FK was not rejected';
    EXCEPTION WHEN foreign_key_violation THEN
        RAISE NOTICE 'TEST 2 PASSED (Consistency): Invalid FK rejected cleanly.';
    END;
END $$;

-- TEST 3: Area Fidelity Benchmark (Target: ~0.0096% deviation)
SELECT
    COUNT(*) AS total_parcels,
    ROUND(AVG(area_deviation_pct)::numeric, 6) AS avg_area_deviation_pct,
    ROUND(MAX(area_deviation_pct)::numeric, 6) AS max_area_deviation_pct
FROM bidang_tanah;

-- TEST 4: Spatial Query Latency Benchmark (Target: ~51.78 ms average)
EXPLAIN (ANALYZE, BUFFERS)
SELECT nib, nop, upin, heritage_compliance, dual_sig_status
FROM v_cadastre_unified
WHERE ST_Intersects(geom, ST_MakeEnvelope(110.357, -7.811, 110.363, -7.808, 4326));
