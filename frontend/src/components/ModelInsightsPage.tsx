import React, { useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Award } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AllModelsMetricsResponse, DiseaseId, ModelMetricEntry } from '../types';

interface ModelInsightsPageProps {
  metrics: AllModelsMetricsResponse | null;
}

type SortKey = 'cv_roc_auc_mean' | 'roc_auc' | 'pr_auc' | 'f1' | 'accuracy' | 'brier';

const MODEL_COLORS: Record<string, string> = {
  logistic_regression: '#2563EB',
  random_forest: '#22C55E',
  xgboost: '#EA580C',
};

export const ModelInsightsPage: React.FC<ModelInsightsPageProps> = ({ metrics }) => {
  const [selectedDisease, setSelectedDisease] = useState<DiseaseId>('heart_disease');
  const [sortKey, setSortKey] = useState<SortKey>('cv_roc_auc_mean');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < 540
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 539px)');
    const onChange = (e: MediaQueryListEvent) => setIsNarrow(e.matches);
    setIsNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const report = metrics?.diseases[selectedDisease];

  const sortedModels = useMemo(() => {
    if (!report) return [];
    return [...report.models].sort((a, b) => {
      const diff = a[sortKey] - b[sortKey];
      return sortDir === 'desc' ? -diff : diff;
    });
  }, [report, sortKey, sortDir]);

  const champion: ModelMetricEntry | undefined = useMemo(() => {
    if (!report) return undefined;
    return report.models.find((m) => m.model_key === report.best_model_key) ?? report.models[0];
  }, [report]);

  const rocOverlay = useMemo(() => {
    if (!report) return [];
    // Build common x grid from 0 to 1 for Recharts multi-line overlay
    const grid = Array.from({ length: 26 }, (_, i) => i / 25);
    return grid.map((gx) => {
      const point: Record<string, number> = { fpr: Number(gx.toFixed(2)), diagonal: Number(gx.toFixed(2)) };
      for (const m of report.models) {
        // Linear interpolation along curve
        const curve = m.roc_curve;
        let val = 0;
        for (let i = 0; i < curve.length - 1; i++) {
          const p0 = curve[i];
          const p1 = curve[i + 1];
          if (gx >= p0.x && gx <= p1.x) {
            const span = p1.x - p0.x || 1e-6;
            val = p0.y + ((gx - p0.x) / span) * (p1.y - p0.y);
            break;
          }
          if (gx > p1.x) val = p1.y;
        }
        point[m.model_key] = Number(val.toFixed(3));
      }
      return point;
    });
  }, [report]);

  if (!metrics || !report || !champion) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
        Loading model evaluation artifacts...
      </div>
    );
  }

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'brier' ? 'asc' : 'desc');
    }
  };

  const cm = champion.confusion_matrix;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#1F2937]">
            Model Performance &amp; Validation Insights
          </h1>
          <p className="text-xs muted mt-0.5">
            5-fold stratified CV &amp; held-out test set (20%) · Trained{' '}
            {new Date(metrics.trained_at).toLocaleString()}
          </p>
        </div>

        <div className="well-sm flex flex-wrap p-1.5 gap-1">
          {(['heart_disease', 'diabetes', 'ckd'] as DiseaseId[]).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={selectedDisease === id}
              onClick={() => setSelectedDisease(id)}
              className={`soft-nav-btn text-xs py-1.5 px-3 ${
                selectedDisease === id ? 'soft-nav-btn--active' : ''
              }`}
            >
              {metrics.diseases[id].disease_name}
            </button>
          ))}
        </div>
      </div>

      {/* Dataset & Champion Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="surface p-4">
          <div className="text-xs muted font-medium">Champion Algorithm</div>
          <div className="text-base font-bold stat--accent mt-1 flex items-center gap-1.5">
            <Award className="w-4 h-4 shrink-0" />
            {report.best_model_name}
          </div>
          <div className="text-[11px] muted mt-0.5">Highest CV ROC-AUC</div>
        </div>
        <div className="surface p-4">
          <div className="text-xs muted font-medium">Test ROC-AUC</div>
          <div className="text-2xl font-bold font-mono-num stat--up mt-0.5">
            {champion.roc_auc.toFixed(4)}
          </div>
          <div className="meter mt-2" style={{ ['--value' as string]: `${Math.round(champion.roc_auc * 100)}%` }} aria-hidden="true" />
          <div className="text-[11px] muted mt-1">
            PR-AUC: <span className="font-mono-num">{champion.pr_auc.toFixed(4)}</span>
          </div>
        </div>
        <div className="surface p-4">
          <div className="text-xs muted font-medium">Cohort Split</div>
          <div className="text-2xl font-bold font-mono-num text-[#1F2937] mt-0.5">
            {report.n_samples.toLocaleString()}
          </div>
          <div className="text-[11px] muted mt-0.5">
            {report.n_train} train / {report.n_test} test
          </div>
        </div>
        <div className="surface p-4">
          <div className="text-xs muted font-medium">Brier Calibration</div>
          <div className="text-2xl font-bold font-mono-num text-[#1F2937] mt-0.5">
            {champion.brier.toFixed(4)}
          </div>
          <div className="text-[11px] muted mt-0.5">
            Positive rate: {(report.positive_rate * 100).toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Sortable Model Comparison Table */}
      <section className="space-y-2.5">
        <h2 id="model-comp-caption" className="text-sm font-bold text-[#1F2937]">
          Algorithm Benchmark Comparison ({report.disease_name})
        </h2>
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="model-comp-caption"
          className="responsive-table-wrapper"
        >
          <table className="responsive-table">
            <caption className="visually-hidden">
              Benchmark comparison of Logistic Regression, Random Forest, and XGBoost for {report.disease_name}
            </caption>
            <thead>
              <tr>
                <th>Model</th>
                {(
                  [
                    ['cv_roc_auc_mean', 'CV ROC-AUC'],
                    ['roc_auc', 'Test AUC'],
                    ['pr_auc', 'PR-AUC'],
                    ['f1', 'F1'],
                    ['accuracy', 'Accuracy'],
                    ['brier', 'Brier ↓'],
                  ] as [SortKey, string][]
                ).map(([key, label]) => (
                  <th key={key}>
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      className="inline-flex items-center gap-1 font-semibold text-[#1F2937] hover:text-[#2563EB] cursor-pointer rounded"
                    >
                      {label}
                      <ArrowUpDown className="w-3 h-3 muted" />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedModels.map((m) => {
                const isChamp = m.model_key === report.best_model_key;
                return (
                  <tr key={m.model_key}>
                    <th>
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: MODEL_COLORS[m.model_key] }}
                          aria-hidden="true"
                        />
                        {m.model_name}
                        {isChamp && (
                          <span className="soft-pill stat--up text-[10px] uppercase py-0.5 px-2">
                            Champion
                          </span>
                        )}
                      </span>
                    </th>
                    <td data-label="CV ROC-AUC" className="font-mono-num">
                      {m.cv_roc_auc_mean.toFixed(4)}{' '}
                      <span className="muted text-xs">±{m.cv_roc_auc_std.toFixed(3)}</span>
                    </td>
                    <td data-label="Test AUC" className="font-mono-num font-bold">
                      {m.roc_auc.toFixed(4)}
                    </td>
                    <td data-label="PR-AUC" className="font-mono-num">
                      {m.pr_auc.toFixed(4)}
                    </td>
                    <td data-label="F1" className="font-mono-num">
                      {m.f1.toFixed(4)}
                    </td>
                    <td data-label="Accuracy" className="font-mono-num">
                      {(m.accuracy * 100).toFixed(1)}%
                    </td>
                    <td data-label="Brier" className="font-mono-num">
                      {m.brier.toFixed(4)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ROC Overlay & Confusion Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <section className="lg:col-span-3 surface">
          <h2 className="text-sm font-bold text-[#1F2937] mb-3">
            ROC Curve Overlay (Held-Out Test Set)
          </h2>
          <div style={{ width: '100%', height: 270 }}>
            <ResponsiveContainer>
              <LineChart data={rocOverlay} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D1D9E6" />
                <XAxis
                  dataKey="fpr"
                  type="number"
                  domain={[0, 1]}
                  tick={{ fontSize: 11, fill: '#4B5563' }}
                  label={{ value: 'False Positive Rate', position: 'insideBottom', offset: -2, fontSize: 11, fill: '#4B5563' }}
                />
                <YAxis
                  domain={[0, 1]}
                  tick={{ fontSize: 11, fill: '#4B5563' }}
                  label={{ value: 'TPR', angle: -90, position: 'insideLeft', offset: 18, fontSize: 11, fill: '#4B5563' }}
                />
                <Tooltip contentStyle={{ borderRadius: '0.75rem', border: '1px solid #D1D9E6', backgroundColor: '#FFFFFF', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line
                  type="monotone"
                  dataKey="diagonal"
                  name="Random (0.50)"
                  stroke="#64748B"
                  strokeDasharray="4 4"
                  dot={false}
                  strokeWidth={1.5}
                />
                {report.models.map((m) => (
                  <Line
                    key={m.model_key}
                    type="monotone"
                    dataKey={m.model_key}
                    name={`${m.model_name} (${m.roc_auc.toFixed(3)})`}
                    stroke={MODEL_COLORS[m.model_key]}
                    dot={false}
                    strokeWidth={m.model_key === report.best_model_key ? 2.5 : 1.75}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-2 surface flex flex-col justify-between">
          <div>
            <h2 className="text-sm font-bold text-[#1F2937] mb-1">
              Confusion Matrix ({report.best_model_name})
            </h2>
            <p className="text-xs muted mb-4">Threshold = 0.50 on {report.n_test} test cases</p>

            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="well p-4">
                <div className="text-[11px] font-bold uppercase stat--up">True Negative</div>
                <div className="text-2xl font-bold font-mono-num stat--up mt-1">{cm.tn}</div>
              </div>
              <div className="well p-4">
                <div className="text-[11px] font-bold uppercase stat--warn">False Positive</div>
                <div className="text-2xl font-bold font-mono-num stat--warn mt-1">{cm.fp}</div>
              </div>
              <div className="well p-4">
                <div className="text-[11px] font-bold uppercase" style={{ color: 'var(--soft-danger-text)' }}>False Negative</div>
                <div className="text-2xl font-bold font-mono-num mt-1" style={{ color: 'var(--soft-danger-text)' }}>{cm.fn}</div>
              </div>
              <div className="well p-4">
                <div className="text-[11px] font-bold uppercase stat--accent">True Positive</div>
                <div className="text-2xl font-bold font-mono-num stat--accent mt-1">{cm.tp}</div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs pt-4 mt-4 border-t border-[#D1D9E6]">
            <div>
              <span className="muted">Precision:</span>{' '}
              <strong className="font-mono-num text-[#1F2937]">{(champion.precision * 100).toFixed(1)}%</strong>
            </div>
            <div>
              <span className="muted">Recall:</span>{' '}
              <strong className="font-mono-num text-[#1F2937]">{(champion.recall * 100).toFixed(1)}%</strong>
            </div>
          </div>
        </section>
      </div>

      {/* Global Feature Importance & Calibration */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="surface">
          <h2 className="text-sm font-bold text-[#1F2937] mb-3">
            Global Feature Importance (Mean |SHAP|)
          </h2>
          <div style={{ width: '100%', height: 290 }}>
            <ResponsiveContainer>
              <BarChart
                data={report.global_importance.slice(0, 10)}
                layout="vertical"
                margin={{ top: 4, right: 20, left: 10, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#D1D9E6" horizontal={false} />
                <XAxis type="number" tick={{ fontSize: 11, fill: '#4B5563' }} tickFormatter={(v: number) => `${v}%`} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={isNarrow ? 108 : 155}
                  tick={{ fontSize: isNarrow ? 10 : 11.5, fill: '#1F2937' }}
                />
                <Tooltip
                  formatter={(val: number) => [`${val.toFixed(1)}%`, 'Relative SHAP Share']}
                  contentStyle={{ borderRadius: '0.75rem', border: '1px solid #D1D9E6', backgroundColor: '#FFFFFF', fontSize: '12px' }}
                />
                <Bar dataKey="relative_pct" fill="#2563EB" radius={[0, 5, 5, 0]} maxBarSize={20} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="surface">
          <h2 className="text-sm font-bold text-[#1F2937] mb-1">
            Reliability / Calibration Curve ({report.best_model_name})
          </h2>
          <p className="text-xs muted mb-2">
            Closer to diagonal indicates well-calibrated risk probabilities.
          </p>
          <div style={{ width: '100%', height: 270 }}>
            <ResponsiveContainer>
              <LineChart
                data={[
                  { predicted: 0, observed: 0, ideal: 0 },
                  ...champion.calibration_curve.map((c) => ({ ...c, ideal: c.predicted })),
                  { predicted: 1, observed: 1, ideal: 1 },
                ]}
                margin={{ top: 8, right: 16, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#D1D9E6" />
                <XAxis dataKey="predicted" type="number" domain={[0, 1]} tick={{ fontSize: 11, fill: '#4B5563' }} />
                <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: '#4B5563' }} />
                <Tooltip contentStyle={{ borderRadius: '0.75rem', border: '1px solid #D1D9E6', backgroundColor: '#FFFFFF', fontSize: '12px' }} />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line
                  type="monotone"
                  dataKey="ideal"
                  name="Perfect Calibration"
                  stroke="#64748B"
                  strokeDasharray="4 4"
                  dot={false}
                  strokeWidth={1.5}
                />
                <Line
                  type="monotone"
                  dataKey="observed"
                  name="Observed Rate"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  dot={{ r: 4 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>
    </div>
  );
};
