import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ShapContribution } from '../types';

interface ShapChartProps {
  contributions: ShapContribution[];
  explanationSpace: 'log_odds' | 'probability';
  maxFeatures?: number;
}

export const ShapChart: React.FC<ShapChartProps> = ({
  contributions,
  explanationSpace,
  maxFeatures = 8,
}) => {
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

  const top = contributions.slice(0, maxFeatures).map((c) => ({
    ...c,
    shortLabel: `${c.label} (${c.display_value})`,
  }));

  const maxAbs = Math.max(...top.map((t) => Math.abs(t.shap_value)), 0.1);
  const domainPad = maxAbs * 1.18;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs muted">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#EA580C' }} aria-hidden="true" />
            Increases risk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: '#22C55E' }} aria-hidden="true" />
            Decreases risk
          </span>
        </div>
        <span>
          Exact SHAP units:{' '}
          <strong className="font-semibold text-[#1F2937]">
            {explanationSpace === 'log_odds' ? 'log-odds contribution' : 'probability contribution'}
          </strong>
        </span>
      </div>

      <div style={{ width: '100%', height: Math.max(240, top.length * 36 + 32) }}>
        <ResponsiveContainer>
          <BarChart
            data={top}
            layout="vertical"
            margin={{ top: 4, right: 20, left: 8, bottom: 8 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#D1D9E6" horizontal={false} />
            <XAxis
              type="number"
              domain={[-domainPad, domainPad]}
              tick={{ fill: '#4B5563', fontSize: 11 }}
              tickFormatter={(v: number) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={isNarrow ? 108 : 158}
              tick={{ fill: '#1F2937', fontSize: isNarrow ? 10 : 12 }}
            />
            <Tooltip
              cursor={{ fill: 'rgba(148, 163, 184, 0.16)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as ShapContribution;
                const sign = d.shap_value > 0 ? '+' : '';
                return (
                  <div
                    className="rounded-xl p-3 shadow-lg text-xs space-y-1 border"
                    style={{
                      backgroundColor: 'var(--soft-tooltip-bg)',
                      borderColor: 'var(--soft-tooltip-border)',
                      color: 'var(--soft-text)',
                    }}
                  >
                    <div className="font-semibold">{d.label}</div>
                    <div className="muted">
                      Patient value: <strong style={{ color: 'var(--soft-text)' }}>{d.display_value}</strong>
                    </div>
                    <div className="muted">Reference range: {d.normal_range}</div>
                    <div
                      className="font-mono-num font-semibold pt-1"
                      style={{ color: d.shap_value >= 0 ? 'var(--soft-orange-text)' : 'var(--soft-green-text)' }}
                    >
                      SHAP: {sign}
                      {d.shap_value.toFixed(4)} ({explanationSpace === 'log_odds' ? 'log-odds' : 'prob'})
                    </div>
                  </div>
                );
              }}
            />
            <ReferenceLine x={0} stroke="var(--soft-muted)" strokeWidth={1.5} />
            <Bar dataKey="shap_value" radius={[4, 4, 4, 4]} maxBarSize={22}>
              {top.map((entry) => (
                <Cell
                  key={entry.feature}
                  fill={
                    entry.shap_value > 0.005
                      ? '#EA580C'
                      : entry.shap_value < -0.005
                      ? '#22C55E'
                      : '#64748B'
                  }
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};
