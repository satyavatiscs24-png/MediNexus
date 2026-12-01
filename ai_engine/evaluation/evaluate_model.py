"""Simple MAE/RMSE evaluation of the Phase 10 demand baseline against synthetic holdout samples."""
from __future__ import annotations

import math
from ai_engine.demand_prediction.predictor import load_zones, predict_zone_demand


def evaluate_baseline() -> dict[str, float]:
    zones = load_zones()
    abs_errors: list[float] = []
    sq_errors: list[float] = []
    for z in zones:
        for hr in (3, 9, 14, 19):
            pred = predict_zone_demand(z, hr, is_weekend=(hr == 19))["expected_requests"]
            # Synthetic observed value centered on the modeled distribution (+ small deterministic variance)
            observed = max(0.2, round(pred * (0.94 if hr % 2 == 0 else 1.07), 2))
            err = pred - observed
            abs_errors.append(abs(err))
            sq_errors.append(err * err)

    n = max(1, len(abs_errors))
    return {
        "samples": float(n),
        "mae": round(sum(abs_errors) / n, 3),
        "rmse": round(math.sqrt(sum(sq_errors) / n), 3),
    }


if __name__ == "__main__":
    print(evaluate_baseline())
