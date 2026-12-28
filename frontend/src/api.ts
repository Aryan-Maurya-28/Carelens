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

export const api = {
  health: () => requestJson<HealthResponse>('/api/health'),
  diseases: () => requestJson<DiseasesResponse>('/api/diseases'),
  predict: (
    diseaseId: DiseaseId,
    features: Record<string, number>,
    patientLabel: string,
    notes: string,
    saveToHistory: boolean
  ) =>
    requestJson<PredictionResponse>(`/api/predict/${diseaseId}`, {
      method: 'POST',
      body: JSON.stringify({
        features,
        patient_label: patientLabel,
        notes,
        save_to_history: saveToHistory,
      }),
    }),
  simulate: (
    diseaseId: DiseaseId,
    originalFeatures: Record<string, number>,
    simulatedFeatures: Record<string, number>
  ) =>
    requestJson<SimulateResponse>(`/api/simulate/${diseaseId}`, {
      method: 'POST',
      body: JSON.stringify({
        original_features: originalFeatures,
        simulated_features: simulatedFeatures,
      }),
    }),
  batchScreen: (payload: {
    patient_label: string;
    save_to_history: boolean;
    heart_disease: Record<string, number>;
    diabetes: Record<string, number>;
    ckd: Record<string, number>;
  }) =>
    requestJson<BatchScreeningResponse>('/api/predict/batch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  metrics: () => requestJson<AllModelsMetricsResponse>('/api/models/metrics'),
  assessments: (params: { disease_id?: string; risk_tier?: string; search?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.disease_id && params.disease_id !== 'all') qs.set('disease_id', params.disease_id);
    if (params.risk_tier && params.risk_tier !== 'all') qs.set('risk_tier', params.risk_tier);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<AssessmentListResponse>(`/api/assessments${suffix}`);
  },
  assessmentDetail: (id: number) => requestJson<PredictionResponse>(`/api/assessments/${id}`),
  deleteAssessment: (id: number) =>
    requestJson<{ deleted: boolean; id: number }>(`/api/assessments/${id}`, {
      method: 'DELETE',
    }),
  pdfCategories: () => requestJson<PdfCategoriesResponse>('/api/pdf/categories'),
  analyzePdf: async (
    file: File,
    category: string,
    patientLabel: string,
    saveToHistory: boolean,
    useAi: boolean
  ): Promise<PdfAnalyzeResponse> => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', category);
    fd.append('patient_label', patientLabel);
    fd.append('save_to_history', String(saveToHistory));
    fd.append('use_ai', String(useAi));

    const res = await fetch('/api/pdf/analyze', { method: 'POST', body: fd });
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
  pdfFollowup: (conversationState: Record<string, unknown>[], question: string) =>
    requestJson<PdfFollowupResponse>('/api/pdf/followup', {
      method: 'POST',
      body: JSON.stringify({ conversation_state: conversationState, question }),
    }),
  samplePdfBlob: async (category: string): Promise<Blob> => {
    const res = await fetch(`/api/pdf/sample/${category}`);
    if (!res.ok) throw new Error(`Failed to fetch sample PDF (${res.status})`);
    return res.blob();
  },
};
