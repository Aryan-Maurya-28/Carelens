"""Pydantic v2 request and response schemas for CareLens AI."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

DiseaseId = Literal["heart_disease", "diabetes", "ckd"]


class HeartDiseaseInput(BaseModel):
    age: int = Field(..., ge=20, le=95)
    sex: int = Field(..., ge=0, le=1)
    chest_pain_type: int = Field(..., ge=0, le=3)
    resting_bp: float = Field(..., ge=80, le=230)
    cholesterol: float = Field(..., ge=100, le=480)
    fasting_bs: int = Field(..., ge=0, le=1)
    resting_ecg: int = Field(..., ge=0, le=2)
    max_hr: float = Field(..., ge=65, le=215)
    exercise_angina: int = Field(..., ge=0, le=1)
    oldpeak: float = Field(..., ge=0.0, le=6.2)
    st_slope: int = Field(..., ge=0, le=2)
    major_vessels: int = Field(..., ge=0, le=3)
    thalassemia: int = Field(..., ge=0, le=2)


class DiabetesInput(BaseModel):
    age: int = Field(..., ge=18, le=95)
    sex: int = Field(..., ge=0, le=1)
    pregnancies: int = Field(..., ge=0, le=14)
    family_history: int = Field(..., ge=0, le=1)
    bmi: float = Field(..., ge=15.0, le=55.0)
    blood_pressure: float = Field(..., ge=80, le=220)
    physical_activity: float = Field(..., ge=0.0, le=20.0)
    glucose: float = Field(..., ge=55, le=320)
    hba1c: float = Field(..., ge=4.0, le=13.5)
    insulin: float = Field(..., ge=2, le=450)


class CKDInput(BaseModel):
    age: int = Field(..., ge=18, le=95)
    blood_pressure: float = Field(..., ge=80, le=230)
    hypertension: int = Field(..., ge=0, le=1)
    specific_gravity: float = Field(..., ge=1.005, le=1.025)
    albumin: int = Field(..., ge=0, le=5)
    sugar: int = Field(..., ge=0, le=5)
    blood_glucose_random: float = Field(..., ge=60, le=420)
    blood_urea: float = Field(..., ge=10, le=220)
    serum_creatinine: float = Field(..., ge=0.4, le=10.5)
    sodium: float = Field(..., ge=115, le=158)
    potassium: float = Field(..., ge=2.5, le=7.5)
    hemoglobin: float = Field(..., ge=5.5, le=18.0)


DISEASE_SCHEMAS: dict[DiseaseId, type[BaseModel]] = {
    "heart_disease": HeartDiseaseInput,
    "diabetes": DiabetesInput,
    "ckd": CKDInput,
}


class PredictionRequest(BaseModel):
    features: dict[str, Any]
    patient_label: str = Field(default="Walk-in Screening", max_length=80)
    notes: str = Field(default="", max_length=400)
    save_to_history: bool = True


class SimulateRequest(BaseModel):
    original_features: dict[str, Any]
    simulated_features: dict[str, Any]


class BatchScreeningRequest(BaseModel):
    patient_label: str = Field(default="Comprehensive Screening", max_length=80)
    save_to_history: bool = False
    heart_disease: dict[str, Any] | None = None
    diabetes: dict[str, Any] | None = None
    ckd: dict[str, Any] | None = None


class ShapContribution(BaseModel):
    feature: str
    label: str
    value: float
    display_value: str
    normal_range: str
    shap_value: float
    abs_shap: float
    direction: Literal["increases_risk", "decreases_risk", "neutral"]
    cohort_median: float
    modifiable: bool


class PredictionResponse(BaseModel):
    assessment_id: int | None = None
    disease_id: DiseaseId
    disease_name: str
    model_name: str
    probability: float
    probability_pct: float
    baseline_probability_pct: float
    risk_tier: str
    risk_color: str
    tier_summary: str
    prediction_label: str
    explanation_space: Literal["log_odds", "probability"]
    base_value: float
    shap_sum: float
    contributions: list[ShapContribution]
    top_risk_drivers: list[str]
    protective_factors: list[str]
    guidance: list[str]
    disclaimer: str
    patient_label: str
    created_at: str | None = None
    features: dict[str, Any]


class SimulateResponse(BaseModel):
    disease_id: DiseaseId
    original_probability_pct: float
    simulated_probability_pct: float
    delta_pct: float
    original_risk_tier: str
    simulated_risk_tier: str
    simulated_risk_color: str
    explanation_space: Literal["log_odds", "probability"]
    changed_features: list[dict[str, Any]]
    contributions: list[ShapContribution]
