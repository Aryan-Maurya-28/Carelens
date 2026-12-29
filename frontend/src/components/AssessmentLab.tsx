import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Droplets,
  HeartPulse,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { api } from '../api';
import type {
  DiseaseId,
  DiseaseInfo,
  FeatureDefinition,
  PredictionResponse,
  SimulateResponse,
} from '../types';
import { attachAriaValidationSync } from '../utils/accessibility';
import { ClinicalDialog } from './ClinicalDialog';
import { RiskGauge } from './RiskGauge';
import { ShapChart } from './ShapChart';

interface AssessmentLabProps {
  diseases: DiseaseInfo[];
  activeDiseaseId: DiseaseId;
  onSelectDisease: (id: DiseaseId) => void;
  onSaved: () => void;
  prefill?: { diseaseId: DiseaseId; features: Record<string, number>; label: string } | null;
  onClearPrefill?: () => void;
  onPredictionChange?: (pred: PredictionResponse | null) => void;
  onSimulationChange?: (sim: SimulateResponse | null) => void;
}

const DISEASE_ICONS: Record<DiseaseId, React.ReactNode> = {
  heart_disease: <HeartPulse className="w-4 h-4" />,
  diabetes: <Activity className="w-4 h-4" />,
  ckd: <Droplets className="w-4 h-4" />,
};

export const AssessmentLab: React.FC<AssessmentLabProps> = ({
  diseases,
  activeDiseaseId,
  onSelectDisease,
  onSaved,
  prefill,
  onClearPrefill,
  onPredictionChange,
  onSimulationChange,
}) => {
  const disease = useMemo(
    () => diseases.find((d) => d.id === activeDiseaseId) ?? diseases[0],
    [diseases, activeDiseaseId]
  );

  const [formValues, setFormValues] = useState<Record<string, number>>({});
  const [patientLabel, setPatientLabel] = useState('Patient #1042 — Routine Check');
  const [notes, setNotes] = useState('');
  const [saveToHistory, setSaveToHistory] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PredictionResponse | null>(null);

  // What-if simulator state
  const [simValues, setSimValues] = useState<Record<string, number>>({});
  const [simResult, setSimResult] = useState<SimulateResponse | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [showWhatIf, setShowWhatIf] = useState(true);

  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!disease) return;
    if (prefill && prefill.diseaseId === disease.id) {
      setFormValues({ ...prefill.features });
      const cleanedLbl = prefill.label.replace(/\.pdf$/i, '').trim();
      setPatientLabel(cleanedLbl || 'Imported PDF Patient');
      setResult(null);
      setSimResult(null);
      setErrorMsg(null);
      onClearPrefill?.();
      return;
    }
    const defaults: Record<string, number> = {};
    for (const f of disease.features) {
      defaults[f.name] = f.default;
    }
    setFormValues(defaults);
    setResult(null);
    setSimResult(null);
    setErrorMsg(null);
  }, [disease, prefill, onClearPrefill]);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    return attachAriaValidationSync(form);
  }, [disease]);

  // Group features preserving clinical order
  const groupedFeatures = useMemo(() => {
    if (!disease) return [];
    const groups = new Map<string, FeatureDefinition[]>();
    for (const f of disease.features) {
      const list = groups.get(f.group) ?? [];
      list.push(f);
      groups.set(f.group, list);
    }
    return Array.from(groups.entries());
  }, [disease]);

  const modifiableFeatures = useMemo(
    () => (disease ? disease.features.filter((f) => f.modifiable) : []),
    [disease]
  );

  // Debounced what-if simulation whenever sliders change relative to predicted baseline
  useEffect(() => {
    if (!result || !disease || !showWhatIf) return;
    const hasDiff = disease.features.some(
      (f) => Math.abs((simValues[f.name] ?? result.features[f.name]) - result.features[f.name]) > 1e-6
    );
    if (!hasDiff) {
      setSimResult(null);
      onSimulationChange?.(null);
      return;
    }

    const timer = window.setTimeout(async () => {
      setSimLoading(true);
      try {
        const res = await api.simulate(disease.id, result.features, simValues);
        setSimResult(res);
        onSimulationChange?.(res);
      } catch {
        // ignore transient slider errors
      } finally {
        setSimLoading(false);
      }
    }, 180);

    return () => window.clearTimeout(timer);
  }, [simValues, result, disease, showWhatIf]);

  if (!disease) return null;

  const applyPreset = (presetKey: string) => {
    const preset = disease.presets[presetKey];
    if (!preset) return;
    setFormValues({ ...preset.values });
    setPatientLabel(`${preset.label} — ${disease.short_name}`);
    setErrorMsg(null);
  };

  const handleFieldChange = (name: string, raw: string) => {
    const num = Number(raw);
    setFormValues((prev) => ({
      ...prev,
      [name]: Number.isNaN(num) ? (prev[name] ?? 0) : num,
    }));
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLElement>(':invalid');
      firstInvalid?.focus();
      form.reportValidity();
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const pred = await api.predict(
        disease.id,
        formValues,
        patientLabel.trim() || 'Walk-in Screening',
        notes.trim(),
        saveToHistory
      );
      setResult(pred);
      setSimValues({ ...pred.features });
      setSimResult(null);
      onPredictionChange?.(pred);
      onSimulationChange?.(null);
      if (saveToHistory) onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Prediction request failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const displayProb = simResult ? simResult.simulated_probability_pct : result?.probability_pct ?? 0;
  const displayTier = simResult ? simResult.simulated_risk_tier : result?.risk_tier ?? 'Low';
  const displayColor = simResult ? simResult.simulated_risk_color : result?.risk_color ?? '#059669';
  const displayContribs = simResult ? simResult.contributions : result?.contributions ?? [];

  return (
    <div className="space-y-5">
      {/* Disease switcher tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div
          role="tablist"
          aria-label="Select disease risk calculator"
          className="well-sm inline-flex flex-wrap gap-1.5 p-1.5"
        >
          {diseases.map((d) => {
            const active = d.id === disease.id;
            return (
              <button
                key={d.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectDisease(d.id)}
                className={`soft-nav-btn text-xs sm:text-sm px-3.5 py-2 ${
                  active ? 'soft-nav-btn--active' : ''
                }`}
              >
                <span style={{ color: active ? '#2563EB' : undefined }}>{DISEASE_ICONS[d.id]}</span>
                {d.name}
              </button>
            );
          })}
        </div>

        <div className="text-xs muted">
          Model: <strong className="text-[#1F2937]">{disease.best_model_name}</strong> · AUC{' '}
          <strong className="font-mono-num stat--up">
            {disease.roc_auc?.toFixed(3) ?? '—'}
          </strong>
        </div>
      </div>

      {/* Presets bar */}
      <section className="surface py-3.5 px-5 flex flex-wrap items-center gap-2.5">
        <span className="text-xs font-bold muted uppercase tracking-wide mr-1">
          Sample Profiles:
        </span>
        {Object.entries(disease.presets).map(([key, preset]) => {
          const textColor =
            key === 'low'
              ? 'var(--soft-green-text)'
              : key === 'moderate'
              ? 'var(--soft-orange-text)'
              : 'var(--soft-danger-text)';
          return (
            <button
              key={key}
              type="button"
              title={preset.description}
              onClick={() => applyPreset(key)}
              style={{ color: textColor }}
              className="button text-xs py-1.5 px-3"
            >
              {preset.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => {
            const defaults: Record<string, number> = {};
            for (const f of disease.features) defaults[f.name] = f.default;
            setFormValues(defaults);
          }}
          className="ml-auto button button-neutral text-xs py-1.5 px-3"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset defaults
        </button>
      </section>

      {/* Main split workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Clinical input form */}
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          aria-labelledby="assessment-form-heading"
          className="xl:col-span-6 surface md:p-6 space-y-5"
          noValidate
        >
          <div className="border-b border-[#D1D9E6] pb-3">
            <h2 id="assessment-form-heading" className="text-base font-bold text-[#1F2937]">
              {disease.name} — Patient Clinical Profile
            </h2>
            <p className="text-xs muted mt-0.5">{disease.dataset_name}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="patient-label" className="block text-xs font-semibold text-slate-700 mb-1">
                Patient Name / Case Label
              </label>
              <input
                id="patient-label"
                name="patient_label"
                type="text"
                maxLength={80}
                placeholder="e.g., R. Sharma"
                value={patientLabel}
                onChange={(e) => setPatientLabel(e.target.value)}
                className="clinical-input"
              />
            </div>
            <div>
              <label htmlFor="case-notes" className="block text-xs font-semibold text-slate-700 mb-1">
                Clinical Notes (Optional)
              </label>
              <input
                id="case-notes"
                name="notes"
                type="text"
                maxLength={200}
                placeholder="e.g., annual lab panel follow-up"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="clinical-input"
              />
            </div>
          </div>

          {groupedFeatures.map(([groupName, fields]) => (
            <fieldset key={groupName} className="space-y-3 border-t border-[#D1D9E6]/80 pt-4">
              <legend className="text-xs font-bold uppercase tracking-wider stat--accent pr-2">
                {groupName}
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {fields.map((f) => {
                  const fieldId = `${disease.id}-${f.name}`;
                  const hintId = `${fieldId}-hint`;
                  const errorId = `${fieldId}-error`;
                  const value = formValues[f.name] ?? f.default;
                  return (
                    <div key={f.name} className="flex flex-col">
                      <label
                        htmlFor={fieldId}
                        className="text-xs font-semibold text-slate-800 mb-0.5 flex items-baseline justify-between gap-2"
                      >
                        <span>
                          {f.label}{' '}
                          {f.unit && (
                            <span className="font-normal text-slate-500">({f.unit})</span>
                          )}
                        </span>
                      </label>
                      <span id={hintId} className="text-[11px] text-slate-500 mb-1">
                        Normal: {f.normal_range}
                      </span>

                      {f.type === 'select' ? (
                        <select
                          id={fieldId}
                          name={f.name}
                          required
                          value={String(value)}
                          onChange={(e) => handleFieldChange(f.name, e.target.value)}
                          aria-describedby={hintId}
                          data-error={errorId}
                          className="clinical-input"
                        >
                          {f.options?.map((opt) => (
                            <option key={opt.value} value={String(opt.value)}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id={fieldId}
                          name={f.name}
                          type="number"
                          required
                          min={f.min}
                          max={f.max}
                          step={f.step ?? 'any'}
                          value={value}
                          onChange={(e) => handleFieldChange(f.name, e.target.value)}
                          aria-describedby={hintId}
                          data-error={errorId}
                          className="clinical-input font-mono-num"
                        />
                      )}

                      <span id={errorId} className="field-error-msg">
                        Error: Enter a valid value between {f.min} and {f.max}{' '}
                        {f.unit || ''}.
                      </span>
                    </div>
                  );
                })}
              </div>
            </fieldset>
          ))}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#D1D9E6]/80">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1F2937] cursor-pointer">
              <input
                type="checkbox"
                checked={saveToHistory}
                onChange={(e) => setSaveToHistory(e.target.checked)}
                className="w-4 h-4 rounded accent-[#2563EB]"
              />
              Save assessment to patient history
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="button button-primary text-sm"
            >
              <Sparkles className="w-4 h-4" />
              {submitting ? 'Analyzing Risk...' : 'Analyze Patient Risk'}
            </button>
          </div>
        </form>

        {/* Right: Prediction, SHAP Explainability & What-If Simulator */}
        <div className="xl:col-span-6 space-y-6">
          {!result ? (
            <div className="well p-10 text-center space-y-3">
              <div className="soft-icon-badge h-12 w-12 text-[#2563EB] mx-auto">
                <Sparkles className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-[#1F2937]">
                Ready for Risk Analysis
              </h3>
              <p className="text-sm muted max-w-md mx-auto">
                Choose a sample profile above or enter clinical measurements, then click{' '}
                <strong>Analyze Patient Risk</strong> to compute calibrated probability, exact SHAP
                feature attributions, and interactive what-if biomarker simulations.
              </p>
            </div>
          ) : (
            <>
              {/* Score & Tier Card */}
              <section className="surface md:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-base font-bold text-[#1F2937]">
                      {simResult ? 'Simulated Risk Forecast' : 'Predicted Risk Assessment'}
                    </h2>
                    <div className="text-xs sm:text-sm font-semibold text-[#1F2937] mt-0.5 break-words">
                      <span className="muted font-medium">Patient: </span>
                      <span className="stat--accent">{result.patient_label}</span>
                    </div>
                    <p className="text-[11px] muted mt-0.5">
                      {result.model_name}
                      {result.assessment_id ? ` · Record #${result.assessment_id}` : ''}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setReportOpen(true)}
                      className="button button-neutral text-xs py-1.5 px-3"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Clinical Report
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-center">
                  <RiskGauge
                    probabilityPct={displayProb}
                    riskTier={displayTier}
                    riskColor={displayColor}
                    baselinePct={result.baseline_probability_pct}
                  />

                  <div className="space-y-3">
                    {simResult && (
                      <div
                        className={`well p-3 text-xs font-semibold flex items-center gap-2 ${
                          simResult.delta_pct <= 0 ? 'stat--up' : 'stat--warn'
                        }`}
                      >
                        {simResult.delta_pct <= 0 ? (
                          <TrendingDown className="w-4 h-4 shrink-0" />
                        ) : (
                          <TrendingUp className="w-4 h-4 shrink-0" />
                        )}
                        <span>
                          What-if shift:{' '}
                          <strong className="font-mono-num">
                            {simResult.delta_pct > 0 ? '+' : ''}
                            {simResult.delta_pct.toFixed(1)} pp
                          </strong>{' '}
                          vs baseline ({simResult.original_probability_pct.toFixed(1)}%)
                        </span>
                      </div>
                    )}

                    <div className="well p-3.5 space-y-2 text-xs">
                      <div className="font-bold text-[#1F2937]">Primary Risk Drivers</div>
                      {result.top_risk_drivers.length > 0 ? (
                        <ul className="space-y-1 stat--warn">
                          {result.top_risk_drivers.map((d) => (
                            <li key={d} className="flex items-start gap-1.5">
                              <TrendingUp className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{d}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">No major risk-elevating drivers detected.</p>
                      )}
                    </div>

                    <div className="well p-3.5 space-y-2 text-xs">
                      <div className="font-bold text-[#1F2937]">Protective Factors</div>
                      {result.protective_factors.length > 0 ? (
                        <ul className="space-y-1 stat--up">
                          {result.protective_factors.map((d) => (
                            <li key={d} className="flex items-start gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{d}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="muted">Limited protective factors in profile.</p>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* SHAP Explanation Card */}
              <section className="surface md:p-6 space-y-3">
                <div>
                  <h3 className="text-sm font-bold text-[#1F2937]">
                    SHAP Feature Attribution Breakdown
                  </h3>
                  <p className="text-xs muted">
                    How each clinical biomarker pushes this patient&apos;s risk above or below the
                    cohort baseline.
                  </p>
                </div>
                <ShapChart
                  contributions={displayContribs}
                  explanationSpace={result.explanation_space}
                  maxFeatures={9}
                />
              </section>

              {/* Interactive What-If Biomarker Simulator */}
              {modifiableFeatures.length > 0 && (
                <section className="surface md:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
                        <SlidersHorizontal className="w-4 h-4 text-[#2563EB]" />
                        Interactive &ldquo;What-If&rdquo; Biomarker Simulator
                      </h3>
                      <p className="text-xs muted">
                        Adjust modifiable vitals and labs to observe live risk reduction potential.
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {simResult && (
                        <button
                          type="button"
                          onClick={() => {
                            setSimValues({ ...result.features });
                            setSimResult(null);
                          }}
                          className="text-xs font-semibold stat--accent hover:underline cursor-pointer"
                        >
                          Reset sliders
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowWhatIf((s) => !s)}
                        className="text-xs font-medium muted hover:text-[#1F2937] cursor-pointer"
                      >
                        {showWhatIf ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>

                  {showWhatIf && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {modifiableFeatures
                        .filter((f) => f.type === 'number')
                        .map((f) => {
                          const origVal = result.features[f.name];
                          const currentVal = simValues[f.name] ?? origVal;
                          const changed = Math.abs(currentVal - origVal) > 1e-6;
                          return (
                            <div
                              key={f.name}
                              className={`well p-3.5 transition ${
                                changed ? 'ring-2 ring-[#2563EB]/45' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between text-xs mb-1.5">
                                <label
                                  htmlFor={`sim-${f.name}`}
                                  className="font-semibold text-[#1F2937]"
                                >
                                  {f.label}
                                </label>
                                <span className="font-mono-num font-bold stat--accent">
                                  {currentVal} {f.unit}
                                </span>
                              </div>
                              <input
                                id={`sim-${f.name}`}
                                type="range"
                                min={f.min}
                                max={f.max}
                                step={f.slider_step ?? f.step ?? 1}
                                value={currentVal}
                                onChange={(e) =>
                                  setSimValues((prev) => ({
                                    ...prev,
                                    [f.name]: Number(e.target.value),
                                  }))
                                }
                                className="biomarker-slider"
                              />
                              <div className="flex items-center justify-between text-[10px] muted mt-1">
                                <span>{f.min}</span>
                                <span>
                                  Original: {origVal} · Normal: {f.normal_range}
                                </span>
                                <span>{f.max}</span>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  )}
                  {simLoading && (
                    <div className="text-[11px] muted">Recalculating simulation...</div>
                  )}
                </section>
              )}

              {/* Clinical Guidance */}
              <section className="surface space-y-2.5">
                <h3 className="text-sm font-bold text-[#1F2937]">
                  Suggested Next Steps ({result.risk_tier} Tier)
                </h3>
                <ul className="space-y-1.5 text-xs text-[#1F2937] list-disc pl-5">
                  {result.guidance.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
                <p className="text-[11px] muted pt-2 border-t border-[#D1D9E6]">
                  {result.disclaimer}
                </p>
              </section>
            </>
          )}
        </div>
      </div>

      {/* Printable Clinical Report Modal */}
      {result && (
        <ClinicalDialog
          open={reportOpen}
          onClose={() => setReportOpen(false)}
          title={`${result.disease_name} — Risk Assessment Report`}
          subtitle={`Patient: ${result.patient_label} · ${result.model_name}`}
        >
          <div className="space-y-5 text-sm">
            {/* Prominent Patient Information Block */}
            <dl className="well grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 p-4 text-xs">
              <div className="sm:col-span-2 lg:col-span-1 min-w-0">
                <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                  Patient Name
                </dt>
                <dd className="text-sm font-bold text-[#1F2937] mt-0.5 break-words">
                  {result.patient_label}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                  Disease Panel
                </dt>
                <dd className="font-semibold text-[#1F2937] mt-0.5">{result.disease_name}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                  Report Date
                </dt>
                <dd className="font-semibold text-[#1F2937] mt-0.5">
                  {new Date(result.created_at || Date.now()).toLocaleString()}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                  ML Model
                </dt>
                <dd className="font-semibold text-[#1F2937] mt-0.5">{result.model_name}</dd>
              </div>
              {result.assessment_id !== null && (
                <div className="min-w-0">
                  <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                    Record ID
                  </dt>
                  <dd className="font-mono-num font-semibold text-[#1F2937] mt-0.5">
                    #{result.assessment_id}
                  </dd>
                </div>
              )}
              {(result.notes || notes.trim()) && (
                <div className="sm:col-span-2 lg:col-span-3 min-w-0 pt-2 border-t border-[#D1D9E6]/70">
                  <dt className="text-[10px] font-bold uppercase tracking-wider muted">
                    Clinical Notes
                  </dt>
                  <dd className="text-[#1F2937] mt-0.5 break-words">
                    {result.notes || notes.trim()}
                  </dd>
                </div>
              )}
            </dl>

            <div className="well flex flex-wrap items-center justify-between gap-4 p-4">
              <div>
                <div className="text-xs muted uppercase tracking-wide font-semibold">
                  Estimated Risk Probability
                </div>
                <div className="text-3xl font-bold font-mono-num text-[#1F2937] mt-1">
                  {result.probability_pct.toFixed(1)}%
                </div>
                <div className="text-xs muted mt-0.5">{result.tier_summary}</div>
              </div>
              <span
                className="soft-pill px-4 py-1.5 text-sm font-bold"
                style={{
                  color:
                    result.risk_tier === 'Low'
                      ? 'var(--soft-green-text)'
                      : result.risk_tier === 'Critical'
                      ? 'var(--soft-danger-text)'
                      : 'var(--soft-orange-text)',
                }}
              >
                {result.risk_tier} Risk
              </span>
            </div>

            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Key Biomarker Contributions (SHAP)
              </h2>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {result.contributions.slice(0, 8).map((c) => (
                  <div
                    key={c.feature}
                    className="flex items-center justify-between px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">{c.label}</span>{' '}
                      <span className="text-slate-500">({c.display_value})</span>
                    </div>
                    <span
                      className="font-mono-num font-semibold"
                      style={{
                        color:
                          c.shap_value > 0.005
                            ? '#e11d48'
                            : c.shap_value < -0.005
                            ? '#0f766e'
                            : '#64748b',
                      }}
                    >
                      {c.shap_value > 0 ? '+' : ''}
                      {c.shap_value.toFixed(4)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                Recommended Clinical Follow-Up
              </h2>
              <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700">
                {result.guidance.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </div>

            <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
              {result.disclaimer}
            </p>

            <div className="flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="button button-primary text-xs"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Report
              </button>
            </div>
          </div>
        </ClinicalDialog>
      )}
    </div>
  );
};
