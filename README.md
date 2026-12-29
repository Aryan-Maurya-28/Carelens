# CareLens AI — Intelligent Healthcare Diagnosis & Disease Risk Prediction System

An explainable, full-stack clinical decision-support prototype covering **Heart Disease**, **Type 2 Diabetes**, and **Chronic Kidney Disease (CKD)** — complete with categorized **Medical PDF Report Parsing**, optional **OpenRouter AI Reasoning Extraction**, **SHAP explainability**, **What-If simulation**, a **Soft UI Evolution** interface with **Dark & Light mode**, and a standalone root **`index.html`** live preview for GitHub Pages.

> **Medical Disclaimer:** Models are trained on synthetic benchmark cohorts for education, research, and prototyping only. They are **not** medical devices or diagnostic tools and must never replace evaluation by a licensed clinician.

## Highlights

- **Standalone Full-App `index.html` (Zero Backend Required):** Open [index.html](index.html) directly in any browser (or via GitHub Pages) to run the **entire** 6-page CareLens AI application — Risk Assessment Lab (all 13/10/12 features + SHAP + What-If simulator), PDF Report Upload & Parsing (all 7 categories + built-in sample PDF generator + negation-aware findings + paste-text mode), Triad Screening, Model Insights (ROC/calibration curves, confusion matrices, global importance), and Patient History (`localStorage` + CSV export). Includes an optional runtime settings modal to connect to a live FastAPI backend or add a browser-side OpenRouter API key.
- **Multi-Disease Risk Prediction:** Dedicated calculators for Cardiovascular (13 features), Type 2 Diabetes (10 features), and Chronic Kidney Disease (12 features).
- **Automated Model Benchmarking:** Compares **Logistic Regression**, **Random Forest**, and **XGBoost** via 5-fold Stratified CV (ROC-AUC, PR-AUC, F1, Accuracy, Precision, Recall, Brier Score) and deploys the champion bundle per disease.
- **Categorized Medical PDF Upload & Diagnosis:** Supports **Auto-Detect**, **Blood Test / CBC & BMP**, **Chest X-Ray / Radiology**, **Cardiac / ECG Stress Test**, **Urinalysis & Renal Panel**, **Diabetes / HbA1c**, and **Comprehensive Checkup / Discharge** PDFs — with negation-aware radiology finding detection and downloadable sample PDFs.
- **Optional OpenRouter AI Reasoning Extraction:** Uses `prime-intellect/intellect-4:free` (`reasoning.enabled: true`) with preserved `reasoning_details` for multi-turn follow-up Q&A and automatic fallback to the local deterministic clinical parser if rate-limited or unconfigured.
- **Exact SHAP Explainability & What-If Simulator:** Per-patient attribution charts plus live sliders hitting `/api/simulate/{disease}`.
- **Patient History & CSV Export:** Persistent SQLite storage with search, disease/tier filtering, detail inspection dialogs, and CSV download.
- **Soft UI Evolution + Dark & Light Mode:** Accessible WCAG AA contrast, visible focus rings, `prefers-reduced-motion`, OS theme detection, and `localStorage` persistence.

## Model Benchmarks (Held-Out 20% Test Split)

| Disease Panel | Cohort | Positive Rate | Champion | 5-Fold CV AUC | Test AUC | F1 | Brier |
| :--- | :---: | :---: | :--- | :---: | :---: | :---: | :---: |
| Heart Disease | `n=2,500` | 33.0% | Logistic Regression | `0.8719` | `0.8727` | `0.7051` | `0.1309` |
| Type 2 Diabetes | `n=2,500` | 28.1% | Logistic Regression | `0.9317` | `0.9470` | `0.8058` | `0.0839` |
| Chronic Kidney Disease | `n=2,500` | 29.8% | Logistic Regression | `0.9408` | `0.9330` | `0.7899` | `0.0834` |

## Project Structure

```text
.
├── index.html                      # Self-contained full CareLens AI app (runs offline & on GitHub Pages)
├── LICENSE                         # MIT License
├── .gitignore                      # Excludes .env secrets, .venv, node_modules, dist, SQLite DB
├── .github/workflows/
│   ├── ci.yml                      # Automated pytest + Vite TypeScript build CI
│   └── pages.yml                   # Automatic GitHub Pages deployment for index.html
├── backend/
│   ├── app/
│   │   ├── ai_extractor.py         # OpenRouter reasoning model extraction & follow-up Q&A
│   │   ├── clinical_metadata.py    # Disease schemas, clinical ranges, presets & guidance
│   │   ├── db.py                   # SQLite assessment persistence
│   │   ├── main.py                 # FastAPI REST endpoints
│   │   ├── pdf_parser.py           # PDF text extraction, regex parser & negation-aware findings
│   │   ├── predictor.py            # Model registry, inference & SHAP engine
│   │   ├── sample_pdfs.py          # Downloadable sample medical PDF generator
│   │   └── schemas.py              # Pydantic v2 validation schemas
│   ├── ml/
│   │   ├── generate_data.py        # Deterministic synthetic clinical cohort generator
│   │   └── train_models.py         # 5-fold CV benchmarking, SHAP & artifact export
│   ├── data/                       # Generated synthetic CSV cohorts
│   ├── artifacts/                  # Trained joblib bundles & metrics.json
│   ├── tests/test_api.py           # 14 end-to-end API, SHAP & PDF tests
│   ├── .env.example                # Safe environment variable template
│   └── requirements.txt
└── frontend/
    ├── src/
    │   ├── components/             # Overview, AssessmentLab, PdfUploadPage, MultiScreen, ModelInsights, History
    │   ├── hooks/useTheme.ts       # Persistent dark/light mode hook
    │   ├── utils/accessibility.ts  # :user-invalid ARIA sync & <dialog> light dismiss
    │   ├── api.ts
    │   ├── types.ts
    │   ├── App.tsx
    │   └── index.css               # Soft UI Evolution light & dark CSS tokens
    ├── vite.config.ts
    └── package.json
```

## Quick Start

### 1. Backend (FastAPI + ML + PDF/AI)

```bash
cd backend
python -m venv .venv
# Windows: .\.venv\Scripts\activate   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# Optional: enable OpenRouter AI reasoning extraction for PDF reports
cp .env.example .env   # then set OPENROUTER_API_KEY in backend/.env

# Optional: regenerate synthetic datasets & retrain models
python -m ml.train_models

uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api` to `http://127.0.0.1:8000`.

### 3. Tests

```bash
cd backend
python -m pytest -v
```

### 4. Rebuild Standalone Single-File `index.html`

```bash
cd frontend
npm run build:standalone
```

Bundles the entire React + Tailwind + Recharts application and exported model/metrics artifacts into the single root [index.html](index.html) file.

## Publishing to GitHub

1. Create a new empty repository on GitHub.
2. Push this project:

```bash
git add .
git commit -m "Initial commit: CareLens AI healthcare risk prediction system"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

3. Enable **Settings → Pages → Source: GitHub Actions** to publish the interactive [index.html](index.html) live via `.github/workflows/pages.yml`.

> **Security Note:** Never commit `backend/.env` or any real API key. It is already listed in `.gitignore`.
