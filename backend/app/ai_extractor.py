"""OpenRouter AI medical report extraction & reasoning module (with safe .env loading)."""

from __future__ import annotations

import asyncio
import json
import os
import re
from pathlib import Path
from typing import Any

import httpx

from app.clinical_metadata import get_feature_map
from app.pdf_parser import CATEGORY_MAP, REFERENCE_BOUNDS, _clip, _flag_value

ENV_PATH = Path(__file__).resolve().parent.parent / ".env"

ALLOWED_CATEGORIES = set(CATEGORY_MAP.keys()) - {"auto"}


def _load_env_file(path: Path = ENV_PATH) -> None:
    """Load simple KEY=VALUE lines from backend/.env into os.environ without overwriting existing env vars."""
    if not path.exists():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_load_env_file()


def get_ai_config() -> dict[str, Any]:
    _load_env_file()
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    model = os.environ.get("OPENROUTER_MODEL", "prime-intellect/intellect-4:free").strip()
    url = os.environ.get("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1/chat/completions").strip()
    configured = bool(api_key) and api_key != "your_openrouter_api_key_here"
    return {
        "enabled": configured,
        "model": model,
        "url": url,
        "api_key": api_key,
    }


def get_public_ai_status() -> dict[str, Any]:
    """Return safe public status without ever exposing the API key."""
    cfg = get_ai_config()
    return {
        "enabled": cfg["enabled"],
        "model": cfg["model"],
        "provider": "OpenRouter",
        "reasoning_enabled": True,
    }


def _extract_json_block(text: str) -> dict[str, Any]:
    """Extract a JSON object from an LLM response (handles fenced ```json blocks)."""
    cleaned = text.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, flags=re.DOTALL | re.IGNORECASE)
    if fence:
        return json.loads(fence.group(1))
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        return json.loads(cleaned[start : end + 1])
    raise ValueError("AI response did not contain a valid JSON object.")


def _normalize_ai_biomarkers(
    raw_biomarkers: dict[str, Any],
    raw_evidence: list[dict[str, Any]] | None = None,
) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """Validate and normalize AI-extracted biomarkers against clinical schema bounds."""
    all_specs: dict[str, dict[str, Any]] = {}
    for disease_id in ("heart_disease", "diabetes", "ckd"):
        all_specs.update(get_feature_map(disease_id))

    # Map evidence snippets by feature name if returned
    evidence_map: dict[str, str] = {}
    if isinstance(raw_evidence, list):
        for item in raw_evidence:
            if isinstance(item, dict) and item.get("feature"):
                evidence_map[str(item["feature"])] = str(item.get("snippet", ""))[:120]

    extracted: dict[str, float] = {}
    records: list[dict[str, Any]] = []

    for key, val in raw_biomarkers.items():
        if val is None or key not in all_specs:
            continue
        spec = all_specs[key]
        try:
            num = float(val)
        except (TypeError, ValueError):
            continue

        if spec["type"] == "number":
            num = _clip(num, spec.get("min"), spec.get("max"))
            num = round(num) if spec.get("step", 1) >= 1 else round(num, 1)
            display = f"{num:g} {spec.get('unit', '')}".strip()
            status = _flag_value(key, num)
        else:
            opts = spec.get("options", [])
            valid_vals = [float(o["value"]) for o in opts]
            if valid_vals:
                num = min(valid_vals, key=lambda v: abs(v - num))
            matched_opt = next((o for o in opts if float(o["value"]) == num), None)
            display = matched_opt["label"] if matched_opt else str(num)
            status = "Normal" if num == 0 and key in {"albumin", "sugar", "exercise_angina", "fasting_bs", "resting_ecg", "st_slope", "thalassemia", "major_vessels", "hypertension", "family_history"} else (
                "Recorded" if key == "sex" else "Flagged"
            )

        ref_str = REFERENCE_BOUNDS[key][3] if key in REFERENCE_BOUNDS else spec.get("normal_range", "Categorical")
        extracted[key] = num
        records.append({
            "feature": key,
            "label": spec["label"],
            "value": round(num, 3),
            "display_value": display,
            "unit": spec.get("unit", ""),
            "reference_range": ref_str,
            "status": status,
            "snippet": evidence_map.get(key, "Extracted by AI reasoning model"),
            "source": "ai",
        })

    # Mirror bp / glucose aliases for cross-panel ML models
    if "resting_bp" in extracted and "blood_pressure" not in extracted:
        extracted["blood_pressure"] = _clip(extracted["resting_bp"], 80, 220)
    elif "blood_pressure" in extracted and "resting_bp" not in extracted:
        extracted["resting_bp"] = _clip(extracted["blood_pressure"], 80, 230)

    if "glucose" in extracted and "blood_glucose_random" not in extracted:
        extracted["blood_glucose_random"] = _clip(extracted["glucose"], 60, 420)
    elif "blood_glucose_random" in extracted and "glucose" not in extracted:
        extracted["glucose"] = _clip(extracted["blood_glucose_random"], 55, 320)

    if "glucose" in extracted and "fasting_bs" not in extracted:
        extracted["fasting_bs"] = 1.0 if extracted["glucose"] > 120 else 0.0

    return extracted, records


def _format_reasoning_text(reasoning_details: Any, reasoning_field: Any = None) -> str:
    """Extract a readable string preview from OpenRouter reasoning_details / reasoning fields."""
    if isinstance(reasoning_field, str) and reasoning_field.strip():
        return reasoning_field.strip()
    if isinstance(reasoning_details, list):
        parts: list[str] = []
        for item in reasoning_details:
            if isinstance(item, dict):
                txt = item.get("text") or item.get("summary") or item.get("content")
                if txt:
                    parts.append(str(txt).strip())
            elif isinstance(item, str):
                parts.append(item.strip())
        return "\n\n".join(parts)
    if isinstance(reasoning_details, str):
        return reasoning_details.strip()
    return ""


SYSTEM_PROMPT = """You are an expert clinical data extraction and medical report analysis assistant for a decision-support prototype.
Your job is to extract structured clinical biomarkers, accurately detect imaging/narrative findings (respecting negations like "no pleural effusion" or "clear lungs"), classify the report category, and provide a careful, evidence-grounded clinical summary.

Rules:
1. Extract ONLY values explicitly present in the report text. Do NOT hallucinate or invent missing lab values — omit keys not mentioned or set them to null.
2. Convert common alternate units into the target units when clearly stated (e.g., fasting glucose mmol/L -> mg/dL multiply by 18.018; BUN -> blood_urea multiply by 2.14; total cholesterol mmol/L -> mg/dL multiply by 38.67).
3. For categorical encodings strictly use:
   - sex: 0=Female, 1=Male
   - chest_pain_type: 0=Typical Angina, 1=Atypical Angina, 2=Non-anginal Pain, 3=Asymptomatic
   - fasting_bs: 0 if <=120 mg/dL, 1 if >120 mg/dL
   - resting_ecg: 0=Normal, 1=ST-T Abnormality, 2=LV Hypertrophy
   - exercise_angina: 0=No, 1=Yes
   - st_slope: 0=Upsloping, 1=Flat, 2=Downsloping
   - major_vessels: 0..3
   - thalassemia: 0=Normal, 1=Fixed Defect, 2=Reversible Defect
   - family_history: 0=No, 1=Yes
   - hypertension: 0=No, 1=Yes
   - specific_gravity: 1.005, 1.010, 1.015, 1.020, or 1.025
   - albumin (urine dipstick): 0=Negative, 1=Trace/1+, 2=2+, 3=3+, 4=4+, 5=5+
   - sugar (urine dipstick): 0=Negative, 1=Trace/1+, 2=2+, 3=3+, 4=4+, 5=5+
4. For imaging/clinical findings, ALWAYS check for negation ("no cardiomegaly", "no acute consolidation", "without effusion") and mark those as status="ruled_out" with severity="Normal".
5. Respond with ONLY valid JSON matching the requested schema (no prose outside JSON)."""


async def analyze_report_with_ai(
    raw_text: str,
    requested_category: str = "auto",
) -> dict[str, Any]:
    """Call OpenRouter reasoning model to extract structured medical report data and synthesis."""
    cfg = get_ai_config()
    if not cfg["enabled"]:
        raise RuntimeError("OpenRouter API key is not configured in backend/.env.")

    user_prompt = f"""Analyze the following medical report text (user-selected category hint: "{requested_category}").

Return ONLY a JSON object with this exact schema:
{{
  "detected_category": "blood_test" | "xray_report" | "cardiac_ecg" | "renal_urinalysis" | "diabetes_panel" | "general_checkup",
  "patient_summary": "short 1-line patient demographics/context from report if present",
  "biomarkers": {{
    "age": number | null,
    "sex": 0 | 1 | null,
    "chest_pain_type": 0..3 | null,
    "resting_bp": number | null,
    "blood_pressure": number | null,
    "cholesterol": number | null,
    "fasting_bs": 0 | 1 | null,
    "resting_ecg": 0..2 | null,
    "max_hr": number | null,
    "exercise_angina": 0 | 1 | null,
    "oldpeak": number | null,
    "st_slope": 0..2 | null,
    "major_vessels": 0..3 | null,
    "thalassemia": 0..2 | null,
    "pregnancies": number | null,
    "family_history": 0 | 1 | null,
    "bmi": number | null,
    "physical_activity": number | null,
    "glucose": number | null,
    "blood_glucose_random": number | null,
    "hba1c": number | null,
    "insulin": number | null,
    "hypertension": 0 | 1 | null,
    "specific_gravity": number | null,
    "albumin": 0..5 | null,
    "sugar": 0..5 | null,
    "blood_urea": number | null,
    "serum_creatinine": number | null,
    "sodium": number | null,
    "potassium": number | null,
    "hemoglobin": number | null
  }},
  "evidence": [
    {{ "feature": "biomarker_key", "snippet": "exact quoted text from report" }}
  ],
  "clinical_findings": [
    {{
      "id": "short_snake_case_id",
      "label": "Concise finding title",
      "category": "Cardiac Imaging | Pulmonary Imaging | Vascular Imaging | Cardiac Diagnostics | Renal Finding | Hematology Finding | Metabolic Finding | Clinical History",
      "status": "detected" | "ruled_out",
      "severity": "Critical" | "High" | "Moderate" | "Normal",
      "evidence": "exact quoted sentence from report",
      "recommendation": "brief actionable clinical note"
    }}
  ],
  "clinical_narrative": "Detailed 3-5 sentence plain-language synthesis explaining what the findings and biomarkers mean together, cross-organ relationships, and overall clinical picture (explicitly noting this is decision support, not a definitive diagnosis).",
  "recommended_actions": [
    "Concise specific follow-up action or test (max 6 items)"
  ],
  "doctor_questions": [
    "Helpful specific question the patient can ask their physician (max 4 items)"
  ]
}}

MEDICAL REPORT TEXT:
\"\"\"
{raw_text[:14000]}
\"\"\""""

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
    ]

    payload = {
        "model": cfg["model"],
        "messages": messages,
        "reasoning": {"enabled": True},
        "temperature": 0.1,
    }

    resp: httpx.Response | None = None
    async with httpx.AsyncClient(timeout=90.0) as client:
        for attempt in range(2):
            resp = await client.post(
                cfg["url"],
                headers={
                    "Authorization": f"Bearer {cfg['api_key']}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if resp.status_code != 429 or attempt == 1:
                break
            await asyncio.sleep(1.5)
    assert resp is not None
    if resp.status_code == 429:
        raise RuntimeError(
            f"{cfg['model']} is temporarily rate-limited upstream (HTTP 429). Retry shortly."
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"OpenRouter returned HTTP {resp.status_code}: {resp.text[:300]}")

    body = resp.json()
    if "error" in body:
        raise RuntimeError(f"OpenRouter error: {body['error']}")

    choice_msg = body["choices"][0]["message"]
    content = choice_msg.get("content") or ""
    reasoning_details = choice_msg.get("reasoning_details")
    reasoning_text = _format_reasoning_text(reasoning_details, choice_msg.get("reasoning"))

    parsed = _extract_json_block(content)

    detected_cat = str(parsed.get("detected_category", "")).strip()
    if detected_cat not in ALLOWED_CATEGORIES:
        detected_cat = ""

    raw_bio = parsed.get("biomarkers") or {}
    feature_map, bio_records = _normalize_ai_biomarkers(raw_bio, parsed.get("evidence"))

    clean_findings: list[dict[str, Any]] = []
    if isinstance(parsed.get("clinical_findings"), list):
        for idx, f in enumerate(parsed["clinical_findings"]):
            if not isinstance(f, dict) or not f.get("label"):
                continue
            status = "detected" if f.get("status") == "detected" else "ruled_out"
            severity = f.get("severity", "Normal")
            if severity not in {"Critical", "High", "Moderate", "Normal"}:
                severity = "Moderate" if status == "detected" else "Normal"
            clean_findings.append({
                "id": str(f.get("id") or f"ai_finding_{idx}"),
                "label": str(f["label"]),
                "category": str(f.get("category") or "Clinical Finding"),
                "status": status,
                "severity": severity if status == "detected" else "Normal",
                "evidence": str(f.get("evidence") or "")[:220],
                "recommendation": str(f.get("recommendation") or "")[:260],
            })

    # Preserve conversation context with unmodified reasoning_details for follow-up Q&A!
    conversation_state = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": user_prompt},
        {
            "role": "assistant",
            "content": content,
            "reasoning_details": reasoning_details,
        },
    ]

    return {
        "model": cfg["model"],
        "detected_category": detected_cat,
        "patient_summary": str(parsed.get("patient_summary") or ""),
        "feature_map": feature_map,
        "biomarker_records": bio_records,
        "clinical_findings": clean_findings,
        "clinical_narrative": str(parsed.get("clinical_narrative") or ""),
        "recommended_actions": [
            str(a) for a in (parsed.get("recommended_actions") or []) if str(a).strip()
        ][:6],
        "doctor_questions": [
            str(q) for q in (parsed.get("doctor_questions") or []) if str(q).strip()
        ][:4],
        "reasoning_preview": reasoning_text[:3000],
        "conversation_state": conversation_state,
    }


async def ask_followup_with_reasoning(
    messages: list[dict[str, Any]],
    question: str,
) -> dict[str, Any]:
    """Continue reasoning from the preserved assistant message & reasoning_details."""
    cfg = get_ai_config()
    if not cfg["enabled"]:
        raise RuntimeError("OpenRouter API key is not configured in backend/.env.")

    updated_messages = list(messages) + [
        {
            "role": "user",
            "content": (
                f"{question.strip()}\n\n"
                "Answer clearly in plain, helpful clinical language for the patient/reviewer "
                "(not JSON), referencing specific values from the uploaded report and reminding "
                "them to confirm with a licensed physician."
            ),
        }
    ]

    payload = {
        "model": cfg["model"],
        "messages": updated_messages,
        "reasoning": {"enabled": True},
        "temperature": 0.2,
    }

    resp: httpx.Response | None = None
    async with httpx.AsyncClient(timeout=90.0) as client:
        for attempt in range(2):
            resp = await client.post(
                cfg["url"],
                headers={
                    "Authorization": f"Bearer {cfg['api_key']}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if resp.status_code != 429 or attempt == 1:
                break
            await asyncio.sleep(1.5)
    assert resp is not None
    if resp.status_code == 429:
        raise RuntimeError(
            f"{cfg['model']} is temporarily rate-limited upstream (HTTP 429). Retry shortly."
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"OpenRouter returned HTTP {resp.status_code}: {resp.text[:300]}")

    body = resp.json()
    if "error" in body:
        raise RuntimeError(f"OpenRouter error: {body['error']}")

    choice_msg = body["choices"][0]["message"]
    answer = str(choice_msg.get("content") or "").strip()
    reasoning_details = choice_msg.get("reasoning_details")
    reasoning_text = _format_reasoning_text(reasoning_details, choice_msg.get("reasoning"))

    updated_messages.append({
        "role": "assistant",
        "content": answer,
        "reasoning_details": reasoning_details,
    })

    return {
        "model": cfg["model"],
        "answer": answer,
        "reasoning_preview": reasoning_text[:3000],
        "conversation_state": updated_messages,
    }


async def run_decision_inspection(
    state_items: list[Any],
    questions: dict[str, Any],
    model: str = "perplexity/pplx-decider-v1.3:free",
) -> dict[str, Any]:
    """Call OpenRouter Decisions API (/api/v1/decisions) with typed noul/choice/score questions."""
    cfg = get_ai_config()
    if not cfg["enabled"]:
        raise RuntimeError("OpenRouter API key is not configured in backend/.env.")

    decisions_url = "https://openrouter.ai/api/v1/decisions"
    payload = {
        "model": model.strip() or "perplexity/pplx-decider-v1.3:free",
        "state": state_items,
        "questions": questions,
    }

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            decisions_url,
            headers={
                "Authorization": f"Bearer {cfg['api_key']}",
                "Content-Type": "application/json",
            },
            json=payload,
        )

    if resp.status_code == 429:
        raise RuntimeError(f"{payload['model']} is temporarily rate-limited upstream (HTTP 429).")
    if resp.status_code >= 400:
        raise RuntimeError(f"OpenRouter Decisions API returned HTTP {resp.status_code}: {resp.text[:300]}")

    body = resp.json()
    if "error" in body:
        raise RuntimeError(f"OpenRouter Decisions error: {body['error']}")
    return body


async def answer_eye_assistant_question(
    state_summary: str,
    question: str,
    history: list[dict[str, str]] | None = None,
    language: str = "auto",
    response_mode: str = "short",
) -> dict[str, Any]:
    """Answer free-text questions grounded in the live CareLens AI app state."""
    cfg = get_ai_config()
    if not cfg["enabled"]:
        raise RuntimeError("OpenRouter API key is not configured in backend/.env.")

    lang_rule = {
        "auto": "Reply in the EXACT same language/style the user wrote in (English, Hinglish, Bhailang/bro-style Hinglish, Hindi in Devanagari, Marathi, Bengali, Tamil, Telugu, Gujarati, Spanish, French, Arabic, etc.).",
        "en": "Reply in clear English.",
        "hinglish": "Reply in natural Hinglish (Hindi written in Roman English letters mixed with simple medical terms, e.g., 'Sugar control karne ke liye...').",
        "bhailang": "Reply in friendly, warm Bhailang (casual Hinglish bro-style tone like 'Arre bhai, simple scene hai...' while keeping health guidance accurate and respectful).",
        "hi": "Reply in simple Hindi using Devanagari script (हिंदी).",
        "mr": "Reply in simple Marathi (मराठी).",
        "bn": "Reply in simple Bengali (বাংলা).",
        "ta": "Reply in simple Tamil (தமிழ்).",
        "te": "Reply in simple Telugu (తెలుగు).",
        "gu": "Reply in simple Gujarati (ગુજરાતી).",
        "es": "Reply in clear Spanish (Español).",
        "fr": "Reply in clear French (Français).",
        "ar": "Reply in clear Arabic (العربية).",
    }.get(language, f"Reply in {language}.")

    length_rule = (
        "DETAIL MODE: Give a thorough, well-structured explanation with clear sections and bullet points."
        if response_mode == "detail"
        else (
            "SHORT & ON-POINT MODE (DEFAULT): Answer directly in 2-4 crisp lines or short bullets (~40-80 words max). "
            "Zero fluff or blabbering. Only give a longer paragraph if the user explicitly asks for full detail/explanation or it is a critical safety emergency."
        )
    )

    system_msg = (
        "You are CareLens Eye AI 👁️, a sharp, friendly healthcare & wellness assistant inside a clinical risk prediction app. "
        f"{length_rule} "
        f"{lang_rule} "
        "Even with no patient record loaded, warmly answer greetings ('hi', 'hii') and ANY general health question "
        "(blood sugar/diabetes, BP, cholesterol, kidneys, anemia, diet, exercise, sleep, symptoms). "
        "Whenever LIVE APP STATE has patient names, ages, sexes, biomarkers, SHAP drivers, PDF findings (respecting ruled_out/absent status), "
        "or risk scores, cite exact numbers accurately without inventing missing data. "
        "End with a tiny 1-line educational note only when giving medical guidance (not on simple greetings)."
    )
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": f"{system_msg}\n\nLIVE APP STATE:\n{state_summary[:14000]}"},
    ]
    for turn in (history or [])[-6:]:
        role = turn.get("role")
        content = turn.get("content")
        if role in {"user", "assistant"} and content:
            messages.append({"role": role, "content": str(content)[:2000]})
    messages.append({"role": "user", "content": question.strip()})

    async with httpx.AsyncClient(timeout=75.0) as client:
        resp = await client.post(
            cfg["url"],
            headers={
                "Authorization": f"Bearer {cfg['api_key']}",
                "Content-Type": "application/json",
            },
            json={
                "model": cfg["model"],
                "messages": messages,
                "temperature": 0.2,
            },
        )
    if resp.status_code == 429:
        raise RuntimeError(f"{cfg['model']} is temporarily rate-limited upstream (HTTP 429).")
    if resp.status_code >= 400:
        raise RuntimeError(f"OpenRouter returned HTTP {resp.status_code}: {resp.text[:300]}")
    body = resp.json()
    if "error" in body:
        raise RuntimeError(f"OpenRouter error: {body['error']}")
    answer = str(body["choices"][0]["message"].get("content") or "").strip()
    return {"model": cfg["model"], "answer": answer}
