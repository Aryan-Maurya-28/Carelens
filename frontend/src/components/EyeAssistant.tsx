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
const URGENCY_LABELS = [
  'Routine wellness',
  'Monitor & recheck',
  'Prompt clinician visit',
  'Urgent evaluation',
];

const QUICK_PROMPTS = [
  'Summarize full tracked details',
  'Who is this patient & their risk?',
  'What are the top risk drivers?',
  'Is urgent follow-up needed?',
  'What is abnormal in the PDF?',
];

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

function buildLocalAnswer(question: string, t: EyeTrackedState): string {
  const q = question.toLowerCase();
  const hasPred = Boolean(t.latestPrediction);
  const hasPdf = Boolean(t.latestPdf);
  const hasTriad = Boolean(t.latestTriad);

  if (q.includes('history') || q.includes('saved') || q.includes('record')) {
    const total = t.history?.total ?? 0;
    if (total === 0) {
      return 'There are currently 0 saved records in Patient History. Run an assessment, PDF upload, or Triad Screening with "Save to history" checked to populate it.';
    }
    const tc = t.history!.tier_counts;
    const recent = t.history!.items
      .slice(0, 5)
      .map((i) => `• ${i.patient_label} — ${i.disease_name}: ${i.probability_pct}% (${i.risk_tier})`)
      .join('\n');
    return `Patient History has ${total} saved record(s) (Low: ${tc.Low ?? 0}, Moderate: ${tc.Moderate ?? 0}, High: ${tc.High ?? 0}, Critical: ${tc.Critical ?? 0}).\n\nMost recent:\n${recent}`;
  }

  if (q.includes('abnormal') || q.includes('pdf') || q.includes('x-ray') || q.includes('xray') || q.includes('finding')) {
    if (!hasPdf) {
      return 'No PDF report is loaded yet. Upload a medical PDF (or click one of the built-in sample PDFs) in the PDF Report Upload tab so 👁️ can inspect all biomarkers and findings.';
    }
    const p = t.latestPdf!;
    const abn = p.extracted_biomarkers.filter((b) => ['High', 'Low', 'Flagged'].includes(b.status));
    const det = p.clinical_findings.filter((f) => f.status === 'detected');
    const clear = p.clinical_findings.filter((f) => f.status === 'ruled_out');
    const nameLine = p.patient_details?.name
      ? `Patient: ${p.patient_details.name}${p.patient_details.age_display ? ` (${p.patient_details.age_display}${p.patient_details.sex ? `, ${p.patient_details.sex}` : ''})` : ''}\n`
      : '';
    return (
      `${nameLine}Report: ${p.filename} (${p.effective_category_name}, ${p.diagnosis.overall_priority} Priority)\n\n` +
      `• Abnormal/flagged biomarkers (${abn.length}): ${abn.length ? abn.map((b) => `${b.label} ${b.display_value} [${b.status}]`).join(', ') : 'None'}\n` +
      `• Detected findings (${det.length}): ${det.length ? det.map((f) => `${f.label} (${f.severity})`).join(', ') : 'None'}\n` +
      `• Explicitly ruled out / clear (${clear.length}): ${clear.length ? clear.map((f) => f.label).join(', ') : 'None'}\n\n` +
      `Decision-support note: confirm auto-extracted values with the original PDF and a licensed clinician.`
    );
  }

  if (q.includes('driver') || q.includes('shap') || q.includes('why')) {
    if (hasPred) {
      const r = t.latestPrediction!;
      return (
        `For ${r.patient_label} (${r.disease_name}: ${r.probability_pct}%, ${r.risk_tier} risk):\n` +
        `• Risk-increasing drivers: ${r.top_risk_drivers.length ? r.top_risk_drivers.join(', ') : 'None prominent'}\n` +
        `• Protective factors: ${r.protective_factors.length ? r.protective_factors.join(', ') : 'Limited'}\n` +
        (t.latestSimulation
          ? `• What-If delta: ${t.latestSimulation.original_probability_pct}% → ${t.latestSimulation.simulated_probability_pct}% (${t.latestSimulation.delta_pct > 0 ? '+' : ''}${t.latestSimulation.delta_pct} pp).`
          : 'Tip: drag the What-If sliders in the Risk Assessment Lab to test risk reduction.')
      );
    }
    if (hasPdf && t.latestPdf!.predictions.length) {
      const top = [...t.latestPdf!.predictions].sort((a, b) => b.probability - a.probability)[0];
      return `Highest PDF panel is ${top.disease_name} for ${top.patient_label} (${top.probability_pct}%, ${top.risk_tier}). Top risk drivers: ${top.top_risk_drivers.join(', ') || 'None prominent'}.`;
    }
    return 'Run an analysis in Risk Assessment or upload a PDF first so I can read its exact SHAP feature drivers.';
  }

  if (q.includes('urgent') || q.includes('doctor') || q.includes('follow')) {
    const highestRisk = [
      ...(t.latestPrediction ? [t.latestPrediction] : []),
      ...(t.latestPdf ? t.latestPdf.predictions : []),
      ...(t.latestTriad ? Object.values(t.latestTriad.results) : []),
    ].sort((a, b) => b.probability - a.probability)[0];
    if (!highestRisk) {
      return 'No risk evaluation has been run yet. Analyze a patient profile or PDF report first so I can assess follow-up priority.';
    }
    const urgencyNote =
      highestRisk.risk_tier === 'Critical'
        ? 'Urgent evaluation is indicated (Critical tier). Seek expedited medical care — and emergency care if experiencing acute symptoms.'
        : highestRisk.risk_tier === 'High'
        ? 'Prompt clinician follow-up is recommended (High tier) for confirmatory testing.'
        : highestRisk.risk_tier === 'Moderate'
        ? 'Scheduled monitoring & lifestyle intervention are advised (Moderate tier).'
        : 'Routine preventive care is appropriate (Low tier).';
    return `${urgencyNote}\n\nHighest tracked panel: ${highestRisk.disease_name} for ${highestRisk.patient_label} at ${highestRisk.probability_pct}% (${highestRisk.risk_tier}).\nNext steps: ${highestRisk.guidance.slice(0, 2).join(' ')}`;
  }

  if (q.includes('model') || q.includes('auc') || q.includes('accuracy')) {
    if (!t.metrics) return 'Model metrics are still loading.';
    return (
      'Current champion models (5-fold CV, 20% held-out test set):\n' +
      Object.values(t.metrics.diseases)
        .map((d) => {
          const champ = d.models.find((m) => m.model_key === d.best_model_key);
          return `• ${d.disease_name}: ${d.best_model_name} (Test AUC ${champ?.roc_auc?.toFixed(3)}, F1 ${champ?.f1?.toFixed(3)}, Brier ${champ?.brier?.toFixed(3)})`;
        })
        .join('\n')
    );
  }

  // Default full tracked summary
  if (!hasPred && !hasPdf && !hasTriad) {
    return (
      `👁️ is actively tracking CareLens AI (currently on "${t.activeView}", ${t.history?.total ?? 0} saved record(s)).\n\n` +
      'Run a Risk Assessment, upload/test a PDF report, or execute Triad Screening — then ask me about the patient profile, abnormal biomarkers, SHAP drivers, or follow-up priority!'
    );
  }

  const parts: string[] = [];
  if (hasPdf) {
    const p = t.latestPdf!;
    const pd = p.patient_details;
    parts.push(
      `PDF Report: ${p.filename} (${p.effective_category_name})\n` +
        (pd?.name ? `Patient: ${pd.name}${pd.age_display || pd.sex ? ` (${[pd.age_display, pd.sex].filter(Boolean).join(', ')})` : ''}\n` : '') +
        `Priority: ${p.diagnosis.overall_priority} | ${p.extracted_count} biomarkers extracted (${p.diagnosis.abnormal_marker_count} flagged), ${p.diagnosis.positive_finding_count} finding(s) detected.`
    );
  }
  if (hasPred) {
    const r = t.latestPrediction!;
    parts.push(
      `Risk Assessment Lab: ${r.patient_label} — ${r.disease_name}: ${r.probability_pct}% (${r.risk_tier}).` +
        (r.top_risk_drivers.length ? ` Drivers: ${r.top_risk_drivers.join(', ')}.` : '')
    );
  }
  if (hasTriad) {
    const tr = t.latestTriad!;
    parts.push(
      `Triad Screening: ${tr.patient_label} — Highest: ${tr.highest_risk_disease} (${tr.highest_risk_pct}%, ${tr.highest_risk_tier}).`
    );
  }
  parts.push(`History: ${t.history?.total ?? 0} saved record(s).`);
  parts.push('Note: Add an OpenRouter API key in ⚙️ below to run live perplexity/pplx-decider-v1.3:free decision scoring & free-form AI reasoning.');
  return parts.join('\n\n');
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
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1,
      role: 'assistant',
      source: 'Live Inspector',
      text: '👁️ Eye Inspector is live and tracking your active page, patient profile, risk scores, SHAP drivers, PDF findings, and history. Ask any question or tap "Run Decider AI" to evaluate structured probabilities.',
    },
  ]);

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
              buildLocalAnswer(promptContext || 'summary', tracked),
        },
      ]);
      setAttachedImage(null);
    } catch (err) {
      const isNoKey = err instanceof Error && err.message === 'NO_KEY';
      const fallbackText = buildLocalAnswer(promptContext || 'summary', tracked);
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
          text: buildLocalAnswer(question, tracked),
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
                <div className="whitespace-pre-wrap break-words leading-relaxed">{m.text}</div>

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
            {QUICK_PROMPTS.slice(0, 3).map((p) => (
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
