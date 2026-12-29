/**
 * Standalone browser-side clinical ML, SHAP, History (localStorage),
 * PDF analysis, and optional OpenRouter AI reasoning engine.
 * Allows the entire CareLens AI application to run from a single index.html
 * with zero backend required — matching backend/app/* behavior identically.
 */

import bundle from './data/standaloneBundle.json';
import {
  buildPanelFeatures,
  buildSamplePdfBlob,
  CATEGORY_MAP,
  clip,
  detectReportCategory,
  extractBiomarkers,
  extractClinicalFindings,
  extractPatientDetails,
  extractTextFromPdfBytes,
  flagBiomarker,
  REFERENCE_BOUNDS,
  REPORT_CATEGORIES,
  SAMPLE_CATEGORIES,
  selectTargetPanels,
  synthesizeDiagnosis,
} from './localPdf';
import type {
  AllModelsMetricsResponse,
  AssessmentListItem,
  AssessmentListResponse,
  BatchScreeningResponse,
  ClinicalFinding,
  DiseaseId,
  DiseaseInfo,
  DiseasesResponse,
  ExtractedBiomarker,
  FeatureDefinition,
  HealthResponse,
  PdfAiStatus,
  PdfAnalyzeResponse,
  PdfCategoriesResponse,
  PdfFollowupResponse,
  PdfPredictionResult,
  PredictionResponse,
  RiskTierInfo,
  ShapContribution,
  SimulateResponse,
} from './types';

interface ModelArtifact {
  best_model_key: string;
  best_model_name: string;
  feature_names: string[];
  baseline_probability: number;
  feature_stats: Record<string, { mean: number; std: number; median: number; q25: number; q75: number }>;
  scaler_mean: number[];
  scaler_scale: number[];
  coef: number[];
  intercept: number;
  expected_value: number;
  explainer_mean: number[];
}

interface RawDiseaseMeta {
  id: DiseaseId;
  name: string;
  short_name: string;
  subtitle: string;
  target_label: string;
  accent: string;
  dataset_name: string;
  features: FeatureDefinition[];
  presets: Record<string, { label: string; description: string; values: Record<string, number> }>;
  guidance: Record<string, string[]>;
}

interface StoredAssessment {
  id: number;
  created_at: string;
  notes: string;
  result: PredictionResponse;
}

const DISCLAIMER = bundle.DISCLAIMER as string;
const RISK_TIERS = bundle.RISK_TIERS as RiskTierInfo[];
const DISEASES = bundle.DISEASES as Record<DiseaseId, RawDiseaseMeta>;
const MODELS = bundle.models as Record<DiseaseId, ModelArtifact>;
const METRICS = bundle.metrics as unknown as AllModelsMetricsResponse;

const STORAGE_KEY = 'carelens-standalone-assessments-v1';
const NEXT_ID_KEY = 'carelens-standalone-next-id-v1';
const OPENROUTER_KEY_STORAGE = 'carelens-openrouter-api-key';
const OPENROUTER_MODEL_STORAGE = 'carelens-openrouter-model';
const DEFAULT_OPENROUTER_MODEL = 'prime-intellect/intellect-4:free';

function classifyRiskTier(probability: number): RiskTierInfo {
  for (const t of RISK_TIERS) {
    if (probability >= t.min && probability < t.max) return t;
  }
  return RISK_TIERS[RISK_TIERS.length - 1];
}

function getFeatureMap(diseaseId: DiseaseId): Record<string, FeatureDefinition> {
  return Object.fromEntries(DISEASES[diseaseId].features.map((f) => [f.name, f]));
}

function formatFeatureValue(feature: FeatureDefinition, value: number): string {
  if (feature.type === 'select') {
    const match = feature.options?.find((o) => Number(o.value) === Number(value));
    return match ? match.label : String(value);
  }
  const step = feature.step ?? 1;
  const formatted = step >= 1 ? Number(value).toFixed(0) : Number(value).toFixed(1);
  return `${formatted} ${feature.unit ?? ''}`.trim();
}

function validateFeatures(
  diseaseId: DiseaseId,
  rawFeatures: Record<string, number>
): Record<string, number> {
  const fmap = getFeatureMap(diseaseId);
  const out: Record<string, number> = {};
  const errors: string[] = [];

  for (const [name, spec] of Object.entries(fmap)) {
    const raw = rawFeatures[name];
    const num = Number(raw);
    if (raw === undefined || raw === null || Number.isNaN(num)) {
      errors.push(`${name}: value is required`);
      continue;
    }
    if (spec.type === 'number') {
      if (spec.min !== undefined && num < spec.min) {
        errors.push(`${name}: must be >= ${spec.min}`);
        continue;
      }
      if (spec.max !== undefined && num > spec.max) {
        errors.push(`${name}: must be <= ${spec.max}`);
        continue;
      }
    } else if (spec.type === 'select' && spec.options?.length) {
      const valid = spec.options.some((o) => Math.abs(o.value - num) < 1e-6);
      if (!valid) {
        errors.push(`${name}: invalid option ${num}`);
        continue;
      }
    }
    out[name] = num;
  }

  if (errors.length > 0) {
    throw new Error(
      `Invalid clinical input values for ${DISEASES[diseaseId].name}. (${errors.join('; ')})`
    );
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* LocalStorage Persistence (mirrors backend/app/db.py)                       */
/* -------------------------------------------------------------------------- */

function readStore(): StoredAssessment[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStore(records: StoredAssessment[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // ignore storage quota issues gracefully
  }
}

function saveLocalAssessment(
  record: PredictionResponse,
  notes = ''
): { id: number; createdAt: string } {
  const existing = readStore();
  let nextId = 1;
  try {
    const storedId = Number(localStorage.getItem(NEXT_ID_KEY) || '0');
    const maxId = existing.reduce((m, r) => Math.max(m, r.id), 0);
    nextId = Math.max(storedId, maxId) + 1;
    localStorage.setItem(NEXT_ID_KEY, String(nextId));
  } catch {
    nextId = existing.length + 1;
  }
  const createdAt = new Date().toISOString();
  const savedResult: PredictionResponse = {
    ...record,
    assessment_id: nextId,
    created_at: createdAt,
    notes,
  };
  existing.unshift({ id: nextId, created_at: createdAt, notes, result: savedResult });
  writeStore(existing.slice(0, 500));
  return { id: nextId, createdAt };
}

/* -------------------------------------------------------------------------- */
/* Optional Browser-Side OpenRouter AI Reasoning Configuration                */
/* -------------------------------------------------------------------------- */

export function getLocalOpenRouterConfig(): { apiKey: string; model: string } {
  try {
    return {
      apiKey: (localStorage.getItem(OPENROUTER_KEY_STORAGE) || '').trim(),
      model: (localStorage.getItem(OPENROUTER_MODEL_STORAGE) || DEFAULT_OPENROUTER_MODEL).trim(),
    };
  } catch {
    return { apiKey: '', model: DEFAULT_OPENROUTER_MODEL };
  }
}

export function setLocalOpenRouterConfig(apiKey: string, model?: string): void {
  try {
    const cleanKey = apiKey.trim();
    if (cleanKey) localStorage.setItem(OPENROUTER_KEY_STORAGE, cleanKey);
    else localStorage.removeItem(OPENROUTER_KEY_STORAGE);
    const cleanModel = (model || DEFAULT_OPENROUTER_MODEL).trim();
    localStorage.setItem(OPENROUTER_MODEL_STORAGE, cleanModel);
  } catch {
    // ignore
  }
}

function getLocalAiStatus(): PdfAiStatus {
  const cfg = getLocalOpenRouterConfig();
  return {
    enabled: Boolean(cfg.apiKey),
    model: cfg.model || DEFAULT_OPENROUTER_MODEL,
    provider: 'OpenRouter (Browser Key)',
    reasoning_enabled: true,
  };
}

const AI_SYSTEM_PROMPT = `You are an expert clinical data extraction and medical report analysis assistant for a decision-support prototype.
Extract ONLY values explicitly present in the report text. Do NOT hallucinate missing values.
Convert alternate units when clearly stated (glucose mmol/L -> mg/dL *18.018; BUN -> blood_urea *2.14; cholesterol mmol/L -> mg/dL *38.67).
Mark negated imaging findings ("no cardiomegaly", "without effusion") as status="ruled_out" and severity="Normal".
Respond with ONLY valid JSON matching the requested schema.`;

function extractJsonBlock(text: string): Record<string, unknown> {
  const cleaned = text.trim();
  const fence = cleaned.match(/```(?:json)?\s*(\{[\s\S]*?\})\s*```/i);
  if (fence) return JSON.parse(fence[1]) as Record<string, unknown>;
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  }
  throw new Error('AI response did not contain a valid JSON object.');
}

function formatReasoningText(details: unknown, field: unknown): string {
  if (typeof field === 'string' && field.trim()) return field.trim();
  if (Array.isArray(details)) {
    return details
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const rec = item as Record<string, unknown>;
          return String(rec.text || rec.summary || rec.content || '').trim();
        }
        return '';
      })
      .filter(Boolean)
      .join('\n\n');
  }
  if (typeof details === 'string') return details.trim();
  return '';
}

async function analyzeWithOpenRouterBrowser(rawText: string, requestedCategory: string) {
  const cfg = getLocalOpenRouterConfig();
  if (!cfg.apiKey) throw new Error('No browser OpenRouter API key configured.');

  const userPrompt = `Analyze the following medical report text (user-selected category hint: "${requestedCategory}").
Return ONLY a JSON object with keys:
detected_category ("blood_test"|"xray_report"|"cardiac_ecg"|"renal_urinalysis"|"diabetes_panel"|"general_checkup"),
patient_summary (string),
biomarkers (object of canonical feature keys to number|null),
evidence (array of {feature, snippet}),
clinical_findings (array of {id, label, category, status: "detected"|"ruled_out", severity: "Critical"|"High"|"Moderate"|"Normal", evidence, recommendation}),
clinical_narrative (3-5 sentence synthesis noting decision-support disclaimer),
recommended_actions (array max 6),
doctor_questions (array max 4).

MEDICAL REPORT TEXT:
"""
${rawText.slice(0, 14000)}
"""`;

  const messages: Record<string, unknown>[] = [
    { role: 'system', content: AI_SYSTEM_PROMPT },
    { role: 'user', content: userPrompt },
  ];

  const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      reasoning: { enabled: true },
      temperature: 0.1,
    }),
  });
  if (!resp.ok) {
    throw new Error(`OpenRouter HTTP ${resp.status}`);
  }
  const body = (await resp.json()) as Record<string, unknown>;
  if (body.error) throw new Error(`OpenRouter error: ${JSON.stringify(body.error)}`);
  const choices = body.choices as { message: Record<string, unknown> }[];
  const msg = choices[0].message;
  const content = String(msg.content || '');
  const reasoningDetails = msg.reasoning_details;
  const reasoningText = formatReasoningText(reasoningDetails, msg.reasoning);
  const parsed = extractJsonBlock(content);

  const allSpecs: Record<string, FeatureDefinition> = {};
  for (const dId of ['heart_disease', 'diabetes', 'ckd'] as DiseaseId[]) {
    Object.assign(allSpecs, getFeatureMap(dId));
  }

  const evidenceMap: Record<string, string> = {};
  if (Array.isArray(parsed.evidence)) {
    for (const item of parsed.evidence) {
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        if (rec.feature) evidenceMap[String(rec.feature)] = String(rec.snippet || '').slice(0, 120);
      }
    }
  }

  const featureMap: Record<string, number> = {};
  const biomarkerRecords: ExtractedBiomarker[] = [];
  const rawBio = (parsed.biomarkers || {}) as Record<string, unknown>;
  for (const [key, val] of Object.entries(rawBio)) {
    if (val === null || val === undefined || !(key in allSpecs)) continue;
    const spec = allSpecs[key];
    let num = Number(val);
    if (Number.isNaN(num)) continue;
    let display: string;
    let status: ExtractedBiomarker['status'];
    if (spec.type === 'number') {
      num = clip(num, spec.min, spec.max);
      num = (spec.step ?? 1) >= 1 ? Math.round(num) : Math.round(num * 10) / 10;
      display = `${num} ${spec.unit || ''}`.trim();
      status = flagBiomarker(key, num);
    } else {
      const opts = spec.options ?? [];
      if (opts.length) {
        num = opts.reduce((best, o) =>
          Math.abs(o.value - num) < Math.abs(best - num) ? o.value : best,
          opts[0].value
        );
      }
      const matched = opts.find((o) => o.value === num);
      display = matched ? matched.label : String(num);
      const zeroNormal = ['albumin', 'sugar', 'exercise_angina', 'fasting_bs', 'resting_ecg', 'st_slope', 'thalassemia', 'major_vessels', 'hypertension', 'family_history'];
      status = num === 0 && zeroNormal.includes(key) ? 'Normal' : key === 'sex' ? 'Recorded' : 'Flagged';
    }
    featureMap[key] = num;
    biomarkerRecords.push({
      feature: key,
      label: spec.label,
      value: Number(num.toFixed(3)),
      display_value: display,
      unit: spec.unit || '',
      reference_range: REFERENCE_BOUNDS[key]?.[3] ?? spec.normal_range,
      status,
      snippet: evidenceMap[key] || 'Extracted by AI reasoning model',
      source: 'ai',
    });
  }

  if ('resting_bp' in featureMap && !('blood_pressure' in featureMap)) {
    featureMap.blood_pressure = clip(featureMap.resting_bp, 80, 220);
  } else if ('blood_pressure' in featureMap && !('resting_bp' in featureMap)) {
    featureMap.resting_bp = clip(featureMap.blood_pressure, 80, 230);
  }
  if ('glucose' in featureMap && !('blood_glucose_random' in featureMap)) {
    featureMap.blood_glucose_random = clip(featureMap.glucose, 60, 420);
  } else if ('blood_glucose_random' in featureMap && !('glucose' in featureMap)) {
    featureMap.glucose = clip(featureMap.blood_glucose_random, 55, 320);
  }
  if ('glucose' in featureMap && !('fasting_bs' in featureMap)) {
    featureMap.fasting_bs = featureMap.glucose > 120 ? 1 : 0;
  }

  const findings: ClinicalFinding[] = [];
  if (Array.isArray(parsed.clinical_findings)) {
    parsed.clinical_findings.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const f = item as Record<string, unknown>;
      if (!f.label) return;
      const status = f.status === 'detected' ? 'detected' : 'ruled_out';
      const sevRaw = String(f.severity || 'Normal');
      const severity: ClinicalFinding['severity'] =
        status === 'ruled_out'
          ? 'Normal'
          : (['Critical', 'High', 'Moderate', 'Normal'].includes(sevRaw)
              ? sevRaw
              : 'Moderate') as ClinicalFinding['severity'];
      findings.push({
        id: String(f.id || `ai_finding_${idx}`),
        label: String(f.label),
        category: String(f.category || 'Clinical Finding'),
        status,
        severity,
        evidence: String(f.evidence || '').slice(0, 220),
        recommendation: String(f.recommendation || '').slice(0, 260),
      });
    });
  }

  const allowedCats = new Set(REPORT_CATEGORIES.map((c) => c.id).filter((id) => id !== 'auto'));
  const detRaw = String(parsed.detected_category || '').trim();

  const conversationState = [
    ...messages,
    { role: 'assistant', content, reasoning_details: reasoningDetails },
  ];

  return {
    model: cfg.model,
    detectedCategory: allowedCats.has(detRaw) ? detRaw : '',
    patientSummary: String(parsed.patient_summary || ''),
    featureMap,
    biomarkerRecords,
    clinicalFindings: findings,
    clinicalNarrative: String(parsed.clinical_narrative || ''),
    recommendedActions: Array.isArray(parsed.recommended_actions)
      ? parsed.recommended_actions.map(String).filter((s) => s.trim()).slice(0, 6)
      : [],
    doctorQuestions: Array.isArray(parsed.doctor_questions)
      ? parsed.doctor_questions.map(String).filter((s) => s.trim()).slice(0, 4)
      : [],
    reasoningPreview: reasoningText.slice(0, 3000),
    conversationState,
  };
}

/* -------------------------------------------------------------------------- */
/* Exact Prediction, SHAP & What-If Simulation Engine                         */
/* -------------------------------------------------------------------------- */

function predictInternal(
  diseaseId: DiseaseId,
  validated: Record<string, number>,
  patientLabel = 'Walk-in Screening'
): PredictionResponse {
  const m = MODELS[diseaseId];
  const meta = DISEASES[diseaseId];
  const fmap = getFeatureMap(diseaseId);

  let logit = m.intercept;
  const contributions: ShapContribution[] = [];
  let shapSum = 0;

  m.feature_names.forEach((name, i) => {
    const feat = fmap[name];
    const val = Number(validated[name]);
    const z = (val - m.scaler_mean[i]) / m.scaler_scale[i];
    logit += z * m.coef[i];
    // Exact SHAP LinearExplainer value: coef * (z - background_mean)
    const expMean = m.explainer_mean[i] ?? 0;
    const sVal = m.coef[i] * (z - expMean);
    shapSum += sVal;

    const direction: ShapContribution['direction'] =
      sVal > 0.005 ? 'increases_risk' : sVal < -0.005 ? 'decreases_risk' : 'neutral';

    contributions.push({
      feature: name,
      label: feat.label,
      value: val,
      display_value: formatFeatureValue(feat, val),
      normal_range: feat.normal_range,
      shap_value: Number(sVal.toFixed(4)),
      abs_shap: Number(Math.abs(sVal).toFixed(4)),
      direction,
      cohort_median: Number(m.feature_stats[name]?.median ?? val),
      modifiable: Boolean(feat.modifiable),
    });
  });

  const clampedLogit = Math.max(-30, Math.min(30, logit));
  const rawProb = 1 / (1 + Math.exp(-clampedLogit));
  const prob = Math.max(0.0001, Math.min(0.9999, rawProb));
  const tier = classifyRiskTier(prob);

  contributions.sort((a, b) => b.abs_shap - a.abs_shap);

  const topRisk = contributions
    .filter((c) => c.direction === 'increases_risk')
    .slice(0, 3)
    .map((c) => `${c.label} (${c.display_value})`);
  const protective = contributions
    .filter((c) => c.direction === 'decreases_risk')
    .slice(0, 3)
    .map((c) => `${c.label} (${c.display_value})`);

  return {
    assessment_id: null,
    disease_id: diseaseId,
    disease_name: meta.name,
    model_name: m.best_model_name,
    probability: Number(prob.toFixed(4)),
    probability_pct: Number((prob * 100).toFixed(1)),
    baseline_probability_pct: Number((m.baseline_probability * 100).toFixed(1)),
    risk_tier: tier.tier as PredictionResponse['risk_tier'],
    risk_color: tier.color,
    tier_summary: tier.summary,
    prediction_label: prob >= 0.5 ? 'Elevated Risk Detected' : 'Below Clinical Threshold',
    explanation_space: 'log_odds',
    base_value: Number(m.expected_value.toFixed(4)),
    shap_sum: Number(shapSum.toFixed(4)),
    contributions,
    top_risk_drivers: topRisk,
    protective_factors: protective,
    guidance: meta.guidance[tier.tier] ?? [],
    disclaimer: DISCLAIMER,
    patient_label: patientLabel.trim() || 'Walk-in Screening',
    created_at: null,
    features: { ...validated },
  };
}

/* -------------------------------------------------------------------------- */
/* Public Local API (1:1 mirror of api.ts)                                    */
/* -------------------------------------------------------------------------- */

export const localEngine = {
  health: async (): Promise<HealthResponse> => ({
    status: 'ok',
    models_loaded: ['heart_disease', 'diabetes', 'ckd'],
    version: '1.0.0-standalone',
    disclaimer: DISCLAIMER,
  }),

  diseases: async (): Promise<DiseasesResponse> => {
    const items: DiseaseInfo[] = (['heart_disease', 'diabetes', 'ckd'] as DiseaseId[]).map((id) => {
      const meta = DISEASES[id];
      const mInfo = METRICS.diseases[id];
      const champ = mInfo?.models.find((mm) => mm.model_key === mInfo.best_model_key);
      return {
        id: meta.id,
        name: meta.name,
        short_name: meta.short_name,
        subtitle: meta.subtitle,
        target_label: meta.target_label,
        accent: meta.accent,
        dataset_name: meta.dataset_name,
        features: meta.features,
        presets: meta.presets,
        best_model_name: mInfo?.best_model_name ?? MODELS[id].best_model_name,
        roc_auc: champ?.roc_auc ?? null,
        f1: champ?.f1 ?? null,
        n_samples: mInfo?.n_samples ?? null,
      };
    });
    return { diseases: items, risk_tiers: RISK_TIERS, disclaimer: DISCLAIMER };
  },

  predict: async (
    diseaseId: DiseaseId,
    features: Record<string, number>,
    patientLabel: string,
    notes: string,
    saveToHistory: boolean
  ): Promise<PredictionResponse> => {
    const validated = validateFeatures(diseaseId, features);
    const result = predictInternal(diseaseId, validated, patientLabel);
    if (saveToHistory) {
      const saved = saveLocalAssessment(result, notes);
      result.assessment_id = saved.id;
      result.created_at = saved.createdAt;
      result.notes = notes;
    }
    return result;
  },

  simulate: async (
    diseaseId: DiseaseId,
    originalFeatures: Record<string, number>,
    simulatedFeatures: Record<string, number>
  ): Promise<SimulateResponse> => {
    const origV = validateFeatures(diseaseId, originalFeatures);
    const simV = validateFeatures(diseaseId, simulatedFeatures);
    const orig = predictInternal(diseaseId, origV, 'Baseline');
    const sim = predictInternal(diseaseId, simV, 'What-If');
    const fmap = getFeatureMap(diseaseId);

    const changed: SimulateResponse['changed_features'] = [];
    for (const [name, spec] of Object.entries(fmap)) {
      if (Math.abs(simV[name] - origV[name]) > 1e-6) {
        changed.push({
          feature: name,
          label: spec.label,
          from_value: formatFeatureValue(spec, origV[name]),
          to_value: formatFeatureValue(spec, simV[name]),
        });
      }
    }

    return {
      disease_id: diseaseId,
      original_probability_pct: orig.probability_pct,
      simulated_probability_pct: sim.probability_pct,
      delta_pct: Number((sim.probability_pct - orig.probability_pct).toFixed(1)),
      original_risk_tier: orig.risk_tier,
      simulated_risk_tier: sim.risk_tier,
      simulated_risk_color: sim.risk_color,
      explanation_space: sim.explanation_space,
      changed_features: changed,
      contributions: sim.contributions,
    };
  },

  batchScreen: async (payload: {
    patient_label: string;
    save_to_history: boolean;
    heart_disease: Record<string, number>;
    diabetes: Record<string, number>;
    ckd: Record<string, number>;
  }): Promise<BatchScreeningResponse> => {
    const results: Record<string, PredictionResponse> = {};
    for (const dId of ['heart_disease', 'diabetes', 'ckd'] as DiseaseId[]) {
      const validated = validateFeatures(dId, payload[dId]);
      const res = predictInternal(dId, validated, payload.patient_label);
      if (payload.save_to_history) {
        const saved = saveLocalAssessment(res, 'Multi-disease triad screening');
        res.assessment_id = saved.id;
        res.created_at = saved.createdAt;
      }
      results[dId] = res;
    }
    const highest = Object.values(results).reduce((a, b) =>
      b.probability > a.probability ? b : a
    );
    return {
      patient_label: payload.patient_label,
      evaluated_count: Object.keys(results).length,
      highest_risk_disease: highest.disease_name,
      highest_risk_pct: highest.probability_pct,
      highest_risk_tier: highest.risk_tier,
      results,
      disclaimer: DISCLAIMER,
    };
  },

  metrics: async (): Promise<AllModelsMetricsResponse> => METRICS,

  assessments: async (
    params: { disease_id?: string; risk_tier?: string; search?: string } = {}
  ): Promise<AssessmentListResponse> => {
    const all = readStore();
    const tierCounts: Record<string, number> = { Low: 0, Moderate: 0, High: 0, Critical: 0 };
    const diseaseCounts: Record<string, number> = { heart_disease: 0, diabetes: 0, ckd: 0 };

    for (const r of all) {
      if (r.result.risk_tier in tierCounts) tierCounts[r.result.risk_tier]++;
      if (r.result.disease_id in diseaseCounts) diseaseCounts[r.result.disease_id]++;
    }

    const q = (params.search || '').trim().toLowerCase();
    const filtered = all.filter((r) => {
      if (params.disease_id && params.disease_id !== 'all' && r.result.disease_id !== params.disease_id) {
        return false;
      }
      if (params.risk_tier && params.risk_tier !== 'all' && r.result.risk_tier !== params.risk_tier) {
        return false;
      }
      if (q) {
        const hay = `${r.result.patient_label} ${r.notes} ${r.result.disease_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const items: AssessmentListItem[] = filtered.slice(0, 100).map((r) => ({
      id: r.id,
      created_at: r.created_at,
      patient_label: r.result.patient_label,
      disease_id: r.result.disease_id,
      disease_name: r.result.disease_name,
      model_name: r.result.model_name,
      probability: r.result.probability,
      probability_pct: r.result.probability_pct,
      risk_tier: r.result.risk_tier,
      risk_color: r.result.risk_color,
      notes: r.notes,
      features: r.result.features,
    }));

    return {
      total: all.length,
      filtered_count: items.length,
      tier_counts: tierCounts,
      disease_counts: diseaseCounts,
      items,
    };
  },

  assessmentDetail: async (id: number): Promise<PredictionResponse> => {
    const found = readStore().find((r) => r.id === id);
    if (!found) throw new Error('Assessment not found.');
    return { ...found.result, assessment_id: found.id, created_at: found.created_at, notes: found.notes };
  },

  deleteAssessment: async (id: number): Promise<{ deleted: boolean; id: number }> => {
    const all = readStore();
    const next = all.filter((r) => r.id !== id);
    if (next.length === all.length) throw new Error('Assessment not found.');
    writeStore(next);
    return { deleted: true, id };
  },

  clearAssessments: async (): Promise<{ cleared: boolean; deleted_count: number }> => {
    const count = readStore().length;
    writeStore([]);
    try {
      localStorage.setItem(NEXT_ID_KEY, '0');
    } catch {
      // ignore
    }
    return { cleared: true, deleted_count: count };
  },

  exportAssessmentsCsvText: (): string => {
    const all = readStore().slice(0, 500);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['ID', 'Created At (UTC)', 'Patient Label', 'Disease', 'Model', 'Risk Probability (%)', 'Risk Tier', 'Notes']
        .map(esc)
        .join(','),
    ];
    for (const r of all) {
      rows.push(
        [
          r.id,
          r.created_at,
          r.result.patient_label,
          r.result.disease_name,
          r.result.model_name,
          r.result.probability_pct,
          r.result.risk_tier,
          r.notes,
        ]
          .map(esc)
          .join(',')
      );
    }
    return rows.join('\n');
  },

  pdfCategories: async (): Promise<PdfCategoriesResponse> => ({
    categories: REPORT_CATEGORIES,
    sample_categories: SAMPLE_CATEGORIES,
    ai: getLocalAiStatus(),
  }),

  analyzePdfText: async (
    rawText: string,
    filename: string,
    pageCount: number,
    category: string,
    patientLabel: string,
    saveToHistory: boolean,
    useAi: boolean
  ): Promise<PdfAnalyzeResponse> => {
    if (!rawText.trim()) {
      throw new Error(
        'No selectable text was found in this PDF. It may be a scanned image PDF. Please upload a text-based PDF or paste the report text directly.'
      );
    }

    let { detected: detectedCategory, ranked: categoryScores } = detectReportCategory(rawText);
    const bioRes = extractBiomarkers(rawText);
    const extractedMap = { ...bioRes.featureMap };
    let extractedRecords = [...bioRes.records];
    let findings = extractClinicalFindings(rawText);

    const aiStatus = getLocalAiStatus();
    let aiUsed = false;
    let aiModel: string | null = null;
    let aiWarning: string | null = null;
    let aiNarrative: string | null = null;
    let aiDoctorQuestions: string[] = [];
    let aiActions: string[] = [];
    let aiPatientSummary: string | null = null;
    let aiReasoningPreview: string | null = null;
    let conversationState: Record<string, unknown>[] | null = null;

    if (useAi && aiStatus.enabled) {
      try {
        const aiRes = await analyzeWithOpenRouterBrowser(rawText, category);
        aiUsed = true;
        aiModel = aiRes.model;
        aiNarrative = aiRes.clinicalNarrative || null;
        aiDoctorQuestions = aiRes.doctorQuestions;
        aiActions = aiRes.recommendedActions;
        aiPatientSummary = aiRes.patientSummary || null;
        aiReasoningPreview = aiRes.reasoningPreview || null;
        conversationState = aiRes.conversationState;
        if (aiRes.detectedCategory) detectedCategory = aiRes.detectedCategory;

        const byKey: Record<string, ExtractedBiomarker> = {};
        for (const rec of extractedRecords) byKey[rec.feature] = { ...rec, source: 'regex' };
        for (const rec of aiRes.biomarkerRecords) byKey[rec.feature] = rec;
        Object.assign(extractedMap, aiRes.featureMap);
        extractedRecords = Object.values(byKey);

        if (aiRes.clinicalFindings.length > 0) {
          const seenIds = new Set(aiRes.clinicalFindings.map((f) => f.id.toLowerCase()));
          const seenLabels = new Set(aiRes.clinicalFindings.map((f) => f.label.toLowerCase()));
          const merged = [...aiRes.clinicalFindings];
          for (const rf of findings) {
            if (!seenIds.has(rf.id.toLowerCase()) && !seenLabels.has(rf.label.toLowerCase())) {
              merged.push(rf);
            }
          }
          findings = merged;
        }
      } catch (err) {
        aiWarning = `AI reasoning extraction unavailable (${err instanceof Error ? err.message : err}); fell back to local clinical parser.`;
      }
    }

    const effectiveCategory =
      category === 'auto' || !(category in CATEGORY_MAP) ? detectedCategory : category;
    const targetPanels = selectTargetPanels(effectiveCategory, extractedMap);
    const patientDetails = extractPatientDetails(rawText, extractedMap);
    const rawUserLabel = patientLabel.trim();
    const fileStem = filename.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
    const useExtractedName =
      Boolean(patientDetails.name) &&
      (!rawUserLabel ||
        rawUserLabel.toLowerCase() === fileStem.toLowerCase() ||
        rawUserLabel.toLowerCase() === filename.replace(/\.pdf$/i, '').toLowerCase() ||
        rawUserLabel.startsWith('Sample '));
    const cleanLabel = useExtractedName
      ? String(patientDetails.name)
      : rawUserLabel || patientDetails.name || fileStem;

    const demoParts = [
      patientDetails.age_display,
      patientDetails.sex,
    ].filter(Boolean);
    const labelWithDemo =
      demoParts.length > 0 && !cleanLabel.includes(demoParts[0] as string)
        ? `${cleanLabel} (${demoParts.join(', ')})`
        : cleanLabel;

    const predictions: PdfPredictionResult[] = [];
    for (const dId of targetPanels) {
      const specs = DISEASES[dId].features;
      const { features, usedExtracted, usedDefaults } = buildPanelFeatures(specs, extractedMap);
      const validated = validateFeatures(dId, features);
      const basePred = predictInternal(
        dId,
        validated,
        labelWithDemo
      );
      if (saveToHistory) {
        const saved = saveLocalAssessment(
          basePred,
          `Extracted from ${filename} [${CATEGORY_MAP[effectiveCategory].name}] (${aiUsed ? 'AI+' : ''}Regex, ${usedExtracted.length}/${specs.length} matched)`
        );
        basePred.assessment_id = saved.id;
        basePred.created_at = saved.createdAt;
      }
      predictions.push({
        ...basePred,
        coverage: {
          matched_count: usedExtracted.length,
          defaulted_count: usedDefaults.length,
          total_features: specs.length,
          coverage_pct: specs.length
            ? Number(((usedExtracted.length / specs.length) * 100).toFixed(1))
            : 0,
          matched_labels: usedExtracted,
          defaulted_labels: usedDefaults,
        },
      });
    }

    const diagnosis = synthesizeDiagnosis(
      effectiveCategory,
      extractedRecords,
      findings,
      predictions,
      DISCLAIMER
    );
    if (aiNarrative) {
      diagnosis.summary = aiNarrative;
      diagnosis.summary_source = 'ai';
    }
    if (aiActions.length > 0) {
      const merged = [...aiActions];
      for (const a of diagnosis.recommended_actions) {
        if (!merged.includes(a)) merged.push(a);
      }
      diagnosis.recommended_actions = merged.slice(0, 6);
    }
    diagnosis.doctor_questions = aiDoctorQuestions;
    diagnosis.patient_summary = aiPatientSummary;

    return {
      filename,
      page_count: pageCount,
      requested_category: category,
      detected_category: detectedCategory,
      detected_category_name: CATEGORY_MAP[detectedCategory].name,
      effective_category: effectiveCategory,
      effective_category_name: CATEGORY_MAP[effectiveCategory].name,
      category_scores: categoryScores,
      patient_details: patientDetails,
      extraction_engine: aiUsed ? 'openrouter_ai_hybrid' : 'local_regex',
      ai_used: aiUsed,
      ai_model: aiModel,
      ai_warning: aiWarning,
      ai_reasoning_preview: aiReasoningPreview,
      conversation_state: conversationState,
      extracted_count: extractedRecords.length,
      extracted_biomarkers: extractedRecords,
      extracted_feature_map: extractedMap,
      clinical_findings: findings,
      predictions,
      diagnosis,
      raw_text_preview: rawText.slice(0, 4000),
      disclaimer: DISCLAIMER,
    };
  },

  analyzePdf: async (
    file: File,
    category: string,
    patientLabel: string,
    saveToHistory: boolean,
    useAi: boolean
  ): Promise<PdfAnalyzeResponse> => {
    const filename = file.name || 'report.pdf';
    if (!filename.toLowerCase().endsWith('.pdf')) {
      throw new Error('Only .pdf files are supported.');
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    const { text, pageCount } = await extractTextFromPdfBytes(buf);
    return localEngine.analyzePdfText(
      text,
      filename,
      pageCount,
      category,
      patientLabel,
      saveToHistory,
      useAi
    );
  },

  pdfFollowup: async (
    conversationState: Record<string, unknown>[],
    question: string
  ): Promise<PdfFollowupResponse> => {
    const cfg = getLocalOpenRouterConfig();
    if (!cfg.apiKey) {
      throw new Error('Configure an OpenRouter API key (or connect to the FastAPI backend) to ask follow-up questions.');
    }
    const updated = [
      ...conversationState,
      {
        role: 'user',
        content: `${question.trim()}\n\nAnswer clearly in plain, helpful clinical language (not JSON), referencing specific values from the uploaded report and reminding the user to confirm with a licensed physician.`,
      },
    ];
    const resp = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: updated,
        reasoning: { enabled: true },
        temperature: 0.2,
      }),
    });
    if (!resp.ok) throw new Error(`OpenRouter HTTP ${resp.status}`);
    const body = (await resp.json()) as Record<string, unknown>;
    const msg = (body.choices as { message: Record<string, unknown> }[])[0].message;
    const answer = String(msg.content || '').trim();
    const reasoningPreview = formatReasoningText(msg.reasoning_details, msg.reasoning).slice(0, 3000);
    updated.push({
      role: 'assistant',
      content: answer,
      reasoning_details: msg.reasoning_details,
    });
    return {
      model: cfg.model,
      answer,
      reasoning_preview: reasoningPreview,
      conversation_state: updated,
    };
  },

  samplePdfBlob: async (category: string): Promise<Blob> => buildSamplePdfBlob(category),
};
