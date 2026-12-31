/* Unified LADM Cadastre WebGIS Frontend (Phase 5)
 * Uses OpenLayers (ol) when CDN is loaded; seamlessly falls back to a built-in
 * interactive HTML5 Canvas GeoJSON map renderer so the portal always works offline.
 */

const state = {
  parcelsFC: { type: 'FeatureCollection', features: [] },
  buildingsFC: { type: 'FeatureCollection', features: [] },
  heritageFC: { type: 'FeatureCollection', features: [] },
  invisibleFC: { type: 'FeatureCollection', features: [] },
  selectedNib: null,
  selectedDetail: null,
  hoveredNib: null,
  useOL: false,
  olMap: null,
  olLayers: {},
  // Fallback canvas camera
  cam: { centerLon: 110.3601, centerLat: -7.80945, scale: 185000, dragging: false, lastX: 0, lastY: 0 },
};

const fmtIDR = (n) => 'Rp ' + Number(n || 0).toLocaleString('en-US');
const shortHash = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—');

async function fetchJSON(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json();
  return { ok: res.ok, status: res.status, data };
}

function getFilterQuery() {
  const p = new URLSearchParams();
  const h = document.getElementById('filter-heritage').value;
  const c = document.getElementById('filter-change').value;
  const s = document.getElementById('filter-s4').value;
  const inv = document.getElementById('filter-invisible').checked;
  const q = document.getElementById('filter-search').value.trim();
  if (h !== 'ALL') p.set('heritage', h);
  if (c !== 'ALL') p.set('change_type', c);
  if (s !== 'ALL') p.set('s4_status', s);
  if (inv) p.set('invisible', 'true');
  if (q) p.set('q', q);
  return p.toString();
}

async function loadAllLayers() {
  const qs = getFilterQuery();
  const [parcels, buildings, heritage, invisible, health] = await Promise.all([
    fetchJSON('/api/geojson/parcels' + (qs ? `?${qs}` : '')),
    fetchJSON('/api/geojson/changed-buildings'),
    fetchJSON('/api/geojson/heritage-zones'),
    fetchJSON('/api/geojson/invisible-boundaries'),
    fetchJSON('/api/health'),
  ]);
  state.parcelsFC = parcels.data;
  state.buildingsFC = buildings.data;
  state.heritageFC = heritage.data;
  state.invisibleFC = invisible.data;

  // Update header KPI pills
  document.getElementById('metric-parcels').textContent = `Parcels: ${state.parcelsFC.features.length}/${health.data.parcels}`;
  const alerts = state.parcelsFC.features.filter((f) => f.properties.heritage_compliance !== 'CLEAR').length;
  document.getElementById('metric-heritage').textContent = `Heritage Alerts: ${alerts}`;
  document.getElementById('metric-chain').textContent =
    `PoW Chain: ${health.data.blockchain_blocks} blk (${health.data.blockchain_valid ? 'VALID' : 'TAMPERED'})`;

  if (state.useOL) syncOLLayers();
  else drawFallbackMap();
}

/* ==================== OPENLAYERS MODE ==================== */
function initOpenLayers() {
  const statusEl = document.getElementById('map-engine-status');
  if (typeof window.ol === 'undefined') {
    state.useOL = false;
    statusEl.textContent = 'Renderer: Interactive Canvas GeoJSON (Offline Mode)';
    document.getElementById('ol-map').classList.add('hidden');
    document.getElementById('fallback-canvas').classList.remove('hidden');
    initFallbackCanvas();
    return;
  }

  state.useOL = true;
  statusEl.textContent = 'Renderer: OpenLayers 9 + OSM';
  const format = new ol.format.GeoJSON();

  const makeLayer = (styleFn, zIndex) => new ol.layer.Vector({ source: new ol.source.Vector(), style: styleFn, zIndex });

  state.olLayers.heritage = makeLayer((f) => {
    const t = f.get('zone_type');
    const col = t === 'HERITAGE_CORE' ? 'rgba(245,158,11,0.16)' : t === 'ARCHEOLOGICAL_RISK' ? 'rgba(239,68,68,0.14)' : 'rgba(56,189,248,0.12)';
    const stroke = t === 'HERITAGE_CORE' ? '#fbbf24' : t === 'ARCHEOLOGICAL_RISK' ? '#f87171' : '#38bdf8';
    return new ol.style.Style({ fill: new ol.style.Fill({ color: col }), stroke: new ol.style.Stroke({ color: stroke, width: 2, lineDash: [6, 4] }) });
  }, 1);

  state.olLayers.parcels = makeLayer((f) => {
    const s4 = f.get('anassa_s4_status');
    const sel = f.get('nib') === state.selectedNib;
    const fill = s4 === 'ESCALATED_C7' ? 'rgba(245,158,11,0.42)' : s4 === 'BLOCKED' ? 'rgba(239,68,68,0.45)' : 'rgba(16,185,129,0.34)';
    return new ol.style.Style({
      fill: new ol.style.Fill({ color: fill }),
      stroke: new ol.style.Stroke({ color: sel ? '#38bdf8' : '#e2e8f0', width: sel ? 3 : 1.2 }),
    });
  }, 2);

  state.olLayers.buildings = makeLayer((f) => {
    const ct = f.get('change_type');
    const fill = ct === 'NEW_BUILD' ? 'rgba(239,68,68,0.62)' : ct === 'MODIFIED' ? 'rgba(249,115,22,0.58)' : 'rgba(168,85,247,0.55)';
    return new ol.style.Style({ fill: new ol.style.Fill({ color: fill }), stroke: new ol.style.Stroke({ color: '#fff', width: 1 }) });
  }, 3);

  state.olLayers.invisible = makeLayer(() => new ol.style.Style({
    stroke: new ol.style.Stroke({ color: '#38bdf8', width: 3.5, lineDash: [5, 5] }),
  }), 4);

  state.olMap = new ol.Map({
    target: 'ol-map',
    layers: [
      new ol.layer.Tile({ source: new ol.source.OSM(), opacity: 0.72 }),
      state.olLayers.heritage,
      state.olLayers.parcels,
      state.olLayers.buildings,
      state.olLayers.invisible,
    ],
    view: new ol.View({ center: ol.proj.fromLonLat([110.3601, -7.80945]), zoom: 17 }),
    controls: [],
  });

  state.olMap.on('pointermove', (evt) => {
    const [lon, lat] = ol.proj.toLonLat(evt.coordinate);
    document.getElementById('map-coords').textContent = `WGS84: ${lat.toFixed(6)}, ${lon.toFixed(6)}`;
    const feat = state.olMap.forEachFeatureAtPixel(evt.pixel, (f, l) => (l === state.olLayers.parcels ? f : null));
    showPopup(feat ? { nib: feat.get('nib'), upin: feat.get('upin'), owner: feat.get('owner_name'), change: feat.get('building_change_type'), heritage: feat.get('heritage_compliance') } : null, evt.pixel[0], evt.pixel[1]);
  });

  state.olMap.on('singleclick', (evt) => {
    const feat = state.olMap.forEachFeatureAtPixel(evt.pixel, (f, l) => (l === state.olLayers.parcels ? f : null));
    if (feat) selectParcel(feat.get('nib'));
  });

  state._olFormat = format;
}

function syncOLLayers() {
  const fmt = state._olFormat;
  const load = (key, fc, visId) => {
    const src = state.olLayers[key].getSource();
    src.clear();
    src.addFeatures(fmt.readFeatures(fc, { featureProjection: 'EPSG:3857' }));
    state.olLayers[key].setVisible(document.getElementById(visId).checked);
  };
  load('heritage', state.heritageFC, 'layer-heritage');
  load('parcels', state.parcelsFC, 'layer-parcels');
  load('buildings', state.buildingsFC, 'layer-buildings');
  load('invisible', state.invisibleFC, 'layer-invisible');
}

/* ==================== FALLBACK INTERACTIVE CANVAS MODE ==================== */
function lonLatToXY(lon, lat, w, h) {
  const { centerLon, centerLat, scale } = state.cam;
  return [w / 2 + (lon - centerLon) * scale, h / 2 - (lat - centerLat) * scale];
}
function xyToLonLat(x, y, w, h) {
  const { centerLon, centerLat, scale } = state.cam;
  return [centerLon + (x - w / 2) / scale, centerLat - (y - h / 2) / scale];
}
function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-18) + xi) inside = !inside;
  }
  return inside;
}

function drawFallbackMap() {
  const canvas = document.getElementById('fallback-canvas');
  if (!canvas || state.useOL) return;
  const rect = canvas.parentElement.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(100, Math.floor(rect.width * dpr));
  canvas.height = Math.max(100, Math.floor(rect.height * dpr));
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width, h = rect.height;

  // Dark cadastral base grid
  ctx.fillStyle = '#09101c';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148,163,184,0.08)';
  ctx.lineWidth = 1;
  for (let lon = 110.356; lon <= 110.364; lon += 0.0005) {
    const [x] = lonLatToXY(lon, state.cam.centerLat, w, h);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
  }
  for (let lat = -7.812; lat <= -7.807; lat += 0.0004) {
    const [, y] = lonLatToXY(state.cam.centerLon, lat, w, h);
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }

  const drawPoly = (ring, fill, stroke, lineW = 1.2, dash = []) => {
    ctx.save();
    ctx.setLineDash(dash);
    ctx.beginPath();
    ring.forEach(([lon, lat], idx) => {
      const [x, y] = lonLatToXY(lon, lat, w, h);
      if (idx === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineW; ctx.stroke(); }
    ctx.restore();
  };

  // Heritage Zones
  if (document.getElementById('layer-heritage').checked) {
    for (const f of state.heritageFC.features) {
      const t = f.properties.zone_type;
      const fill = t === 'HERITAGE_CORE' ? 'rgba(245,158,11,0.14)' : t === 'ARCHEOLOGICAL_RISK' ? 'rgba(239,68,68,0.13)' : 'rgba(56,189,248,0.11)';
      const stroke = t === 'HERITAGE_CORE' ? '#fbbf24' : t === 'ARCHEOLOGICAL_RISK' ? '#f87171' : '#38bdf8';
      drawPoly(f.geometry.coordinates[0], fill, stroke, 2, [6, 4]);
    }
  }

  // Base Parcels
  if (document.getElementById('layer-parcels').checked) {
    for (const f of state.parcelsFC.features) {
      const p = f.properties;
      const sel = p.nib === state.selectedNib;
      const hov = p.nib === state.hoveredNib;
      const fill = p.anassa_s4_status === 'ESCALATED_C7' ? 'rgba(245,158,11,0.42)'
        : p.anassa_s4_status === 'BLOCKED' ? 'rgba(239,68,68,0.45)' : 'rgba(16,185,129,0.34)';
      drawPoly(f.geometry.coordinates[0], fill, sel ? '#38bdf8' : hov ? '#fff' : '#cbd5e1', sel ? 3 : hov ? 2 : 1.1);
      // Label
      const ring = f.geometry.coordinates[0];
      const cx = (ring[0][0] + ring[2][0]) / 2;
      const cy = (ring[0][1] + ring[2][1]) / 2;
      const [tx, ty] = lonLatToXY(cx, cy, w, h);
      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(p.nib.slice(-5), tx, ty - 2);
    }
  }

  // AI Changed Buildings
  if (document.getElementById('layer-buildings').checked) {
    for (const f of state.buildingsFC.features) {
      const ct = f.properties.change_type;
      const fill = ct === 'NEW_BUILD' ? 'rgba(239,68,68,0.62)' : ct === 'MODIFIED' ? 'rgba(249,115,22,0.58)' : 'rgba(168,85,247,0.55)';
      drawPoly(f.geometry.coordinates[0], fill, '#ffffff', 0.9);
    }
  }

  // Invisible Boundaries
  if (document.getElementById('layer-invisible').checked) {
    for (const f of state.invisibleFC.features) {
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      f.geometry.coordinates.forEach(([lon, lat], i) => {
        const [x, y] = lonLatToXY(lon, lat, w, h);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();
    }
  }
}

function initFallbackCanvas() {
  const canvas = document.getElementById('fallback-canvas');
  canvas.addEventListener('mousedown', (e) => {
    state.cam.dragging = true;
    state.cam.lastX = e.clientX;
    state.cam.lastY = e.clientY;
    state.cam.moved = false;
  });
  window.addEventListener('mouseup', () => { state.cam.dragging = false; });
  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    if (state.cam.dragging) {
      const dx = e.clientX - state.cam.lastX, dy = e.clientY - state.cam.lastY;
      if (Math.hypot(dx, dy) > 2) state.cam.moved = true;
      state.cam.centerLon -= dx / state.cam.scale;
      state.cam.centerLat += dy / state.cam.scale;
      state.cam.lastX = e.clientX; state.cam.lastY = e.clientY;
      drawFallbackMap();
      return;
    }
    const [lon, lat] = xyToLonLat(mx, my, r.width, r.height);
    document.getElementById('map-coords').textContent = `WGS84: ${lat.toFixed(6)}, ${lon.toFixed(6)}`;
    const hit = state.parcelsFC.features.find((f) => pointInRing([lon, lat], f.geometry.coordinates[0]));
    const prev = state.hoveredNib;
    state.hoveredNib = hit ? hit.properties.nib : null;
    if (prev !== state.hoveredNib) drawFallbackMap();
    showPopup(hit ? { nib: hit.properties.nib, upin: hit.properties.upin, owner: hit.properties.owner_name, change: hit.properties.building_change_type, heritage: hit.properties.heritage_compliance } : null, mx, my);
  });
  canvas.addEventListener('click', (e) => {
    if (state.cam.moved) return;
    const r = canvas.getBoundingClientRect();
    const [lon, lat] = xyToLonLat(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    const hit = state.parcelsFC.features.find((f) => pointInRing([lon, lat], f.geometry.coordinates[0]));
    if (hit) selectParcel(hit.properties.nib);
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.cam.scale = Math.max(40000, Math.min(900000, state.cam.scale * (e.deltaY < 0 ? 1.15 : 0.87)));
    drawFallbackMap();
  }, { passive: false });
  window.addEventListener('resize', drawFallbackMap);
}

function showPopup(info, x, y) {
  const el = document.getElementById('map-popup');
  if (!info) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.style.left = Math.min(x + 14, el.parentElement.clientWidth - 250) + 'px';
  el.style.top = Math.max(10, y - 10) + 'px';
  el.innerHTML = `<strong>${info.nib}</strong><br/>${info.upin} · ${info.owner}<br/>Change: <b>${info.change}</b> · Heritage: <b>${info.heritage}</b>`;
}

/* ==================== UNIFIED INFO-ON-CLICK INSPECTOR ==================== */
async function selectParcel(nib) {
  state.selectedNib = nib;
  const { data } = await fetchJSON('/api/parcels/' + encodeURIComponent(nib));
  state.selectedDetail = data;
  renderInspector(data);
  if (state.useOL) state.olLayers.parcels.changed();
  else drawFallbackMap();
}

function badgeClass(status) {
  if (['PASS_C8', 'VERIFIED_DUAL_SIG', 'CLEAR', 'LUNAS', 'PASS', 'PERMITTED'].includes(status)) return 'tag-pass';
  if (['ESCALATED_C7', 'PENDING_GOV_SIG', 'MANDATORY_REVIEW', 'UNDER_AUDIT', 'WARN'].includes(status)) return 'tag-warn';
  return 'tag-fail';
}

function renderInspector(u, actionFeedback = '') {
  document.getElementById('inspector-empty').classList.add('hidden');
  const body = document.getElementById('inspector-body');
  body.classList.remove('hidden');

  const pending = u.pending_transfers && u.pending_transfers[0];
  const s4Checks = (u.anassa_s4?.checks || []).map((c) => `
    <div class="check-row">
      <span class="tag ${badgeClass(c.status)}">${c.status}</span>
      <strong>${c.dimension}</strong> — <span style="color:#cbd5e1">${c.detail}</span>
    </div>`).join('');

  const hzHtml = u.heritage_overlaps.length
    ? u.heritage_overlaps.map((o) => `
      <div class="check-row">
        <span class="tag ${badgeClass(o.compliance_flag)}">${o.compliance_flag}</span>
        <strong>${o.zone_code}</strong> (${o.overlap_area_m2} m²)<br/>
        <span style="color:#94a3b8">${o.restriction_rule}</span>
      </div>`).join('')
    : '<span style="color:#6ee7b7">CLEAR — No heritage or archeological overlap.</span>';

  const auditHtml = (u.audit_trail || []).slice().reverse().map((a) => `
    <div class="check-row mono">
      <b>#${a.block_index}</b> ${a.type} · ${shortHash(a.block_hash)}<br/>
      <span style="color:#94a3b8">${a.dual_sig_status} · ${a.anassa_s4_status}</span>
    </div>`).join('');

  body.innerHTML = `
    <div class="card">
      <h4><span>Legal &amp; Identity</span> <span class="tag ${badgeClass(u.cadastral_status === 'DISPUTED' ? 'WARN' : 'PASS')}">${u.cadastral_status}</span></h4>
      <div class="kv"><span>NIB</span><span class="mono">${u.nib}</span></div>
      <div class="kv"><span>UPIN (LADM)</span><span class="mono">${u.upin}</span></div>
      <div class="kv"><span>Owner</span><span>${u.owner_name}</span></div>
      <div class="kv"><span>Right / Cert</span><span>${u.jenis_hak} · ${u.no_sertifikat}</span></div>
      <div class="kv"><span>Admin Hierarchy</span><span>${u.nama_desa}, ${u.nama_kecamatan}</span></div>
      <div class="kv"><span>Area (Official / Geom)</span><span>${u.official_area_m2} / ${u.computed_area_m2} m²</span></div>
      <div class="kv"><span>Area Deviation</span><span style="color:#6ee7b7">${u.area_deviation_pct}%</span></div>
      ${u.is_invisible_boundary ? `<div class="check-row" style="color:#7dd3fc"><b>Invisible Boundary:</b> ${u.invisible_boundary_note}</div>` : ''}
    </div>

    <div class="card">
      <h4><span>Fiscal Cadastre (Tax)</span> <span class="tag ${badgeClass(u.status_bayar)}">${u.status_bayar}</span></h4>
      <div class="kv"><span>NOP</span><span class="mono">${u.nop}</span></div>
      <div class="kv"><span>NPWP</span><span class="mono">${u.npwp}</span></div>
      <div class="kv"><span>NJOP Land</span><span>${fmtIDR(u.njop_bumi_idr)}</span></div>
      <div class="kv"><span>NJOP Building</span><span>${fmtIDR(u.njop_bangunan_idr)}</span></div>
      <div class="kv"><span>PBB Tax Due</span><span>${fmtIDR(u.pbb_terutang_idr)}</span></div>
    </div>

    <div class="card">
      <h4><span>LADM &amp; AI Change</span> <span class="tag ${badgeClass(u.building_legality)}">${u.building_change_type}</span></h4>
      <div class="kv"><span>Source Type</span><span>${u.source_type}</span></div>
      <div class="kv"><span>dateDCP / Latest</span><span>${u.date_dcp} / ${u.date_other_source}</span></div>
      <div class="kv"><span>Positional RMSE</span><span>${u.positional_rmse_m} m</span></div>
      <div class="kv"><span>Legality / Method</span><span>${u.building_legality} · ${u.detection_method}</span></div>
      <div class="kv"><span>AI Confidence</span><span>${(u.ai_confidence * 100).toFixed(1)}%</span></div>
    </div>

    <div class="card">
      <h4><span>Heritage &amp; Archeological</span> <span class="tag ${badgeClass(u.heritage_compliance)}">${u.heritage_compliance}</span></h4>
      ${hzHtml}
    </div>

    <div class="card">
      <h4><span>ANASSA S4 Checkpoint</span> <span class="tag ${badgeClass(u.anassa_s4_status)}">${u.anassa_s4_status}</span></h4>
      <div style="font-size:11px;color:#94a3b8;margin-bottom:5px">${u.anassa_s4?.routing || ''}</div>
      ${s4Checks}
      <button class="btn-secondary" onclick="rerunS4('${u.nib}')">Re-run S4 Validation vs C8</button>
    </div>

    <div class="card">
      <h4><span>Dual-Sig PoW Blockchain</span> <span class="tag ${badgeClass(u.dual_sig_status)}">${u.dual_sig_status}</span></h4>
      <div class="kv"><span>Block / Nonce</span><span class="mono">#${u.latest_tx?.block_index ?? '—'} (nonce ${u.latest_tx?.nonce ?? '—'})</span></div>
      <div class="kv"><span>Block Hash</span><span class="mono">${shortHash(u.latest_tx?.block_hash)}</span></div>
      <div class="kv"><span>Deed SHA-256</span><span class="mono">${shortHash(u.latest_tx?.sha256_deed)}</span></div>
      <div class="kv"><span>Survey SHA-256</span><span class="mono">${shortHash(u.latest_tx?.sha256_survey)}</span></div>
      ${pending ? `
        <div class="action-msg" style="border-color:#f59e0b;color:#fde68a">
          Pending Transfer <b>${pending.transferId}</b> → ${pending.toOwnerName} (Owner signed; awaiting Gov Verifier)
        </div>
        <button class="btn-danger" onclick="commitTransfer('${pending.transferId}', false)">Test Unilateral Commit (Should Reject)</button>
        <button class="btn-primary" onclick="commitTransfer('${pending.transferId}', true)">Gov Verifier Sign &amp; Mine PoW Block</button>
      ` : `
        <button class="btn-warn" onclick="proposeTransfer('${u.nib}')">Propose Title Transfer (Owner Sign)</button>
      `}
      ${actionFeedback ? `<div class="action-msg">${actionFeedback}</div>` : ''}
      <div style="margin-top:8px;font-size:10.5px;color:#94a3b8;font-weight:700">IMMUTABLE AUDIT TRAIL</div>
      ${auditHtml}
    </div>
  `;
}

window.rerunS4 = async (nib) => {
  const { data } = await fetchJSON('/api/anassa/validate', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nib }),
  });
  await loadAllLayers();
  const detail = await fetchJSON('/api/parcels/' + encodeURIComponent(nib));
  renderInspector(detail.data, `S4 re-run complete: ${data.decision} (${data.routing})`);
};

window.proposeTransfer = async (nib) => {
  const { ok, data } = await fetchJSON('/api/blockchain/propose-transfer', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nib, to_owner_name: 'Nadia Kartika (Buyer)', to_owner_wallet: '0xBUYER_9921_WALLET_ID' }),
  });
  const detail = await fetchJSON('/api/parcels/' + encodeURIComponent(nib));
  renderInspector(detail.data, ok ? `Transfer proposed: ${data.transfer.transferId} (Dual-sig pending)` : `Error: ${data.error}`);
};

window.commitTransfer = async (transferId, approveAsVerifier) => {
  const { ok, data } = await fetchJSON('/api/blockchain/commit-transfer', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transfer_id: transferId, approve_as_verifier: approveAsVerifier }),
  });
  await loadAllLayers();
  const detail = await fetchJSON('/api/parcels/' + encodeURIComponent(state.selectedNib));
  const msg = ok
    ? `Committed Dual-Sig Block #${data.block.index} in ${data.block.miningTimeMs}ms!\nHash: ${shortHash(data.block.hash)}`
    : `REJECTED (403): ${data.error}`;
  renderInspector(detail.data, msg);
};

/* ==================== MODALS: CRS, PHASE 6 TESTS, DSR ==================== */
function openModal(title, html) {
  document.getElementById('modal-title').textContent = title;
  document.getElementById('modal-content').innerHTML = html;
  document.getElementById('modal-overlay').classList.remove('hidden');
}

document.getElementById('modal-close').onclick = () => document.getElementById('modal-overlay').classList.add('hidden');

document.getElementById('btn-crs').onclick = () => {
  openModal('Bidirectional Coordinate Converter (Phase 1)', `
    <div class="grid-2">
      <div><label class="field-label">From CRS</label>
        <select id="crs-from">
          <option value="EPSG:4326">WGS84 (EPSG:4326)</option>
          <option value="EPSG:23835">DGN95 TM-3° 49.1 (EPSG:23835)</option>
          <option value="EPSG:3844">Stereo70 Romania (EPSG:3844)</option>
          <option value="EPSG:3826">TWD97 Taiwan (EPSG:3826)</option>
        </select>
      </div>
      <div><label class="field-label">To CRS</label>
        <select id="crs-to">
          <option value="EPSG:23835">DGN95 TM-3° 49.1 (EPSG:23835)</option>
          <option value="EPSG:4326">WGS84 (EPSG:4326)</option>
          <option value="EPSG:3844">Stereo70 Romania (EPSG:3844)</option>
          <option value="EPSG:3826">TWD97 Taiwan (EPSG:3826)</option>
        </select>
      </div>
      <div><label class="field-label">X / Longitude</label><input id="crs-x" type="number" step="0.000001" value="110.35820" /></div>
      <div><label class="field-label">Y / Latitude</label><input id="crs-y" type="number" step="0.000001" value="-7.80980" /></div>
    </div>
    <button class="btn-primary" onclick="runCrsConvert()">Transform Coordinate &amp; Check Round-Trip Error</button>
    <pre class="code" id="crs-out" style="margin-top:10px">Click Transform to verify bidirectional projection accuracy.</pre>
  `);
};

window.runCrsConvert = async () => {
  const { data } = await fetchJSON('/api/crs/transform', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      x: Number(document.getElementById('crs-x').value),
      y: Number(document.getElementById('crs-y').value),
      from_crs: document.getElementById('crs-from').value,
      to_crs: document.getElementById('crs-to').value,
    }),
  });
  document.getElementById('crs-out').textContent = JSON.stringify(data, null, 2);
};

document.getElementById('btn-tests').onclick = async () => {
  openModal('Phase 6: Live ACID, Area Fidelity & Latency Tests', '<p>Running database &amp; spatial benchmark suite…</p>');
  const { data } = await fetchJSON('/api/testing/run-acid');
  document.getElementById('modal-content').innerHTML = `<pre class="code">${JSON.stringify(data, null, 2)}</pre>`;
};

document.getElementById('btn-dsr').onclick = async () => {
  const { data } = await fetchJSON('/api/testing/dsr');
  openModal('Phase 6: DSR Pilot & Usability Evaluation', `
    <div class="kv"><span>Methodology</span><span>${data.methodology}</span></div>
    <div class="kv"><span>Overall Usability Score</span><span style="color:#6ee7b7">${data.overall_score_pct}% (${data.rating})</span></div>
    <div class="kv"><span>Participants</span><span>${data.participants.map((p) => `${p.count} ${p.group}`).join(' · ')}</span></div>
    <div class="kv"><span>Target LCP (2,000 parcels)</span><span>${data.web_performance.lcp_target_range_s}</span></div>
    <pre class="code" style="margin-top:10px">${JSON.stringify(data.criteria_scores, null, 2)}</pre>
  `);
};

/* ==================== EVENT WIRING ==================== */
function bindUI() {
  ['filter-heritage', 'filter-change', 'filter-s4', 'filter-invisible'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadAllLayers);
  });
  let timer;
  document.getElementById('filter-search').addEventListener('input', () => {
    clearTimeout(timer); timer = setTimeout(loadAllLayers, 180);
  });
  ['layer-parcels', 'layer-buildings', 'layer-heritage', 'layer-invisible'].forEach((id) => {
    document.getElementById(id).addEventListener('change', () => {
      if (state.useOL) syncOLLayers(); else drawFallbackMap();
    });
  });
  document.getElementById('btn-reset-filters').onclick = () => {
    document.getElementById('filter-heritage').value = 'ALL';
    document.getElementById('filter-change').value = 'ALL';
    document.getElementById('filter-s4').value = 'ALL';
    document.getElementById('filter-invisible').checked = false;
    document.getElementById('filter-search').value = '';
    loadAllLayers();
  };
  document.getElementById('btn-zoom-in').onclick = () => {
    if (state.useOL) state.olMap.getView().setZoom(state.olMap.getView().getZoom() + 1);
    else { state.cam.scale = Math.min(900000, state.cam.scale * 1.25); drawFallbackMap(); }
  };
  document.getElementById('btn-zoom-out').onclick = () => {
    if (state.useOL) state.olMap.getView().setZoom(state.olMap.getView().getZoom() - 1);
    else { state.cam.scale = Math.max(40000, state.cam.scale * 0.8); drawFallbackMap(); }
  };
  document.getElementById('btn-zoom-fit').onclick = () => {
    if (state.useOL) { state.olMap.getView().setCenter(ol.proj.fromLonLat([110.3601, -7.80945])); state.olMap.getView().setZoom(17); }
    else { state.cam.centerLon = 110.3601; state.cam.centerLat = -7.80945; state.cam.scale = 185000; drawFallbackMap(); }
  };
}

// Track LCP via PerformanceObserver
try {
  new PerformanceObserver((list) => {
    const entries = list.getEntries();
    const last = entries[entries.length - 1];
    if (last) document.getElementById('metric-lcp').textContent = `LCP: ${(last.startTime / 1000).toFixed(2)}s`;
  }).observe({ type: 'largest-contentful-paint', buffered: true });
} catch {
  document.getElementById('metric-lcp').textContent = 'LCP: ready';
}

window.addEventListener('DOMContentLoaded', async () => {
  initOpenLayers();
  bindUI();
  await loadAllLayers();
  // Auto-select first parcel showcasing NEW_BUILD + Heritage + Dual-Sig PoW
  if (state.parcelsFC.features.length) {
    selectParcel(state.parcelsFC.features[0].properties.nib);
  }
});
