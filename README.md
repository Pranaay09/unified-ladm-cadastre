# Unified Legal & Fiscal LADM Cadastre — Design Evidence Prototype

End-to-end, runnable 6-phase prototype combining **PostgreSQL/PostGIS + ISO 19152 LADM**, **Multimodal UAV/LiDAR + IGiS QPAD Field Sync**, **Deep Learning & Change Detection**, **Dual-Signature Proof-of-Work Blockchain + ANASSA S4 Checkpoint**, **Extended OpenLayers/Tailwind WebGIS**, and **Phase 6 Verification & DSR Usability Evaluation**.

Runs immediately with **zero external npm or pip installations required** (pure Node.js built-ins + pure Python stdlib fallbacks), while shipping full production-ready **PostgreSQL/PostGIS SQL**, **Docker Compose**, **Solidity smart contract**, and **PyTorch/Rasterio/GDAL** implementations.

## Architecture & Phase Mapping

| Phase | Folder | Key Artifacts |
|---|---|---|
| **1. Spatial DB & LADM Schema** | `phase1-database/` | `schema.sql` (`Bidang Tanah`, `Pemilik`, `Orang`, `Wajib Pajak`, Admin hierarchy, `LA_SpatialUnit`, `RS_Parcel`, `RS_Changed_Building`, heritage trigger, unified view), `coordinate_transforms.sql` (`EPSG:23835`, `3844`, `3826` ↔ `WGS84`), `seed.sql`, `acid_tests.sql` |
| **2. Multimodal Acquisition & Field Sync** | `phase2-acquisition/` | `flight_plan_config.json` (UAV 0.02–0.25m GSD, GCPs, VHR RGB+NIR, Airborne/Handheld LiDAR), `field_sync_schema.json`, `mobile_field_sync_client.html` (IGiS QPAD offline-ready invisible boundary sync) |
| **3. AI Feature Extraction & LiDAR** | `phase3-ai-lidar/` | `unet_boundary_extractor.py` (U-Net/ENVINet5 4-band RGB+DSM + augmentation + tile merge), `lidar_refinement.py` (0.3m raster Prewitt/PCA + handheld SLAM/angle ≤70°/dist ≤50m filter), `change_detection_heritage.py` (NDVI/object change detection + heritage check) |
| **4. Cryptographic & Agentic Verification** | `phase4-blockchain-anassa/` | `contracts/DualSigCadastre.sol` (Solidity dual-signature contract), `pow_ledger.js` (runnable SHA-256 PoW blockchain + off-chain store + unilateral rejection), `anassa_s4_checkpoint.js` (6-dimension S4 validation → C8 pass or C7 escalation) |
| **5. Extended WebGIS Visualization** | `phase5-webgis/` | `server/` (HTTP GeoJSON API, CRS transformer, ACID spatial DB engine, field sync, dual-sig & S4 APIs), `public/` (OpenLayers 9 + Tailwind UI with offline Canvas GeoJSON fallback, unified Info-on-Click panel, layer toggles, filters, audit trail) |
| **6. Testing, Accuracy & DSR Pilot** | `phase6-testing/` | `run_acid_and_fidelity_tests.js` (NOT NULL rollback, FK rejection, ~0.0096% area fidelity, ~51.78 ms latency), `accuracy_assessment.py` (Precision/Recall/F1/IoU/Kappa, RMSE & NMAD < 15 cm), `dsr_usability_survey.json` (83.57% "Very Good" target), `verification_report.js` |

## Quick Start

### 1. Run the Extended WebGIS Portal
```powershell
npm start
```
Open:
- WebGIS Portal: `http://127.0.0.1:3000`
- IGiS QPAD Mobile Field Sync: `http://127.0.0.1:3000/field-sync`

*(When PostgreSQL/PostGIS and Docker are available, run `docker compose up --build` to launch the production PostGIS database alongside the WebGIS server.)*

### 2. Run Verification & Accuracy Suites
```powershell
npm test                   # All Phase 1, 2, 4, 5, 6 automated checks
npm run test:acid          # ACID rollback, FK rejection, area fidelity, 2,000-parcel latency
npm run test:metrics       # Python Precision/Recall/F1/IoU/Kappa & LiDAR RMSE/NMAD
python phase3-ai-lidar/unet_boundary_extractor.py
python phase3-ai-lidar/lidar_refinement.py
python phase3-ai-lidar/change_detection_heritage.py
```

## Notes
- `phase6-testing/dsr_usability_survey.json` stores the **benchmark rubric & pilot template** reflecting the target metrics (83.57% "Very Good" usability, 2–4.5 s LCP for ~2,000 parcels) — replace with collected participant scores during your live pilot.
- Production Python dependencies (`torch`, `rasterio`, `gdal`, `numpy`, `scipy`) are listed in `phase3-ai-lidar/requirements.txt`.
