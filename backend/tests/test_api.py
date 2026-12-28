"""End-to-end API and ML integrity tests for CareLens AI."""

from __future__ import annotations

import math

import pytest
from fastapi.testclient import TestClient

from app.clinical_metadata import DISEASES
from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as tc:
        yield tc


def test_health_endpoint(client: TestClient):
    res = client.get("/api/health")
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "ok"
    assert set(data["models_loaded"]) == {"heart_disease", "diabetes", "ckd"}


def test_diseases_schema_and_presets(client: TestClient):
    res = client.get("/api/diseases")
    assert res.status_code == 200
    diseases = res.json()["diseases"]
    assert len(diseases) == 3
    for d in diseases:
        assert d["roc_auc"] is not None and d["roc_auc"] > 0.80
        assert set(d["presets"].keys()) == {"low", "moderate", "high"}


@pytest.mark.parametrize("disease_id", ["heart_disease", "diabetes", "ckd"])
def test_risk_ordering_low_vs_high_presets(client: TestClient, disease_id: str):
    low_vals = DISEASES[disease_id]["presets"]["low"]["values"]
    high_vals = DISEASES[disease_id]["presets"]["high"]["values"]

    low_res = client.post(
        f"/api/predict/{disease_id}",
        json={"features": low_vals, "patient_label": "Pytest Low", "save_to_history": False},
    )
    high_res = client.post(
        f"/api/predict/{disease_id}",
        json={"features": high_vals, "patient_label": "Pytest High", "save_to_history": False},
    )
    assert low_res.status_code == 200
    assert high_res.status_code == 200

    low_data = low_res.json()
    high_data = high_res.json()

    assert high_data["probability"] > low_data["probability"] + 0.45
    assert low_data["risk_tier"] == "Low"
    assert high_data["risk_tier"] in {"High", "Critical"}
    assert len(high_data["contributions"]) == len(DISEASES[disease_id]["features"])

    # SHAP additivity check
    total = high_data["base_value"] + high_data["shap_sum"]
    if high_data["explanation_space"] == "log_odds":
        reconstructed = 1.0 / (1.0 + math.exp(-max(-30.0, min(30.0, total))))
    else:
        reconstructed = total
    assert abs(reconstructed - high_data["probability"]) < 0.02


def test_validation_rejects_out_of_range_input(client: TestClient):
    bad = dict(DISEASES["diabetes"]["presets"]["low"]["values"])
    bad["glucose"] = 999
    res = client.post("/api/predict/diabetes", json={"features": bad, "save_to_history": False})
    assert res.status_code == 422


def test_what_if_simulation_direction(client: TestClient):
    orig = dict(DISEASES["diabetes"]["presets"]["high"]["values"])
    sim = dict(orig)
    sim["hba1c"] = 5.2
    sim["glucose"] = 92
    sim["bmi"] = 23.0

    res = client.post(
        "/api/simulate/diabetes",
        json={"original_features": orig, "simulated_features": sim},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["delta_pct"] < -15.0
    assert len(data["changed_features"]) == 3


def test_history_crud_and_csv_export(client: TestClient):
    vals = DISEASES["heart_disease"]["presets"]["moderate"]["values"]
    create_res = client.post(
        "/api/predict/heart_disease",
        json={"features": vals, "patient_label": "Integration Test Patient", "save_to_history": True},
    )
    assert create_res.status_code == 200
    aid = create_res.json()["assessment_id"]
    assert aid is not None

    list_res = client.get("/api/assessments", params={"search": "Integration Test Patient"})
    assert list_res.status_code == 200
    assert any(item["id"] == aid for item in list_res.json()["items"])

    detail_res = client.get(f"/api/assessments/{aid}")
    assert detail_res.status_code == 200
    assert detail_res.json()["assessment_id"] == aid

    csv_res = client.get("/api/assessments/export/csv")
    assert csv_res.status_code == 200
    assert "Integration Test Patient" in csv_res.text

    del_res = client.delete(f"/api/assessments/{aid}")
    assert del_res.status_code == 200
    assert client.get(f"/api/assessments/{aid}").status_code == 404


def test_models_metrics_endpoint(client: TestClient):
    res = client.get("/api/models/metrics")
    assert res.status_code == 200
    data = res.json()
    assert set(data["diseases"].keys()) == {"heart_disease", "diabetes", "ckd"}
    for d in data["diseases"].values():
        assert len(d["models"]) == 3
        assert len(d["global_importance"]) > 0


def test_pdf_categories_and_sample_download(client: TestClient):
    res = client.get("/api/pdf/categories")
    assert res.status_code == 200
    cats = [c["id"] for c in res.json()["categories"]]
    assert "blood_test" in cats and "xray_report" in cats and "renal_urinalysis" in cats
    assert "ai" in res.json()

    pdf_res = client.get("/api/pdf/sample/xray_report")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")


def test_pdf_ai_status_hides_secret(client: TestClient):
    res = client.get("/api/pdf/ai-status")
    assert res.status_code == 200
    body = res.json()
    assert "api_key" not in body
    assert "sk-or-" not in str(body)
    assert body["model"] == "prime-intellect/intellect-4:free"


def test_pdf_analyze_blood_test_extraction(client: TestClient):
    pdf_bytes = client.get("/api/pdf/sample/blood_test").content
    res = client.post(
        "/api/pdf/analyze",
        files={"file": ("sample_blood_test.pdf", pdf_bytes, "application/pdf")},
        data={
            "category": "auto",
            "patient_label": "Pytest Blood PDF",
            "save_to_history": "false",
            "use_ai": "false",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["extracted_count"] >= 8
    fmap = data["extracted_feature_map"]
    assert fmap["hemoglobin"] == 11.2
    assert fmap["hba1c"] == 6.9
    assert fmap["serum_creatinine"] == 1.7
    assert fmap["cholesterol"] == 258
    assert len(data["predictions"]) == 3
    assert data["diagnosis"]["overall_priority"] in {"Moderate", "High", "Critical"}


def test_pdf_analyze_xray_negation_handling(client: TestClient):
    pdf_bytes = client.get("/api/pdf/sample/xray_report").content
    res = client.post(
        "/api/pdf/analyze",
        files={"file": ("chest_xray.pdf", pdf_bytes, "application/pdf")},
        data={
            "category": "xray_report",
            "patient_label": "Pytest XRay",
            "save_to_history": "false",
            "use_ai": "false",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["effective_category"] == "xray_report"
    by_id = {f["id"]: f for f in data["clinical_findings"]}
    assert by_id["cardiomegaly"]["status"] == "detected"
    assert by_id["pleural_effusion"]["status"] == "detected"
    assert by_id["pneumothorax"]["status"] == "ruled_out"
    assert by_id["nodule"]["status"] == "ruled_out"


def test_pdf_analyze_rejects_non_pdf(client: TestClient):
    res = client.post(
        "/api/pdf/analyze",
        files={"file": ("fake.pdf", b"not a real pdf", "application/pdf")},
        data={"category": "auto", "patient_label": "Bad PDF", "save_to_history": "false"},
    )
    assert res.status_code == 400
