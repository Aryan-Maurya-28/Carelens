"""Medical PDF report parser, biomarker extractor, imaging finding analyzer & diagnosis synthesizer."""

from __future__ import annotations

import io
import re
from typing import Any

from pypdf import PdfReader

from app.clinical_metadata import DISEASES, DISCLAIMER, get_feature_map

MAX_PDF_BYTES = 10 * 1024 * 1024  # 10 MB

REPORT_CATEGORIES: list[dict[str, Any]] = [
    {
        "id": "auto",
        "name": "Auto-Detect Report",
        "short_name": "Auto-Detect",
        "description": "Automatically identify the uploaded PDF type and run all matching assessments.",
        "examples": ["Any medical lab, imaging, ECG, or discharge PDF"],
        "target_panels": ["heart_disease", "diabetes", "ckd"],
    },
    {
        "id": "blood_test",
        "name": "Blood Test / CBC & BMP",
        "short_name": "Blood Test",
        "description": "Complete blood count, basic metabolic panel, glucose, electrolytes, creatinine, urea & lipids.",
        "examples": ["Hemoglobin", "Creatinine", "Fasting Glucose", "Sodium", "Potassium", "Cholesterol"],
        "target_panels": ["heart_disease", "diabetes", "ckd"],
    },
    {
        "id": "xray_report",
        "name": "Chest X-Ray / Radiology Report",
        "short_name": "X-Ray Report",
        "description": "Imaging impression parsing with negation-aware detection of cardiopulmonary findings.",
        "examples": ["Cardiomegaly", "Pleural Effusion", "Consolidation", "Infiltrates", "Pulmonary Edema"],
        "target_panels": ["heart_disease"],
    },
    {
        "id": "cardiac_ecg",
        "name": "Cardiac / Lipid & ECG Stress Report",
        "short_name": "Cardiac / ECG",
        "description": "Lipid profile, blood pressure, ECG interpretation, stress test HR, ST depression & angina.",
        "examples": ["Resting BP", "Total Cholesterol", "Max HR", "Oldpeak (ST)", "Resting ECG", "Angina"],
        "target_panels": ["heart_disease"],
    },
    {
        "id": "renal_urinalysis",
        "name": "Urinalysis & Renal Panel",
        "short_name": "Renal / Urine",
        "description": "Kidney function panel & urine dipstick markers including creatinine, urea, albumin & SG.",
        "examples": ["Serum Creatinine", "Blood Urea", "Urine Albumin", "Specific Gravity", "Hemoglobin"],
        "target_panels": ["ckd"],
    },
    {
        "id": "diabetes_panel",
        "name": "Diabetes & HbA1c Metabolic Report",
        "short_name": "Diabetes / HbA1c",
        "description": "Glycemic control panel covering fasting glucose, HbA1c, insulin, BMI & family history.",
        "examples": ["HbA1c", "Fasting Glucose", "Insulin", "BMI", "Blood Pressure"],
        "target_panels": ["diabetes", "ckd"],
    },
    {
        "id": "general_checkup",
        "name": "Comprehensive Health Checkup / Discharge",
        "short_name": "Full Checkup",
        "description": "Executive health summary or discharge report spanning cardiac, metabolic & renal panels.",
        "examples": ["Multi-panel labs", "Vitals", "Imaging summary", "Physician impression"],
        "target_panels": ["heart_disease", "diabetes", "ckd"],
    },
]

CATEGORY_MAP = {c["id"]: c for c in REPORT_CATEGORIES}

# Keywords used for automatic report type detection
CATEGORY_KEYWORDS: dict[str, list[str]] = {
    "xray_report": [
        "x-ray", "xray", "chest radiograph", "radiology", "impression", "lung fields",
        "cardiomegaly", "pleural effusion", "costophrenic", "mediastinum", "pneumothorax",
        "consolidation", "ct thorax", "radiologist",
    ],
    "cardiac_ecg": [
        "ecg", "ekg", "electrocardiogram", "stress test", "treadmill", "tmt", "angina",
        "oldpeak", "st depression", "st slope", "thalassemia", "fluoroscopy", "major vessels",
        "echocardiogram", "lipid profile", "coronary", "cardiology",
    ],
    "renal_urinalysis": [
        "urinalysis", "urine routine", "urine examination", "renal function", "kft", "rft",
        "specific gravity", "urine albumin", "proteinuria", "egfr", "nephrology", "dipstick",
        "serum creatinine", "blood urea",
    ],
    "diabetes_panel": [
        "hba1c", "glycated hemoglobin", "diabetes", "glycemic", "ogtt", "insulin",
        "fasting plasma glucose", "metabolic panel", "endocrinology", "prediabetes",
    ],
    "blood_test": [
        "complete blood count", "cbc", "hemoglobin", "haemoglobin", "wbc", "rbc", "platelets",
        "biochemistry", "serum", "electrolytes", "sodium", "potassium", "hematology", "blood test",
    ],
    "general_checkup": [
        "comprehensive health", "executive checkup", "discharge summary", "annual physical",
        "master health check", "preventive health", "multi-panel",
    ],
}

# Clinical reference ranges for flagging extracted numeric biomarkers
REFERENCE_BOUNDS: dict[str, tuple[float | None, float | None, str, str]] = {
    "age": (None, None, "yrs", "Adult reference"),
    "resting_bp": (90, 129, "mmHg", "90–129 mmHg"),
    "blood_pressure": (90, 129, "mmHg", "90–129 mmHg"),
    "cholesterol": (100, 199, "mg/dL", "< 200 mg/dL"),
    "max_hr": (120, 195, "bpm", "120–195 bpm"),
    "oldpeak": (0.0, 0.9, "mm", "0.0–0.9 mm"),
    "bmi": (18.5, 24.9, "kg/m²", "18.5–24.9 kg/m²"),
    "physical_activity": (2.5, None, "hrs/wk", "≥ 2.5 hrs/wk"),
    "glucose": (70, 99, "mg/dL", "70–99 mg/dL"),
    "blood_glucose_random": (70, 140, "mg/dL", "70–140 mg/dL"),
    "hba1c": (4.0, 5.6, "%", "< 5.7 %"),
    "insulin": (16, 166, "µU/mL", "16–166 µU/mL"),
    "blood_urea": (15, 45, "mg/dL", "15–45 mg/dL"),
    "serum_creatinine": (0.6, 1.2, "mg/dL", "0.6–1.2 mg/dL"),
    "sodium": (135, 145, "mEq/L", "135–145 mEq/L"),
    "potassium": (3.5, 5.0, "mEq/L", "3.5–5.0 mEq/L"),
    "hemoglobin": (12.0, 16.5, "g/dL", "12.0–16.5 g/dL"),
    "specific_gravity": (1.015, 1.025, "", "1.015–1.025"),
}

# Radiology & narrative clinical findings with negation awareness
IMAGING_AND_CLINICAL_PATTERNS: list[dict[str, Any]] = [
    {
        "id": "cardiomegaly",
        "label": "Cardiomegaly (Enlarged Cardiac Silhouette)",
        "category": "Cardiac Imaging",
        "severity": "High",
        "patterns": [r"\bcardiomegaly\b", r"\benlarged heart\b", r"\bincreased cardiothoracic ratio\b"],
        "advice": "Recommend echocardiogram and cardiology evaluation to assess chamber size and ejection fraction.",
    },
    {
        "id": "pleural_effusion",
        "label": "Pleural Effusion",
        "category": "Pulmonary Imaging",
        "severity": "High",
        "patterns": [r"\bpleural effusion\b", r"\bblunting of (?:the )?(?:left |right |bilateral )?costophrenic angle\b"],
        "advice": "Evaluate etiology (heart failure, infection, renal overload) with clinical correlation and targeted imaging.",
    },
    {
        "id": "pulmonary_edema",
        "label": "Pulmonary Edema / Congestion",
        "category": "Cardiopulmonary Imaging",
        "severity": "Critical",
        "patterns": [r"\bpulmonary edema\b", r"\bpulmonary oedema\b", r"\bvascular congestion\b", r"\bkerley b\b"],
        "advice": "Urgent physician evaluation for possible fluid overload or acute cardiac decompensation.",
    },
    {
        "id": "consolidation",
        "label": "Lung Consolidation / Pneumonia Pattern",
        "category": "Pulmonary Imaging",
        "severity": "High",
        "patterns": [r"\bconsolidation\b", r"\bpneumonia\b", r"\bairspace opacit(?:y|ies)\b"],
        "advice": "Correlate with fever, cough, SpO2, and WBC count; consider physician-guided infectious workup.",
    },
    {
        "id": "infiltrates",
        "label": "Pulmonary Infiltrates / Opacity",
        "category": "Pulmonary Imaging",
        "severity": "Moderate",
        "patterns": [r"\binfiltrates?\b", r"\bhaz(?:y|iness)\b", r"\bpatchy opacit(?:y|ies)\b"],
        "advice": "Review respiratory symptoms and repeat imaging or CT chest if clinically indicated.",
    },
    {
        "id": "pneumothorax",
        "label": "Pneumothorax",
        "category": "Pulmonary Imaging",
        "severity": "Critical",
        "patterns": [r"\bpneumothorax\b", r"\bcollapsed lung\b"],
        "advice": "Seek immediate emergency medical care for urgent cardiopulmonary assessment.",
    },
    {
        "id": "atherosclerosis",
        "label": "Aortic / Coronary Calcification",
        "category": "Vascular Imaging",
        "severity": "Moderate",
        "patterns": [r"\batherosclero(?:sis|tic)\b", r"\baortic calcification\b", r"\bcalcified aorta\b", r"\bcoronary calcification\b"],
        "advice": "Review lipid profile, blood pressure targets, and long-term cardiovascular prevention.",
    },
    {
        "id": "nodule",
        "label": "Pulmonary Nodule / Mass",
        "category": "Pulmonary Imaging",
        "severity": "High",
        "patterns": [r"\bpulmonary nodule\b", r"\blung nodule\b", r"\blung mass\b", r"\bsolitary nodule\b"],
        "advice": "Follow-up diagnostic CT chest and specialist review per nodule size/risk guidelines.",
    },
    {
        "id": "ischemia_ecg",
        "label": "ST-T / Ischemic ECG Changes",
        "category": "Cardiac Diagnostics",
        "severity": "High",
        "patterns": [r"\bst[\s\-]?t(?: wave)? abnormalit(?:y|ies)\b", r"\bst[\s\-]?segment depression\b", r"\bt[\s\-]?wave inversion\b", r"\bischemi(?:a|c)\b"],
        "advice": "Arrange prompt cardiology review and correlate with cardiac enzymes and exertional symptoms.",
    },
    {
        "id": "lvh",
        "label": "Left Ventricular Hypertrophy (LVH)",
        "category": "Cardiac Diagnostics",
        "severity": "Moderate",
        "patterns": [r"\bleft ventricular hypertrophy\b", r"\blvh\b"],
        "advice": "Optimize blood pressure control and consider echocardiography to evaluate wall thickness.",
    },
    {
        "id": "proteinuria",
        "label": "Proteinuria / Albuminuria",
        "category": "Renal Finding",
        "severity": "Moderate",
        "patterns": [r"\bproteinuria\b", r"\balbuminuria\b", r"\bmicroalbuminuria\b"],
        "advice": "Confirm with urine albumin-to-creatinine ratio (uACR) and evaluate renal function (eGFR).",
    },
    {
        "id": "anemia",
        "label": "Anemia Indicator",
        "category": "Hematology Finding",
        "severity": "Moderate",
        "patterns": [r"\banemi(?:a|c)\b", r"\blow hemoglobin\b", r"\blow haemoglobin\b"],
        "advice": "Investigate underlying cause (iron studies, B12/folate, or chronic kidney disease).",
    },
    {
        "id": "hypertension_narrative",
        "label": "Documented Hypertension",
        "category": "Clinical History",
        "severity": "Moderate",
        "patterns": [r"\bchronic hypertension\b", r"\bknown hypertension\b", r"\bhypertensive\b", r"\belevated blood pressure\b"],
        "advice": "Monitor home BP regularly and review antihypertensive plan with primary care.",
    },
    {
        "id": "diabetes_narrative",
        "label": "Documented Hyperglycemia / Diabetes",
        "category": "Metabolic Finding",
        "severity": "Moderate",
        "patterns": [r"\btype 2 diabetes\b", r"\bhyperglycemia\b", r"\bprediabetes\b", r"\buncontrolled diabetes\b"],
        "advice": "Correlate with repeat HbA1c, fasting glucose, and comprehensive retinal/renal screening.",
    },
]

NEGATION_WORDS = (
    r"(?:no|not|without|absent|negative for|free of|clear of|denies|no evidence of|"
    r"no acute|no significant|rules out|ruled out|unlikely|unremarkable)"
)


def extract_text_from_pdf(file_bytes: bytes) -> tuple[str, int]:
    """Validate PDF signature and extract selectable text across all pages."""
    if not file_bytes.startswith(b"%PDF-"):
        raise ValueError("Uploaded file is not a valid PDF document (missing %PDF- header).")
    if len(file_bytes) > MAX_PDF_BYTES:
        raise ValueError("PDF file exceeds the maximum allowed size of 10 MB.")

    reader = PdfReader(io.BytesIO(file_bytes))
    if reader.is_encrypted:
        raise ValueError("Password-protected/encrypted PDFs cannot be parsed. Please upload an unlocked PDF.")

    pages: list[str] = []
    for page in reader.pages:
        try:
            txt = page.extract_text() or ""
        except Exception:
            txt = ""
        if txt.strip():
            pages.append(txt)

    return "\n\n".join(pages), len(reader.pages)


def detect_report_category(text: str) -> tuple[str, list[dict[str, Any]]]:
    """Infer the best-matching medical report category from keyword density."""
    lower = text.lower()
    scores: dict[str, int] = {}
    for cat_id, keywords in CATEGORY_KEYWORDS.items():
        score = 0
        for kw in keywords:
            if kw in lower:
                score += 2 if " " in kw else 1
        scores[cat_id] = score

    # Strong multi-domain reports become general_checkup
    active_domains = sum(1 for k in ("xray_report", "cardiac_ecg", "renal_urinalysis", "diabetes_panel") if scores[k] >= 3)
    if active_domains >= 3 or scores["general_checkup"] >= 2:
        detected = "general_checkup"
    else:
        best_cat, best_score = max(scores.items(), key=lambda kv: kv[1])
        detected = best_cat if best_score > 0 else "blood_test"

    ranked = [
        {"category": k, "score": v}
        for k, v in sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
        if v > 0
    ]
    return detected, ranked


def _parse_dipstick_grade(raw_val: str) -> int | None:
    token = raw_val.strip().lower()
    if token in {"neg", "negative", "nil", "absent", "none", "normal", "0"}:
        return 0
    if token in {"trace", "tr", "±", "+/-"}:
        return 1
    if "+" in token:
        return min(5, token.count("+"))
    m = re.search(r"[0-5]", token)
    return int(m.group(0)) if m else None


def _clip(value: float, lo: float | None, hi: float | None) -> float:
    if lo is not None:
        value = max(lo, value)
    if hi is not None:
        value = min(hi, value)
    return value


def _flag_value(name: str, value: float) -> str:
    if name not in REFERENCE_BOUNDS:
        return "Recorded"
    lo, hi, _, _ = REFERENCE_BOUNDS[name]
    if lo is not None and value < lo:
        return "Low"
    if hi is not None and value > hi:
        return "High"
    return "Normal"


def _find_numeric(text: str, patterns: list[str]) -> tuple[float, str] | None:
    for pat in patterns:
        match = re.search(pat, text, flags=re.IGNORECASE)
        if match:
            try:
                num = float(match.group(1))
                snippet = re.sub(r"\s+", " ", match.group(0)).strip()[:90]
                return num, snippet
            except ValueError:
                continue
    return None


def extract_patient_details(text: str, extracted: dict[str, float] | None = None) -> dict[str, Any]:
    """Extract patient demographics, IDs, dates, facility, physician, and key vitals from report text."""
    ext = extracted or {}
    details: dict[str, Any] = {
        "name": None,
        "age": None,
        "age_display": None,
        "sex": None,
        "patient_id": None,
        "dob": None,
        "report_date": None,
        "referred_by": None,
        "facility": None,
        "study_type": None,
        "blood_pressure": None,
        "heart_rate": None,
        "bmi": None,
        "height": None,
        "weight": None,
        "spo2": None,
        "extras": [],
    }

    # Patient Name (avoid matching trailing field labels on the same line)
    name_pats = [
        r"\b(?:patient\s+name|full\s+name|pt\.?\s+name|patient|name)\s*[:\-]\s*([^\r\n|]+)",
    ]
    for pat in name_pats:
        m = re.search(pat, text, flags=re.IGNORECASE)
        if m:
            raw = re.split(
                r"\s{2,}|\b(?:age|sex|gender|dob|date|mrn|id|uhid|report|study|blood\s+pressure|bp|ref(?:erred)?)\s*[:\-/]",
                m.group(1),
                maxsplit=1,
                flags=re.IGNORECASE,
            )[0]
            clean = re.sub(r"\s+", " ", raw).strip(" .,:;-|")
            if 2 <= len(clean) <= 64 and not re.match(r"^(?:male|female|adult|report|test|lab)\b$", clean, re.I):
                details["name"] = clean
                break

    # Composite Age / Sex (e.g. "Age/Sex: 58/M" or "58Y / Female")
    comp = re.search(
        r"\b(?:age\s*/\s*(?:sex|gender))\s*[:\-]?\s*(\d{2})\s*(?:y|yr|yrs|years?)?\s*[/\-,\s]\s*(male|female|m|f)\b",
        text,
        flags=re.IGNORECASE,
    )
    if comp:
        age_num = int(comp.group(1))
        if 1 <= age_num <= 120:
            details["age"] = age_num
            details["age_display"] = f"{age_num} yrs"
        details["sex"] = "Male" if comp.group(2).lower().startswith("m") else "Female"

    # Individual Age & Sex fallbacks from extracted map or text
    if details["age"] is None:
        if "age" in ext:
            a = int(round(ext["age"]))
            details["age"] = a
            details["age_display"] = f"{a} yrs"
        else:
            am = _find_numeric(text, [
                r"\bage\s*[:\-/]?\s*(\d{2})\s*(?:y|yr|yrs|years)?\b",
                r"\b(\d{2})\s*(?:year|yr)[\s\-]?old\b",
            ])
            if am and 1 <= am[0] <= 120:
                a = int(am[0])
                details["age"] = a
                details["age_display"] = f"{a} yrs"

    if details["sex"] is None:
        if "sex" in ext:
            details["sex"] = "Male" if int(round(ext["sex"])) == 1 else "Female"
        else:
            sm = re.search(r"\b(?:sex|gender)\s*[:\-]?\s*(male|female|m\b|f\b)", text, flags=re.IGNORECASE)
            if sm:
                details["sex"] = "Male" if sm.group(1).lower().startswith("m") else "Female"

    # Patient ID / MRN / UHID
    pid_m = re.search(r"\b(?:patient\s*id|mrn|uhid|accession(?:\s*no)?|lab\s*(?:id|no)|id\s*no)\s*[:\-#]?\s*([A-Z0-9\-/]{3,28})", text, flags=re.IGNORECASE)
    if pid_m:
        details["patient_id"] = pid_m.group(1).strip()

    # DOB
    dob_m = re.search(r"\b(?:dob|date\s+of\s+birth|birth\s+date)\s*[:\-]?\s*(\d{1,4}[\-/]\d{1,2}[\-/]\d{1,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})", text, flags=re.IGNORECASE)
    if dob_m:
        details["dob"] = dob_m.group(1).strip()

    # Report Date
    date_m = re.search(r"\b(?:report\s+date|study\s+date|collected(?:\s+on)?|date\s+of\s+service|test\s+date|date)\s*[:\-]?\s*(\d{1,4}[\-/]\d{1,2}[\-/]\d{1,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4})", text, flags=re.IGNORECASE)
    if date_m:
        details["report_date"] = date_m.group(1).strip()

    # Referring Physician
    doc_m = re.search(r"\b(?:referred\s+by|ordering\s+physician|physician|doctor|consultant|attending)\s*[:\-]\s*([^\r\n|]{3,50})", text, flags=re.IGNORECASE)
    if doc_m:
        details["referred_by"] = re.sub(r"\s+", " ", doc_m.group(1)).strip(" .,:;")

    # Study / Report Type line
    study_m = re.search(r"\b(?:report\s+type|study|examination|panel)\s*[:\-]\s*([^\r\n|]{3,60})", text, flags=re.IGNORECASE)
    if study_m:
        details["study_type"] = re.sub(r"\s+", " ", study_m.group(1)).strip(" .,:;")

    # Facility (usually 2nd line with Hospital / Lab / Diagnostics / Imaging / Center / Clinic / Institute)
    fac_m = re.search(r"^([^\r\n]{4,80}(?:laboratory|lab|hospital|clinic|diagnostics|imaging|radiology|institute|center|centre)[^\r\n]{0,30})$", text, flags=re.IGNORECASE | re.MULTILINE)
    if fac_m:
        details["facility"] = re.sub(r"\s+", " ", fac_m.group(1)).strip()

    # Vitals (full systolic/diastolic BP, HR, SpO2, Height, Weight, BMI)
    bp_full = re.search(r"\b(?:resting\s+|systolic\s+)?(?:blood\s+pressure|bp)\s*[:\-=]?\s*(\d{2,3}\s*/\s*\d{2,3})\s*(?:mm\s?hg)?", text, flags=re.IGNORECASE)
    if bp_full:
        details["blood_pressure"] = f"{re.sub(r'\\s+', '', bp_full.group(1))} mmHg"
    elif "resting_bp" in ext:
        details["blood_pressure"] = f"{ext['resting_bp']:g} mmHg"

    hr_m = _find_numeric(text, [r"\b(?:heart\s+rate|pulse(?:\s+rate)?|hr)\s*[:\-=]?\s*(\d{2,3})\s*(?:bpm|/min)"])
    if hr_m and 35 <= hr_m[0] <= 230:
        details["heart_rate"] = f"{hr_m[0]:g} bpm"

    spo2_m = _find_numeric(text, [r"\b(?:spo2|oxygen\s+saturation|o2\s+sat)\s*[:\-=]?\s*(\d{2,3})\s*%"])
    if spo2_m and 50 <= spo2_m[0] <= 100:
        details["spo2"] = f"{spo2_m[0]:g}%"

    ht_m = _find_numeric(text, [r"\bheight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*(cm)\b"])
    wt_m = _find_numeric(text, [r"\bweight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*(kg)\b"])
    if ht_m:
        details["height"] = f"{ht_m[0]:g} cm"
    if wt_m:
        details["weight"] = f"{wt_m[0]:g} kg"
    if "bmi" in ext:
        details["bmi"] = f"{ext['bmi']:g} kg/m²"

    # Notable supplemental markers for patient context
    extras_specs = [
        ("eGFR", [r"\begfr\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:ml/min(?:/1\.73m2)?)?"], "mL/min/1.73m²"),
        ("LDL", [r"\bldl(?:\s+cholesterol)?\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:mg/dl)?"], "mg/dL"),
        ("HDL", [r"\bhdl(?:\s+cholesterol)?\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:mg/dl)?"], "mg/dL"),
        ("Triglycerides", [r"\btriglycerides?\s*[:\-=]?\s*(\d{2,4}(?:\.\d+)?)\s*(?:mg/dl)?"], "mg/dL"),
        ("WBC", [r"\bwbc(?:\s+count)?\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?|\d{4,5})"], "/µL or ×10³/µL"),
        ("Platelets", [r"\bplatelets?(?:\s+count)?\s*[:\-=]?\s*(\d{2,3}(?:,\d{3})?|\d{5,6})"], "/µL or ×10³/µL"),
    ]
    for label, pats, unit in extras_specs:
        for pat in pats:
            em = re.search(pat, text, flags=re.IGNORECASE)
            if em:
                details["extras"].append({"label": label, "value": f"{em.group(1)} {unit}".strip()})
                break

    return details


def extract_biomarkers(text: str) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """Extract normalized numeric/categorical biomarkers and source snippets from report text."""
    extracted: dict[str, float] = {}
    records: list[dict[str, Any]] = []

    def record(canonical: str, label: str, val: float, unit: str, snippet: str, display_override: str | None = None):
        if canonical in extracted:
            return
        extracted[canonical] = val
        ref_str = REFERENCE_BOUNDS[canonical][3] if canonical in REFERENCE_BOUNDS else "Clinical / Categorical"
        status = _flag_value(canonical, val) if display_override is None else (
            "Normal" if val == 0 and canonical in {"albumin", "sugar", "exercise_angina", "fasting_bs", "resting_ecg", "st_slope", "thalassemia", "major_vessels"} else "Flagged"
        )
        records.append({
            "feature": canonical,
            "label": label,
            "value": round(val, 3),
            "display_value": display_override if display_override is not None else f"{val:g} {unit}".strip(),
            "unit": unit,
            "reference_range": ref_str,
            "status": status,
            "snippet": snippet,
        })

    # Demographics (supports "Age: 58 years", "58 yo", and composite "Age/Sex: 58/M")
    comp_as = re.search(
        r"\b(?:age\s*/\s*(?:sex|gender))\s*[:\-]?\s*(\d{2})\s*(?:y|yr|yrs|years?)?\s*[/\-,\s]\s*(male|female|m|f)\b",
        text,
        flags=re.IGNORECASE,
    )
    if comp_as:
        age_c = float(comp_as.group(1))
        if 18 <= age_c <= 95:
            record("age", "Age", age_c, "yrs", comp_as.group(0).strip())
        sex_c = 1.0 if comp_as.group(2).lower().startswith("m") else 0.0
        record("sex", "Biological Sex", sex_c, "", comp_as.group(0).strip(), "Male" if sex_c == 1 else "Female")

    m = _find_numeric(text, [
        r"\bage\s*[:\-/]?\s*(\d{2})\s*(?:y|yr|yrs|years)?\b",
        r"\b(\d{2})\s*(?:year|yr)[\s\-]?old\b",
    ])
    if m and 18 <= m[0] <= 95:
        record("age", "Age", m[0], "yrs", m[1])

    sex_match = re.search(r"\b(?:sex|gender)\s*[:\-]?\s*(male|female|m\b|f\b)", text, flags=re.IGNORECASE)
    if sex_match:
        raw_sex = sex_match.group(1).lower()
        val = 1.0 if raw_sex.startswith("m") else 0.0
        record("sex", "Biological Sex", val, "", re.sub(r"\s+", " ", sex_match.group(0)).strip(), "Male" if val == 1 else "Female")

    # Auto-compute BMI from Height (cm) and Weight (kg) if BMI isn't stated explicitly
    if "bmi" not in extracted:
        ht_m = _find_numeric(text, [r"\bheight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*cm\b"])
        wt_m = _find_numeric(text, [r"\bweight\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*kg\b"])
        if ht_m and wt_m and 110 <= ht_m[0] <= 230 and 25 <= wt_m[0] <= 250:
            bmi_est = _clip(round(wt_m[0] / ((ht_m[0] / 100.0) ** 2), 1), 15.0, 55.0)
            record("bmi", "Body Mass Index (from H/W)", bmi_est, "kg/m²", f"{ht_m[0]:g} cm, {wt_m[0]:g} kg")

    # Blood Pressure (capture systolic from e.g. 142/88 mmHg)
    bp_match = _find_numeric(text, [
        r"\b(?:resting\s+|systolic\s+)?(?:blood\s+pressure|bp)\s*[:\-=]?\s*(\d{2,3})\s*(?:/\s*\d{2,3})?\s*(?:mm\s?hg)?",
    ])
    if bp_match and 75 <= bp_match[0] <= 240:
        bp_val = _clip(bp_match[0], 80, 230)
        record("resting_bp", "Systolic Blood Pressure", bp_val, "mmHg", bp_match[1])
        extracted["blood_pressure"] = _clip(bp_val, 80, 220)

    # Numeric lab & diagnostic specs: (canonical_key, label, unit, min_clip, max_clip, regexes)
    numeric_specs: list[tuple[str, str, str, float, float, list[str]]] = [
        (
            "cholesterol", "Total Cholesterol", "mg/dL", 100, 480,
            [r"\b(?:total\s+)?cholesterol\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*(?:mg/dl)?"],
        ),
        (
            "glucose", "Fasting Plasma Glucose", "mg/dL", 55, 320,
            [
                r"\bfasting\s+(?:plasma\s+|blood\s+)?(?:glucose|sugar|fbs)\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)",
                r"\bfbs\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)",
            ],
        ),
        (
            "blood_glucose_random", "Random Blood Glucose", "mg/dL", 60, 420,
            [
                r"\b(?:random|post[\s\-]?prandial|rbs|ppbs)\s+(?:blood\s+)?(?:glucose|sugar)?\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)",
                r"\brbs\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)",
                r"\bglucose\s*[:\-=]?\s*(\d{2,3}(?:\.\d+)?)\s*mg/dl",
            ],
        ),
        (
            "hba1c", "HbA1c", "%", 4.0, 13.5,
            [r"\b(?:hba1c|hb\s?a1c|glycated\s+hemoglobin|a1c)\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*%?"],
        ),
        (
            "insulin", "Fasting Serum Insulin", "µU/mL", 2, 450,
            [r"\b(?:fasting\s+)?(?:serum\s+)?insulin\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:µu/ml|uu/ml|miu/l)?"],
        ),
        (
            "bmi", "Body Mass Index (BMI)", "kg/m²", 15.0, 55.0,
            [r"\b(?:body\s+mass\s+index|bmi)\s*[:\-=]?\s*(\d{2}(?:\.\d+)?)\s*(?:kg/m2|kg/m²)?"],
        ),
        (
            "physical_activity", "Weekly Physical Activity", "hrs/wk", 0.0, 20.0,
            [r"\b(?:physical\s+activity|exercise)\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:hrs?|hours?)(?:/wk|\s*per\s*week)?"],
        ),
        (
            "pregnancies", "Prior Pregnancies", "count", 0, 14,
            [r"\b(?:pregnancies|gravida)\s*[:\-=]?\s*(\d{1,2})"],
        ),
        (
            "serum_creatinine", "Serum Creatinine", "mg/dL", 0.4, 10.5,
            [r"\b(?:serum\s+|s\.\s*)?creatinine\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:mg/dl)?"],
        ),
        (
            "blood_urea", "Blood Urea", "mg/dL", 10, 220,
            [
                r"\b(?:blood\s+)?urea\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:mg/dl)?",
            ],
        ),
        (
            "sodium", "Serum Sodium", "mEq/L", 115, 158,
            [r"\b(?:serum\s+)?sodium(?:\s*\(na\+?\))?\s*[:\-=]?\s*(\d{3}(?:\.\d+)?)\s*(?:meq/l|mmol/l)?"],
        ),
        (
            "potassium", "Serum Potassium", "mEq/L", 2.5, 7.5,
            [r"\b(?:serum\s+)?potassium(?:\s*\(k\+?\))?\s*[:\-=]?\s*(\d(?:\.\d+)?)\s*(?:meq/l|mmol/l)?"],
        ),
        (
            "hemoglobin", "Hemoglobin", "g/dL", 5.5, 18.0,
            [r"\b(?:h[ae]moglobin|hgb|\bhb\b)\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*(?:g/dl|gm/dl)?"],
        ),
        (
            "max_hr", "Max Heart Rate Achieved", "bpm", 65, 215,
            [
                r"\b(?:max(?:imum)?\s+heart\s+rate|peak\s+hr|thalach)\s*[:\-=]?\s*(\d{2,3})\s*(?:bpm)?",
                r"\bheart\s+rate\s*[:\-=]?\s*(\d{2,3})\s*bpm",
            ],
        ),
        (
            "oldpeak", "ST Depression (Oldpeak)", "mm", 0.0, 6.2,
            [r"\b(?:oldpeak|st[\s\-]?depression)\s*[:\-=]?\s*(\d(?:\.\d+)?)\s*(?:mm)?"],
        ),
        (
            "specific_gravity", "Urine Specific Gravity", "", 1.005, 1.025,
            [r"\bspecific\s+gravity\s*[:\-=]?\s*(1\.0[0-2][05])\b"],
        ),
    ]

    for key, label, unit, lo, hi, pats in numeric_specs:
        found = _find_numeric(text, pats)
        if found:
            val, snippet = found
            record(key, label, _clip(val, lo, hi), unit, snippet)

    # BUN conversion fallback (Blood Urea ≈ BUN × 2.14) if blood_urea not directly found
    if "blood_urea" not in extracted:
        bun = _find_numeric(text, [r"\bbun\s*[:\-=]?\s*(\d{1,3}(?:\.\d+)?)\s*(?:mg/dl)?"])
        if bun:
            urea_est = _clip(round(bun[0] * 2.14, 0), 10, 220)
            record("blood_urea", "Blood Urea (est. from BUN)", urea_est, "mg/dL", bun[1])

    # mmol/L unit conversions when explicitly labelled in SI units
    if "glucose" not in extracted:
        g_si = _find_numeric(text, [r"\bfasting\s+(?:plasma\s+|blood\s+)?glucose\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol/l"])
        if g_si:
            record("glucose", "Fasting Glucose (from mmol/L)", _clip(round(g_si[0] * 18.018, 0), 55, 320), "mg/dL", g_si[1])
    if "cholesterol" not in extracted:
        c_si = _find_numeric(text, [r"\b(?:total\s+)?cholesterol\s*[:\-=]?\s*(\d{1,2}(?:\.\d+)?)\s*mmol/l"])
        if c_si:
            record("cholesterol", "Total Cholesterol (from mmol/L)", _clip(round(c_si[0] * 38.67, 0), 100, 480), "mg/dL", c_si[1])

    # Cross-populate glucose <-> blood_glucose_random if only one appears
    if "glucose" in extracted and "blood_glucose_random" not in extracted:
        extracted["blood_glucose_random"] = _clip(extracted["glucose"], 60, 420)
    elif "blood_glucose_random" in extracted and "glucose" not in extracted:
        extracted["glucose"] = _clip(extracted["blood_glucose_random"], 55, 320)

    # Derive fasting_bs flag from glucose when available
    if "glucose" in extracted and "fasting_bs" not in extracted:
        fbs_val = 1.0 if extracted["glucose"] > 120 else 0.0
        record(
            "fasting_bs",
            "Fasting Blood Sugar > 120",
            fbs_val,
            "",
            f"Derived from Glucose {extracted['glucose']:g} mg/dL",
            "Yes (> 120 mg/dL)" if fbs_val == 1 else "No (≤ 120 mg/dL)",
        )

    # Snap specific_gravity to valid categorical step
    if "specific_gravity" in extracted:
        valid_sg = [1.005, 1.010, 1.015, 1.020, 1.025]
        extracted["specific_gravity"] = min(valid_sg, key=lambda x: abs(x - extracted["specific_gravity"]))

    # Urine Albumin & Sugar dipstick
    alb_m = re.search(
        r"\b(?:urine\s+)?(?:albumin|protein)\s*[:\-=]?\s*(negative|neg|nil|absent|trace|tr|\+{1,5}|[0-5])",
        text,
        flags=re.IGNORECASE,
    )
    if alb_m:
        grade = _parse_dipstick_grade(alb_m.group(1))
        if grade is not None:
            record("albumin", "Urine Albumin Dipstick", float(grade), "grade", alb_m.group(0).strip(), f"Grade {grade} ({alb_m.group(1)})")

    sug_m = re.search(
        r"\b(?:urine\s+)?(?:sugar|glucosuria)\s*[:\-=]?\s*(negative|neg|nil|absent|trace|tr|\+{1,5}|[0-5])",
        text,
        flags=re.IGNORECASE,
    )
    if sug_m:
        grade = _parse_dipstick_grade(sug_m.group(1))
        if grade is not None:
            record("sugar", "Urine Sugar Dipstick", float(grade), "grade", sug_m.group(0).strip(), f"Grade {grade} ({sug_m.group(1)})")

    # Categorical cardiac & history cues
    ang_m = re.search(r"\bexercise[\s\-]?(?:induced\s+)?angina\s*[:\-=]?\s*(yes|positive|present|no|negative|absent)\b", text, flags=re.IGNORECASE)
    if ang_m:
        val = 1.0 if ang_m.group(1).lower() in {"yes", "positive", "present"} else 0.0
        record("exercise_angina", "Exercise-Induced Angina", val, "", ang_m.group(0).strip(), "Yes" if val == 1 else "No")

    cp_m = re.search(r"\bchest\s+pain(?:\s+type)?\s*[:\-=]?\s*(typical angina|atypical angina|non[\s\-]?anginal|asymptomatic)", text, flags=re.IGNORECASE)
    if cp_m:
        raw_cp = cp_m.group(1).lower()
        cp_map = {"typical angina": 0, "atypical angina": 1, "non-anginal": 2, "non anginal": 2, "asymptomatic": 3}
        val = float(cp_map.get(raw_cp, 1))
        record("chest_pain_type", "Chest Pain Type", val, "", cp_m.group(0).strip(), cp_m.group(1).title())

    ecg_m = re.search(r"\bresting\s+ecg\s*[:\-=]?\s*(normal|st[\s\-]?t(?: wave)? abnormalit\w*|left ventricular hypertrophy|lvh)", text, flags=re.IGNORECASE)
    if ecg_m:
        raw_e = ecg_m.group(1).lower()
        val = 0.0 if "normal" in raw_e else (2.0 if "hypertrophy" in raw_e or "lvh" in raw_e else 1.0)
        lbl = "Normal" if val == 0 else ("LV Hypertrophy" if val == 2 else "ST-T Abnormality")
        record("resting_ecg", "Resting ECG Result", val, "", ecg_m.group(0).strip(), lbl)

    slope_m = re.search(r"\bst[\s\-]?slope\s*[:\-=]?\s*(upsloping|flat|downsloping)", text, flags=re.IGNORECASE)
    if slope_m:
        smap = {"upsloping": 0.0, "flat": 1.0, "downsloping": 2.0}
        val = smap[slope_m.group(1).lower()]
        record("st_slope", "Peak Exercise ST Slope", val, "", slope_m.group(0).strip(), slope_m.group(1).title())

    ves_m = re.search(r"\b(?:major\s+)?vessels(?:\s+colored)?\s*[:\-=]?\s*([0-3])\b", text, flags=re.IGNORECASE)
    if ves_m:
        val = float(ves_m.group(1))
        record("major_vessels", "Major Vessels Colored", val, "vessels", ves_m.group(0).strip(), f"{int(val)} vessels")

    thal_m = re.search(r"\bthalassemia(?:\s+defect)?\s*[:\-=]?\s*(normal|fixed|reversible)", text, flags=re.IGNORECASE)
    if thal_m:
        tmap = {"normal": 0.0, "fixed": 1.0, "reversible": 2.0}
        val = tmap[thal_m.group(1).lower()]
        record("thalassemia", "Thalassemia Defect", val, "", thal_m.group(0).strip(), thal_m.group(1).title())

    htn_m = re.search(r"\b(?:known\s+|history\s+of\s+)?hypertension\s*[:\-=]?\s*(yes|present|positive|no|absent|negative)\b", text, flags=re.IGNORECASE)
    if htn_m:
        val = 1.0 if htn_m.group(1).lower() in {"yes", "present", "positive"} else 0.0
        record("hypertension", "Known Hypertension", val, "", htn_m.group(0).strip(), "Yes" if val == 1 else "No")

    fam_m = re.search(r"\bfamily\s+history(?:\s+of\s+diabetes)?\s*[:\-=]?\s*(yes|present|positive|no|none|negative)\b", text, flags=re.IGNORECASE)
    if fam_m:
        val = 1.0 if fam_m.group(1).lower() in {"yes", "present", "positive"} else 0.0
        record("family_history", "Family History of Diabetes", val, "", fam_m.group(0).strip(), "Yes" if val == 1 else "No")

    return extracted, records


def extract_clinical_findings(text: str) -> list[dict[str, Any]]:
    """Detect imaging & narrative findings while filtering negated phrases ('no pleural effusion')."""
    findings: list[dict[str, Any]] = []
    sentences = re.split(r"(?<=[.!?;\n])\s+", text)

    for spec in IMAGING_AND_CLINICAL_PATTERNS:
        detected_status: str | None = None
        evidence_sentence = ""
        for pat in spec["patterns"]:
            for sent in sentences:
                clean = sent.strip()
                if not clean:
                    continue
                m = re.search(pat, clean, flags=re.IGNORECASE)
                if not m:
                    continue
                prefix = clean[max(0, m.start() - 48):m.start()]
                is_negated = bool(re.search(rf"\b{NEGATION_WORDS}\b[^.;\n]{{0,32}}$", prefix, flags=re.IGNORECASE))
                if is_negated:
                    if detected_status is None:
                        detected_status = "negative"
                        evidence_sentence = clean[:150]
                else:
                    detected_status = "positive"
                    evidence_sentence = clean[:150]
                    break
            if detected_status == "positive":
                break

        if detected_status is not None:
            findings.append({
                "id": spec["id"],
                "label": spec["label"],
                "category": spec["category"],
                "status": "detected" if detected_status == "positive" else "ruled_out",
                "severity": spec["severity"] if detected_status == "positive" else "Normal",
                "evidence": evidence_sentence,
                "recommendation": spec["advice"] if detected_status == "positive" else "Explicitly noted as absent/normal in report.",
            })

    # Sort detected high-severity findings first
    sev_rank = {"Critical": 0, "High": 1, "Moderate": 2, "Normal": 3}
    findings.sort(key=lambda f: (0 if f["status"] == "detected" else 1, sev_rank.get(f["severity"], 4)))
    return findings


def build_panel_features(disease_id: str, extracted: dict[str, float]) -> tuple[dict[str, float], list[str], list[str]]:
    """Fill a disease model's required schema using extracted PDF values + cohort defaults."""
    fmap = get_feature_map(disease_id)
    features: dict[str, float] = {}
    used_extracted: list[str] = []
    used_defaults: list[str] = []

    for fname, spec in fmap.items():
        if fname in extracted:
            val = float(extracted[fname])
            if spec["type"] == "number":
                val = _clip(val, spec.get("min"), spec.get("max"))
                if spec.get("step", 1) >= 1:
                    val = round(val)
                else:
                    val = round(val, 1)
            elif spec["type"] == "select":
                valid_opts = [float(o["value"]) for o in spec.get("options", [])]
                if valid_opts:
                    val = min(valid_opts, key=lambda o: abs(o - val))
            features[fname] = val
            used_extracted.append(spec["label"])
        else:
            features[fname] = float(spec["default"])
            used_defaults.append(spec["label"])

    return features, used_extracted, used_defaults


def select_target_panels(category_id: str, extracted: dict[str, float]) -> list[str]:
    """Decide which ML disease risk models should run for this uploaded report."""
    base = list(CATEGORY_MAP.get(category_id, CATEGORY_MAP["auto"])["target_panels"])

    # Dynamically add a panel if strong markers for it were actually found in the PDF
    if any(k in extracted for k in ("hba1c", "glucose", "insulin", "bmi")) and "diabetes" not in base:
        base.append("diabetes")
    if any(k in extracted for k in ("serum_creatinine", "blood_urea", "albumin", "hemoglobin", "specific_gravity")) and "ckd" not in base:
        base.append("ckd")
    if any(k in extracted for k in ("cholesterol", "oldpeak", "max_hr", "resting_ecg", "exercise_angina", "major_vessels")) and "heart_disease" not in base:
        base.append("heart_disease")

    ordered = [d for d in ("heart_disease", "diabetes", "ckd") if d in base]
    return ordered or ["heart_disease"]


def synthesize_diagnosis(
    category_id: str,
    extracted_records: list[dict[str, Any]],
    findings: list[dict[str, Any]],
    predictions: list[dict[str, Any]],
) -> dict[str, Any]:
    """Combine ML disease risks, abnormal lab markers & imaging findings into a structured diagnosis summary."""
    positive_findings = [f for f in findings if f["status"] == "detected"]
    abnormal_labs = [r for r in extracted_records if r["status"] in {"High", "Low", "Flagged"}]

    sev_rank = {"Low": 0, "Normal": 0, "Moderate": 1, "High": 2, "Critical": 3}
    highest_tier = "Low"
    highest_score = 0

    for p in predictions:
        s = sev_rank.get(p["risk_tier"], 0)
        if s > highest_score:
            highest_score = s
            highest_tier = p["risk_tier"]
    for f in positive_findings:
        s = sev_rank.get(f["severity"], 0)
        if s > highest_score:
            highest_score = s
            highest_tier = f["severity"]

    tier_colors = {"Low": "#059669", "Moderate": "#d97706", "High": "#ea580c", "Critical": "#dc2626"}
    cat_name = CATEGORY_MAP.get(category_id, CATEGORY_MAP["blood_test"])["name"]

    headline_parts: list[str] = []
    if positive_findings:
        names = ", ".join(f["label"] for f in positive_findings[:3])
        headline_parts.append(f"Report identifies {len(positive_findings)} notable finding(s): {names}.")
    if abnormal_labs:
        labs = ", ".join(f"{r['label']} ({r['display_value']})" for r in abnormal_labs[:4])
        headline_parts.append(f"Abnormal/flagged markers: {labs}.")
    if predictions:
        top_p = max(predictions, key=lambda x: x["probability"])
        headline_parts.append(
            f"Highest ML-predicted panel risk is {top_p['disease_name']} at {top_p['probability_pct']:.1f}% ({top_p['risk_tier']} risk)."
        )

    if not headline_parts:
        headline_parts.append(
            f"Reviewed {cat_name}: extracted values appear within expected reference thresholds with no acute abnormalities flagged."
        )

    recommended_actions: list[str] = []
    for f in positive_findings:
        if f["recommendation"] not in recommended_actions:
            recommended_actions.append(f["recommendation"])
    for p in sorted(predictions, key=lambda x: x["probability"], reverse=True):
        if p["risk_tier"] in {"Moderate", "High", "Critical"}:
            for tip in p["guidance"][:2]:
                if tip not in recommended_actions:
                    recommended_actions.append(tip)

    if not recommended_actions:
        recommended_actions = [
            "Share this report with your primary care physician during routine follow-up.",
            "Continue preventive lifestyle habits and scheduled annual screening panels.",
        ]

    # Condition-specific plain-language synthesis note
    conditions_flagged: list[str] = []
    for p in predictions:
        if p["risk_tier"] in {"High", "Critical"}:
            conditions_flagged.append(f"Elevated {p['disease_name']} Risk ({p['risk_tier']})")
        elif p["risk_tier"] == "Moderate":
            conditions_flagged.append(f"Borderline {p['disease_name']} Risk (Moderate)")
    for f in positive_findings:
        conditions_flagged.append(f["label"])

    return {
        "overall_priority": highest_tier,
        "priority_color": tier_colors.get(highest_tier, "#059669"),
        "report_category_name": cat_name,
        "summary": " ".join(headline_parts),
        "conditions_flagged": conditions_flagged,
        "abnormal_marker_count": len(abnormal_labs),
        "positive_finding_count": len(positive_findings),
        "recommended_actions": recommended_actions[:6],
        "disclaimer": DISCLAIMER,
    }
