import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, type RuntimeMode } from '../api';
import type {
  AllModelsMetricsResponse,
  AssessmentListResponse,
  BatchScreeningResponse,
  PdfAnalyzeResponse,
  PredictionResponse,
  SimulateResponse,
} from '../types';

export interface EyeTrackedState {
  activeView: string;
  runtimeMode: RuntimeMode;
  latestPrediction: PredictionResponse | null;
  latestSimulation: SimulateResponse | null;
  latestPdf: PdfAnalyzeResponse | null;
  latestTriad: BatchScreeningResponse | null;
  history: AssessmentListResponse | null;
  metrics: AllModelsMetricsResponse | null;
}

interface EyeAssistantProps {
  tracked: EyeTrackedState;
}

interface DecisionOutput {
  needsAttention?: number;
  primaryDomain?: string;
  domainProbs?: Record<string, number>;
  urgencyLabel?: string;
  urgencyScore?: number;
  urgencyProbs?: number[];
  model?: string;
}

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  source?: string;
  decision?: DecisionOutput;
  imagePreview?: string;
}

const DECIDER_MODEL_DEFAULT = 'perplexity/pplx-decider-v1.3:free';
const LANG_STORAGE_KEY = 'carelens-eye-lang';
const MODE_STORAGE_KEY = 'carelens-eye-mode';

type ResponseMode = 'short' | 'detail';

const LANGUAGES: { id: string; label: string }[] = [
  { id: 'auto', label: '🌐 Auto' },
  { id: 'en', label: 'English' },
  { id: 'hinglish', label: 'Hinglish' },
  { id: 'bhailang', label: 'Bhailang' },
  { id: 'hi', label: 'हिंदी (Hindi)' },
  { id: 'mr', label: 'मराठी (Marathi)' },
  { id: 'bn', label: 'বাংলা (Bengali)' },
  { id: 'ta', label: 'தமிழ் (Tamil)' },
  { id: 'te', label: 'తెలుగు (Telugu)' },
  { id: 'gu', label: 'ગુજરાતી (Gujarati)' },
  { id: 'es', label: 'Español' },
  { id: 'fr', label: 'Français' },
  { id: 'ar', label: 'العربية' },
];

const URGENCY_LABELS = [
  'Routine wellness',
  'Monitor & recheck',
  'Prompt clinician visit',
  'Urgent evaluation',
];

const QUICK_PROMPTS: Record<string, string[]> = {
  en: ['How to control my sugar?', 'Lower BP tips?', 'Summarize details'],
  hinglish: ['Sugar kaise control karu?', 'BP kam karne ke tips', 'Short summary batao'],
  bhailang: ['Bhai sugar control bata', 'BP kam kaise karu yaar?', 'Scene summarize kar'],
  hi: ['शुगर कैसे कंट्रोल करें?', 'बीपी कम कैसे करें?', 'सारांश बताएं'],
};

function detectLanguage(text: string, selected: string): string {
  if (selected !== 'auto') return selected;
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu';
  if (/[\u0600-\u06FF]/.test(text)) return 'ar';

  const q = text.toLowerCase();
  if (/\b(bhai|bhaiya|yaar|bro|bidu|arre|arey|guru|boss|chacha|scene|apna|tu|tujhe)\b/.test(q)) {
    return 'bhailang';
  }
  if (
    /\b(kya|kaise|kese|karu|karun|karna|kare|mera|meri|mere|kam|zyada|jyada|batao|bata|hota|hai|nahi|nhi|haan|namaste|shukriya|sehat|khana|neend|dard|bukhar|thakan|paani|dawai|ilaj|control kar)\b/.test(
      q
    )
  ) {
    return 'hinglish';
  }
  return 'en';
}

function wantsDetailedAnswer(text: string, mode: ResponseMode): boolean {
  if (mode === 'detail') return true;
  return /\b(detail|details|detailed|explain more|elaborate|full|deep|everything|poora|pura|vistaar|vistar|lamba)\b/i.test(
    text
  );
}

function buildTrackedSummary(t: EyeTrackedState): string {
  const lines: string[] = [
    `Active Page: ${t.activeView}`,
    `Runtime Mode: ${t.runtimeMode === 'api' ? 'Live FastAPI Backend' : 'Standalone Browser Mode'}`,
  ];

  if (t.latestPdf) {
    const p = t.latestPdf;
    const pd = p.patient_details;
    lines.push('\n--- LATEST PDF REPORT ANALYSIS ---');
    lines.push(`Filename: ${p.filename} (${p.page_count} page(s), category: ${p.effective_category_name})`);
    if (pd) {
      const demo = [
        pd.name && `Name=${pd.name}`,
        pd.age_display && `Age=${pd.age_display}`,
        pd.sex && `Sex=${pd.sex}`,
        pd.patient_id && `ID=${pd.patient_id}`,
        pd.dob && `DOB=${pd.dob}`,
        pd.report_date && `Date=${pd.report_date}`,
        pd.referred_by && `Physician=${pd.referred_by}`,
        pd.facility && `Facility=${pd.facility}`,
        pd.blood_pressure && `BP=${pd.blood_pressure}`,
        pd.heart_rate && `HR=${pd.heart_rate}`,
        pd.spo2 && `SpO2=${pd.spo2}`,
        pd.bmi && `BMI=${pd.bmi}`,
      ].filter(Boolean);
      if (demo.length) lines.push(`Patient Profile: ${demo.join(', ')}`);
      if (pd.extras?.length) {
        lines.push(`Supplemental Labs: ${pd.extras.map((e) => `${e.label}=${e.value}`).join(', ')}`);
      }
    }
    lines.push(`Overall Priority: ${p.diagnosis.overall_priority}`);
    lines.push(`Summary: ${p.diagnosis.summary}`);
    if (p.extracted_biomarkers.length) {
      lines.push(
        `Extracted Biomarkers (${p.extracted_biomarkers.length}): ` +
          p.extracted_biomarkers
            .map((b) => `${b.label}=${b.display_value} [${b.status}]`)
            .join('; ')
      );
    }
    if (p.clinical_findings.length) {
      lines.push(
        'Clinical/Imaging Findings: ' +
          p.clinical_findings
            .map((f) => `${f.label} (${f.status === 'detected' ? `DETECTED - ${f.severity}` : 'RULED OUT / CLEAR'})`)
            .join('; ')
      );
    }
    if (p.predictions.length) {
      lines.push(
        'PDF ML Panel Risks: ' +
          p.predictions
            .map(
              (pr) =>
                `${pr.disease_name}: ${pr.probability_pct}% (${pr.risk_tier}, coverage ${pr.coverage.matched_count}/${pr.coverage.total_features})`
            )
            .join('; ')
      );
    }
  }

  if (t.latestPrediction) {
    const r = t.latestPrediction;
    lines.push('\n--- LATEST RISK ASSESSMENT LAB ---');
    lines.push(`Patient: ${r.patient_label}`);
    lines.push(`Disease: ${r.disease_name} | Risk: ${r.probability_pct}% (${r.risk_tier}, baseline ${r.baseline_probability_pct}%) | Model: ${r.model_name}`);
    if (r.top_risk_drivers.length) lines.push(`Top Risk Drivers: ${r.top_risk_drivers.join(', ')}`);
    if (r.protective_factors.length) lines.push(`Protective Factors: ${r.protective_factors.join(', ')}`);
    lines.push(
      `Top SHAP Factors: ${r.contributions
        .slice(0, 6)
        .map((c) => `${c.label}=${c.display_value} (SHAP ${c.shap_value >= 0 ? '+' : ''}${c.shap_value})`)
        .join('; ')}`
    );
    if (t.latestSimulation) {
      lines.push(
        `Active What-If Simulation: ${t.latestSimulation.original_probability_pct}% -> ${t.latestSimulation.simulated_probability_pct}% (delta ${t.latestSimulation.delta_pct > 0 ? '+' : ''}${t.latestSimulation.delta_pct} pp)`
      );
    }
  }

  if (t.latestTriad) {
    const tr = t.latestTriad;
    lines.push('\n--- LATEST TRIAD SCREENING ---');
    lines.push(`Patient: ${tr.patient_label} | Highest Risk: ${tr.highest_risk_disease} (${tr.highest_risk_pct}%, ${tr.highest_risk_tier})`);
    lines.push(
      Object.values(tr.results)
        .map((x) => `${x.disease_name}=${x.probability_pct}% (${x.risk_tier})`)
        .join('; ')
    );
  }

  if (t.history) {
    lines.push('\n--- PATIENT HISTORY ---');
    lines.push(
      `Total Saved Records: ${t.history.total} | Tiers: Low=${t.history.tier_counts.Low ?? 0}, Moderate=${t.history.tier_counts.Moderate ?? 0}, High=${t.history.tier_counts.High ?? 0}, Critical=${t.history.tier_counts.Critical ?? 0}`
    );
    if (t.history.items.length) {
      lines.push(
        'Recent Records: ' +
          t.history.items
            .slice(0, 8)
            .map((i) => `${i.patient_label} (${i.disease_name}: ${i.probability_pct}% ${i.risk_tier})`)
            .join(' | ')
      );
    }
  }

  if (t.metrics) {
    lines.push('\n--- MODEL BENCHMARKS ---');
    lines.push(
      Object.values(t.metrics.diseases)
        .map((d) => {
          const champ = d.models.find((m) => m.model_key === d.best_model_key);
          return `${d.disease_name}: champion=${d.best_model_name}, AUC=${champ?.roc_auc?.toFixed(3)}, F1=${champ?.f1?.toFixed(3)}`;
        })
        .join('; ')
    );
  }

  return lines.join('\n');
}

function parseDecisionResponse(raw: Record<string, unknown>, model: string): DecisionOutput | null {
  const answers =
    (raw.answers as Record<string, Record<string, unknown>> | undefined) ??
    ((raw.decision as Record<string, unknown> | undefined)?.answers as
      | Record<string, Record<string, unknown>>
      | undefined);
  if (!answers) return null;

  const out: DecisionOutput = { model };
  const needs = answers.needs_attention;
  if (needs && typeof needs.noul === 'number') {
    out.needsAttention = needs.noul;
  }
  const dom = answers.primary_domain;
  if (dom && typeof dom.choice === 'string') {
    out.primaryDomain = dom.choice;
    if (dom.probabilities && typeof dom.probabilities === 'object') {
      out.domainProbs = dom.probabilities as Record<string, number>;
    }
  }
  const urg = answers.urgency;
  if (urg && typeof urg.score === 'number') {
    out.urgencyScore = urg.score;
    const idx = Math.max(0, Math.min(URGENCY_LABELS.length - 1, Math.round(urg.score)));
    out.urgencyLabel = URGENCY_LABELS[idx];
    if (Array.isArray(urg.probabilities)) {
      out.urgencyProbs = urg.probabilities.map(Number);
    }
  }
  return out;
}

function getTrackedMetric(t: EyeTrackedState, key: string): string | null {
  const fromPdf = t.latestPdf?.extracted_biomarkers.find((b) => b.feature === key);
  if (fromPdf) return `${fromPdf.display_value} (${fromPdf.status})`;
  const fromPred = t.latestPrediction?.contributions.find((c) => c.feature === key);
  if (fromPred) return `${fromPred.display_value}`;
  return null;
}

function buildLocalAnswer(
  question: string,
  t: EyeTrackedState,
  selectedLang = 'auto',
  mode: ResponseMode = 'short'
): string {
  const q = question.toLowerCase().trim();
  const lang = detectLanguage(question, selectedLang);
  const detailed = wantsDetailedAnswer(question, mode);
  const hasPred = Boolean(t.latestPrediction);
  const hasPdf = Boolean(t.latestPdf);
  const hasTriad = Boolean(t.latestTriad);
  const activePatient =
    t.latestPrediction?.patient_label ||
    t.latestPdf?.patient_details?.name ||
    t.latestTriad?.patient_label ||
    null;

  // Greetings (short & warm in user's language)
  if (/^(hi+|hii+|hey+|helo+|hello+|yo|namaste|namaskar|hola|salam|good\s*(morning|afternoon|evening|night))\b/.test(q) && q.length < 40) {
    if (lang === 'bhailang') {
      return `Arre bhai! 👋 Kya scene hai? Health, sugar, BP, ya PDF report — jo puchna hai seedha bol${activePatient ? ` (tracking: **${activePatient}**)` : ''}!`;
    }
    if (lang === 'hinglish') {
      return `Hi! 👋 Main CareLens Eye AI hoon${activePatient ? ` (tracking: **${activePatient}**)` : ''}. Koi bhi health sawaal (sugar, BP, diet) ya report detail puch sakte ho!`;
    }
    if (lang === 'hi') {
      return `नमस्ते! 👋 मैं CareLens Eye AI हूँ${activePatient ? ` (ट्रैकिंग: **${activePatient}**)` : ''}। शुगर, बीपी, डाइट या रिपोर्ट से जुड़ा कोई भी सवाल पूछें।`;
    }
    return `Hi! 👋${activePatient ? ` Tracking **${activePatient}**.` : ''} Ask any health question (sugar, BP, diet) or inspect your reports anytime.`;
  }

  // Who / Help
  if (/^(how are you|who are you|what are you|what can you do|help|kaise ho|kya kar sakte)\b/.test(q)) {
    if (lang === 'bhailang') {
      return 'Mast hoon bhai! Main tera short & on-point health + report inspector hoon. Sugar/BP tips, PDF scan, ya risk drivers — sab seedha bataunga.';
    }
    if (lang === 'hinglish') {
      return 'Main short aur on-point health + app inspector hoon: general tips (sugar, BP, heart, kidney), live report tracking aur SHAP drivers — bina faltu lamba gyaan diye!';
    }
    if (lang === 'hi') {
      return 'मैं CareLens Eye AI हूँ — आपके सवालों के छोटे और सटीक जवाब देता हूँ (शुगर, बीपी, हार्ट, किडनी, डाइट और लाइव रिपोर्ट ट्रैकिंग)।';
    }
    return 'Short, on-point health & report inspector: answers wellness questions (even with no record loaded) and tracks your live PDFs, risk scores, SHAP drivers, and history.';
  }

  // Thanks / Bye
  if (/^(thanks|thank you|thx|shukriya|dhanyawad|ok+|okay|great|cool|nice|bye|goodbye)\b/.test(q) && q.length < 32) {
    if (lang === 'bhailang') return 'Full chill bhai! Kuch aur puchna ho toh bol dena. 😊';
    if (lang === 'hinglish') return 'Welcome! Jab chaho tab aur sawaal puch lena. 😊';
    if (lang === 'hi') return 'स्वागत है! कोई और सवाल हो तो ज़रूर पूछें। 😊';
    return 'You’re welcome! Ping me anytime. 😊';
  }

  // Sugar / Blood Glucose / Diabetes
  if (/(sugar|glucose|diabet|hba1c|a1c|insulin|glycem|prediabet|शुगर|मधुमेह)/.test(q)) {
    const g = getTrackedMetric(t, 'glucose') || getTrackedMetric(t, 'blood_glucose_random');
    const a1c = getTrackedMetric(t, 'hba1c');
    const stats = g || a1c ? `**Tracked${activePatient ? ` (${activePatient})` : ''}:** ${[g && `Glucose ${g}`, a1c && `HbA1c ${a1c}`].filter(Boolean).join(', ')}\n` : '';

    if (lang === 'bhailang') {
      return detailed
        ? `${stats}Arre bhai, sugar control ka full scene:\n• **Khana:** Meetha, cold drink, maida, safed chawal kam kar. Dal, anda, sabzi, oats aur fiber badha.\n• **Walk:** Har khaane ke baad 10–15 min walk — turant sugar spike kam hota hai.\n• **Workout & Neend:** Roz 30 min activity + 7–8 ghante neend. Stress kam rakh.\n• **Checkup:** Fasting sugar & HbA1c time pe check kara aur doctor se dawai confirm kar.\n*(Sirf info hai bhai, doctor zaroor dikha.)*`
        : `${stats}Arre bhai, simple scene:\n• Meetha, cold drink, maida **band/kam**.\n• Khaane ke baad **15 min walk**.\n• **Protein + fiber** badha, **7h neend** le.\n*(Doctor se HbA1c confirm kara.)*`;
    }
    if (lang === 'hinglish') {
      return detailed
        ? `${stats}**Sugar Control — Full Guide:**\n• **Plate balance:** 50% sabzi, 25% protein (dal/eggs/tofu/fish), 25% fiber carbs (oats/millets).\n• **Avoid spikes:** Cold drinks, juice, sweets, white bread/maida kam karein.\n• **Post-meal walk:** Khaane ke baad 10–15 min walk + 150 min/week exercise.\n• **Sleep & stress:** 7–8 ghante neend aur paani zyada piyein.\n• **Monitoring:** Regular fasting sugar/HbA1c (<5.7% normal, ≥6.5% diabetes range) check karein.\n*(Educational tip — doctor se salah lein.)*`
        : `${stats}• **Meetha & maida kam** (no sugary drinks).\n• Khaane ke baad **10–15 min walk**.\n• **Fiber + protein** badhao, **7–8h neend** lo.\n*(Regular HbA1c check karao; doctor se confirm karo.)*`;
    }
    if (lang === 'hi') {
      return detailed
        ? `${stats}**शुगर कंट्रोल (विस्तार से):**\n• **संतुलित थाली:** आधी सब्ज़ी, एक-चौथाई प्रोटीन (दाल/अंडा/पनीर), एक-चौथाई फाइबर (ओट्स/दलिया/मिलेट)।\n• **बचें:** कोल्ड ड्रिंक, मिठाई, मैदा, जूस और देर रात भारी खाने से।\n• **चलना:** खाने के बाद 10–15 मिनट वॉक करें और हफ्ते में 150 मिनट व्यायाम करें।\n• **नींद व जांच:** 7–8 घंटे नींद लें और नियमित HbA1c/फास्टिंग शुगर जांच कराएं।\n*(सिर्फ जानकारी के लिए — डॉक्टर से सलाह लें।)*`
        : `${stats}• **मीठा, जूस और मैदा** कम करें।\n• खाने के बाद **10–15 मिनट टहलें**।\n• **फाइबर व प्रोटीन** बढ़ाएं, **7–8 घंटे** सोएं।\n*(नियमित HbA1c जांच व डॉक्टर सलाह ज़रूरी।)*`;
    }
    return detailed
      ? `${stats}**Blood Sugar Control — Full Guide:**\n• **Balanced plate:** Half non-starchy veggies, quarter lean protein, quarter high-fiber carbs (oats, beans, whole grains).\n• **Cut spikes:** Avoid sugary drinks, fruit juice, white bread, pastries, and heavy late-night snacks.\n• **Move after meals:** A 10–15 min walk post-meal blunts glucose spikes; aim for 150 min/week + strength training.\n• **Sleep, stress & hydration:** 7–8 hrs sleep lowers insulin resistance; stay hydrated.\n• **Monitor:** Track fasting glucose/HbA1c (<5.7% normal, 5.7–6.4% prediabetes, ≥6.5% diabetes). Never adjust meds without a doctor.\n*(Educational info — not medical advice.)*`
      : `${stats}• **Cut sugar & refined carbs** (no sweet drinks/white bread).\n• **Walk 10–15 min** after meals.\n• Pair meals with **protein + fiber**; get **7–8h sleep**.\n*(Track HbA1c; confirm plans with a doctor.)*`;
  }

  // Blood pressure / Hypertension
  if (/(blood pressure|\bbp\b|hypertens|systolic|diastolic|sodium|salt|बीपी|ब्लड प्रेशर)/.test(q)) {
    const bp = getTrackedMetric(t, 'resting_bp') || getTrackedMetric(t, 'blood_pressure');
    const stats = bp ? `**Tracked BP${activePatient ? ` (${activePatient})` : ''}:** ${bp}\n` : '';
    if (lang === 'bhailang') {
      return `${stats}Arre bhai BP ke liye short formula:\n• **Namak & junk kam** kar.\n• Roz **30 min brisk walk**.\n• **Neend poori** & stress chill rakh.\n*(180/120+ ya chest pain ho toh seedha hospital.)*`;
    }
    if (lang === 'hinglish') {
      return `${stats}• **Namak kam** (<2,300 mg/day; packaged food avoid).\n• Roz **30 min brisk walk**.\n• **Stress kam & smoking band**; regular BP check karein.\n*(180/120+ with symptoms = urgent doctor.)*`;
    }
    if (lang === 'hi') {
      return `${stats}• **नमक कम** करें (पैकेज्ड/तला खाना टालें)।\n• रोज़ **30 मिनट तेज़ वॉक** करें।\n• **तनाव कम** करें और नियमित बीपी जांच कराएं।\n*(180/120+ व लक्षण हों तो तुरंत डॉक्टर दिखाएं।)*`;
    }
    return detailed
      ? `${stats}**Lowering Blood Pressure — Full Guide:**\n• **Reduce sodium:** Stay under 2,000–2,300 mg/day (skip instant/packaged snacks & extra table salt).\n• **Potassium-rich foods:** Bananas, spinach, beans, yogurt (unless restricted for kidney disease).\n• **Exercise:** 30 min brisk cardio most days can lower systolic BP by ~5–8 mmHg.\n• **Lifestyle:** Modest weight loss, low alcohol, no tobacco, calm seated monitoring.\n• **Red flag:** ≥180/120 with chest pain, vision changes, or dyspnea needs emergency care.`
      : `${stats}• **Cut salt** (<2,300 mg/day; skip packaged food).\n• **30 min brisk walk** daily.\n• Limit alcohol, avoid smoking, track BP at rest.\n*(≥180/120 with symptoms = urgent care.)*`;
  }

  // Cholesterol / Heart
  if (/(cholesterol|lipid|ldl|hdl|triglyceride|heart|cardiac|chest pain|angina|ecg|दिल|कोलेस्ट्रॉल)/.test(q)) {
    if (/(chest pain|heart attack|severe chest|radiating|सीने में दर्द)/.test(q)) {
      return lang === 'hi'
        ? '⚠️ **तुरंत ध्यान दें:** अचानक सीने में दबाव/दर्द, पसीना, चक्कर या सांस फूलना हो तो **तुरंत इमरजेंसी मेडिकल मदद लें**।'
        : '⚠️ **Emergency Warning:** Sudden chest pressure/pain, radiating arm/jaw pain, sweating, or shortness of breath needs **immediate emergency medical care**.';
    }
    const chol = getTrackedMetric(t, 'cholesterol');
    const stats = chol ? `**Tracked Cholesterol:** ${chol}\n` : '';
    if (lang === 'bhailang') {
      return `${stats}Dil strong rakhne ka scene bhai:\n• **Fried/ghee excess kam**, oats/dal/nuts badha.\n• Roz **30 min cardio**.\n• **Smoking/vaping zero.**`;
    }
    if (lang === 'hinglish') {
      return `${stats}• **Soluble fiber** badhao (oats, dal, flaxseed, fruits).\n• **Fried/saturated fat kam**, nuts/healthy oil use karo.\n• **150 min/week cardio** + no smoking.`;
    }
    if (lang === 'hi') {
      return `${stats}• **ओट्स, दाल, अलसी, फल** (फाइबर) बढ़ाएं।\n• **तला व अधिक घी/मक्खन** कम करें।\n• हफ्ते में **150 मिनट कार्डियो** व धूम्रपान से बचें।`;
    }
    return `${stats}• Eat **soluble fiber** (oats, beans, apples, flax).\n• Swap fried/saturated fats for nuts, seeds & olive oil.\n• **150 min/week cardio**; avoid smoking.`;
  }

  // Kidney / Renal
  if (/(kidney|renal|ckd|creatinine|urea|albumin|proteinuria|egfr|urine|किडनी|गुर्दा)/.test(q)) {
    const cr = getTrackedMetric(t, 'serum_creatinine');
    const stats = cr ? `**Tracked Creatinine:** ${cr}\n` : '';
    if (lang === 'bhailang') {
      return `${stats}Kidney safe rakhne ke liye bhai:\n• **BP + sugar** control mein rakh.\n• **Paani time pe** pi & bina doctor ke **painkiller (NSAID)** mat le.\n• **Namak kam.**`;
    }
    if (lang === 'hinglish') {
      return `${stats}• **BP aur sugar** control rakhein (main cause).\n• **Steady hydration**; bina puche painkiller (NSAID) na lein.\n• **Namak kam** + periodic eGFR/uACR check.`;
    }
    if (lang === 'hi') {
      return `${stats}• **बीपी और शुगर** नियंत्रित रखें।\n• पर्याप्त **पानी पिएं**; बिना पूछे दर्द की दवा (NSAID) न लें।\n• **नमक कम** करें व eGFR/uACR जांच कराएं।`;
    }
    return `${stats}• Control **BP & blood sugar** (top causes of CKD).\n• Stay **hydrated**; avoid chronic unnecessary **NSAIDs**.\n• Limit excess salt & monitor **eGFR / uACR**.`;
  }

  // Weight / Diet / Sleep / Stress / Exercise
  if (/(weight|bmi|fat|slim|lose|diet|food|eat|nutrition|exercise|walk|workout|gym|sleep|stress|water|hydrat|वजन|नींद|डाइट)/.test(q)) {
    const bmi = getTrackedMetric(t, 'bmi');
    const stats = bmi ? `**Tracked BMI:** ${bmi}\n` : '';
    if (lang === 'bhailang') {
      return `${stats}Simple fitness formula bhai:\n• **Ghar ka protein+veggie khana**, junk kam.\n• **7k–10k steps** roz.\n• **7–8h neend** + paani sahi se.`;
    }
    if (lang === 'hinglish') {
      return `${stats}• **Whole foods + protein** har meal mein; junk/sugary drinks kam.\n• **7,000–10,000 steps/day** + 2x strength workout.\n• **7–8h neend** & steady water intake.`;
    }
    if (lang === 'hi') {
      return `${stats}• हर भोजन में **प्रोटीन व सब्ज़ी**; जंक/मीठे पेय कम।\n• रोज़ **7k–10k कदम** + हल्की एक्सरसाइज।\n• **7–8 घंटे नींद** और पर्याप्त पानी।`;
    }
    return `${stats}• **Whole foods + protein** every meal; cut sugary drinks.\n• **7k–10k steps/day** + 2 strength sessions/wk.\n• **7–8h sleep** & steady hydration.`;
  }

  // Hemoglobin / Anemia / Fatigue
  if (/(hemoglobin|\bhb\b|anemi|iron|tired|fatigue|weak|dizz|थकान|खून|हीमोग्लोबिन)/.test(q)) {
    const hb = getTrackedMetric(t, 'hemoglobin');
    const stats = hb ? `**Tracked Hemoglobin:** ${hb}\n` : '';
    if (lang === 'bhailang') return `${stats}• **Palak, dal, chana, khajoor + nimbu (Vit C)** kha bhai.\n• Khaane ke saath **chai/coffee mat** pi.\n• Low rahe toh CBC + ferritin check kara.`;
    if (lang === 'hinglish') return `${stats}• **Iron foods** (palak, dal, chana, eggs) + **Vitamin C** (nimbu/citrus).\n• Khaane ke 1h tak **chai/coffee avoid**.\n• Persistent fatigue ho toh CBC/B12/ferritin check karein.`;
    if (lang === 'hi') return `${stats}• **पालक, दाल, चना, खजूर** + **विटामिन C (नींबू/आंवला)** लें।\n• खाने के तुरंत बाद **चाय/कॉफी न** पिएं।\n• लगातार थकान हो तो CBC/B12 जांच कराएं।`;
    return `${stats}• Eat **iron-rich foods** (spinach, lentils, beans, lean meat) + **Vitamin C**.\n• Skip **tea/coffee right with meals** (blocks iron).\n• Check **CBC / ferritin / B12** before supplements.`;
  }

  // Fever / Cold / Cough / Headache
  if (/(fever|cold|cough|flu|headache|throat|stomach|pain|nausea|vomit|symptom|बुखार|जुकाम|खांसी)/.test(q)) {
    if (lang === 'hinglish' || lang === 'bhailang') {
      return '• **Rest + ORS/paani** aur halka khana.\n• **3 din se zyada / 102°F+ fever**, saans phoolna ya chest pain = **turant doctor**.\n*(Self-medication avoid if BP/sugar/kidney issue hai.)*';
    }
    if (lang === 'hi') {
      return '• **आराम, पर्याप्त तरल/ORS** और हल्का भोजन।\n• **102°F+ बुखार (>3 दिन)**, सांस लेने में दिक्कत या सीने में दर्द = **तुरंत डॉक्टर**।';
    }
    return '• **Rest, fluids/electrolytes**, light meals & monitor temp.\n• **See a doctor promptly** for >102°F fever (>3 days), dyspnea, chest pain, or confusion.';
  }

  if (q.includes('history') || q.includes('saved') || q.includes('record')) {
    const total = t.history?.total ?? 0;
    if (total === 0) {
      return lang === 'bhailang'
        ? 'Bhai abhi history khali hai (0 records). Ek assessment ya PDF run kar de!'
        : lang === 'hinglish'
        ? 'Abhi Patient History mein 0 records hain. Koi assessment ya PDF save karein.'
        : lang === 'hi'
        ? 'अभी हिस्ट्री में 0 रिकॉर्ड हैं। कोई जांच या PDF सेव करें।'
        : 'Patient History has **0 saved records**. Run an assessment or PDF with "Save to history" enabled.';
    }
    const tc = t.history!.tier_counts;
    const recent = detailed
      ? '\n' + t.history!.items.slice(0, 5).map((i) => `• ${i.patient_label} — ${i.disease_name}: ${i.probability_pct}% (${i.risk_tier})`).join('\n')
      : `\nLatest: **${t.history!.items[0].patient_label}** (${t.history!.items[0].probability_pct}% ${t.history!.items[0].risk_tier})`;
    return `**History:** ${total} record(s) (Low ${tc.Low ?? 0} · Mod ${tc.Moderate ?? 0} · High ${tc.High ?? 0} · Crit ${tc.Critical ?? 0}).${recent}`;
  }

  if (q.includes('abnormal') || q.includes('pdf') || q.includes('x-ray') || q.includes('xray') || q.includes('finding')) {
    if (!hasPdf) {
      return lang === 'hinglish' || lang === 'bhailang'
        ? 'Abhi koi PDF load nahi hai — **PDF Report Upload** tab mein file daalo ya sample PDF test karo.'
        : lang === 'hi'
        ? 'अभी कोई PDF लोड नहीं है — पहले **PDF Report Upload** में रिपोर्ट अपलोड या टेस्ट करें।'
        : 'No PDF loaded yet. Upload a report (or click a sample PDF) in **PDF Report Upload**.';
    }
    const p = t.latestPdf!;
    const abn = p.extracted_biomarkers.filter((b) => ['High', 'Low', 'Flagged'].includes(b.status));
    const det = p.clinical_findings.filter((f) => f.status === 'detected');
    const clear = p.clinical_findings.filter((f) => f.status === 'ruled_out');
    const pt = p.patient_details?.name ? `**${p.patient_details.name}** · ` : '';
    const head = `${pt}${p.effective_category_name} (**${p.diagnosis.overall_priority} Priority**)`;
    if (!detailed) {
      return (
        `${head}\n` +
        `• Flagged labs (${abn.length}): ${abn.slice(0, 4).map((b) => `${b.label} ${b.display_value}`).join(', ') || 'None'}\n` +
        `• Detected findings (${det.length}): ${det.slice(0, 3).map((f) => f.label).join(', ') || 'None'}` +
        (clear.length ? `\n• Clear: ${clear.slice(0, 3).map((f) => f.label).join(', ')}` : '')
      );
    }
    return (
      `${head}\n` +
      `• **Abnormal/flagged (${abn.length}):** ${abn.map((b) => `${b.label} ${b.display_value} [${b.status}]`).join(', ') || 'None'}\n` +
      `• **Detected (${det.length}):** ${det.map((f) => `${f.label} (${f.severity})`).join(', ') || 'None'}\n` +
      `• **Ruled out/clear (${clear.length}):** ${clear.map((f) => f.label).join(', ') || 'None'}\n` +
      `*(Verify against original PDF & clinician.)*`
    );
  }

  if (q.includes('driver') || q.includes('shap') || q.includes('why')) {
    if (hasPred) {
      const r = t.latestPrediction!;
      return (
        `**${r.patient_label}** — ${r.disease_name}: **${r.probability_pct}% (${r.risk_tier})**\n` +
        `• Risk ↑: ${r.top_risk_drivers.slice(0, 3).join(', ') || 'None'}\n` +
        `• Protective ↓: ${r.protective_factors.slice(0, 2).join(', ') || 'Limited'}`
      );
    }
    if (hasPdf && t.latestPdf!.predictions.length) {
      const top = [...t.latestPdf!.predictions].sort((a, b) => b.probability - a.probability)[0];
      return `**${top.patient_label}** — Top risk: **${top.disease_name} ${top.probability_pct}% (${top.risk_tier})**\n• Drivers: ${top.top_risk_drivers.slice(0, 3).join(', ') || 'None'}`;
    }
    return 'Run a Risk Assessment or PDF upload first to inspect exact SHAP drivers.';
  }

  if (q.includes('urgent') || q.includes('doctor') || q.includes('follow')) {
    const highestRisk = [
      ...(t.latestPrediction ? [t.latestPrediction] : []),
      ...(t.latestPdf ? t.latestPdf.predictions : []),
      ...(t.latestTriad ? Object.values(t.latestTriad.results) : []),
    ].sort((a, b) => b.probability - a.probability)[0];
    if (!highestRisk) {
      return 'No risk score loaded yet — analyze a profile or PDF first to check urgency.';
    }
    return (
      `**${highestRisk.risk_tier} Urgency** — ${highestRisk.disease_name}: **${highestRisk.probability_pct}%** (${highestRisk.patient_label}).\n` +
      `• ${highestRisk.guidance[0]}`
    );
  }

  if (q.includes('model') || q.includes('auc') || q.includes('accuracy')) {
    if (!t.metrics) return 'Model metrics loading…';
    return Object.values(t.metrics.diseases)
      .map((d) => {
        const c = d.models.find((m) => m.model_key === d.best_model_key);
        return `• **${d.disease_name}:** ${d.best_model_name} (AUC ${c?.roc_auc?.toFixed(3)}, F1 ${c?.f1?.toFixed(3)})`;
      })
      .join('\n');
  }

  // Concise default summary when no record is loaded
  if (!hasPred && !hasPdf && !hasTriad) {
    if (lang === 'bhailang') {
      return 'Abhi koi record load nahi hai bhai, par tu **sugar, BP, heart, kidney, diet ya PDF** — kuch bhi seedha puch sakta hai!';
    }
    if (lang === 'hinglish') {
      return 'Abhi koi record load nahi hai, par **sugar, BP, heart, kidney, diet** ya koi bhi health sawaal puch sakte ho!';
    }
    if (lang === 'hi') {
      return 'अभी कोई रिकॉर्ड लोड नहीं है, फिर भी आप **शुगर, बीपी, दिल, किडनी या डाइट** से जुड़ा कोई भी सवाल पूछ सकते हैं!';
    }
    return 'No record loaded yet — still ready to answer **sugar, BP, heart, kidney, diet, sleep, or symptom** questions. (Add an OpenRouter key in **⚙️** for full free-form AI.)';
  }

  // Concise live summary across loaded data
  const lines: string[] = [];
  if (hasPdf) {
    const p = t.latestPdf!;
    lines.push(
      `• **PDF:** ${p.patient_details?.name ? `${p.patient_details.name} · ` : ''}${p.effective_category_name} (**${p.diagnosis.overall_priority}**, ${p.diagnosis.abnormal_marker_count} flagged lab(s), ${p.diagnosis.positive_finding_count} finding(s))`
    );
  }
  if (hasPred) {
    const r = t.latestPrediction!;
    lines.push(`• **Risk Lab:** ${r.patient_label} — ${r.disease_name} **${r.probability_pct}% (${r.risk_tier})**`);
  }
  if (hasTriad) {
    const tr = t.latestTriad!;
    lines.push(`• **Triad:** Highest **${tr.highest_risk_disease} ${tr.highest_risk_pct}% (${tr.highest_risk_tier})**`);
  }
  lines.push(`• **History:** ${t.history?.total ?? 0} saved`);
  return lines.join('\n');
}

function renderInline(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
      return <strong key={i}>{tok.slice(2, -2)}</strong>;
    }
    if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
      return <em key={i}>{tok.slice(1, -1)}</em>;
    }
    return <React.Fragment key={i}>{tok}</React.Fragment>;
  });
}

export const EyeAssistant: React.FC<EyeAssistantProps> = ({ tracked }) => {
  const [open, setOpen] = useState(false);
  const [showTracked, setShowTracked] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [apiKeyDraft, setApiKeyDraft] = useState(() => api.getOpenRouterConfig().apiKey);
  const [deciderModel, setDeciderModel] = useState(DECIDER_MODEL_DEFAULT);
  const [chatModelDraft, setChatModelDraft] = useState(() => api.getOpenRouterConfig().model);
  const [language, setLanguage] = useState<string>(() => {
    try {
      return localStorage.getItem(LANG_STORAGE_KEY) || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [responseMode, setResponseMode] = useState<ResponseMode>(() => {
    try {
      return localStorage.getItem(MODE_STORAGE_KEY) === 'detail' ? 'detail' : 'short';
    } catch {
      return 'short';
    }
  });
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1,
      role: 'assistant',
      source: 'Live Inspector · Short Mode',
      text: '👁️ Ask short & direct in **English, Hinglish, Bhailang, हिंदी** or any language — with or without a record loaded!',
    },
  ]);

  const handleLanguageChange = (next: string) => {
    setLanguage(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const toggleResponseMode = () => {
    const next: ResponseMode = responseMode === 'short' ? 'detail' : 'short';
    setResponseMode(next);
    try {
      localStorage.setItem(MODE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  };

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, open, loading]);

  const trackedSummary = useMemo(() => buildTrackedSummary(tracked), [tracked]);

  const trackedChips = useMemo(() => {
    const chips: string[] = [`View: ${tracked.activeView}`];
    const patientName =
      tracked.latestPrediction?.patient_label ||
      tracked.latestPdf?.patient_details?.name ||
      tracked.latestTriad?.patient_label;
    if (patientName) chips.push(`Patient: ${patientName}`);
    if (tracked.latestPrediction) {
      chips.push(`${tracked.latestPrediction.disease_name}: ${tracked.latestPrediction.probability_pct}%`);
    }
    if (tracked.latestPdf) {
      chips.push(`PDF: ${tracked.latestPdf.extracted_count} markers`);
    }
    chips.push(`History: ${tracked.history?.total ?? 0}`);
    return chips;
  }, [tracked]);

  const hasLiveKey =
    tracked.runtimeMode === 'api' || Boolean(api.getOpenRouterConfig().apiKey);

  const handleImagePick = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setAttachedImage(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const runDecider = async (promptContext?: string) => {
    setLoading(true);
    const imgToSend = attachedImage;
    try {
      const stateItems: unknown[] = [
        promptContext ? `User Question: ${promptContext}\n\n${trackedSummary}` : trackedSummary,
      ];
      if (imgToSend) {
        stateItems.push({ type: 'image_url', image_url: { url: imgToSend } });
      }
      const raw = await api.assistantDecide({
        model: deciderModel,
        state: stateItems,
        questions: {
          needs_attention: {
            type: 'noul',
            instructions: 'Does the tracked patient data show notable clinical risk or abnormal findings that warrant physician follow-up?',
            criteria: {
              true: 'Elevated disease risk, abnormal biomarkers, or positive imaging findings are present',
              false: 'All tracked metrics appear low-risk and within normal ranges',
            },
          },
          primary_domain: {
            type: 'choice',
            instructions: 'Which clinical domain requires primary attention based on the tracked state?',
            criteria: {
              cardiovascular: 'Heart disease, blood pressure, cholesterol, ECG, or cardiomegaly',
              metabolic: 'Diabetes, glucose, HbA1c, insulin, or BMI',
              renal: 'Chronic kidney disease, creatinine, urea, albuminuria, or low hemoglobin',
              general_clear: 'Overall low risk or no specific clinical data entered yet',
            },
          },
          urgency: {
            type: 'score',
            instructions: 'What level of clinical follow-up urgency fits this patient state?',
            criteria: URGENCY_LABELS,
          },
        },
      });
      const parsed = parseDecisionResponse(raw, deciderModel);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          role: 'assistant',
          source: deciderModel,
          decision: parsed ?? undefined,
          text: parsed
            ? `Structured inspection complete via ${deciderModel}.`
            : 'Decision response received, but answer schema was empty. Showing local summary instead:\n\n' +
              buildLocalAnswer(promptContext || 'summary', tracked, language, responseMode),
        },
      ]);
      setAttachedImage(null);
    } catch (err) {
      const isNoKey = err instanceof Error && err.message === 'NO_KEY';
      const fallbackText = buildLocalAnswer(promptContext || 'summary', tracked, language, responseMode);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now(),
          role: 'assistant',
          source: isNoKey ? 'Local Inspector (No API Key)' : 'Local Inspector (Fallback)',
          text: isNoKey
            ? `${fallbackText}`
            : `Live Decider AI unavailable (${err instanceof Error ? err.message : err}). Here is the exact tracked answer instead:\n\n${fallbackText}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleSend = async (rawQ?: string) => {
    const question = (rawQ ?? input).trim();
    if (!question || loading) return;
    const imgPreview = attachedImage ?? undefined;
    setInput('');
    setMessages((prev) => [
      ...prev,
      { id: Date.now(), role: 'user', text: question, imagePreview: imgPreview },
    ]);
    setLoading(true);

    try {
      // If an image is attached, send through the multimodal Decisions API directly
      if (attachedImage) {
        await runDecider(question);
        return;
      }

      if (hasLiveKey) {
        try {
          const hist = messages
            .slice(-6)
            .map((m) => ({ role: m.role, content: m.text }));
          const res = await api.assistantAsk({
            stateSummary: trackedSummary,
            question,
            history: hist,
            language,
            responseMode: wantsDetailedAnswer(question, responseMode) ? 'detail' : 'short',
          });
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now() + 1,
              role: 'assistant',
              source: res.model,
              text: res.answer,
            },
          ]);
          return;
        } catch {
          // Fall through cleanly to accurate local tracked-state answer
        }
      }

      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          source: hasLiveKey ? 'Local Inspector (Fallback)' : 'Local Inspector',
          text: buildLocalAnswer(question, tracked, language, responseMode),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const saveKeySettings = (e: React.FormEvent) => {
    e.preventDefault();
    api.setOpenRouterConfig(apiKeyDraft, chatModelDraft);
    setShowSettings(false);
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now(),
        role: 'assistant',
        source: 'Settings Saved',
        text: apiKeyDraft.trim()
          ? `OpenRouter key saved strictly in your browser localStorage. Ready for live ${deciderModel} decisions & AI Q&A!`
          : 'OpenRouter key cleared — Eye Inspector will answer using the built-in local tracked-state engine.',
      },
    ]);
  };

  return (
    <>
      {/* Hovering 👁️ Floating Trigger Button */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? 'Close CareLens AI Eye Inspector' : 'Open CareLens AI Eye Inspector'}
        aria-expanded={open}
        title="CareLens AI Eye Inspector — Tracks & answers live details"
        className="eye-fab no-print"
      >
        <span className="eye-fab-emoji" aria-hidden="true">
          {open ? '✕' : '👁️'}
        </span>
        {!open && (
          <span
            className="eye-fab-dot"
            style={{ backgroundColor: hasLiveKey ? '#22C55E' : '#2563EB' }}
            aria-hidden="true"
          />
        )}
      </button>

      {/* Responsive Inspector & Q&A Drawer */}
      {open && (
        <section
          role="dialog"
          aria-label="CareLens AI Eye Inspector Assistant"
          className="eye-panel no-print"
        >
          {/* Header */}
          <div className="eye-panel-header">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="eye-header-icon" aria-hidden="true">👁️</span>
              <div className="min-w-0">
                <div className="text-sm font-bold text-[#1F2937] leading-tight truncate">
                  CareLens Eye AI
                </div>
                <div className="text-[11px] muted flex items-center gap-1.5 truncate">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: hasLiveKey ? '#22C55E' : '#2563EB' }}
                    aria-hidden="true"
                  />
                  {hasLiveKey ? 'Live AI + Full Tracking' : 'Local Tracking Mode'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowSettings((s) => !s)}
                aria-label="Eye AI API key settings"
                title="API Key & Model Settings"
                className="button-icon"
              >
                <Settings className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setMessages([
                    {
                      id: Date.now(),
                      role: 'assistant',
                      source: 'Live Inspector',
                      text: 'Chat cleared. Still tracking all live app details — ask anything!',
                    },
                  ])
                }
                aria-label="Clear Eye AI chat"
                title="Clear chat"
                className="button-icon"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Eye AI"
                className="button-icon"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Optional API key / model configuration (never hardcoded into index.html) */}
          {showSettings && (
            <form onSubmit={saveKeySettings} className="p-3 border-b border-[#D1D9E6]/80 space-y-2 text-xs">
              <div className="flex items-center gap-1.5 font-semibold stat--accent">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Key stored only in your browser localStorage</span>
              </div>
              <input
                type="password"
                autoComplete="off"
                placeholder="OpenRouter API key (sk-or-v1-...)"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                className="clinical-input text-xs min-h-[38px] font-mono-num"
              />
              <div className="grid grid-cols-1 gap-1.5">
                <input
                  type="text"
                  placeholder="Decisions model"
                  value={deciderModel}
                  onChange={(e) => setDeciderModel(e.target.value)}
                  className="clinical-input text-[11px] min-h-[34px] font-mono-num"
                  aria-label="Decisions API model ID"
                />
                <input
                  type="text"
                  placeholder="Chat Q&A model"
                  value={chatModelDraft}
                  onChange={(e) => setChatModelDraft(e.target.value)}
                  className="clinical-input text-[11px] min-h-[34px] font-mono-num"
                  aria-label="Chat Q&A model ID"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="button button-neutral text-[11px] py-1 px-2.5"
                >
                  Cancel
                </button>
                <button type="submit" className="button button-primary text-[11px] py-1 px-3">
                  Save Key
                </button>
              </div>
            </form>
          )}

          {/* Compact Language + Short/Detail Summary Toolbar */}
          <div className="px-3 py-1.5 border-b border-[#D1D9E6]/70 flex items-center justify-between gap-2 text-[11px]">
            <label htmlFor="eye-lang-select" className="visually-hidden">
              Select AI response language
            </label>
            <select
              id="eye-lang-select"
              value={language}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="clinical-input text-[11px] min-h-[30px] py-0.5 px-2 w-auto max-w-[165px]"
              aria-label="Response language"
            >
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={toggleResponseMode}
              aria-pressed={responseMode === 'detail'}
              title={
                responseMode === 'short'
                  ? 'Short & on-point replies (click for detailed)'
                  : 'Detailed replies (click for short summary)'
              }
              className="soft-pill text-[10px] py-1 px-2.5 cursor-pointer shrink-0"
              style={{
                color: responseMode === 'short' ? 'var(--soft-green-text)' : 'var(--soft-blue)',
              }}
            >
              {responseMode === 'short' ? '⚡ Short' : '📖 Detail'}
            </button>
          </div>

          {/* Collapsible Live Tracking Strip */}
          <div className="px-3 py-2 border-b border-[#D1D9E6]/70">
            <button
              type="button"
              onClick={() => setShowTracked((s) => !s)}
              className="w-full flex items-center justify-between gap-2 text-[11px] font-semibold cursor-pointer"
            >
              <span className="truncate muted">
                Tracking: <strong className="stat--accent">{trackedChips.slice(0, 3).join(' · ')}</strong>
              </span>
              {showTracked ? (
                <ChevronUp className="w-3.5 h-3.5 muted shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 muted shrink-0" />
              )}
            </button>
            {showTracked && (
              <pre className="mt-2 p-2 rounded-lg text-[10px] leading-relaxed font-mono-num bg-[#1F2937] text-[#F0F4F8] max-h-36 overflow-auto whitespace-pre-wrap">
                {trackedSummary}
              </pre>
            )}
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="eye-messages">
            {messages.map((m) => (
              <div
                key={m.id}
                className={m.role === 'user' ? 'eye-msg eye-msg--user' : 'eye-msg eye-msg--bot'}
              >
                {m.source && (
                  <div className="text-[10px] font-bold uppercase tracking-wider muted mb-1">
                    {m.source}
                  </div>
                )}
                {m.imagePreview && (
                  <img
                    src={m.imagePreview}
                    alt="Attached clinical media"
                    className="max-h-32 rounded-lg mb-1.5 object-contain"
                  />
                )}
                <div className="whitespace-pre-wrap break-words leading-relaxed">{renderInline(m.text)}</div>

                {m.decision && (
                  <div className="mt-2.5 pt-2.5 border-t border-[#D1D9E6]/70 space-y-2 text-[11px]">
                    {typeof m.decision.needsAttention === 'number' && (
                      <div>
                        <div className="flex justify-between font-semibold">
                          <span>Clinical Attention Probability</span>
                          <span className="font-mono-num stat--warn">
                            {(m.decision.needsAttention * 100).toFixed(0)}%
                          </span>
                        </div>
                        <div
                          className={`meter mt-1 ${m.decision.needsAttention >= 0.5 ? 'meter--warn' : ''}`}
                          style={{ ['--value' as string]: `${Math.round(m.decision.needsAttention * 100)}%` }}
                        />
                      </div>
                    )}
                    {m.decision.primaryDomain && (
                      <div>
                        <div className="flex justify-between font-semibold">
                          <span>Primary Domain</span>
                          <span className="capitalize stat--accent">{m.decision.primaryDomain.replace('_', ' ')}</span>
                        </div>
                        {m.decision.domainProbs && (
                          <div className="grid grid-cols-2 gap-1 mt-1 text-[10px] muted font-mono-num">
                            {Object.entries(m.decision.domainProbs).map(([k, v]) => (
                              <div key={k} className="flex justify-between">
                                <span className="capitalize">{k.replace('_', ' ')}</span>
                                <span>{(Number(v) * 100).toFixed(0)}%</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    {m.decision.urgencyLabel && (
                      <div className="flex justify-between font-semibold">
                        <span>Urgency Level</span>
                        <span className="stat--warn">
                          {m.decision.urgencyLabel}
                          {typeof m.decision.urgencyScore === 'number'
                            ? ` (${m.decision.urgencyScore.toFixed(1)}/3)`
                            : ''}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            {loading && (
              <div className="eye-msg eye-msg--bot muted">
                👁️ Inspecting live details...
              </div>
            )}
          </div>

          {/* Quick prompts + Decider button */}
          <div className="px-3 pt-2 pb-1 flex flex-wrap gap-1.5 border-t border-[#D1D9E6]/70">
            <button
              type="button"
              disabled={loading}
              onClick={() => void runDecider()}
              className="soft-pill text-[10px] stat--accent cursor-pointer py-1 px-2.5"
            >
              <Sparkles className="w-3 h-3" />
              Run Decider AI
            </button>
            {(QUICK_PROMPTS[language] ?? QUICK_PROMPTS.en).map((p) => (
              <button
                key={p}
                type="button"
                disabled={loading}
                onClick={() => void handleSend(p)}
                className="soft-pill text-[10px] muted hover:text-[#2563EB] cursor-pointer py-1 px-2"
              >
                {p}
              </button>
            ))}
          </div>

          {/* Optional attached image preview */}
          {attachedImage && (
            <div className="px-3 pt-1 flex items-center justify-between gap-2 text-[11px]">
              <span className="muted truncate">Image attached for multimodal inspection</span>
              <button
                type="button"
                onClick={() => setAttachedImage(null)}
                className="stat--accent hover:underline cursor-pointer"
              >
                Remove
              </button>
            </div>
          )}

          {/* Input composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="p-2.5 flex items-center gap-2"
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="visually-hidden"
              onChange={(e) => handleImagePick(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label="Attach image for Eye AI inspection"
              title="Attach image (e.g. X-ray or lab photo)"
              className="button-icon shrink-0"
            >
              <ImagePlus className="w-4 h-4" />
            </button>
            <input
              type="text"
              placeholder="Ask about this patient, PDF, or risk..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="clinical-input text-xs min-h-[38px] py-1.5 px-3 flex-1"
              aria-label="Ask CareLens Eye AI"
            />
            <button
              type="submit"
              disabled={loading || (!input.trim() && !attachedImage)}
              aria-label="Send question"
              className="button button-primary p-0 w-9 h-9 rounded-[10px] shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      )}
    </>
  );
};
