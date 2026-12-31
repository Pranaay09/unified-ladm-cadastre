/**
 * Phase 5: Zero-dependency Node.js HTTP API & Extended WebGIS Server
 * Serves GeoJSON layers, unified parcel Info-on-Click metadata, bidirectional CRS
 * transformations, IGiS QPAD field sync, dual-signature PoW smart contract workflows,
 * ANASSA S4 checks, Phase 6 ACID/fidelity runner, and static WebGIS assets.
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const { CadastreDB } = require('./db_engine');
const { CRS_REGISTRY, transformPoint } = require('./geo_transforms');
const { runAnassaS4Checkpoint } = require('../../phase4-blockchain-anassa/anassa_s4_checkpoint');
const { runAcidAndFidelityTests } = require('../../phase6-testing/run_acid_and_fidelity_tests');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const QPAD_HTML = path.join(__dirname, '..', '..', 'phase2-acquisition', 'mobile_field_sync_client.html');
const DSR_JSON = path.join(__dirname, '..', '..', 'phase6-testing', 'dsr_usability_survey.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function createCadastreServer(db = new CadastreDB()) {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }

    const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsed.pathname;

    try {
      // Static routes
      if (pathname === '/' || pathname === '/index.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return fs.createReadStream(path.join(PUBLIC_DIR, 'index.html')).pipe(res);
      }
      if (pathname === '/field-sync') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return fs.createReadStream(QPAD_HTML).pipe(res);
      }
      if (pathname === '/styles.css' || pathname === '/app.js') {
        const filePath = path.join(PUBLIC_DIR, pathname.slice(1));
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'text/plain' });
        return fs.createReadStream(filePath).pipe(res);
      }

      // Health & overview
      if (pathname === '/api/health') {
        const chainCheck = db.ledger.verifyChainIntegrity();
        return sendJson(res, 200, {
          status: 'ok',
          parcels: db.parcels.size,
          heritage_zones: db.heritageZones.length,
          blockchain_blocks: chainCheck.blockCount,
          blockchain_valid: chainCheck.valid,
          supported_crs: Object.keys(CRS_REGISTRY),
        });
      }

      // GeoJSON endpoints (Phase 5)
      if (pathname === '/api/geojson/parcels') {
        const filters = {
          heritage: parsed.searchParams.get('heritage'),
          change_type: parsed.searchParams.get('change_type'),
          s4_status: parsed.searchParams.get('s4_status'),
          invisible: parsed.searchParams.get('invisible'),
          q: parsed.searchParams.get('q'),
        };
        return sendJson(res, 200, db.queryParcelsGeoJSON(filters));
      }
      if (pathname === '/api/geojson/changed-buildings') {
        return sendJson(res, 200, db.getChangedBuildingsGeoJSON());
      }
      if (pathname === '/api/geojson/heritage-zones') {
        return sendJson(res, 200, db.getHeritageZonesGeoJSON());
      }
      if (pathname === '/api/geojson/invisible-boundaries') {
        return sendJson(res, 200, db.getInvisibleBoundariesGeoJSON());
      }

      // Unified Info-on-Click parcel metadata
      if (pathname.startsWith('/api/parcels/')) {
        const nib = decodeURIComponent(pathname.slice('/api/parcels/'.length));
        const u = db.getUnifiedParcel(nib);
        if (!u) return sendJson(res, 404, { error: `Parcel ${nib} not found` });
        return sendJson(res, 200, u);
      }

      // Coordinate transformation endpoint (Phase 1)
      if (pathname === '/api/crs/list') {
        return sendJson(res, 200, CRS_REGISTRY);
      }
      if (pathname === '/api/crs/transform' && req.method === 'POST') {
        const body = await readBody(req);
        const { x, y, from_crs, to_crs } = body;
        const [outX, outY] = transformPoint(Number(x), Number(y), from_crs, to_crs);
        const [rtX, rtY] = transformPoint(outX, outY, to_crs, from_crs);
        return sendJson(res, 200, {
          input: { x: Number(x), y: Number(y), crs: from_crs },
          output: { x: Number(outX.toFixed(6)), y: Number(outY.toFixed(6)), crs: to_crs },
          round_trip_error: Number(Math.hypot(rtX - Number(x), rtY - Number(y)).toExponential(3)),
        });
      }

      // Field Sync endpoint (Phase 2 IGiS QPAD)
      if (pathname === '/api/field-sync' && req.method === 'GET') {
        return sendJson(res, 200, { count: db.fieldSyncLogs.length, events: db.fieldSyncLogs });
      }
      if (pathname === '/api/field-sync' && req.method === 'POST') {
        const body = await readBody(req);
        return sendJson(res, 200, db.applyFieldSync(body));
      }

      // Blockchain & Dual-Signature Smart Contract endpoints (Phase 4)
      if (pathname === '/api/blockchain/chain') {
        return sendJson(res, 200, {
          difficulty: db.ledger.difficulty,
          gov_verifier_wallet: db.ledger.govVerifierWallet,
          blocks: db.ledger.chain.slice(-15).reverse(),
          total_blocks: db.ledger.chain.length,
          pending_transfers: Array.from(db.ledger.pendingTransfers.values()),
          recent_events: db.ledger.eventLogs.slice(-20).reverse(),
        });
      }
      if (pathname === '/api/blockchain/verify') {
        return sendJson(res, 200, db.ledger.verifyChainIntegrity());
      }
      if (pathname === '/api/blockchain/propose-transfer' && req.method === 'POST') {
        const body = await readBody(req);
        const parcel = db.getUnifiedParcel(body.nib);
        if (!parcel) return sendJson(res, 404, { error: 'Parcel not found' });
        const s4 = parcel.anassa_s4 || runAnassaS4Checkpoint(parcel, { heritageOverlaps: parcel.heritage_overlaps });
        const evidence = db.ledger.storeOffchainEvidence(parcel.nib, {
          deedDoc: `TRANSFER_DEED:${parcel.nib}|TO:${body.to_owner_name || 'New Owner'}|AT:${Date.now()}`,
          surveyFile: `VERIFIED_SURVEY:${parcel.source_type}|RMSE:${parcel.positional_rmse_m}`,
          boundaryGeoJSON: parcel.geometry,
        });
        const pending = db.ledger.proposeTransfer({
          nib: parcel.nib,
          upin: parcel.upin,
          fromOwnerWallet: parcel.owner_wallet,
          toOwnerWallet: body.to_owner_wallet || '0xNEW_BUYER_WALLET_0099',
          toOwnerName: body.to_owner_name || 'New Buyer',
          evidence,
          anassaS4Status: s4.decision,
          ownerSigned: true,
        });
        return sendJson(res, 200, { status: 'PENDING_GOV_SIG', transfer: pending, anassa_s4: s4 });
      }
      if (pathname === '/api/blockchain/commit-transfer' && req.method === 'POST') {
        const body = await readBody(req);
        try {
          const result = db.ledger.commitTransfer(body.transfer_id, {
            verifierWallet: body.approve_as_verifier ? db.ledger.govVerifierWallet : body.verifier_wallet,
            approveAsVerifier: Boolean(body.approve_as_verifier),
          });
          // Update owner in relational legal cadastre table on dual-sig commit
          const p = db.parcels.get(result.transfer.nib);
          if (p) {
            p.owner_name = result.transfer.toOwnerName;
            p.owner_wallet = result.transfer.toOwnerWallet;
          }
          return sendJson(res, 200, { status: 'COMMITTED_DUAL_SIG', ...result });
        } catch (err) {
          return sendJson(res, 403, { status: 'REJECTED', error: err.message });
        }
      }

      // ANASSA S4 checkpoint manual run
      if (pathname === '/api/anassa/validate' && req.method === 'POST') {
        const body = await readBody(req);
        const u = db.getUnifiedParcel(body.nib);
        if (!u) return sendJson(res, 404, { error: 'Parcel not found' });
        const report = runAnassaS4Checkpoint(u, { heritageOverlaps: u.heritage_overlaps });
        db.s4Reports.set(u.nib, report);
        return sendJson(res, 200, report);
      }

      // Phase 6 testing & DSR usability endpoints
      if (pathname === '/api/testing/run-acid') {
        return sendJson(res, 200, runAcidAndFidelityTests());
      }
      if (pathname === '/api/testing/dsr') {
        const raw = fs.readFileSync(DSR_JSON, 'utf-8');
        return sendJson(res, 200, JSON.parse(raw));
      }

      return sendJson(res, 404, { error: `Unknown endpoint: ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  });

  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  const server = createCadastreServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Unified LADM Cadastre WebGIS running at http://127.0.0.1:${port}`);
    console.log(`IGiS QPAD Field Sync client at      http://127.0.0.1:${port}/field-sync`);
  });
}

module.exports = { createCadastreServer };
