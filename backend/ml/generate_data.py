"""Generate realistic synthetic clinical benchmark datasets for Heart, Diabetes, and CKD."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def _sigmoid(x: np.ndarray) -> np.ndarray:
    return 1.0 / (1.0 + np.exp(-np.clip(x, -30, 30)))


def generate_heart_disease(n: int = 2500, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    age = np.clip(rng.normal(54, 11, n), 24, 88).round(0).astype(int)
    sex = rng.binomial(1, 0.62, n)
    chest_pain_type = rng.choice([0, 1, 2, 3], size=n, p=[0.24, 0.22, 0.28, 0.26])

    resting_bp = np.clip(112 + 0.35 * age + rng.normal(0, 15, n), 88, 210).round(0).astype(int)
    cholesterol = np.clip(172 + 0.8 * age + 8 * sex + rng.normal(0, 42, n), 120, 420).round(0).astype(int)
    fasting_bs = rng.binomial(1, _sigmoid(-2.4 + 0.025 * (age - 45) + 0.012 * (resting_bp - 125)))
    resting_ecg = rng.choice([0, 1, 2], size=n, p=[0.52, 0.30, 0.18])
    max_hr = np.clip(202 - 0.88 * age + rng.normal(0, 18, n), 72, 208).round(0).astype(int)

    angina_prob = _sigmoid(-1.9 + 0.03 * (age - 50) + 1.15 * (chest_pain_type == 0) + 0.4 * (chest_pain_type == 3))
    exercise_angina = rng.binomial(1, angina_prob)

    oldpeak = np.clip(
        rng.gamma(1.3, 0.75, n) + 0.6 * exercise_angina + 0.012 * np.maximum(age - 50, 0),
        0.0,
        5.8,
    ).round(1)
    st_slope_logits = np.stack([
        1.1 - 0.5 * oldpeak - 0.6 * exercise_angina,
        0.3 + 0.25 * oldpeak,
        -1.2 + 0.65 * oldpeak + 0.7 * exercise_angina,
    ], axis=1)
    st_probs = np.exp(st_slope_logits - st_slope_logits.max(axis=1, keepdims=True))
    st_probs /= st_probs.sum(axis=1, keepdims=True)
    st_slope = np.array([rng.choice([0, 1, 2], p=p) for p in st_probs])

    vessels_lambda = np.clip(0.2 + 0.025 * np.maximum(age - 45, 0) + 0.35 * exercise_angina + 0.22 * oldpeak, 0.05, 2.2)
    major_vessels = np.clip(rng.poisson(vessels_lambda), 0, 3)

    thal_probs = np.stack([
        np.full(n, 0.58) - 0.18 * exercise_angina,
        np.full(n, 0.16) + 0.04 * (major_vessels > 0),
        np.full(n, 0.26) + 0.14 * exercise_angina,
    ], axis=1)
    thal_probs = np.clip(thal_probs, 0.05, None)
    thal_probs /= thal_probs.sum(axis=1, keepdims=True)
    thalassemia = np.array([rng.choice([0, 1, 2], p=p) for p in thal_probs])

    logit = (
        -4.95
        + 0.042 * (age - 50)
        + 0.62 * sex
        + 0.95 * (chest_pain_type == 0)
        + 0.55 * (chest_pain_type == 3)
        - 0.45 * (chest_pain_type == 2)
        + 0.022 * (resting_bp - 125)
        + 0.011 * (cholesterol - 205)
        + 0.48 * fasting_bs
        + 0.35 * (resting_ecg == 1)
        + 0.62 * (resting_ecg == 2)
        - 0.024 * (max_hr - 150)
        + 1.05 * exercise_angina
        + 0.72 * oldpeak
        + 0.52 * (st_slope == 1)
        + 1.15 * (st_slope == 2)
        + 0.78 * major_vessels
        + 0.48 * (thalassemia == 1)
        + 1.05 * (thalassemia == 2)
        + 0.018 * np.maximum(age - 55, 0) * (chest_pain_type == 0)
        + rng.normal(0, 0.65, n)
    )
    prob = _sigmoid(logit)
    target = rng.binomial(1, prob)

    return pd.DataFrame({
        "age": age,
        "sex": sex,
        "chest_pain_type": chest_pain_type,
        "resting_bp": resting_bp,
        "cholesterol": cholesterol,
        "fasting_bs": fasting_bs,
        "resting_ecg": resting_ecg,
        "max_hr": max_hr,
        "exercise_angina": exercise_angina,
        "oldpeak": oldpeak,
        "st_slope": st_slope,
        "major_vessels": major_vessels,
        "thalassemia": thalassemia,
        "target": target,
    })


def generate_diabetes(n: int = 2500, seed: int = 104) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    age = np.clip(rng.normal(46, 13, n), 18, 88).round(0).astype(int)
    sex = rng.binomial(1, 0.48, n)
    pregnancies = np.where(sex == 0, np.clip(rng.poisson(1.8 + 0.03 * np.maximum(age - 25, 0)), 0, 11), 0)
    family_history = rng.binomial(1, 0.36, n)
    physical_activity = np.clip(rng.gamma(2.2, 1.35, n), 0.0, 16.0).round(1)

    bmi = np.clip(
        26.5 + 0.05 * (age - 40) - 0.52 * (physical_activity - 2.5) + 1.4 * family_history + rng.normal(0, 4.9, n),
        16.0,
        52.0,
    ).round(1)
    blood_pressure = np.clip(112 + 0.32 * age + 0.68 * (bmi - 24) + rng.normal(0, 12, n), 84, 200).round(0).astype(int)
    glucose = np.clip(
        88 + 0.38 * (age - 30) + 1.9 * (bmi - 22) + 12 * family_history - 1.9 * physical_activity + rng.normal(0, 24, n),
        60,
        290,
    ).round(0).astype(int)
    hba1c = np.clip(
        3.4 + 0.022 * glucose + 0.028 * (bmi - 25) + rng.normal(0, 0.45, n),
        4.2,
        12.8,
    ).round(1)
    insulin = np.clip(
        42 + 0.68 * np.maximum(glucose - 80, 0) + 3.4 * np.maximum(bmi - 23, 0) - 3.2 * physical_activity + rng.normal(0, 32, n),
        8,
        420,
    ).round(0).astype(int)

    logit = (
        -3.25
        + 0.036 * (age - 42)
        + 0.14 * pregnancies
        + 0.92 * family_history
        + 0.115 * (bmi - 25)
        + 0.016 * (blood_pressure - 120)
        - 0.24 * (physical_activity - 2.5)
        + 0.044 * (glucose - 102)
        + 1.38 * (hba1c - 5.6)
        + 0.008 * (insulin - 90)
        + 0.06 * np.maximum(hba1c - 6.0, 0) * np.maximum(bmi - 28, 0)
        + rng.normal(0, 0.65, n)
    )
    prob = _sigmoid(logit)
    target = rng.binomial(1, prob)

    return pd.DataFrame({
        "age": age,
        "sex": sex,
        "pregnancies": pregnancies,
        "family_history": family_history,
        "bmi": bmi,
        "blood_pressure": blood_pressure,
        "physical_activity": physical_activity,
        "glucose": glucose,
        "hba1c": hba1c,
        "insulin": insulin,
        "target": target,
    })


def generate_ckd(n: int = 2500, seed: int = 208) -> pd.DataFrame:
    rng = np.random.default_rng(seed)

    age = np.clip(rng.normal(52, 14, n), 18, 90).round(0).astype(int)
    htn_prob = _sigmoid(-1.5 + 0.045 * (age - 45))
    hypertension = rng.binomial(1, htn_prob)
    blood_pressure = np.clip(114 + 0.28 * age + 18 * hypertension + rng.normal(0, 12, n), 86, 208).round(0).astype(int)

    # Underlying latent renal strain factor to produce realistic lab co-movement
    strain = np.clip(
        rng.normal(0.0, 1.0, n) + 0.55 * hypertension + 0.028 * (age - 50),
        -2.0,
        3.6,
    )

    serum_creatinine = np.clip(0.85 + 0.72 * np.exp(0.55 * strain - 0.5) + rng.normal(0, 0.28, n), 0.4, 9.8).round(1)
    blood_urea = np.clip(24 + 19.5 * (serum_creatinine - 0.7) + rng.normal(0, 10, n), 10, 200).round(0).astype(int)

    alb_logits = np.stack([
        2.2 - 1.15 * strain,
        0.7 + 0.2 * strain,
        -0.4 + 0.55 * strain,
        -1.2 + 0.85 * strain,
        -2.1 + 1.0 * strain,
        -2.9 + 1.1 * strain,
    ], axis=1)
    alb_probs = np.exp(alb_logits - alb_logits.max(axis=1, keepdims=True))
    alb_probs /= alb_probs.sum(axis=1, keepdims=True)
    albumin = np.array([rng.choice([0, 1, 2, 3, 4, 5], p=p) for p in alb_probs])

    sg_choices = np.array([1.005, 1.010, 1.015, 1.020, 1.025])
    sg_logits = np.stack([
        -1.8 + 0.85 * strain,
        -0.6 + 0.5 * strain,
        0.4 + 0.05 * strain,
        1.1 - 0.45 * strain,
        0.3 - 0.65 * strain,
    ], axis=1)
    sg_probs = np.exp(sg_logits - sg_logits.max(axis=1, keepdims=True))
    sg_probs /= sg_probs.sum(axis=1, keepdims=True)
    specific_gravity = np.array([rng.choice(sg_choices, p=p) for p in sg_probs])

    blood_glucose_random = np.clip(
        106 + 22 * np.maximum(strain, 0) + 14 * hypertension + rng.normal(0, 34, n),
        62,
        390,
    ).round(0).astype(int)
    sugar = np.clip(np.floor((blood_glucose_random - 130) / 52) + rng.binomial(1, 0.08, n), 0, 5).astype(int)
    sodium = np.clip(140.5 - 1.8 * np.maximum(strain, 0) + rng.normal(0, 3.6, n), 118, 154).round(0).astype(int)
    potassium = np.clip(4.1 + 0.34 * np.maximum(strain, 0) + 0.14 * (serum_creatinine - 1.0) + rng.normal(0, 0.38, n), 2.7, 7.2).round(1)
    hemoglobin = np.clip(14.5 - 1.15 * np.maximum(strain + 0.2, 0) - 0.4 * (serum_creatinine - 1.0) + rng.normal(0, 1.0, n), 6.2, 17.6).round(1)

    logit = (
        -3.55
        + 0.028 * (age - 48)
        + 0.022 * (blood_pressure - 122)
        + 0.85 * hypertension
        - 165.0 * (specific_gravity - 1.018)
        + 0.92 * albumin
        + 0.38 * sugar
        + 0.008 * (blood_glucose_random - 125)
        + 0.024 * (blood_urea - 35)
        + 1.55 * (serum_creatinine - 1.1)
        - 0.085 * (sodium - 139)
        + 0.52 * np.maximum(potassium - 4.7, 0)
        - 0.62 * (hemoglobin - 13.5)
        + rng.normal(0, 0.72, n)
    )
    prob = _sigmoid(logit)
    target = rng.binomial(1, prob)

    return pd.DataFrame({
        "age": age,
        "blood_pressure": blood_pressure,
        "hypertension": hypertension,
        "specific_gravity": specific_gravity,
        "albumin": albumin,
        "sugar": sugar,
        "blood_glucose_random": blood_glucose_random,
        "blood_urea": blood_urea,
        "serum_creatinine": serum_creatinine,
        "sodium": sodium,
        "potassium": potassium,
        "hemoglobin": hemoglobin,
        "target": target,
    })


def generate_all(n: int = 2500) -> dict[str, Path]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    datasets = {
        "heart_disease": generate_heart_disease(n=n),
        "diabetes": generate_diabetes(n=n),
        "ckd": generate_ckd(n=n),
    }
    paths: dict[str, Path] = {}
    for name, df in datasets.items():
        path = DATA_DIR / f"{name}.csv"
        df.to_csv(path, index=False)
        pos_rate = df["target"].mean() * 100
        print(f"Generated {name}: {len(df)} rows, {df.shape[1] - 1} features, positive rate = {pos_rate:.1f}% -> {path}")
        paths[name] = path
    return paths


if __name__ == "__main__":
    generate_all()
