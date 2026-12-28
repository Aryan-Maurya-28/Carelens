"""Inference & SHAP explainability engine for CareLens AI."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from app.clinical_metadata import (
    DISEASES,
    DISCLAIMER,
    classify_risk_tier,
    format_feature_value,
    get_feature_map,
)

ARTIFACTS_DIR = Path(__file__).resolve().parent.parent / "artifacts"


class ModelRegistry:
    """Loads persisted disease bundles and metrics once at application startup."""

    def __init__(self, artifacts_dir: Path = ARTIFACTS_DIR) -> None:
        self.artifacts_dir = artifacts_dir
        self.bundles: dict[str, dict[str, Any]] = {}
        self.metrics: dict[str, Any] = {}

    def load(self) -> None:
        for disease_id in DISEASES:
            bundle_path = self.artifacts_dir / f"{disease_id}_bundle.joblib"
            if not bundle_path.exists():
                raise FileNotFoundError(
                    f"Missing model artifact: {bundle_path}. Run `python -m ml.train_models` first."
                )
            self.bundles[disease_id] = joblib.load(bundle_path)

        metrics_path = self.artifacts_dir / "metrics.json"
        if metrics_path.exists():
            self.metrics = json.loads(metrics_path.read_text(encoding="utf-8"))

    def is_ready(self) -> bool:
        return all(d in self.bundles for d in DISEASES)

    def _compute_shap_vector(self, bundle: dict[str, Any], df_row: pd.DataFrame) -> tuple[np.ndarray, float, str]:
        model_key = bundle["best_model_key"]
        explainer = bundle["explainer"]
        model = bundle["model"]

        if model_key == "logistic_regression":
            scaler = model.named_steps["scaler"]
            X_scaled = scaler.transform(df_row)
            raw = explainer.shap_values(X_scaled)
            vec = np.asarray(raw).ravel()
            base = float(np.atleast_1d(explainer.expected_value).ravel()[0])
            return vec, base, "log_odds"

        raw = explainer.shap_values(df_row)
        if isinstance(raw, list):
            vec = np.asarray(raw[1]).ravel()
            base = float(np.atleast_1d(explainer.expected_value).ravel()[-1])
            space = "probability"
        elif np.asarray(raw).ndim == 3:
            vec = np.asarray(raw)[0, :, 1].ravel()
            base = float(np.atleast_1d(explainer.expected_value).ravel()[-1])
            space = "probability"
        else:
            vec = np.asarray(raw).ravel()
            base = float(np.atleast_1d(explainer.expected_value).ravel()[0])
            space = "log_odds"
        return vec, base, space

    def predict(
        self,
        disease_id: str,
        validated_features: dict[str, Any],
        patient_label: str = "Walk-in Screening",
    ) -> dict[str, Any]:
        bundle = self.bundles[disease_id]
        meta = DISEASES[disease_id]
        fmap = get_feature_map(disease_id)
        feature_names: list[str] = bundle["feature_names"]

        row_data = {name: float(validated_features[name]) for name in feature_names}
        df_row = pd.DataFrame([row_data], columns=feature_names)

        prob = float(bundle["model"].predict_proba(df_row)[0, 1])
        prob = float(np.clip(prob, 0.0001, 0.9999))
        tier = classify_risk_tier(prob)

        shap_vec, base_value, space = self._compute_shap_vector(bundle, df_row)
        stats = bundle["feature_stats"]

        contributions: list[dict[str, Any]] = []
        for idx, name in enumerate(feature_names):
            feat = fmap[name]
            val = float(row_data[name])
            s_val = float(shap_vec[idx])
            if s_val > 0.005:
                direction = "increases_risk"
            elif s_val < -0.005:
                direction = "decreases_risk"
            else:
                direction = "neutral"

            contributions.append({
                "feature": name,
                "label": feat["label"],
                "value": val,
                "display_value": format_feature_value(feat, val),
                "normal_range": feat["normal_range"],
                "shap_value": round(s_val, 4),
                "abs_shap": round(abs(s_val), 4),
                "direction": direction,
                "cohort_median": float(stats[name]["median"]),
                "modifiable": bool(feat.get("modifiable", False)),
            })

        contributions.sort(key=lambda item: item["abs_shap"], reverse=True)

        top_risk = [
            f"{c['label']} ({c['display_value']})"
            for c in contributions
            if c["direction"] == "increases_risk"
        ][:3]
        protective = [
            f"{c['label']} ({c['display_value']})"
            for c in contributions
            if c["direction"] == "decreases_risk"
        ][:3]

        prediction_label = (
            "Elevated Risk Detected" if prob >= 0.50 else "Below Clinical Threshold"
        )

        return {
            "assessment_id": None,
            "disease_id": disease_id,
            "disease_name": meta["name"],
            "model_name": bundle["best_model_name"],
            "probability": round(prob, 4),
            "probability_pct": round(prob * 100.0, 1),
            "baseline_probability_pct": round(float(bundle["baseline_probability"]) * 100.0, 1),
            "risk_tier": tier["tier"],
            "risk_color": tier["color"],
            "tier_summary": tier["summary"],
            "prediction_label": prediction_label,
            "explanation_space": space,
            "base_value": round(base_value, 4),
            "shap_sum": round(float(shap_vec.sum()), 4),
            "contributions": contributions,
            "top_risk_drivers": top_risk,
            "protective_factors": protective,
            "guidance": meta["guidance"][tier["tier"]],
            "disclaimer": DISCLAIMER,
            "patient_label": patient_label.strip() or "Walk-in Screening",
            "created_at": None,
            "features": validated_features,
        }

    def simulate(
        self,
        disease_id: str,
        original_features: dict[str, Any],
        simulated_features: dict[str, Any],
    ) -> dict[str, Any]:
        orig = self.predict(disease_id, original_features, patient_label="Baseline")
        sim = self.predict(disease_id, simulated_features, patient_label="What-If")
        fmap = get_feature_map(disease_id)

        changed: list[dict[str, Any]] = []
        for name, feat in fmap.items():
            ov = float(original_features[name])
            sv = float(simulated_features[name])
            if abs(sv - ov) > 1e-6:
                changed.append({
                    "feature": name,
                    "label": feat["label"],
                    "from_value": format_feature_value(feat, ov),
                    "to_value": format_feature_value(feat, sv),
                })

        return {
            "disease_id": disease_id,
            "original_probability_pct": orig["probability_pct"],
            "simulated_probability_pct": sim["probability_pct"],
            "delta_pct": round(sim["probability_pct"] - orig["probability_pct"], 1),
            "original_risk_tier": orig["risk_tier"],
            "simulated_risk_tier": sim["risk_tier"],
            "simulated_risk_color": sim["risk_color"],
            "explanation_space": sim["explanation_space"],
            "changed_features": changed,
            "contributions": sim["contributions"],
        }
