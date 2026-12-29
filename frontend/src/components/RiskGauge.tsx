import React from 'react';

interface RiskGaugeProps {
  probabilityPct: number;
  riskTier: string;
  riskColor: string;
  baselinePct?: number;
  compact?: boolean;
}

export const RiskGauge: React.FC<RiskGaugeProps> = ({
  probabilityPct,
  riskTier,
  riskColor,
  baselinePct,
  compact = false,
}) => {
  const clamped = Math.max(0, Math.min(100, probabilityPct));
  const width = compact ? 180 : 240;
  const height = compact ? 112 : 146;
  const cx = width / 2;
  const cy = compact ? 92 : 118;
  const radius = compact ? 68 : 90;
  const strokeWidth = compact ? 12 : 16;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - clamped / 100);

  // Soft UI Evolution: bright ring stroke, darker WCAG AA shade for text
  const ringColor =
    riskTier === 'Low'
      ? '#22C55E'
      : riskTier === 'Moderate' || riskTier === 'High'
      ? '#EA580C'
      : riskColor;
  const textColor =
    riskTier === 'Low'
      ? 'var(--soft-green-text)'
      : riskTier === 'Moderate' || riskTier === 'High'
      ? 'var(--soft-orange-text)'
      : 'var(--soft-danger-text)';

  return (
    <div className="flex flex-col items-center w-full">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className={compact ? 'w-full max-w-[180px] h-auto' : 'w-full max-w-[240px] h-auto'}
        role="img"
        aria-label={`Predicted risk score ${clamped.toFixed(1)} percent, ${riskTier} risk tier`}
      >
        {/* Background track */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke="var(--soft-shadow)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />

        {/* Subtle threshold ticks */}
        {[25, 55, 80].map((tick) => {
          const angle = Math.PI * (1 - tick / 100);
          const x1 = cx + (radius - strokeWidth * 0.72) * Math.cos(angle);
          const y1 = cy - (radius - strokeWidth * 0.72) * Math.sin(angle);
          const x2 = cx + (radius + strokeWidth * 0.72) * Math.cos(angle);
          const y2 = cy - (radius + strokeWidth * 0.72) * Math.sin(angle);
          return (
            <line
              key={tick}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="var(--soft-muted)"
              strokeWidth={1.5}
              strokeDasharray="2 2"
            />
          );
        })}

        {/* Active arc */}
        <path
          d={`M ${cx - radius} ${cy} A ${radius} ${radius} 0 0 1 ${cx + radius} ${cy}`}
          fill="none"
          stroke={ringColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 280ms ease, stroke 250ms ease' }}
        />

        {/* Baseline marker */}
        {typeof baselinePct === 'number' && !compact && (() => {
          const bClamped = Math.max(0, Math.min(100, baselinePct));
          const angle = Math.PI * (1 - bClamped / 100);
          const bx = cx + radius * Math.cos(angle);
          const by = cy - radius * Math.sin(angle);
          return (
            <circle
              cx={bx}
              cy={by}
              r={4.5}
              fill="var(--soft-text)"
              stroke="var(--soft-bg)"
              strokeWidth={2}
            >
              <title>Cohort baseline: {baselinePct.toFixed(1)}%</title>
            </circle>
          );
        })()}

        {/* Numeric readout */}
        <text
          x={cx}
          y={compact ? cy - 18 : cy - 26}
          textAnchor="middle"
          className="font-mono-num"
          fill="var(--soft-text)"
          fontSize={compact ? 26 : 36}
          fontWeight={700}
        >
          {clamped.toFixed(1)}%
        </text>
        <text
          x={cx}
          y={compact ? cy - 2 : cy - 5}
          textAnchor="middle"
          fill="var(--soft-muted)"
          fontSize={compact ? 11 : 12}
          fontWeight={500}
        >
          Estimated Risk
        </text>
      </svg>

      <div className="flex items-center gap-2 mt-1">
        <span
          className="soft-pill uppercase tracking-wide"
          style={{ color: textColor }}
        >
          <span
            className="inline-block w-2 h-2 rounded-full"
            style={{ backgroundColor: ringColor }}
            aria-hidden="true"
          />
          {riskTier} Risk
        </span>
        {typeof baselinePct === 'number' && !compact && (
          <span className="text-xs muted">
            Baseline: <strong className="font-mono-num text-[#1F2937]">{baselinePct.toFixed(1)}%</strong>
          </span>
        )}
      </div>
    </div>
  );
};
