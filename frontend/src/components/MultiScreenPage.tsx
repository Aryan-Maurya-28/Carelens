import React, { useState } from 'react';
import { Activity, AlertCircle, CheckCircle2, Droplets, HeartPulse, ShieldCheck } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../api';
import type { BatchScreeningResponse, DiseaseId, DiseaseInfo } from '../types';
import { RiskGauge } from './RiskGauge';

interface MultiScreenPageProps {
  diseases: DiseaseInfo[];
  onSaved: () => void;
  onTriadChange?: (res: BatchScreeningResponse | null) => void;
}

const ICONS: Record<DiseaseId, React.ReactNode> = {
  heart_disease: <HeartPulse className="w-4 h-4" />,
  diabetes: <Activity className="w-4 h-4" />,
  ckd: <Droplets className="w-4 h-4" />,
};

export const MultiScreenPage: React.FC<MultiScreenPageProps> = ({
  diseases,
  onSaved,
  onTriadChange,
}) => {
  const [patientLabel, setPatientLabel] = useState('Triad Screening — Outpatient');
  const [profileKey, setProfileKey] = useState<'low' | 'moderate' | 'high'>('moderate');
  const [saveToHistory, setSaveToHistory] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<BatchScreeningResponse | null>(null);

  const runTriad = async (selectedProfile: 'low' | 'moderate' | 'high') => {
    setProfileKey(selectedProfile);
    setLoading(true);
    setError(null);
    try {
      const heart = diseases.find((d) => d.id === 'heart_disease')?.presets[selectedProfile].values;
      const diabetes = diseases.find((d) => d.id === 'diabetes')?.presets[selectedProfile].values;
      const ckd = diseases.find((d) => d.id === 'ckd')?.presets[selectedProfile].values;
      if (!heart || !diabetes || !ckd) {
        throw new Error('Disease presets are not yet loaded.');
      }
      const res = await api.batchScreen({
        patient_label: patientLabel.trim() || 'Triad Screening',
        save_to_history: saveToHistory,
        heart_disease: heart,
        diabetes,
        ckd,
      });
      setBatchResult(res);
      onTriadChange?.(res);
      if (saveToHistory) onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch screening failed.');
    } finally {
      setLoading(false);
    }
  };

  const chartData = batchResult
    ? Object.values(batchResult.results).map((r) => ({
        name: r.disease_name,
        probability_pct: r.probability_pct,
        color: r.risk_color,
        tier: r.risk_tier,
      }))
    : [];

  return (
    <div className="space-y-6">
      <section className="surface space-y-5">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <h1 className="text-xl font-bold text-[#1F2937]">
              Multi-Disease Triad Screening
            </h1>
            <p className="text-sm muted">
              Evaluate Heart Disease, Type 2 Diabetes, and Chronic Kidney Disease in a single
              unified API pass to identify the highest-priority clinical risk.
            </p>
          </div>
          <div className="w-full md:w-72">
            <label htmlFor="triad-patient" className="block text-xs font-semibold text-[#1F2937] mb-1">
              Patient / Cohort Label
            </label>
            <input
              id="triad-patient"
              type="text"
              value={patientLabel}
              onChange={(e) => setPatientLabel(e.target.value)}
              className="clinical-input"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#D1D9E6]/80">
          <span className="text-xs font-bold uppercase tracking-wide muted">
            Run Unified Clinical Scenario:
          </span>
          {(['low', 'moderate', 'high'] as const).map((tier) => {
            const labels = {
              low: 'Low-Risk Wellness Cohort',
              moderate: 'Borderline Metabolic/Vascular',
              high: 'High-Risk Multi-Morbid Case',
            };
            const textColor =
              tier === 'low'
                ? 'var(--soft-green-text)'
                : tier === 'moderate'
                ? 'var(--soft-orange-text)'
                : 'var(--soft-danger-text)';
            return (
              <button
                key={tier}
                type="button"
                disabled={loading}
                onClick={() => runTriad(tier)}
                style={{ color: textColor }}
                className={`button text-xs py-2 px-3.5 ${
                  profileKey === tier && batchResult ? 'ring-2 ring-[#2563EB] ring-offset-2 ring-offset-[#F0F4F8]' : ''
                }`}
              >
                {labels[tier]}
              </button>
            );
          })}

          <label className="ml-auto inline-flex items-center gap-2 text-xs font-medium text-[#1F2937] cursor-pointer">
            <input
              type="checkbox"
              checked={saveToHistory}
              onChange={(e) => setSaveToHistory(e.target.checked)}
              className="w-4 h-4 rounded accent-[#2563EB]"
            />
            Log all 3 results to history
          </label>
        </div>

        {error && (
          <div role="alert" className="well text-xs text-[#B91C1C] flex items-center gap-2 p-3">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
      </section>

      {!batchResult ? (
        <div className="well p-12 text-center">
          <ShieldCheck className="w-9 h-9 text-[#2563EB] mx-auto mb-2" />
          <h2 className="text-base font-bold text-[#1F2937]">
            Select a clinical scenario above to run unified screening
          </h2>
          <p className="text-xs muted mt-1">
            All three machine learning pipelines execute concurrently and return ranked clinical
            drivers.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Priority summary banner */}
          <div className="well px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 stat--up shrink-0" />
              <div>
                <div className="text-sm font-bold text-[#1F2937]">
                  Highest-Priority Panel: {batchResult.highest_risk_disease} (
                  <span className="font-mono-num">{batchResult.highest_risk_pct.toFixed(1)}%</span> ·{' '}
                  {batchResult.highest_risk_tier} Risk)
                </div>
                <div className="text-xs muted">
                  Patient: <strong className="text-[#1F2937]">{batchResult.patient_label}</strong> ·
                  Evaluated {batchResult.evaluated_count} disease models
                </div>
              </div>
            </div>
          </div>

          {/* 3 side-by-side gauges */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {Object.values(batchResult.results).map((res) => (
              <div
                key={res.disease_id}
                className="surface flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center gap-2.5 mb-3">
                    <span className="soft-icon-badge h-9 w-9 text-[#2563EB]">
                      {ICONS[res.disease_id]}
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-[#1F2937]">{res.disease_name}</h3>
                      <p className="text-[11px] font-semibold stat--accent break-words">
                        Patient: {res.patient_label}
                      </p>
                      <p className="text-[11px] muted">{res.model_name}</p>
                    </div>
                  </div>
                  <RiskGauge
                    probabilityPct={res.probability_pct}
                    riskTier={res.risk_tier}
                    riskColor={res.risk_color}
                    compact
                  />
                  <div className="mt-4 pt-3 border-t border-[#D1D9E6]/80 text-xs space-y-1">
                    <div className="font-bold text-[#1F2937]">Top Drivers</div>
                    {res.top_risk_drivers.length > 0 ? (
                      res.top_risk_drivers.slice(0, 2).map((d) => (
                        <div key={d} className="muted">• {d}</div>
                      ))
                    ) : (
                      <div className="muted">All major biomarkers in favorable range.</div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Comparative bar chart */}
          <section className="surface">
            <h2 className="text-sm font-bold text-[#1F2937] mb-3">
              Cross-Panel Risk Probability Comparison
            </h2>
            <div style={{ width: '100%', height: 220 }}>
              <ResponsiveContainer>
                <BarChart data={chartData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#D1D9E6" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#1F2937', fontSize: 12 }} />
                  <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11, fill: '#4B5563' }} />
                  <Tooltip
                    formatter={(value: number) => [`${value.toFixed(1)}%`, 'Estimated Risk']}
                    contentStyle={{ borderRadius: '0.75rem', border: '1px solid #D1D9E6', backgroundColor: '#FFFFFF', fontSize: '12px' }}
                  />
                  <Bar dataKey="probability_pct" radius={[8, 8, 0, 0]} maxBarSize={68}>
                    {chartData.map((c) => (
                      <Cell
                        key={c.name}
                        fill={c.tier === 'Low' ? '#22C55E' : c.tier === 'Critical' ? '#B91C1C' : '#EA580C'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
