import React, { useState } from 'react';
import { formatINR } from '../../lib/formatters';
import {
  AccountAnalyticsItem,
  CategoryBreakdownItem,
  ComparisonMetric,
  TimeSeriesPoint,
} from '../../types/analytics';

function toNum(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : 0;
}

function buildSmoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i += 1) {
    const cx = (pts[i - 1][0] + pts[i][0]) / 2;
    d += ` C${cx},${pts[i - 1][1]} ${cx},${pts[i][1]} ${pts[i][0]},${pts[i][1]}`;
  }
  return d;
}

const CHART_COLORS = [
  '#A78BFA',
  '#8BEE42',
  '#36D98A',
  '#5B9CFF',
  '#F472B6',
  '#22D3EE',
  '#68736C',
];

export const EmptyChartState: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-52 flex flex-col items-center justify-center text-center border border-dashed border-white/[0.12] rounded-xl bg-[#0D1210] px-4">
    <p className="text-xs font-medium text-[#68736C]">{message}</p>
  </div>
);

interface BarChartProps {
  series: TimeSeriesPoint[];
  periodLabel?: string;
}

export const IncomeVsExpenseBarChart: React.FC<BarChartProps> = ({ series, periodLabel }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!series || series.length === 0) {
    return <EmptyChartState message="No income or expense activity recorded for this period." />;
  }

  const maxVal = Math.max(
    1,
    ...series.flatMap((p) => [toNum(p.income), toNum(p.expenses)])
  );

  const labelStep = Math.max(1, Math.ceil(series.length / 8));
  const width = 620;
  const height = 220;
  const padL = 12;
  const padR = 12;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const slotW = plotW / series.length;
  const barW = Math.max(4, Math.min(22, slotW * 0.34));

  const hovered = hoveredIdx !== null ? series[hoveredIdx] : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center space-x-4">
          <span className="inline-flex items-center space-x-1.5 text-[#A0AAA4]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#8BEE42] inline-block" />
            <span>Income</span>
          </span>
          <span className="inline-flex items-center space-x-1.5 text-[#A0AAA4]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#A78BFA] inline-block" />
            <span>Expenses</span>
          </span>
          {periodLabel && <span className="text-[#68736C]">• {periodLabel}</span>}
        </div>
        {hovered && (
          <div className="text-[11px] bg-[#17211B] border border-[#8BEE42]/30 text-[#F5F7F5] px-2.5 py-1 rounded-lg shadow-sm">
            <span className="font-semibold mr-2">{hovered.label}:</span>
            <span className="text-[#8BEE42] mr-2">+{formatINR(hovered.income)}</span>
            <span className="text-[#A78BFA]">-{formatINR(hovered.expenses)}</span>
          </div>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-52 select-none"
          role="img"
          aria-label="Income versus expenses bar chart"
        >
          {[0.25, 0.5, 0.75, 1].map((ratio) => {
            const y = padT + plotH * (1 - ratio);
            return (
              <line
                key={ratio}
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="rgba(255,255,255,0.07)"
                strokeDasharray="3 3"
              />
            );
          })}
          <line
            x1={padL}
            x2={width - padR}
            y1={padT + plotH}
            y2={padT + plotH}
            stroke="rgba(255,255,255,0.14)"
          />

          {series.map((pt, idx) => {
            const inc = toNum(pt.income);
            const exp = toNum(pt.expenses);
            const incH = (inc / maxVal) * plotH;
            const expH = (exp / maxVal) * plotH;
            const centerX = padL + slotW * idx + slotW / 2;

            return (
              <g
                key={pt.bucket_key}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className="cursor-pointer"
              >
                <rect
                  x={centerX - barW - 1}
                  y={padT + plotH - incH}
                  width={barW}
                  height={Math.max(inc > 0 ? 2 : 0, incH)}
                  rx={3}
                  fill={hoveredIdx === idx ? '#a4f562' : '#8BEE42'}
                >
                  <title>{`${pt.label} Income: ${formatINR(pt.income)}`}</title>
                </rect>
                <rect
                  x={centerX + 1}
                  y={padT + plotH - expH}
                  width={barW}
                  height={Math.max(exp > 0 ? 2 : 0, expH)}
                  rx={3}
                  fill={hoveredIdx === idx ? '#c0a9ff' : '#A78BFA'}
                >
                  <title>{`${pt.label} Expenses: ${formatINR(pt.expenses)}`}</title>
                </rect>
                {idx % labelStep === 0 && (
                  <text
                    x={centerX}
                    y={height - 10}
                    textAnchor="middle"
                    fill="#68736C"
                    fontSize="10"
                  >
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
};

interface TrendLineChartProps {
  series: TimeSeriesPoint[];
  metric?: 'expenses' | 'income' | 'net_savings';
  color?: string;
  label?: string;
}

export const TrendLineChart: React.FC<TrendLineChartProps> = ({
  series,
  metric = 'expenses',
  color = '#A78BFA',
  label = 'Trend',
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!series || series.length === 0) {
    return <EmptyChartState message={`No data available for ${label.toLowerCase()}.`} />;
  }

  const resolvedColor = color === '#f43f5e' ? '#A78BFA' : color === '#2563eb' ? '#8BEE42' : color;
  const values = series.map((p) => toNum(p[metric]));
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(1, ...values);
  const span = Math.max(1, maxVal - minVal);

  const width = 600;
  const height = 210;
  const padL = 16;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const labelStep = Math.max(1, Math.ceil(series.length / 7));

  const coords = series.map((pt, i) => {
    const x =
      series.length === 1 ? padL + plotW / 2 : padL + (i / (series.length - 1)) * plotW;
    const val = toNum(pt[metric]);
    const y = padT + plotH - ((val - minVal) / span) * plotH;
    return { x, y, pt, val };
  });

  const smooth = buildSmoothPath(coords.map((c) => [c.x, c.y]));
  const areaPath =
    coords.length > 1
      ? `${smooth} L${coords[coords.length - 1].x},${padT + plotH} L${coords[0].x},${padT + plotH}Z`
      : '';
  const hovered = hoveredIdx !== null ? coords[hoveredIdx] : null;
  const gradId = `tl-${metric}-${label.replace(/\W+/g, '')}`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs min-h-[24px]">
        <span className="font-medium text-[#A0AAA4]">{label}</span>
        {hovered && (
          <span className="px-2.5 py-0.5 bg-[#17211B] border border-[#8BEE42]/30 text-[#F5F7F5] rounded-md text-[11px] font-medium">
            {hovered.pt.label}: {formatINR(hovered.val)}
          </span>
        )}
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-48 select-none"
        role="img"
        aria-label={label}
      >
        <defs>
          <linearGradient id={gradId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={resolvedColor} stopOpacity="0.35" />
            <stop offset="1" stopColor={resolvedColor} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line
          x1={padL}
          x2={width - padR}
          y1={padT + plotH - ((0 - minVal) / span) * plotH}
          y2={padT + plotH - ((0 - minVal) / span) * plotH}
          stroke="rgba(255,255,255,0.1)"
          strokeDasharray="4 4"
        />
        {areaPath && <path d={areaPath} fill={`url(#${gradId})`} />}
        {coords.length > 1 && (
          <path d={smooth} fill="none" stroke={resolvedColor} strokeWidth={2.4} />
        )}
        {coords.map((c, idx) => (
          <g
            key={c.pt.bucket_key}
            onMouseEnter={() => setHoveredIdx(idx)}
            onMouseLeave={() => setHoveredIdx(null)}
            className="cursor-pointer"
          >
            <circle
              cx={c.x}
              cy={c.y}
              r={hoveredIdx === idx ? 5.5 : 3.5}
              fill="#0D1210"
              stroke={resolvedColor}
              strokeWidth={2.5}
            >
              <title>{`${c.pt.label}: ${formatINR(c.val)}`}</title>
            </circle>
            {idx % labelStep === 0 && (
              <text
                x={c.x}
                y={height - 10}
                textAnchor="middle"
                fill="#68736C"
                fontSize="10"
              >
                {c.pt.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
};

interface CategoryDonutProps {
  items: CategoryBreakdownItem[];
  totalAmount: string | number;
  onSelectCategory?: (categoryId: string | null, categoryName: string) => void;
  stacked?: boolean;
}

export const CategoryDonutChart: React.FC<CategoryDonutProps> = ({
  items,
  totalAmount,
  onSelectCategory,
  stacked = true,
}) => {
  const [hoveredCatIdx, setHoveredCatIdx] = useState<number | null>(null);

  if (!items || items.length === 0 || toNum(totalAmount) <= 0) {
    return <EmptyChartState message="No categorized transactions for this period." />;
  }

  const topItems = items.slice(0, 7);
  const total = toNum(totalAmount);
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  let accumulatedPct = 0;

  return (
    <div className={stacked ? 'flex flex-col items-center gap-4' : 'flex flex-col sm:flex-row items-center gap-6'}>
      <div className="relative w-44 h-44 flex-shrink-0 mx-auto">
        <svg viewBox="0 0 160 160" className="w-full h-full -rotate-90" role="img" aria-label="Category spending donut chart">
          <circle cx="80" cy="80" r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="18" />
          {topItems.map((cat, idx) => {
            const pct = Math.max(0, toNum(cat.total_amount) / total);
            const dash = Math.max(0, pct * circumference - 3);
            const offset = -accumulatedPct * circumference;
            accumulatedPct += pct;
            const strokeColor = cat.category_color || CHART_COLORS[idx % CHART_COLORS.length];
            const dimmed = hoveredCatIdx !== null && hoveredCatIdx !== idx;
            return (
              <circle
                key={`${cat.category_id || 'uncat'}-${idx}`}
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={strokeColor}
                strokeWidth="18"
                strokeDasharray={`${dash} ${circumference}`}
                strokeDashoffset={offset}
                style={{ opacity: dimmed ? 0.25 : 1, transition: 'opacity 0.2s' }}
                className={onSelectCategory ? 'cursor-pointer' : ''}
                onMouseEnter={() => setHoveredCatIdx(idx)}
                onMouseLeave={() => setHoveredCatIdx(null)}
                onClick={() => onSelectCategory?.(cat.category_id || null, cat.category_name)}
              >
                <title>{`${cat.category_name}: ${formatINR(cat.total_amount)} (${cat.percentage}%)`}</title>
              </circle>
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
          <span className="text-[10px] font-semibold uppercase text-[#68736C]">Total</span>
          <span className="text-sm font-medium text-[#F5F7F5] tabular-nums">{formatINR(totalAmount)}</span>
        </div>
      </div>

      <div className="flex-1 w-full space-y-1.5">
        {topItems.map((cat, idx) => {
          const dotColor = cat.category_color || CHART_COLORS[idx % CHART_COLORS.length];
          const isHovered = hoveredCatIdx === idx;
          return (
            <button
              key={`${cat.category_id || 'uncat'}-legend-${idx}`}
              type="button"
              onMouseEnter={() => setHoveredCatIdx(idx)}
              onMouseLeave={() => setHoveredCatIdx(null)}
              onClick={() => onSelectCategory?.(cat.category_id || null, cat.category_name)}
              className={`w-full flex items-center justify-between text-xs px-2.5 py-2 rounded-lg transition-colors text-left ${
                isHovered ? 'bg-white/[0.07]' : 'hover:bg-white/[0.05]'
              }`}
            >
              <span className="flex items-center space-x-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-[3px] flex-shrink-0"
                  style={{ backgroundColor: dotColor }}
                />
                <span className="font-medium text-[#F5F7F5] truncate">{cat.category_name}</span>
                <span className="text-[10px] text-[#68736C]">({cat.transaction_count})</span>
              </span>
              <span className="font-medium text-[#F5F7F5] tabular-nums whitespace-nowrap ml-2">
                {formatINR(cat.total_amount)}{' '}
                <span className="text-[#68736C] font-normal">({cat.percentage}%)</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const HorizontalCategoryBarChart: React.FC<{
  items: CategoryBreakdownItem[];
  onSelectCategory?: (categoryId: string | null, categoryName: string) => void;
}> = ({ items, onSelectCategory }) => {
  if (!items || items.length === 0) {
    return <EmptyChartState message="No category activity to compare." />;
  }

  const maxAmt = Math.max(1, ...items.map((i) => toNum(i.total_amount)));

  return (
    <div className="space-y-3">
      {items.map((cat, idx) => {
        const val = toNum(cat.total_amount);
        const pctWidth = Math.max(2, (val / maxAmt) * 100);
        const color = cat.category_color || CHART_COLORS[idx % CHART_COLORS.length];
        return (
          <div key={`${cat.category_id || 'uncat'}-bar-${idx}`} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => onSelectCategory?.(cat.category_id || null, cat.category_name)}
                className="font-medium text-[#F5F7F5] hover:text-[#8BEE42] text-left inline-flex items-center space-x-1.5 transition-colors"
              >
                <span>{cat.category_name}</span>
                <span className="text-[10px] font-normal text-[#68736C]">
                  ({cat.transaction_count} txns)
                </span>
              </button>
              <span className="font-semibold text-[#F5F7F5] tabular-nums">
                {formatINR(cat.total_amount)}{' '}
                <span className="text-xs font-normal text-[#68736C]">({cat.percentage}%)</span>
              </span>
            </div>
            <div className="w-full h-2 bg-white/[0.07] rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{ width: `${pctWidth}%`, backgroundColor: color }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const AccountBalanceDistributionChart: React.FC<{
  accounts: AccountAnalyticsItem[];
}> = ({ accounts }) => {
  if (!accounts || accounts.length === 0) {
    return <EmptyChartState message="Create an account to view balance distribution." />;
  }

  const assets = accounts.filter((a) => !a.is_liability);
  const liabilities = accounts.filter((a) => a.is_liability);
  const maxBal = Math.max(1, ...accounts.map((a) => Math.abs(toNum(a.current_balance))));

  return (
    <div className="space-y-4">
      {assets.length > 0 && (
        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#36D98A]">
            Assets (Available Balances)
          </div>
          {assets.map((a) => {
            const bal = Math.max(0, toNum(a.current_balance));
            const pct = Math.max(2, (bal / maxBal) * 100);
            return (
              <div key={a.account_id} className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="font-medium text-[#F5F7F5]">{a.name}</span>
                  <span className="font-semibold text-[#36D98A] tabular-nums">{formatINR(a.current_balance)}</span>
                </div>
                <div className="w-full h-2 bg-white/[0.07] rounded-full overflow-hidden">
                  <div className="h-full bg-[#36D98A] rounded-full" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {liabilities.length > 0 && (
        <div className="space-y-2 pt-3 border-t border-white/[0.08]">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#FF7A7A]">
            Liabilities (Credit Card Debt — Not Available Cash)
          </div>
          {liabilities.map((a) => {
            const bal = Math.max(0, toNum(a.current_balance));
            const pct = Math.max(2, (bal / maxBal) * 100);
            return (
              <div key={a.account_id} className="space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="font-medium text-[#F5F7F5]">{a.name}</span>
                  <span className="font-semibold text-[#FF7A7A] tabular-nums">-{formatINR(a.current_balance)}</span>
                </div>
                <div className="w-full h-2 bg-white/[0.07] rounded-full overflow-hidden">
                  <div className="h-full bg-[#FF7A7A] rounded-full" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const PeriodComparisonBarChart: React.FC<{
  currentLabel: string;
  previousLabel: string;
  income: ComparisonMetric;
  expenses: ComparisonMetric;
  netSavings: ComparisonMetric;
}> = ({ currentLabel, previousLabel, income, expenses, netSavings }) => {
  const rows = [
    { label: 'Income', metric: income, color: '#36D98A' },
    { label: 'Expenses', metric: expenses, color: '#A78BFA' },
    { label: 'Net Savings', metric: netSavings, color: '#5B9CFF' },
  ];

  const maxVal = Math.max(
    1,
    ...rows.flatMap((r) => [
      Math.abs(toNum(r.metric.current_value)),
      Math.abs(toNum(r.metric.previous_value)),
    ])
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center space-x-4 text-xs">
        <span className="inline-flex items-center space-x-1.5 text-[#F5F7F5] font-medium">
          <span className="w-3 h-3 rounded bg-[#8BEE42] inline-block" />
          <span>{currentLabel}</span>
        </span>
        <span className="inline-flex items-center space-x-1.5 text-[#68736C]">
          <span className="w-3 h-3 rounded bg-[#68736C] inline-block" />
          <span>{previousLabel}</span>
        </span>
      </div>

      {rows.map((r) => {
        const cur = Math.max(0, toNum(r.metric.current_value));
        const prev = Math.max(0, toNum(r.metric.previous_value));
        return (
          <div key={r.label} className="space-y-1.5 text-xs">
            <div className="flex justify-between font-medium">
              <span className="text-[#F5F7F5]">{r.label}</span>
              <span className="text-[#A0AAA4] tabular-nums">
                {formatINR(r.metric.current_value)} vs {formatINR(r.metric.previous_value)}
              </span>
            </div>
            <div className="space-y-1">
              <div className="w-full h-2.5 bg-white/[0.07] rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{ width: `${(cur / maxVal) * 100}%`, backgroundColor: r.color }}
                />
              </div>
              <div className="w-full h-2 bg-white/[0.07] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#68736C]/60 rounded-full"
                  style={{ width: `${(prev / maxVal) * 100}%` }}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
