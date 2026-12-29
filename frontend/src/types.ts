export type DiseaseId = 'heart_disease' | 'diabetes' | 'ckd';

export interface FeatureOption {
  value: number;
  label: string;
}

export interface FeatureDefinition {
  name: string;
  label: string;
  group: string;
  type: 'number' | 'select';
  unit: string;
  min?: number;
  max?: number;
  step?: number;
  default: number;
  normal_range: string;
  description: string;
  modifiable: boolean;
  slider_step?: number;
  options?: FeatureOption[];
}

export interface ClinicalPreset {
  label: string;
  description: string;
  values: Record<string, number>;
}

export interface DiseaseInfo {
  id: DiseaseId;
  name: string;
  short_name: string;
  subtitle: string;
  target_label: string;
  accent: string;
  dataset_name: string;
  features: FeatureDefinition[];
  presets: Record<string, ClinicalPreset>;
  best_model_name: string;
  roc_auc: number | null;
  f1: number | null;
  n_samples: number | null;
}

export interface RiskTierInfo {
  tier: string;
  min: number;
  max: number;
  color: string;
  summary: string;
}

export interface DiseasesResponse {
  diseases: DiseaseInfo[];
  risk_tiers: RiskTierInfo[];
  disclaimer: string;
}

export interface ShapContribution {
  feature: string;
  label: string;
  value: number;
  display_value: string;
  normal_range: string;
  shap_value: number;
  abs_shap: number;
  direction: 'increases_risk' | 'decreases_risk' | 'neutral';
  cohort_median: number;
  modifiable: boolean;
}

export interface PredictionResponse {
  assessment_id: number | null;
  disease_id: DiseaseId;
  disease_name: string;
  model_name: string;
  probability: number;
  probability_pct: number;
  baseline_probability_pct: number;
  risk_tier: 'Low' | 'Moderate' | 'High' | 'Critical';
  risk_color: string;
  tier_summary: string;
  prediction_label: string;
  explanation_space: 'log_odds' | 'probability';
  base_value: number;
  shap_sum: number;
  contributions: ShapContribution[];
  top_risk_drivers: string[];
  protective_factors: string[];
  guidance: string[];
  disclaimer: string;
  patient_label: string;
  created_at: string | null;
  features: Record<string, number>;
  notes?: string;
}

export interface SimulateResponse {
  disease_id: DiseaseId;
  original_probability_pct: number;
  simulated_probability_pct: number;
  delta_pct: number;
  original_risk_tier: string;
  simulated_risk_tier: string;
  simulated_risk_color: string;
  explanation_space: 'log_odds' | 'probability';
  changed_features: {
    feature: string;
    label: string;
    from_value: string;
    to_value: string;
  }[];
  contributions: ShapContribution[];
}

export interface BatchScreeningResponse {
  patient_label: string;
  evaluated_count: number;
  highest_risk_disease: string;
  highest_risk_pct: number;
  highest_risk_tier: string;
  results: Record<string, PredictionResponse>;
  disclaimer: string;
}

export interface ModelMetricEntry {
  model_key: string;
  model_name: string;
  cv_roc_auc_mean: number;
  cv_roc_auc_std: number;
  roc_auc: number;
  pr_auc: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  brier: number;
  confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
  roc_curve: { x: number; y: number }[];
  pr_curve: { x: number; y: number }[];
  calibration_curve: { predicted: number; observed: number }[];
}

export interface DiseaseMetricsReport {
  disease_id: DiseaseId;
  disease_name: string;
  dataset_name: string;
  n_samples: number;
  n_train: number;
  n_test: number;
  n_features: number;
  positive_rate: number;
  best_model_key: string;
  best_model_name: string;
  models: ModelMetricEntry[];
  global_importance: {
    feature: string;
    label: string;
    importance: number;
    relative_pct: number;
  }[];
}

export interface AllModelsMetricsResponse {
  trained_at: string;
  diseases: Record<DiseaseId, DiseaseMetricsReport>;
}

export interface AssessmentListItem {
  id: number;
  created_at: string;
  patient_label: string;
  disease_id: DiseaseId;
  disease_name: string;
  model_name: string;
  probability: number;
  probability_pct: number;
  risk_tier: string;
  risk_color: string;
  notes: string;
  features: Record<string, number>;
}

export interface AssessmentListResponse {
  total: number;
  filtered_count: number;
  tier_counts: Record<string, number>;
  disease_counts: Record<string, number>;
  items: AssessmentListItem[];
}

export interface HealthResponse {
  status: string;
  models_loaded: string[];
  version: string;
  disclaimer: string;
}

export interface PdfCategoryInfo {
  id: string;
  name: string;
  short_name: string;
  description: string;
  examples: string[];
  target_panels: DiseaseId[];
}

export interface PdfAiStatus {
  enabled: boolean;
  model: string;
  provider: string;
  reasoning_enabled: boolean;
}

export interface PdfCategoriesResponse {
  categories: PdfCategoryInfo[];
  sample_categories: string[];
  ai?: PdfAiStatus;
}

export interface ExtractedBiomarker {
  feature: string;
  label: string;
  value: number;
  display_value: string;
  unit: string;
  reference_range: string;
  status: 'Normal' | 'High' | 'Low' | 'Flagged' | 'Recorded';
  snippet: string;
  source?: 'ai' | 'regex';
}

export interface ClinicalFinding {
  id: string;
  label: string;
  category: string;
  status: 'detected' | 'ruled_out';
  severity: 'Critical' | 'High' | 'Moderate' | 'Normal';
  evidence: string;
  recommendation: string;
}

export interface PanelCoverage {
  matched_count: number;
  defaulted_count: number;
  total_features: number;
  coverage_pct: number;
  matched_labels: string[];
  defaulted_labels: string[];
}

export interface PdfPredictionResult extends PredictionResponse {
  coverage: PanelCoverage;
}

export interface PdfDiagnosisSummary {
  overall_priority: string;
  priority_color: string;
  report_category_name: string;
  summary: string;
  summary_source?: 'ai' | 'local';
  conditions_flagged: string[];
  abnormal_marker_count: number;
  positive_finding_count: number;
  recommended_actions: string[];
  doctor_questions?: string[];
  patient_summary?: string | null;
  disclaimer: string;
}

export interface ExtractedPatientDetails {
  name?: string | null;
  age?: number | null;
  age_display?: string | null;
  sex?: string | null;
  patient_id?: string | null;
  dob?: string | null;
  report_date?: string | null;
  referred_by?: string | null;
  facility?: string | null;
  study_type?: string | null;
  blood_pressure?: string | null;
  heart_rate?: string | null;
  bmi?: string | null;
  height?: string | null;
  weight?: string | null;
  spo2?: string | null;
  extras?: { label: string; value: string }[];
}

export interface PdfAnalyzeResponse {
  filename: string;
  page_count: number;
  requested_category: string;
  detected_category: string;
  detected_category_name: string;
  effective_category: string;
  effective_category_name: string;
  category_scores: { category: string; score: number }[];
  patient_details?: ExtractedPatientDetails;
  extraction_engine?: 'openrouter_ai_hybrid' | 'local_regex';
  ai_used?: boolean;
  ai_model?: string | null;
  ai_warning?: string | null;
  ai_reasoning_preview?: string | null;
  conversation_state?: Record<string, unknown>[] | null;
  extracted_count: number;
  extracted_biomarkers: ExtractedBiomarker[];
  extracted_feature_map: Record<string, number>;
  clinical_findings: ClinicalFinding[];
  predictions: PdfPredictionResult[];
  diagnosis: PdfDiagnosisSummary;
  raw_text_preview: string;
  disclaimer: string;
}

export interface PdfFollowupResponse {
  model: string;
  answer: string;
  reasoning_preview: string;
  conversation_state: Record<string, unknown>[];
}
