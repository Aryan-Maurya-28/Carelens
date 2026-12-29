"""FastAPI application entrypoint for CareLens AI."""

from __future__ import annotations

import csv
import io
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from app.ai_extractor import (
    analyze_report_with_ai,
    answer_eye_assistant_question,
    ask_followup_with_reasoning,
    get_public_ai_status,
    run_decision_inspection,
)
from app.clinical_metadata import DISEASES, DISCLAIMER, RISK_TIERS
from app.db import (
    clear_assessments,
    delete_assessment,
    get_assessment,
    init_db,
    list_assessments,
    save_assessment,
)
from app.pdf_parser import (
    CATEGORY_MAP,
    REPORT_CATEGORIES,
    build_panel_features,
    detect_report_category,
    extract_biomarkers,
    extract_clinical_findings,
    extract_patient_details,
    extract_text_from_pdf,
    select_target_panels,
    synthesize_diagnosis,
)
from app.predictor import ModelRegistry
from app.sample_pdfs import SAMPLE_REPORTS, build_sample_pdf
from app.schemas import (
    DISEASE_SCHEMAS,
    BatchScreeningRequest,
    DiseaseId,
    PredictionRequest,
    PredictionResponse,
    SimulateRequest,
    SimulateResponse,
)

registry = ModelRegistry()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    registry.load()
    yield


app = FastAPI(
    title="CareLens AI — Healthcare Diagnosis & Disease Risk Prediction API",
    description=(
        "Multi-disease clinical risk prediction API for Heart Disease, Type 2 Diabetes, "
        "and Chronic Kidney Disease with exact SHAP explainability and what-if simulation."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _validate_features(disease_id: DiseaseId, features: dict[str, Any]) -> dict[str, Any]:
    schema = DISEASE_SCHEMAS[disease_id]
    try:
        parsed = schema.model_validate(features)
        return parsed.model_dump()
    except ValidationError as exc:
        raise HTTPException(
            status_code=422,
            detail={
                "message": f"Invalid clinical input values for {DISEASES[disease_id]['name']}.",
                "errors": [
                    {
                        "field": ".".join(str(loc) for loc in err["loc"]),
                        "error": err["msg"],
                    }
                    for err in exc.errors()
                ],
            },
        ) from exc


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok" if registry.is_ready() else "degraded",
        "models_loaded": list(registry.bundles.keys()),
        "version": "1.0.0",
        "disclaimer": DISCLAIMER,
    }


@app.get("/api/diseases")
def get_diseases() -> dict[str, Any]:
    items = []
    for disease_id, meta in DISEASES.items():
        m_info = registry.metrics.get("diseases", {}).get(disease_id, {})
        champ_metrics = {}
        if m_info:
            champ_metrics = next(
                (m for m in m_info.get("models", []) if m["model_key"] == m_info.get("best_model_key")),
                {},
            )
        items.append({
            "id": meta["id"],
            "name": meta["name"],
            "short_name": meta["short_name"],
            "subtitle": meta["subtitle"],
            "target_label": meta["target_label"],
            "accent": meta["accent"],
            "dataset_name": meta["dataset_name"],
            "features": meta["features"],
            "presets": meta["presets"],
            "best_model_name": m_info.get("best_model_name", "Unknown"),
            "roc_auc": champ_metrics.get("roc_auc"),
            "f1": champ_metrics.get("f1"),
            "n_samples": m_info.get("n_samples"),
        })
    return {
        "diseases": items,
        "risk_tiers": RISK_TIERS,
        "disclaimer": DISCLAIMER,
    }


@app.post("/api/predict/{disease_id}", response_model=PredictionResponse)
def predict_single(disease_id: DiseaseId, payload: PredictionRequest) -> dict[str, Any]:
    validated = _validate_features(disease_id, payload.features)
    result = registry.predict(
        disease_id=disease_id,
        validated_features=validated,
        patient_label=payload.patient_label,
    )
    if payload.save_to_history:
        assessment_id, created_at = save_assessment(result, notes=payload.notes)
        result["assessment_id"] = assessment_id
        result["created_at"] = created_at
    return result


@app.post("/api/simulate/{disease_id}", response_model=SimulateResponse)
def simulate_what_if(disease_id: DiseaseId, payload: SimulateRequest) -> dict[str, Any]:
    orig = _validate_features(disease_id, payload.original_features)
    sim = _validate_features(disease_id, payload.simulated_features)
    return registry.simulate(disease_id, orig, sim)


@app.post("/api/predict/batch")
def predict_batch(payload: BatchScreeningRequest) -> dict[str, Any]:
    results: dict[str, Any] = {}
    for disease_id in ("heart_disease", "diabetes", "ckd"):
        raw_features = getattr(payload, disease_id)
        if raw_features is None:
            continue
        validated = _validate_features(disease_id, raw_features)
        res = registry.predict(
            disease_id=disease_id,
            validated_features=validated,
            patient_label=payload.patient_label,
        )
        if payload.save_to_history:
            aid, created_at = save_assessment(res, notes="Multi-disease triad screening")
            res["assessment_id"] = aid
            res["created_at"] = created_at
        results[disease_id] = res

    if not results:
        raise HTTPException(status_code=400, detail="Provide at least one disease feature set.")

    highest = max(results.values(), key=lambda r: r["probability"])
    return {
        "patient_label": payload.patient_label,
        "evaluated_count": len(results),
        "highest_risk_disease": highest["disease_name"],
        "highest_risk_pct": highest["probability_pct"],
        "highest_risk_tier": highest["risk_tier"],
        "results": results,
        "disclaimer": DISCLAIMER,
    }


@app.get("/api/models/metrics")
def get_model_metrics() -> dict[str, Any]:
    if not registry.metrics:
        raise HTTPException(status_code=503, detail="Model metrics artifact is not available.")
    return registry.metrics


@app.get("/api/assessments")
def get_assessments(
    disease_id: str | None = Query(default=None),
    risk_tier: str | None = Query(default=None),
    search: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    return list_assessments(disease_id=disease_id, risk_tier=risk_tier, search=search, limit=limit)


@app.get("/api/assessments/export/csv")
def export_assessments_csv() -> StreamingResponse:
    data = list_assessments(limit=500)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([
        "ID", "Created At (UTC)", "Patient Label", "Disease", "Model",
        "Risk Probability (%)", "Risk Tier", "Notes",
    ])
    for item in data["items"]:
        writer.writerow([
            item["id"],
            item["created_at"],
            item["patient_label"],
            item["disease_name"],
            item["model_name"],
            item["probability_pct"],
            item["risk_tier"],
            item["notes"],
        ])
    buffer.seek(0)
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="carelens_assessments.csv"'},
    )


@app.get("/api/assessments/{assessment_id}")
def get_assessment_detail(assessment_id: int) -> dict[str, Any]:
    record = get_assessment(assessment_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    return record


@app.delete("/api/assessments/{assessment_id}")
def remove_assessment(assessment_id: int) -> dict[str, Any]:
    deleted = delete_assessment(assessment_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Assessment not found.")
    return {"deleted": True, "id": assessment_id}


@app.delete("/api/assessments")
def remove_all_assessments() -> dict[str, Any]:
    deleted_count = clear_assessments()
    return {"cleared": True, "deleted_count": deleted_count}


class PdfFollowupRequest(BaseModel):
    conversation_state: list[dict[str, Any]]
    question: str = Field(..., min_length=2, max_length=1000)


class AssistantDecideRequest(BaseModel):
    model: str = Field(default="perplexity/pplx-decider-v1.3:free")
    state: list[Any]
    questions: dict[str, Any]


class AssistantAskRequest(BaseModel):
    state_summary: str = Field(..., min_length=1, max_length=20000)
    question: str = Field(..., min_length=1, max_length=2000)
    history: list[dict[str, str]] = Field(default_factory=list)
    language: str = Field(default="auto", max_length=20)
    response_mode: str = Field(default="short", max_length=12)


@app.post("/api/assistant/decide")
async def assistant_decide(payload: AssistantDecideRequest) -> dict[str, Any]:
    if not get_public_ai_status()["enabled"]:
        raise HTTPException(status_code=503, detail="OpenRouter API key is not configured on the server.")
    try:
        return await run_decision_inspection(
            state_items=payload.state,
            questions=payload.questions,
            model=payload.model,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Decision inspection failed: {exc}") from exc


@app.post("/api/assistant/ask")
async def assistant_ask(payload: AssistantAskRequest) -> dict[str, Any]:
    if not get_public_ai_status()["enabled"]:
        raise HTTPException(status_code=503, detail="OpenRouter API key is not configured on the server.")
    try:
        return await answer_eye_assistant_question(
            state_summary=payload.state_summary,
            question=payload.question,
            history=payload.history,
            language=payload.language,
            response_mode=payload.response_mode,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI assistant request failed: {exc}") from exc


@app.get("/api/pdf/ai-status")
def get_pdf_ai_status() -> dict[str, Any]:
    return get_public_ai_status()


@app.get("/api/pdf/categories")
def get_pdf_categories() -> dict[str, Any]:
    return {
        "categories": REPORT_CATEGORIES,
        "sample_categories": list(SAMPLE_REPORTS.keys()),
        "ai": get_public_ai_status(),
    }


@app.get("/api/pdf/sample/{category}")
def download_sample_pdf(category: str) -> StreamingResponse:
    if category not in SAMPLE_REPORTS:
        raise HTTPException(status_code=404, detail=f"Unknown sample report category: {category}")
    pdf_bytes = build_sample_pdf(category)
    return StreamingResponse(
        io.BytesIO(pdf_bytes),
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="sample_{category}_report.pdf"'
        },
    )


@app.post("/api/pdf/followup")
async def pdf_followup(payload: PdfFollowupRequest) -> dict[str, Any]:
    status = get_public_ai_status()
    if not status["enabled"]:
        raise HTTPException(
            status_code=503,
            detail="OpenRouter AI model is not configured on the server.",
        )
    try:
        return await ask_followup_with_reasoning(payload.conversation_state, payload.question)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"AI follow-up request failed: {exc}") from exc


@app.post("/api/pdf/analyze")
async def analyze_pdf_report(
    file: UploadFile = File(...),
    category: str = Form("auto"),
    patient_label: str = Form("PDF Report Patient"),
    save_to_history: bool = Form(True),
    use_ai: bool = Form(True),
) -> dict[str, Any]:
    filename = file.filename or "report.pdf"
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are supported.")

    raw_bytes = await file.read()
    try:
        raw_text, page_count = extract_text_from_pdf(raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if not raw_text.strip():
        raise HTTPException(
            status_code=422,
            detail=(
                "No selectable text was found in this PDF. It appears to be a scanned image PDF. "
                "Please upload a text-based lab/radiology PDF or enter values manually in the Risk Assessment Lab."
            ),
        )

    # 1. Deterministic regex baseline (fast, reliable, zero external dependency)
    detected_category, category_scores = detect_report_category(raw_text)
    extracted_map, extracted_records = extract_biomarkers(raw_text)
    findings = extract_clinical_findings(raw_text)
    patient_details = extract_patient_details(raw_text, extracted_map)

    # 2. Optional AI Reasoning Extraction (OpenRouter prime-intellect/intellect-4:free)
    ai_status = get_public_ai_status()
    ai_used = False
    ai_model: str | None = None
    ai_warning: str | None = None
    ai_narrative: str | None = None
    ai_doctor_questions: list[str] = []
    ai_actions: list[str] = []
    ai_patient_summary: str | None = None
    ai_reasoning_preview: str | None = None
    conversation_state: list[dict[str, Any]] | None = None

    if use_ai and ai_status["enabled"]:
        try:
            ai_res = await analyze_report_with_ai(raw_text, requested_category=category)
            ai_used = True
            ai_model = ai_res["model"]
            ai_narrative = ai_res["clinical_narrative"] or None
            ai_doctor_questions = ai_res["doctor_questions"]
            ai_actions = ai_res["recommended_actions"]
            ai_patient_summary = ai_res["patient_summary"] or None
            ai_reasoning_preview = ai_res["reasoning_preview"] or None
            conversation_state = ai_res["conversation_state"]

            if ai_res["detected_category"]:
                detected_category = ai_res["detected_category"]

            # Merge AI biomarkers (AI takes priority when present; regex fills anything AI omitted)
            records_by_key = {r["feature"]: {**r, "source": "regex"} for r in extracted_records}
            for rec in ai_res["biomarker_records"]:
                records_by_key[rec["feature"]] = rec
            for k, v in ai_res["feature_map"].items():
                extracted_map[k] = v
            extracted_records = list(records_by_key.values())

            # Merge imaging/clinical findings (AI first, add any distinct regex finding)
            if ai_res["clinical_findings"]:
                seen_labels = {f["label"].lower() for f in ai_res["clinical_findings"]}
                seen_ids = {f["id"].lower() for f in ai_res["clinical_findings"]}
                merged_findings = list(ai_res["clinical_findings"])
                for rf in findings:
                    if rf["id"].lower() not in seen_ids and rf["label"].lower() not in seen_labels:
                        merged_findings.append(rf)
                findings = merged_findings
        except Exception as exc:
            ai_warning = f"AI reasoning extraction unavailable ({exc}); fell back to local clinical parser."

    effective_category = detected_category if (category == "auto" or category not in CATEGORY_MAP) else category
    target_panels = select_target_panels(effective_category, extracted_map)

    # Refresh patient_details after AI extraction may have enriched age/sex/bmi
    patient_details = extract_patient_details(raw_text, extracted_map)
    default_label_from_pdf = patient_details.get("name") or filename.rsplit(".", 1)[0]
    raw_user_label = patient_label.strip()
    file_stem = filename.rsplit(".", 1)[0].replace("_", " ").replace("-", " ").strip()
    use_extracted_name = bool(patient_details.get("name")) and (
        not raw_user_label
        or raw_user_label.lower() in {"pdf report patient", filename.rsplit(".", 1)[0].lower(), file_stem.lower()}
        or raw_user_label.startswith("Sample ")
    )
    clean_label = str(patient_details["name"]) if use_extracted_name else (raw_user_label or str(default_label_from_pdf))
    demo_parts = [p for p in (patient_details.get("age_display"), patient_details.get("sex")) if p]
    if demo_parts and demo_parts[0] not in clean_label:
        clean_label = f"{clean_label} ({', '.join(demo_parts)})"
    predictions: list[dict[str, Any]] = []
    panel_coverage: dict[str, dict[str, Any]] = {}

    for disease_id in target_panels:
        features, used_extracted, used_defaults = build_panel_features(disease_id, extracted_map)
        validated = _validate_features(disease_id, features)
        pred = registry.predict(
            disease_id=disease_id,
            validated_features=validated,
            patient_label=clean_label,
        )
        if save_to_history:
            aid, created_at = save_assessment(
                pred,
                notes=(
                    f"Extracted from {filename} [{CATEGORY_MAP[effective_category]['name']}] "
                    f"({'AI+' if ai_used else ''}Regex, {len(used_extracted)}/{len(features)} matched)"
                ),
            )
            pred["assessment_id"] = aid
            pred["created_at"] = created_at

        total_f = len(features)
        panel_coverage[disease_id] = {
            "matched_count": len(used_extracted),
            "defaulted_count": len(used_defaults),
            "total_features": total_f,
            "coverage_pct": round(len(used_extracted) / total_f * 100, 1) if total_f else 0.0,
            "matched_labels": used_extracted,
            "defaulted_labels": used_defaults,
        }
        pred["coverage"] = panel_coverage[disease_id]
        predictions.append(pred)

    diagnosis = synthesize_diagnosis(
        category_id=effective_category,
        extracted_records=extracted_records,
        findings=findings,
        predictions=predictions,
    )
    if ai_narrative:
        diagnosis["summary"] = ai_narrative
        diagnosis["summary_source"] = "ai"
    else:
        diagnosis["summary_source"] = "local"
    if ai_actions:
        merged_actions = list(ai_actions)
        for act in diagnosis["recommended_actions"]:
            if act not in merged_actions:
                merged_actions.append(act)
        diagnosis["recommended_actions"] = merged_actions[:6]
    diagnosis["doctor_questions"] = ai_doctor_questions
    diagnosis["patient_summary"] = ai_patient_summary

    return {
        "filename": filename,
        "page_count": page_count,
        "requested_category": category,
        "detected_category": detected_category,
        "detected_category_name": CATEGORY_MAP[detected_category]["name"],
        "effective_category": effective_category,
        "effective_category_name": CATEGORY_MAP[effective_category]["name"],
        "category_scores": category_scores,
        "patient_details": patient_details,
        "extraction_engine": "openrouter_ai_hybrid" if ai_used else "local_regex",
        "ai_used": ai_used,
        "ai_model": ai_model,
        "ai_warning": ai_warning,
        "ai_reasoning_preview": ai_reasoning_preview,
        "conversation_state": conversation_state,
        "extracted_count": len(extracted_records),
        "extracted_biomarkers": extracted_records,
        "extracted_feature_map": extracted_map,
        "clinical_findings": findings,
        "predictions": predictions,
        "diagnosis": diagnosis,
        "raw_text_preview": raw_text[:4000],
        "disclaimer": DISCLAIMER,
    }
