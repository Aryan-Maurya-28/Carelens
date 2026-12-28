"""Train, evaluate, compare, and persist ML models + SHAP explainers for all diseases."""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import shap
from sklearn.calibration import calibration_curve
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBClassifier

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.clinical_metadata import DISEASES  # noqa: E402
from ml.generate_data import DATA_DIR, generate_all  # noqa: E402

ARTIFACTS_DIR = ROOT_DIR / "artifacts"


def _downsample_curve(x: np.ndarray, y: np.ndarray, max_points: int = 48) -> list[dict[str, float]]:
    if len(x) <= max_points:
        idx = np.arange(len(x))
    else:
        idx = np.unique(np.linspace(0, len(x) - 1, max_points).round().astype(int))
    return [{"x": round(float(x[i]), 4), "y": round(float(y[i]), 4)} for i in idx]


def _build_candidates(random_state: int = 42) -> dict[str, tuple[str, Any]]:
    return {
        "logistic_regression": (
            "Logistic Regression",
            Pipeline([
                ("scaler", StandardScaler()),
                ("clf", LogisticRegression(max_iter=1000, alpha=1.25, random_state=random_state)),
            ]),
        ),
        "random_forest": (
            "Random Forest",
            RandomForestClassifier(
                n_estimators=220,
                max_depth=10,
                min_samples_leaf=4,
                random_state=random_state,
                n_jobs=-1,
            ),
        ),
        "xgboost": (
            "XGBoost",
            XGBClassifier(
                n_estimators=180,
                max_depth=4,
                learning_rate=0.055,
                subsample=0.85,
                colsample_bytree=0.85,
                reg_lambda=1.5,
                eval_metric="logloss",
                random_state=random_state,
                n_jobs=4,
            ),
        ),
    }


def _extract_shap_values(
    model_key: str,
    model: Any,
    X_background: pd.DataFrame,
    X_eval: pd.DataFrame,
) -> tuple[Any, np.ndarray, float]:
    """Create explainer and return (explainer, shap_values_pos_class, base_value)."""
    if model_key == "logistic_regression":
        scaler = model.named_steps["scaler"]
        clf = model.named_steps["clf"]
        X_bg_scaled = scaler.transform(X_background)
        X_ev_scaled = scaler.transform(X_eval)
        explainer = shap.LinearExplainer(clf, X_bg_scaled)
        raw = explainer.shap_values(X_ev_scaled)
        base = float(np.atleast_1d(explainer.expected_value).ravel()[0])
        return explainer, np.asarray(raw), base

    explainer = shap.TreeExplainer(model)
    raw = explainer.shap_values(X_eval)
    if isinstance(raw, list):
        sv = np.asarray(raw[1])
        base = float(np.atleast_1d(explainer.expected_value).ravel()[-1])
    elif np.asarray(raw).ndim == 3:
        sv = np.asarray(raw)[:, :, 1]
        base = float(np.atleast_1d(explainer.expected_value).ravel()[-1])
    else:
        sv = np.asarray(raw)
        base = float(np.atleast_1d(explainer.expected_value).ravel()[0])
    return explainer, sv, base


def train_disease(disease_id: str) -> dict[str, Any]:
    meta = DISEASES[disease_id]
    feature_names = [f["name"] for f in meta["features"]]
    feature_labels = {f["name"]: f["label"] for f in meta["features"]}

    csv_path = DATA_DIR / f"{disease_id}.csv"
    df = pd.read_csv(csv_path)

    X = df[feature_names]
    y = df["target"].astype(int)

    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.20, stratify=y, random_state=42
    )

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    candidates = _build_candidates()

    results: dict[str, dict[str, Any]] = {}
    fitted_models: dict[str, Any] = {}

    for key, (display_name, estimator) in candidates.items():
        cv_scores = cross_val_score(estimator, X_train, y_train, cv=cv, scoring="roc_auc", n_jobs=1)
        estimator.fit(X_train, y_train)
        fitted_models[key] = estimator

        y_prob = estimator.predict_proba(X_test)[:, 1]
        y_pred = (y_prob >= 0.5).astype(int)

        fpr, tpr, _ = roc_curve(y_test, y_prob)
        prec_curve, rec_curve, _ = precision_recall_curve(y_test, y_prob)
        frac_pos, mean_pred = calibration_curve(y_test, y_prob, n_bins=8, strategy="uniform")
        cm = confusion_matrix(y_test, y_pred)

        results[key] = {
            "model_key": key,
            "model_name": display_name,
            "cv_roc_auc_mean": round(float(cv_scores.mean()), 4),
            "cv_roc_auc_std": round(float(cv_scores.std()), 4),
            "roc_auc": round(float(roc_auc_score(y_test, y_prob)), 4),
            "pr_auc": round(float(average_precision_score(y_test, y_prob)), 4),
            "accuracy": round(float(accuracy_score(y_test, y_pred)), 4),
            "precision": round(float(precision_score(y_test, y_pred, zero_division=0)), 4),
            "recall": round(float(recall_score(y_test, y_pred, zero_division=0)), 4),
            "f1": round(float(f1_score(y_test, y_pred, zero_division=0)), 4),
            "brier": round(float(brier_score_loss(y_test, y_prob)), 4),
            "confusion_matrix": {
                "tn": int(cm[0, 0]),
                "fp": int(cm[0, 1]),
                "fn": int(cm[1, 0]),
                "tp": int(cm[1, 1]),
            },
            "roc_curve": _downsample_curve(fpr, tpr),
            "pr_curve": _downsample_curve(rec_curve[::-1], prec_curve[::-1]),
            "calibration_curve": [
                {"predicted": round(float(mp), 4), "observed": round(float(fp), 4)}
                for mp, fp in zip(mean_pred, frac_pos)
            ],
        }

    # Select champion by CV ROC-AUC with test ROC-AUC tiebreaker
    best_key = max(
        results.keys(),
        key=lambda k: (results[k]["cv_roc_auc_mean"], results[k]["roc_auc"]),
    )
    best_model = fitted_models[best_key]

    bg_sample = X_train.sample(min(250, len(X_train)), random_state=42)
    explainer, shap_values, base_value = _extract_shap_values(best_key, best_model, bg_sample, X_test)

    mean_abs_shap = np.abs(shap_values).mean(axis=0)
    total_shap = float(mean_abs_shap.sum()) or 1.0
    global_importance = sorted(
        [
            {
                "feature": name,
                "label": feature_labels[name],
                "importance": round(float(val), 4),
                "relative_pct": round(float(val / total_shap * 100.0), 1),
            }
            for name, val in zip(feature_names, mean_abs_shap)
        ],
        key=lambda item: item["importance"],
        reverse=True,
    )

    # Save feature background stats for reference comparisons
    feature_stats = {
        name: {
            "median": round(float(X_train[name].median()), 3),
            "mean": round(float(X_train[name].mean()), 3),
            "std": round(float(X_train[name].std()), 3),
            "q25": round(float(X_train[name].quantile(0.25)), 3),
            "q75": round(float(X_train[name].quantile(0.75)), 3),
        }
        for name in feature_names
    }

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    bundle = {
        "disease_id": disease_id,
        "best_model_key": best_key,
        "best_model_name": results[best_key]["model_name"],
        "model": best_model,
        "explainer": explainer,
        "base_value": base_value,
        "feature_names": feature_names,
        "feature_stats": feature_stats,
        "baseline_probability": round(float(y_train.mean()), 4),
    }
    joblib.dump(bundle, ARTIFACTS_DIR / f"{disease_id}_bundle.joblib")

    report = {
        "disease_id": disease_id,
        "disease_name": meta["name"],
        "dataset_name": meta["dataset_name"],
        "n_samples": int(len(df)),
        "n_train": int(len(X_train)),
        "n_test": int(len(X_test)),
        "n_features": len(feature_names),
        "positive_rate": round(float(y.mean()), 4),
        "best_model_key": best_key,
        "best_model_name": results[best_key]["model_name"],
        "models": list(results.values()),
        "global_importance": global_importance,
    }
    print(
        f"[{disease_id}] Champion: {report['best_model_name']} | "
        f"CV AUC={results[best_key]['cv_roc_auc_mean']:.4f} | "
        f"Test AUC={results[best_key]['roc_auc']:.4f} | "
        f"F1={results[best_key]['f1']:.4f} | "
        f"Brier={results[best_key]['brier']:.4f}"
    )
    return report


def train_all(regenerate_data: bool = True) -> dict[str, Any]:
    if regenerate_data or not all((DATA_DIR / f"{d}.csv").exists() for d in DISEASES):
        generate_all()

    reports = {disease_id: train_disease(disease_id) for disease_id in DISEASES}
    summary = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "diseases": reports,
    }
    metrics_path = ARTIFACTS_DIR / "metrics.json"
    metrics_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"Saved training metrics report to {metrics_path}")
    return summary


if __name__ == "__main__":
    train_all()
