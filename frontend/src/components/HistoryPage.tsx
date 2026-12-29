import React, { useMemo, useState } from 'react';
import { Download, Eye, Search, Trash2 } from 'lucide-react';
import { api } from '../api';
import type { AssessmentListResponse, PredictionResponse } from '../types';
import { ClinicalDialog } from './ClinicalDialog';
import { RiskGauge } from './RiskGauge';
import { ShapChart } from './ShapChart';

interface HistoryPageProps {
  history: AssessmentListResponse | null;
  onRefresh: () => void;
  storageLabel?: string;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  history,
  onRefresh,
  storageLabel = 'browser localStorage',
}) => {
  const [search, setSearch] = useState('');
  const [diseaseFilter, setDiseaseFilter] = useState('all');
  const [tierFilter, setTierFilter] = useState('all');
  const [detail, setDetail] = useState<PredictionResponse | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const items = useMemo(() => {
    const raw = history?.items ?? [];
    return raw.filter((item) => {
      if (diseaseFilter !== 'all' && item.disease_id !== diseaseFilter) return false;
      if (tierFilter !== 'all' && item.risk_tier !== tierFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const hay = `${item.patient_label} ${item.disease_name} ${item.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [history, search, diseaseFilter, tierFilter]);

  const openDetail = async (id: number) => {
    try {
      const record = await api.assessmentDetail(id);
      setDetail(record);
    } catch {
      // silent
    }
  };

  const confirmDelete = async () => {
    if (deleteId === null) return;
    await api.deleteAssessment(deleteId);
    setDeleteId(null);
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 id="history-heading" className="text-xl font-bold text-[#1F2937]">
            Patient Assessment History
          </h1>
          <p className="text-xs muted mt-0.5">
            {history?.total ?? 0} total records persisted in {storageLabel}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void api.exportAssessmentsCsv()}
          className="button text-xs py-2 px-3.5"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>

      {/* Semantic search & filter bar */}
      <search className="block surface p-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <label htmlFor="history-search" className="visually-hidden">
              Search assessments
            </label>
            <Search className="w-4 h-4 muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="history-search"
              type="search"
              placeholder="Search patient label or notes..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="clinical-input pl-9"
            />
          </div>

          <div>
            <label htmlFor="history-disease" className="visually-hidden">
              Filter by disease
            </label>
            <select
              id="history-disease"
              value={diseaseFilter}
              onChange={(e) => setDiseaseFilter(e.target.value)}
              className="clinical-input"
            >
              <option value="all">All Disease Panels</option>
              <option value="heart_disease">Heart Disease</option>
              <option value="diabetes">Type 2 Diabetes</option>
              <option value="ckd">Chronic Kidney Disease</option>
            </select>
          </div>

          <div>
            <label htmlFor="history-tier" className="visually-hidden">
              Filter by risk tier
            </label>
            <select
              id="history-tier"
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="clinical-input"
            >
              <option value="all">All Risk Tiers</option>
              <option value="Low">Low Risk</option>
              <option value="Moderate">Moderate Risk</option>
              <option value="High">High Risk</option>
              <option value="Critical">Critical Risk</option>
            </select>
          </div>
        </div>
      </search>

      {/* Responsive table */}
      {items.length === 0 ? (
        <div className="well p-12 text-center text-sm muted">
          No matching assessment records found.
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="history-heading"
          className="responsive-table-wrapper"
        >
          <table className="responsive-table">
            <caption className="visually-hidden">Saved patient disease risk assessments</caption>
            <thead>
              <tr>
                <th>Patient / Case</th>
                <th>Disease Panel</th>
                <th>Risk Score</th>
                <th>Tier</th>
                <th>Model</th>
                <th>Timestamp</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <th>
                    <div>{item.patient_label}</div>
                    {item.notes && (
                      <div className="text-[11px] font-normal muted">{item.notes}</div>
                    )}
                  </th>
                  <td data-label="Disease">{item.disease_name}</td>
                  <td data-label="Risk Score" className="font-mono-num font-bold">
                    {item.probability_pct.toFixed(1)}%
                  </td>
                  <td data-label="Tier">
                    <span
                      className="soft-pill"
                      style={{
                        color:
                          item.risk_tier === 'Low'
                            ? '#15803D'
                            : item.risk_tier === 'Critical'
                            ? '#B91C1C'
                            : '#C2410C',
                      }}
                    >
                      {item.risk_tier}
                    </span>
                  </td>
                  <td data-label="Model" className="muted">
                    {item.model_name}
                  </td>
                  <td data-label="Timestamp" className="text-xs muted">
                    {new Date(item.created_at).toLocaleString()}
                  </td>
                  <td data-label="Actions">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openDetail(item.id)}
                        aria-label={`Inspect assessment ${item.id}`}
                        className="button-icon"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteId(item.id)}
                        aria-label={`Delete assessment ${item.id}`}
                        className="button-icon text-[#B91C1C] hover:text-[#991B1B]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Detail inspection dialog */}
      <ClinicalDialog
        open={detail !== null}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.patient_label} — ${detail.disease_name}` : 'Assessment Detail'}
        subtitle={detail?.created_at ? `Recorded ${new Date(detail.created_at).toLocaleString()} · ${detail.model_name}` : undefined}
      >
        {detail && (
          <div className="space-y-5">
            <RiskGauge
              probabilityPct={detail.probability_pct}
              riskTier={detail.risk_tier}
              riskColor={detail.risk_color}
              baselinePct={detail.baseline_probability_pct}
            />
            <ShapChart
              contributions={detail.contributions}
              explanationSpace={detail.explanation_space}
              maxFeatures={8}
            />
            <p className="text-[11px] muted border-t border-[#D1D9E6] pt-3">
              {detail.disclaimer}
            </p>
          </div>
        )}
      </ClinicalDialog>

      {/* Delete confirmation dialog */}
      <ClinicalDialog
        open={deleteId !== null}
        onClose={() => setDeleteId(null)}
        title="Delete assessment record?"
        subtitle="This action permanently removes the saved assessment from local history."
      >
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={() => setDeleteId(null)}
            className="button button-neutral text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmDelete}
            className="button button-danger text-xs"
          >
            Delete Record
          </button>
        </div>
      </ClinicalDialog>
    </div>
  );
};
