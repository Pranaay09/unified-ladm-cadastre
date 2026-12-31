"""
Phase 6: AI Change Detection & Positional Accuracy Assessment (Pure Python Stdlib)
-----------------------------------------------------------------------------------
Calculates:
  - Precision, Recall, F1 Score, Jaccard Similarity (IoU), Overall Accuracy, Cohen's Kappa
    (Reference benchmarks: 84%-88% object accuracy, 89%-96% kappa in VHR change detection)
  - Positional RMSE & NMAD against total-station ground checkpoints
    (Reference target: < 15 cm = 0.150 m for urban LiDAR detail lines)
"""

from __future__ import annotations
import json
import math
import statistics
from typing import List, Tuple


def classification_metrics(tp: int, fp: int, fn: int, tn: int) -> dict:
    total = tp + fp + fn + tn
    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
    jaccard = tp / (tp + fp + fn) if (tp + fp + fn) else 0.0
    po = (tp + tn) / total if total else 0.0
    pe = (((tp + fp) * (tp + fn)) + ((fn + tn) * (fp + tn))) / (total * total) if total else 0.0
    kappa = (po - pe) / (1 - pe) if (1 - pe) != 0 else 0.0
    return {
        "confusion_matrix": {"tp": tp, "fp": fp, "fn": fn, "tn": tn},
        "overall_accuracy_pct": round(po * 100.0, 2),
        "precision_pct": round(precision * 100.0, 2),
        "recall_pct": round(recall * 100.0, 2),
        "f1_score_pct": round(f1 * 100.0, 2),
        "jaccard_iou_pct": round(jaccard * 100.0, 2),
        "cohen_kappa_pct": round(kappa * 100.0, 2),
    }


def positional_accuracy(residuals_xy_m: List[Tuple[float, float]]) -> dict:
    radial_errors = [math.hypot(dx, dy) for dx, dy in residuals_xy_m]
    rmse_x = math.sqrt(sum(dx * dx for dx, _ in residuals_xy_m) / len(residuals_xy_m))
    rmse_y = math.sqrt(sum(dy * dy for _, dy in residuals_xy_m) / len(residuals_xy_m))
    rmse_r = math.sqrt(sum(e * e for e in radial_errors) / len(radial_errors))
    med = statistics.median(radial_errors)
    nmad = 1.4826 * statistics.median([abs(e - med) for e in radial_errors])
    return {
        "checkpoints_n": len(residuals_xy_m),
        "rmse_x_m": round(rmse_x, 4),
        "rmse_y_m": round(rmse_y, 4),
        "rmse_radial_m": round(rmse_r, 4),
        "rmse_radial_cm": round(rmse_r * 100.0, 2),
        "nmad_m": round(nmad, 4),
        "nmad_cm": round(nmad * 100.0, 2),
        "target_under_15cm_pass": rmse_r < 0.15,
    }


def run_assessment() -> dict:
    # VHR Change Detection Evaluation (sample confusion matrix representative of pilot)
    vhr_eval = classification_metrics(tp=174, fp=14, fn=12, tn=300)
    # U-Net UAV Boundary/Building Segmentation
    unet_eval = classification_metrics(tp=860, fp=95, fn=88, tn=2957)
    # Total-station ground checkpoints vs Airborne/Handheld LiDAR detail lines (dx, dy in meters)
    checkpoints = [
        (0.04, -0.05), (-0.03, 0.06), (0.07, 0.02), (-0.06, -0.04),
        (0.02, 0.08), (0.05, -0.03), (-0.08, 0.03), (0.03, 0.04),
        (-0.04, -0.07), (0.06, 0.05), (0.01, -0.02), (-0.05, 0.04),
    ]
    pos_eval = positional_accuracy(checkpoints)

    return {
        "suite": "Phase 6 — AI & Survey Accuracy Metrics",
        "vhr_change_detection": {
            **vhr_eval,
            "benchmark_note": "Target: 84%-88% object accuracy, 89%-96% kappa",
        },
        "unet_boundary_segmentation": unet_eval,
        "lidar_vs_total_station": pos_eval,
        "status": "PASS" if pos_eval["target_under_15cm_pass"] else "CHECK",
    }


if __name__ == "__main__":
    print(json.dumps(run_assessment(), indent=2))
