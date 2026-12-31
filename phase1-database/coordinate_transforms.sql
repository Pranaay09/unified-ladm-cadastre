-- =============================================================================
-- Phase 1: Real-Time Bidirectional Coordinate Transformation Helpers
-- Supports national cadastral CRSs <-> WGS84 (EPSG:4326):
--   - EPSG:23835 : DGN95 / Indonesia TM-3 zone 49.1 (Primary default for NIB/NOP)
--   - EPSG:3844  : Pulkovo 1942(58) / Stereo70 (Romania)
--   - EPSG:3826  : TWD97 / TM2 zone 121 (Taiwan)
-- =============================================================================

SET search_path TO cadastre, public;

CREATE OR REPLACE FUNCTION fn_supported_crs_list()
RETURNS TABLE(srid INTEGER, crs_name TEXT, region TEXT, proj_type TEXT) AS $$
BEGIN
    RETURN QUERY VALUES
        (4326,  'WGS 84',                        'Global',    'Geographic (lat/lon deg)'),
        (23835, 'DGN95 / Indonesia TM-3 49.1',   'Indonesia', 'Transverse Mercator (m)'),
        (3844,  'Stereo70 (Dealul Piscului 70)', 'Romania',   'Oblique Stereographic (m)'),
        (3826,  'TWD97 / TM2 zone 121',          'Taiwan',    'Transverse Mercator (m)');
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_transform_point(
    p_x DOUBLE PRECISION,
    p_y DOUBLE PRECISION,
    p_from_srid INTEGER,
    p_to_srid INTEGER
)
RETURNS TABLE(out_x DOUBLE PRECISION, out_y DOUBLE PRECISION, wkt TEXT) AS $$
DECLARE
    v_geom geometry;
BEGIN
    v_geom := ST_Transform(ST_SetSRID(ST_MakePoint(p_x, p_y), p_from_srid), p_to_srid);
    RETURN QUERY SELECT ST_X(v_geom), ST_Y(v_geom), ST_AsText(v_geom);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_transform_to_wgs84(
    p_geom geometry,
    p_source_srid INTEGER
)
RETURNS geometry AS $$
BEGIN
    RETURN ST_Transform(ST_SetSRID(p_geom, p_source_srid), 4326);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_transform_from_wgs84(
    p_geom_wgs84 geometry,
    p_target_srid INTEGER
)
RETURNS geometry AS $$
BEGIN
    RETURN ST_Transform(ST_SetSRID(p_geom_wgs84, 4326), p_target_srid);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_parcel_in_crs(
    p_nib VARCHAR,
    p_target_srid INTEGER DEFAULT 4326
)
RETURNS TABLE(nib VARCHAR, upin VARCHAR, srid INTEGER, geojson TEXT, area_m2 NUMERIC) AS $$
BEGIN
    RETURN QUERY
    SELECT
        bt.nib,
        su.upin,
        p_target_srid,
        ST_AsGeoJSON(ST_Transform(bt.geom, p_target_srid)),
        ROUND(ST_Area(ST_Transform(bt.geom, p_target_srid))::numeric, 4)
    FROM bidang_tanah bt
    LEFT JOIN la_spatialunit su ON su.parcel_id = bt.parcel_id
    WHERE bt.nib = p_nib;
END;
$$ LANGUAGE plpgsql STABLE;
