import React from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  ClipboardList,
  Droplets,
  FileUp,
  HeartPulse,
  ShieldAlert,
  Sparkles,
  Stethoscope,
} from 'lucide-react';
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
import type { AssessmentListResponse, DiseaseId, DiseaseInfo } from '../types';

interface OverviewPageProps {
  diseases: DiseaseInfo[];
  history: AssessmentListResponse | null;
  disclaimer: string;
  storageLabel?: string;
  onStartAssessment: (diseaseId: DiseaseId) => void;
  onNavigate: (view: 'overview' | 'assess' | 'pdf' | 'screen' | 'models' | 'history') => void;
}

const DISEASE_ICONS: Record<DiseaseId, React.ReactNode> = {
  heart_disease: <HeartPulse className="w-5 h-5" />,
  diabetes: <Activity className="w-5 h-5" />,
  ckd: <Droplets className="w-5 h-5" />,
};

export const OverviewPage: React.FC<OverviewPageProps> = ({
  diseases,
  history,
  disclaimer,
  storageLabel = 'Saved in browser',
  onStartAssessment,
  onNavigate,
}) => {
  const tierChartData = [
    { tier: 'Low', count: history?.tier_counts?.Low ?? 0, color: '#22C55E' },
    { tier: 'Moderate', count: history?.tier_counts?.Moderate ?? 0, color: '#EA580C' },
    { tier: 'High', count: history?.tier_counts?.High ?? 0, color: '#C2410C' },
    { tier: 'Critical', count: history?.tier_counts?.Critical ?? 0, color: '#B91C1C' },
  ];

  const avgAuc =
    diseases.length > 0
      ? (
          diseases.reduce((acc, d) => acc + (d.roc_auc ?? 0), 0) /
          Math.max(diseases.filter((d) => d.roc_auc !== null).length, 1)
        ).toFixed(3)
      : '—';

  const totalSamples = diseases.reduce((acc, d) => acc + (d.n_samples ?? 0), 0);

  return (
    <div className="space-y-7">
      {/* Hero section */}
      <section className="surface md:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-3.5 max-w-2xl">
            <div className="soft-pill text-[#2563EB]">
              <Sparkles className="w-3.5 h-3.5" />
              Explainable Multi-Disease Clinical Decision Support
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#1F2937]">
              Intelligent Healthcare Diagnosis &amp; Disease Risk Prediction
            </h1>
            <p className="text-sm md:text-base muted leading-relaxed">
              Evaluate patient risk across cardiovascular, metabolic, and renal panels using
              calibrated ensemble models backed by exact SHAP feature attributions and real-time
              what-if biomarker simulation.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <button
                type="button"
                onClick={() => onStartAssessment('heart_disease')}
                className="button button-primary text-sm"
              >
                <Stethoscope className="w-4 h-4" />
                Launch Risk Assessment
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('pdf')}
                className="button text-sm"
              >
                <FileUp className="w-4 h-4" />
                Upload Medical PDF
              </button>
              <button
                type="button"
                onClick={() => onNavigate('screen')}
                className="button button-neutral text-sm"
              >
                Multi-Disease Screening
              </button>
              <button
                type="button"
                onClick={() => onNavigate('models')}
                className="button button-neutral text-sm"
              >
                <BarChart3 className="w-4 h-4" />
                Inspect Model Metrics
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-3.5 w-full lg:w-auto lg:min-w-[300px] xl:min-w-[340px]">
            <div className="well p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-semibold muted">Mean Champion AUC</div>
              <div className="text-xl sm:text-2xl font-bold font-mono-num stat--up mt-1">{avgAuc}</div>
              <div className="meter mt-2" style={{ ['--value' as string]: '91%' }} aria-hidden="true" />
              <div className="text-[10px] sm:text-[11px] muted mt-1.5">5-fold stratified CV</div>
            </div>
            <div className="well p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-semibold muted">Clinical Cohorts</div>
              <div className="text-xl sm:text-2xl font-bold font-mono-num text-[#1F2937] mt-1">
                {totalSamples.toLocaleString()}
              </div>
              <div className="meter meter--blue mt-2" style={{ ['--value' as string]: '85%' }} aria-hidden="true" />
              <div className="text-[10px] sm:text-[11px] muted mt-1.5">Synthetic patient rows</div>
            </div>
            <div className="well p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-semibold muted">Disease Panels</div>
              <div className="text-xl sm:text-2xl font-bold font-mono-num stat--accent mt-1">
                {diseases.length}
              </div>
              <div className="text-[10px] sm:text-[11px] muted mt-1">Heart · Diabetes · CKD</div>
            </div>
            <div className="well p-3 sm:p-4">
              <div className="text-[11px] sm:text-xs font-semibold muted">Saved Assessments</div>
              <div className="text-xl sm:text-2xl font-bold font-mono-num text-[#1F2937] mt-1">
                {history?.total ?? 0}
              </div>
              <div className="text-[10px] sm:text-[11px] muted mt-1">{storageLabel}</div>
            </div>
          </div>
        </div>
      </section>

      {/* Disease cards */}
      <section aria-labelledby="panels-heading" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 id="panels-heading" className="text-base font-bold text-[#1F2937]">
            Active Diagnostic Risk Panels
          </h2>
          <span className="text-xs muted">Click any panel to open its calculator</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {diseases.map((d) => (
            <div
              key={d.id}
              className="surface surface-hover flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-3.5">
                  <div
                    className="soft-icon-badge h-11 w-11"
                    style={{ color: d.id === 'heart_disease' ? '#C2410C' : d.id === 'diabetes' ? '#2563EB' : '#15803D' }}
                  >
                    {DISEASE_ICONS[d.id]}
                  </div>
                  <span className="soft-pill text-[#1F2937]">
                    {d.best_model_name}
                  </span>
                </div>

                <h3 className="text-base font-bold text-[#1F2937]">{d.name}</h3>
                <p className="text-xs muted mt-1">{d.subtitle}</p>

                <dl className="well grid grid-cols-3 gap-2 p-3 mt-4 text-xs">
                  <div>
                    <dt className="muted font-medium">ROC-AUC</dt>
                    <dd className="font-mono-num font-bold stat--up mt-0.5">
                      {d.roc_auc?.toFixed(3) ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="muted font-medium">F1 Score</dt>
                    <dd className="font-mono-num font-bold text-[#1F2937] mt-0.5">
                      {d.f1?.toFixed(3) ?? '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="muted font-medium">Features</dt>
                    <dd className="font-mono-num font-bold text-[#1F2937] mt-0.5">
                      {d.features.length}
                    </dd>
                  </div>
                </dl>
              </div>

              <button
                type="button"
                onClick={() => onStartAssessment(d.id)}
                className="button mt-4 text-xs w-full"
              >
                Assess {d.short_name} Risk
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Bottom grid: Risk distribution & Recent Assessments */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <section className="lg:col-span-2 surface">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-[#1F2937]">Assessment Risk Distribution</h2>
            <span className="text-xs muted">All time</span>
          </div>
          <div style={{ width: '100%', height: 210 }}>
            <ResponsiveContainer>
              <BarChart data={tierChartData} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D1D9E6" vertical={false} />
                <XAxis dataKey="tier" tick={{ fontSize: 12, fill: '#1F2937' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#4B5563' }} />
                <Tooltip
                  cursor={{ fill: 'rgba(209, 217, 230, 0.35)' }}
                  contentStyle={{
                    borderRadius: '0.75rem',
                    border: '1px solid #D1D9E6',
                    backgroundColor: '#FFFFFF',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} maxBarSize={44}>
                  {tierChartData.map((entry) => (
                    <Cell key={entry.tier} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-3 surface flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-[#1F2937] flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-[#2563EB]" />
              Recent Patient Assessments
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8] cursor-pointer rounded-md px-1"
            >
              View full log →
            </button>
          </div>

          {!history || history.items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center well text-center">
              <Stethoscope className="w-7 h-7 muted mb-2" />
              <p className="text-sm font-semibold text-[#1F2937]">No saved assessments yet</p>
              <p className="text-xs muted mt-1 max-w-xs">
                Run any patient profile in the Risk Assessment Lab to populate your history and
                risk distribution chart.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#D1D9E6]/80">
              {history.items.slice(0, 5).map((item) => (
                <li key={item.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#1F2937] truncate">
                      {item.patient_label}
                    </div>
                    <div className="text-xs muted">
                      {item.disease_name} · {new Date(item.created_at).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <span className="font-mono-num text-sm font-bold text-[#1F2937]">
                      {item.probability_pct.toFixed(1)}%
                    </span>
                    <span
                      className="soft-pill"
                      style={{
                        color:
                          item.risk_tier === 'Low'
                            ? 'var(--soft-green-text)'
                            : item.risk_tier === 'Critical'
                            ? 'var(--soft-danger-text)'
                            : 'var(--soft-orange-text)',
                      }}
                    >
                      {item.risk_tier}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Disclaimer */}
      <aside className="well px-5 py-3.5 flex items-start gap-3">
        <ShieldAlert className="w-4 h-4 stat--warn shrink-0 mt-0.5" />
        <p className="text-xs text-[#1F2937] leading-relaxed">{disclaimer}</p>
      </aside>
    </div>
  );
};
