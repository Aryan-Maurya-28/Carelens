import {
  getLocalOpenRouterConfig,
  localEngine,
  setLocalOpenRouterConfig,
} from './localEngine';
import type {
  AllModelsMetricsResponse,
  AssessmentListResponse,
  BatchScreeningResponse,
  DiseaseId,
  DiseasesResponse,
  HealthResponse,
  PdfAnalyzeResponse,
  PdfCategoriesResponse,
  PdfFollowupResponse,
  PredictionResponse,
  SimulateResponse,
} from './types';

export type RuntimeMode = 'api' | 'standalone';

const API_BASE_STORAGE = 'carelens-api-base-url';

let currentMode: RuntimeMode = 'standalone';
let resolvedApiBase = '';

function readSavedApiBase(): string {
  try {
    return (localStorage.getItem(API_BASE_STORAGE) || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getSavedApiBase(): string {
  return readSavedApiBase();
}

export function setSavedApiBase(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (clean) localStorage.setItem(API_BASE_STORAGE, clean);
    else localStorage.removeItem(API_BASE_STORAGE);
  } catch {
    // ignore
  }
}

function apiUrl(path: string): string {
  return `${resolvedApiBase}${path}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 1500
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body?.detail === 'string') {
        detail = body.detail;
      } else if (body?.detail?.message) {
        const errs = (body.detail.errors ?? [])
          .map((e: { field: string; error: string }) => `${e.field}: ${e.error}`)
          .join('; ');
        detail = errs ? `${body.detail.message} (${errs})` : body.detail.message;
      }
    } catch {
      // keep fallback message
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Probe whether a live FastAPI backend is reachable.
 * Skips automatic relative probing on file:// or github.io to avoid noisy errors.
 */
export async function detectRuntimeMode(explicitBase?: string): Promise<RuntimeMode> {
  const savedBase = explicitBase !== undefined ? explicitBase.trim().replace(/\/+$/, '') : readSavedApiBase();
  const isFile = typeof window !== 'undefined' && window.location.protocol === 'file:';
  const isGitHubPages =
    typeof window !== 'undefined' && window.location.hostname.endsWith('github.io');

  const candidates: string[] = [];
  if (savedBase) {
    candidates.push(savedBase);
  } else if (!isFile && !isGitHubPages) {
    candidates.push(''); // relative proxy (/api/health)
  }

  for (const base of candidates) {
    try {
      const res = await fetchWithTimeout(`${base}/api/health`, {}, 1400);
      if (!res.ok) continue;
      const body = (await res.json()) as HealthResponse;
      if (body?.status === 'ok' && Array.isArray(body.models_loaded)) {
        resolvedApiBase = base;
        currentMode = 'api';
        return 'api';
      }
    } catch {
      // try next candidate or fall back to standalone
    }
  }

  resolvedApiBase = savedBase;
  currentMode = 'standalone';
  return 'standalone';
}

export const api = {
  getMode: (): RuntimeMode => currentMode,
  getApiBase: (): string => resolvedApiBase,
  getOpenRouterConfig: getLocalOpenRouterConfig,
  setOpenRouterConfig: setLocalOpenRouterConfig,
  detectRuntimeMode,

  health: (): Promise<HealthResponse> =>
    currentMode === 'api'
      ? requestJson<HealthResponse>(apiUrl('/api/health'))
      : localEngine.health(),

  diseases: (): Promise<DiseasesResponse> =>
    currentMode === 'api'
      ? requestJson<DiseasesResponse>(apiUrl('/api/diseases'))
      : localEngine.diseases(),

  predict: (
    diseaseId: DiseaseId,
    features: Record<string, number>,
    patientLabel: string,
    notes: string,
    saveToHistory: boolean
  ): Promise<PredictionResponse> =>
    currentMode === 'api'
      ? requestJson<PredictionResponse>(apiUrl(`/api/predict/${diseaseId}`), {
          method: 'POST',
          body: JSON.stringify({
            features,
            patient_label: patientLabel,
            notes,
            save_to_history: saveToHistory,
          }),
        })
      : localEngine.predict(diseaseId, features, patientLabel, notes, saveToHistory),

  simulate: (
    diseaseId: DiseaseId,
    originalFeatures: Record<string, number>,
    simulatedFeatures: Record<string, number>
  ): Promise<SimulateResponse> =>
    currentMode === 'api'
      ? requestJson<SimulateResponse>(apiUrl(`/api/simulate/${diseaseId}`), {
          method: 'POST',
          body: JSON.stringify({
            original_features: originalFeatures,
            simulated_features: simulatedFeatures,
          }),
        })
      : localEngine.simulate(diseaseId, originalFeatures, simulatedFeatures),

  batchScreen: (payload: {
    patient_label: string;
    save_to_history: boolean;
    heart_disease: Record<string, number>;
    diabetes: Record<string, number>;
    ckd: Record<string, number>;
  }): Promise<BatchScreeningResponse> =>
    currentMode === 'api'
      ? requestJson<BatchScreeningResponse>(apiUrl('/api/predict/batch'), {
          method: 'POST',
          body: JSON.stringify(payload),
        })
      : localEngine.batchScreen(payload),

  metrics: (): Promise<AllModelsMetricsResponse> =>
    currentMode === 'api'
      ? requestJson<AllModelsMetricsResponse>(apiUrl('/api/models/metrics'))
      : localEngine.metrics(),

  assessments: (params: { disease_id?: string; risk_tier?: string; search?: string } = {}) => {
    if (currentMode === 'standalone') {
      return localEngine.assessments(params);
    }
    const qs = new URLSearchParams();
    if (params.disease_id && params.disease_id !== 'all') qs.set('disease_id', params.disease_id);
    if (params.risk_tier && params.risk_tier !== 'all') qs.set('risk_tier', params.risk_tier);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<AssessmentListResponse>(apiUrl(`/api/assessments${suffix}`));
  },

  assessmentDetail: (id: number): Promise<PredictionResponse> =>
    currentMode === 'api'
      ? requestJson<PredictionResponse>(apiUrl(`/api/assessments/${id}`))
      : localEngine.assessmentDetail(id),

  deleteAssessment: (id: number): Promise<{ deleted: boolean; id: number }> =>
    currentMode === 'api'
      ? requestJson<{ deleted: boolean; id: number }>(apiUrl(`/api/assessments/${id}`), {
          method: 'DELETE',
        })
      : localEngine.deleteAssessment(id),

  clearAssessments: (): Promise<{ cleared: boolean; deleted_count: number }> =>
    currentMode === 'api'
      ? requestJson<{ cleared: boolean; deleted_count: number }>(apiUrl('/api/assessments'), {
          method: 'DELETE',
        })
      : localEngine.clearAssessments(),

  exportAssessmentsCsv: async (): Promise<void> => {
    if (currentMode === 'api') {
      const res = await fetch(apiUrl('/api/assessments/export/csv'));
      if (!res.ok) throw new Error(`CSV export failed (${res.status})`);
      const blob = await res.blob();
      triggerBlobDownload(blob, 'carelens_assessments.csv');
      return;
    }
    const csvText = localEngine.exportAssessmentsCsvText();
    triggerBlobDownload(
      new Blob([csvText], { type: 'text/csv;charset=utf-8' }),
      'carelens_assessments.csv'
    );
  },

  pdfCategories: (): Promise<PdfCategoriesResponse> =>
    currentMode === 'api'
      ? requestJson<PdfCategoriesResponse>(apiUrl('/api/pdf/categories'))
      : localEngine.pdfCategories(),

  analyzePdf: async (
    file: File,
    category: string,
    patientLabel: string,
    saveToHistory: boolean,
    useAi: boolean
  ): Promise<PdfAnalyzeResponse> => {
    if (currentMode === 'standalone') {
      return localEngine.analyzePdf(file, category, patientLabel, saveToHistory, useAi);
    }
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', category);
    fd.append('patient_label', patientLabel);
    fd.append('save_to_history', String(saveToHistory));
    fd.append('use_ai', String(useAi));

    const res = await fetch(apiUrl('/api/pdf/analyze'), { method: 'POST', body: fd });
    if (!res.ok) {
      let detail = `PDF analysis failed (${res.status})`;
      try {
        const body = await res.json();
        if (typeof body?.detail === 'string') detail = body.detail;
      } catch {
        // keep fallback
      }
      throw new Error(detail);
    }
    return res.json() as Promise<PdfAnalyzeResponse>;
  },

  analyzePastedText: async (
    rawText: string,
    category: string,
    patientLabel: string,
    saveToHistory: boolean,
    useAi: boolean
  ): Promise<PdfAnalyzeResponse> =>
    localEngine.analyzePdfText(
      rawText,
      'pasted_medical_report.txt',
      1,
      category,
      patientLabel,
      saveToHistory,
      useAi
    ),

  pdfFollowup: (
    conversationState: Record<string, unknown>[],
    question: string
  ): Promise<PdfFollowupResponse> =>
    currentMode === 'api'
      ? requestJson<PdfFollowupResponse>(apiUrl('/api/pdf/followup'), {
          method: 'POST',
          body: JSON.stringify({ conversation_state: conversationState, question }),
        })
      : localEngine.pdfFollowup(conversationState, question),

  samplePdfBlob: async (category: string): Promise<Blob> => {
    if (currentMode === 'standalone') {
      return localEngine.samplePdfBlob(category);
    }
    const res = await fetch(apiUrl(`/api/pdf/sample/${category}`));
    if (!res.ok) throw new Error(`Failed to fetch sample PDF (${res.status})`);
    return res.blob();
  },

  downloadSamplePdf: async (category: string): Promise<void> => {
    const blob = await api.samplePdfBlob(category);
    triggerBlobDownload(blob, `sample_${category}_report.pdf`);
  },

  assistantDecide: async (payload: {
    model?: string;
    state: unknown[];
    questions: Record<string, unknown>;
  }): Promise<Record<string, unknown>> => {
    const model = payload.model?.trim() || 'perplexity/pplx-decider-v1.3:free';
    if (currentMode === 'api') {
      return requestJson<Record<string, unknown>>(apiUrl('/api/assistant/decide'), {
        method: 'POST',
        body: JSON.stringify({ model, state: payload.state, questions: payload.questions }),
      });
    }
    const cfg = getLocalOpenRouterConfig();
    if (!cfg.apiKey) {
      throw new Error('NO_KEY');
    }
    const res = await fetch('https://openrouter.ai/api/v1/decisions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        state: payload.state,
        questions: payload.questions,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`OpenRouter Decisions HTTP ${res.status}${txt ? `: ${txt.slice(0, 180)}` : ''}`);
    }
    return (await res.json()) as Record<string, unknown>;
  },

  assistantAsk: async (payload: {
    stateSummary: string;
    question: string;
    history?: { role: 'user' | 'assistant'; content: string }[];
  }): Promise<{ model: string; answer: string }> => {
    if (currentMode === 'api') {
      return requestJson<{ model: string; answer: string }>(apiUrl('/api/assistant/ask'), {
        method: 'POST',
        body: JSON.stringify({
          state_summary: payload.stateSummary,
          question: payload.question,
          history: payload.history ?? [],
        }),
      });
    }
    const cfg = getLocalOpenRouterConfig();
    if (!cfg.apiKey) {
      throw new Error('NO_KEY');
    }
    const systemMsg = `You are the CareLens AI Inspector Assistant embedded inside a healthcare risk prediction app. Answer strictly grounded in the LIVE APP STATE below. Cite exact patient names, ages, sexes, biomarker values, SHAP drivers, PDF findings (respecting ruled_out/absent status), risk percentages, and history stats when present. Do not invent missing data. Remind the user this is decision support, not a medical diagnosis.\n\nLIVE APP STATE:\n${payload.stateSummary.slice(0, 14000)}`;
    const messages: { role: string; content: string }[] = [{ role: 'system', content: systemMsg }];
    for (const t of (payload.history ?? []).slice(-6)) {
      messages.push({ role: t.role, content: t.content.slice(0, 2000) });
    }
    messages.push({ role: 'user', content: payload.question.trim() });

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: cfg.model || 'prime-intellect/intellect-4:free',
        messages,
        temperature: 0.2,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`OpenRouter HTTP ${res.status}${txt ? `: ${txt.slice(0, 180)}` : ''}`);
    }
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; error?: unknown };
    if (body.error) throw new Error(`OpenRouter error: ${JSON.stringify(body.error)}`);
    const answer = String(body.choices?.[0]?.message?.content ?? '').trim();
    return { model: cfg.model || 'prime-intellect/intellect-4:free', answer };
  },
};
