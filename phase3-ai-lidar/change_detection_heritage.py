"""
Phase 3: Multi-Epoch VHR Change Detection & Heritage Compliance Screening
-------------------------------------------------------------------------
- Compares VHR RGB+NIR epochs using pixel-based NDVI/radiometric differencing
  and object-level heuristics to emit ISO 19152 RS_Changed_Building records.
- Screens parcel bounding boxes/polygons against Heritage Core, Archeological Risk,
  and Protection Buffer zones.
"""

from __future__ import annotations
import json
from typing import Dict, List


def compute_ndvi(red: float, nir: float) -> float:
    denom = nir + red
    return (nir - red) / denom if denom != 0 else 0.0


def classify_change(epoch_before: Dict[str, float], epoch_after: Dict[str, float]) -> dict:
    """
    Compares two VHR object signatures (R, G, B, NIR, height_m).
    Outputs RS_Changed_Building change_type + confidence score.
    """
    ndvi_before = compute_ndvi(epoch_before["red"], epoch_before["nir"])
    ndvi_after = compute_ndvi(epoch_after["red"], epoch_after["nir"])
    dh = epoch_after["height_m"] - epoch_before["height_m"]
    spectral_diff = sum(abs(epoch_after[b] - epoch_before[b]) for b in ("red", "green", "blue", "nir")) / 4.0

    if dh >= 2.2 and epoch_before["height_m"] < 1.5:
        return {
            "change_type": "NEW_BUILD",
            "confidence_score": round(min(0.98, 0.72 + spectral_diff * 0.6), 4),
            "delta_height_m": round(dh, 2),
            "delta_ndvi": round(ndvi_after - ndvi_before, 4),
        }
    if dh <= -2.2:
        return {
            "change_type": "DEMOLISHED",
            "confidence_score": round(min(0.97, 0.70 + spectral_diff * 0.55), 4),
            "delta_height_m": round(dh, 2),
            "delta_ndvi": round(ndvi_after - ndvi_before, 4),
        }
    if abs(dh) >= 1.2 or spectral_diff >= 0.14:
        return {
            "change_type": "MODIFIED",
            "confidence_score": round(min(0.95, 0.65 + spectral_diff * 0.5), 4),
            "delta_height_m": round(dh, 2),
            "delta_ndvi": round(ndvi_after - ndvi_before, 4),
        }
    return {
        "change_type": "UNCHANGED",
        "confidence_score": round(max(0.80, 0.96 - spectral_diff), 4),
        "delta_height_m": round(dh, 2),
        "delta_ndvi": round(ndvi_after - ndvi_before, 4),
    }


def bbox_intersects(a: List[float], b: List[float]) -> bool:
    return not (a[2] < b[0] or a[0] > b[2] or a[3] < b[1] or a[1] > b[3])


def check_heritage_compliance(parcel_bbox: List[float], heritage_zones: List[dict]) -> dict:
    overlaps = []
    for z in heritage_zones:
        if bbox_intersects(parcel_bbox, z["bbox"]):
            flag = "RESTRICTED_BUILD" if z["zone_type"] in ("HERITAGE_CORE", "ARCHEOLOGICAL_RISK") else "MANDATORY_REVIEW"
            overlaps.append({"zone_code": z["zone_code"], "zone_type": z["zone_type"], "compliance_flag": flag})
    status = "CLEAR"
    if any(o["compliance_flag"] == "RESTRICTED_BUILD" for o in overlaps):
        status = "RESTRICTED_BUILD"
    elif overlaps:
        status = "MANDATORY_REVIEW"
    return {"heritage_compliance": status, "overlaps": overlaps}


def run_demo() -> dict:
    samples = [
        ("UPIN-YOG-00101", {"red": 0.18, "green": 0.25, "blue": 0.12, "nir": 0.58, "height_m": 0.2},
                           {"red": 0.42, "green": 0.36, "blue": 0.33, "nir": 0.29, "height_m": 6.4}),
        ("UPIN-YOG-00104", {"red": 0.41, "green": 0.35, "blue": 0.31, "nir": 0.30, "height_m": 4.2},
                           {"red": 0.49, "green": 0.43, "blue": 0.38, "nir": 0.31, "height_m": 7.1}),
        ("UPIN-YOG-00109", {"red": 0.44, "green": 0.37, "blue": 0.35, "nir": 0.28, "height_m": 5.5},
                           {"red": 0.22, "green": 0.24, "blue": 0.19, "nir": 0.41, "height_m": 0.3}),
    ]
    zones = [
        {"zone_code": "HZ-TS-CORE", "zone_type": "HERITAGE_CORE", "bbox": [110.3578, -7.8105, 110.3602, -7.8087]},
        {"zone_code": "HZ-KR-ARCH", "zone_type": "ARCHEOLOGICAL_RISK", "bbox": [110.3602, -7.8108, 110.3624, -7.8082]},
    ]
    return {
        "rs_changed_buildings": [{"upin": u, **classify_change(b, a)} for u, b, a in samples],
        "heritage_check_sample": check_heritage_compliance([110.3581, -7.8099, 110.3583, -7.8097], zones),
    }


if __name__ == "__main__":
    print(json.dumps(run_demo(), indent=2))
