"""Generate realistic sample medical report PDFs for testing PDF upload & extraction."""

from __future__ import annotations

import io
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


SAMPLE_REPORTS: dict[str, dict] = {
    "blood_test": {
        "title": "COMPLETE BLOOD COUNT & BASIC METABOLIC PANEL",
        "subtitle": "Horizon Diagnostics Reference Laboratory (Sample Report)",
        "patient": [
            ("Patient Name:", "Sample Case — R. Sharma"),
            ("Age: 58 years", "Sex: Male"),
            ("Report Type:", "Blood Test / CBC & BMP"),
            ("Blood Pressure:", "146/92 mmHg"),
        ],
        "table_headers": ["Test / Biomarker", "Result", "Unit", "Reference Range", "Flag"],
        "rows": [
            ["Hemoglobin", "11.2", "g/dL", "12.0 - 16.5", "LOW"],
            ["Fasting Glucose", "144", "mg/dL", "70 - 99", "HIGH"],
            ["HbA1c", "6.9", "%", "< 5.7", "HIGH"],
            ["Total Cholesterol", "258", "mg/dL", "< 200", "HIGH"],
            ["Serum Creatinine", "1.7", "mg/dL", "0.6 - 1.2", "HIGH"],
            ["Blood Urea", "56", "mg/dL", "15 - 45", "HIGH"],
            ["Serum Sodium", "134", "mEq/L", "135 - 145", "LOW"],
            ["Serum Potassium", "4.9", "mEq/L", "3.5 - 5.0", "NORMAL"],
            ["Fasting Insulin", "168", "uU/mL", "16 - 166", "HIGH"],
            ["BMI", "30.4", "kg/m2", "18.5 - 24.9", "HIGH"],
        ],
        "narrative": [
            "Clinical Notes: Known hypertension: Yes. Family history of diabetes: Yes. "
            "Mild anemia indicator noted with low hemoglobin. Elevated fasting glucose and HbA1c "
            "consistent with hyperglycemia / prediabetes or possible Type 2 diabetes requiring clinical confirmation.",
            "Impression: Concurrent dyslipidemia, elevated blood pressure, hyperglycemia, and mild renal impairment "
            "(elevated serum creatinine and blood urea). Recommend physician review, repeat fasting metabolic panel, and uACR.",
        ],
    },
    "xray_report": {
        "title": "CHEST X-RAY (PA & LATERAL) RADIOLOGY REPORT",
        "subtitle": "Metro Imaging & Radiology Center (Sample Report)",
        "patient": [
            ("Patient Name:", "Sample Case — A. Patel"),
            ("Age: 64 years", "Sex: Male"),
            ("Study:", "Chest Radiograph PA/Lateral"),
            ("Blood Pressure:", "154/94 mmHg"),
        ],
        "table_headers": ["Anatomical Region", "Radiology Observation", "Status", "", ""],
        "rows": [
            ["Cardiac Silhouette", "Moderate cardiomegaly with increased cardiothoracic ratio", "ABNORMAL", "", ""],
            ["Lung Fields", "Small left pleural effusion with mild vascular congestion", "ABNORMAL", "", ""],
            ["Aorta", "Aortic calcification noted along arch", "FLAGGED", "", ""],
            ["Pleura / Air", "No pneumothorax detected", "CLEAR", "", ""],
            ["Parenchyma", "No pulmonary nodule or lung mass identified", "CLEAR", "", ""],
        ],
        "narrative": [
            "Findings: Moderate cardiomegaly is present. There is a small left pleural effusion with blunting of the left costophrenic angle "
            "and mild pulmonary vascular congestion. Atherosclerotic aortic calcification is observed. "
            "No focal consolidation. No pneumothorax. No pulmonary nodule.",
            "Clinical History: Known hypertension: Yes. Total Cholesterol: 242 mg/dL. Resting ECG: ST-T wave abnormality.",
            "Impression: Moderate cardiomegaly with small left pleural effusion and aortic calcification raising concern for "
            "cardiogenic fluid overload or ischemic heart disease. Prompt cardiology evaluation and echocardiogram recommended.",
        ],
    },
    "cardiac_ecg": {
        "title": "CARDIAC STRESS TEST (TMT) & LIPID PROFILE REPORT",
        "subtitle": "HeartCare Diagnostics Institute (Sample Report)",
        "patient": [
            ("Patient Name:", "Sample Case — M. Verma"),
            ("Age: 62 years", "Sex: Male"),
            ("Report Type:", "Cardiology ECG & Stress Test"),
            ("Resting BP:", "156/96 mmHg"),
        ],
        "table_headers": ["Parameter", "Observed Value", "Unit", "Reference", "Status"],
        "rows": [
            ["Total Cholesterol", "274", "mg/dL", "< 200", "HIGH"],
            ["Fasting Glucose", "134", "mg/dL", "70 - 99", "HIGH"],
            ["Resting ECG", "ST-T wave abnormality", "-", "Normal", "ABNORMAL"],
            ["Max Heart Rate", "124", "bpm", "130 - 185", "LOW"],
            ["Exercise Angina", "Yes", "-", "No", "FLAGGED"],
            ["ST Depression (Oldpeak)", "2.4", "mm", "0.0 - 0.9", "HIGH"],
            ["ST Slope", "Downsloping", "-", "Upsloping", "ABNORMAL"],
            ["Chest Pain Type", "Typical angina", "-", "Asymptomatic", "FLAGGED"],
            ["Major Vessels Colored", "2", "vessels", "0", "HIGH"],
            ["Thalassemia Defect", "Reversible", "-", "Normal", "ABNORMAL"],
        ],
        "narrative": [
            "Impression: Positive treadmill exercise stress test demonstrating exercise-induced angina, downsloping ST depression (2.4 mm), "
            "and reversible perfusion defect. Resting ECG shows ST-T wave abnormality. Urgent cardiology consultation advised.",
        ],
    },
    "renal_urinalysis": {
        "title": "RENAL FUNCTION PANEL & URINALYSIS REPORT",
        "subtitle": "ClearView Nephrology Laboratory (Sample Report)",
        "patient": [
            ("Patient Name:", "Sample Case — K. Nair"),
            ("Age: 66 years", "Sex: Female"),
            ("Report Type:", "Urinalysis & Renal Panel"),
            ("Blood Pressure:", "152/90 mmHg"),
        ],
        "table_headers": ["Renal Marker", "Result", "Unit", "Normal Range", "Status"],
        "rows": [
            ["Serum Creatinine", "2.6", "mg/dL", "0.6 - 1.2", "HIGH"],
            ["Blood Urea", "78", "mg/dL", "15 - 45", "HIGH"],
            ["Urine Specific Gravity", "1.010", "-", "1.015 - 1.025", "LOW"],
            ["Urine Albumin", "3+", "grade", "Negative (0)", "HIGH"],
            ["Urine Sugar", "1+", "grade", "Negative (0)", "FLAGGED"],
            ["Random Blood Glucose", "192", "mg/dL", "70 - 140", "HIGH"],
            ["Serum Sodium", "132", "mEq/L", "135 - 145", "LOW"],
            ["Serum Potassium", "5.3", "mEq/L", "3.5 - 5.0", "HIGH"],
            ["Hemoglobin", "10.4", "g/dL", "12.0 - 16.5", "LOW"],
        ],
        "narrative": [
            "Clinical Notes: Known hypertension: Yes. Significant proteinuria / albuminuria detected on urine dipstick alongside "
            "elevated serum creatinine, blood urea, and hyperkalemia. Low hemoglobin indicates possible anemia associated with reduced renal function.",
            "Impression: Findings strongly suggest moderate-to-severe chronic kidney disease (CKD). Prompt nephrology referral recommended.",
        ],
    },
    "diabetes_panel": {
        "title": "DIABETES & METABOLIC SCREENING REPORT",
        "subtitle": "Prime Endocrine & Metabolic Lab (Sample Report)",
        "patient": [
            ("Patient Name:", "Sample Case — S. Mehta"),
            ("Age: 52 years", "Sex: Female"),
            ("Pregnancies:", "3"),
            ("Blood Pressure:", "138/86 mmHg"),
        ],
        "table_headers": ["Metabolic Marker", "Result", "Unit", "Normal Range", "Status"],
        "rows": [
            ["Fasting Glucose", "162", "mg/dL", "70 - 99", "HIGH"],
            ["HbA1c", "7.5", "%", "< 5.7", "HIGH"],
            ["Fasting Insulin", "210", "uU/mL", "16 - 166", "HIGH"],
            ["BMI", "33.6", "kg/m2", "18.5 - 24.9", "HIGH"],
            ["Physical Activity", "1.0", "hrs/wk", ">= 2.5", "LOW"],
        ],
        "narrative": [
            "Clinical Notes: Family history of diabetes: Yes. Elevated HbA1c and fasting plasma glucose exceed diagnostic screening thresholds "
            "and indicate significant insulin resistance / Type 2 diabetes risk.",
            "Impression: Recommend confirmatory physician evaluation, structured nutrition/activity plan, and baseline renal screening.",
        ],
    },
    "general_checkup": {
        "title": "COMPREHENSIVE EXECUTIVE HEALTH CHECKUP SUMMARY",
        "subtitle": "CareLens Sample Multi-Panel Report",
        "patient": [
            ("Patient Name:", "Sample Case — P. Rao"),
            ("Age: 46 years", "Sex: Female"),
            ("Blood Pressure:", "116/74 mmHg"),
            ("Physical Activity:", "4.5 hrs/wk"),
        ],
        "table_headers": ["Parameter", "Result", "Unit", "Reference", "Status"],
        "rows": [
            ["Fasting Glucose", "88", "mg/dL", "70 - 99", "NORMAL"],
            ["HbA1c", "5.2", "%", "< 5.7", "NORMAL"],
            ["Fasting Insulin", "54", "uU/mL", "16 - 166", "NORMAL"],
            ["Total Cholesterol", "178", "mg/dL", "< 200", "NORMAL"],
            ["BMI", "22.4", "kg/m2", "18.5 - 24.9", "NORMAL"],
            ["Serum Creatinine", "0.8", "mg/dL", "0.6 - 1.2", "NORMAL"],
            ["Blood Urea", "26", "mg/dL", "15 - 45", "NORMAL"],
            ["Serum Sodium", "140", "mEq/L", "135 - 145", "NORMAL"],
            ["Serum Potassium", "4.1", "mEq/L", "3.5 - 5.0", "NORMAL"],
            ["Hemoglobin", "13.8", "g/dL", "12.0 - 16.5", "NORMAL"],
            ["Urine Albumin", "Negative", "grade", "Negative", "NORMAL"],
            ["Urine Specific Gravity", "1.020", "-", "1.015 - 1.025", "NORMAL"],
            ["Resting ECG", "Normal", "-", "Normal", "NORMAL"],
        ],
        "narrative": [
            "Chest X-Ray Summary: Lung fields are clear. No cardiomegaly, no pleural effusion, and no consolidation.",
            "Impression: Known hypertension: No. Family history of diabetes: No. Exercise-induced angina: No. "
            "All major cardiovascular, metabolic, and renal biomarkers are within healthy reference ranges.",
        ],
    },
}


def build_sample_pdf(category: str) -> bytes:
    """Render a clean downloadable medical report PDF in memory for testing."""
    key = category if category in SAMPLE_REPORTS else "blood_test"
    spec = SAMPLE_REPORTS[key]

    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=letter,
        leftMargin=0.6 * inch,
        rightMargin=0.6 * inch,
        topMargin=0.55 * inch,
        bottomMargin=0.55 * inch,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "DocTitle",
        parent=styles["Heading1"],
        fontSize=15,
        textColor=colors.HexColor("#0f766e"),
        spaceAfter=2,
    )
    sub_style = ParagraphStyle(
        "Sub",
        parent=styles["Normal"],
        fontSize=9,
        textColor=colors.HexColor("#64748b"),
        spaceAfter=12,
    )
    body_style = ParagraphStyle(
        "Body",
        parent=styles["Normal"],
        fontSize=9.5,
        leading=13.5,
        textColor=colors.HexColor("#1e293b"),
        spaceAfter=8,
    )

    story = [
        Paragraph(spec["title"], title_style),
        Paragraph(spec["subtitle"], sub_style),
    ]

    info_table = Table(spec["patient"], colWidths=[3.5 * inch, 3.7 * inch])
    info_table.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
            ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#cbd5e1")),
            ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#e2e8f0")),
            ("FONTSIZE", (0, 0), (-1, -1), 9),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ])
    )
    story.extend([info_table, Spacer(1, 12)])

    # Filter empty trailing columns for radiology table
    headers = [h for h in spec["table_headers"] if h]
    ncols = len(headers)
    table_data = [headers] + [r[:ncols] for r in spec["rows"]]
    if ncols == 3:
        col_widths = [1.8 * inch, 4.3 * inch, 1.1 * inch]
    else:
        col_widths = [2.2 * inch, 1.45 * inch, 0.9 * inch, 1.55 * inch, 1.1 * inch]

    data_table = Table(table_data, colWidths=col_widths)
    data_table.setStyle(
        TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0f766e")),
            ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("FONTSIZE", (0, 0), (-1, -1), 8.8),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
            ("TOPPADDING", (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ])
    )
    story.extend([data_table, Spacer(1, 14)])

    for para in spec["narrative"]:
        story.append(Paragraph(para, body_style))

    story.append(Spacer(1, 12))
    story.append(
        Paragraph(
            "<i>Disclaimer: Synthetic sample medical report generated by CareLens AI for software testing only.</i>",
            sub_style,
        )
    )

    doc.build(story)
    return buf.getvalue()
